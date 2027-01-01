/*
 * Builds one verified, offline installer for Windows, macOS, and Linux.
 * Official Node.js runtimes for all supported 64-bit desktop targets are
 * bundled, so destination computers need no separate downloads.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPackageFileHashes } from './installer-integrity.mjs';
import { installerName, publishInstaller } from './installer-publish.mjs';
import { isUpdateArchive } from './update-archive.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Documented release ceiling: maxInstallerBytes = 230 * 1024 ** 2;
const maxInstallerBytes = 230 * 1024 ** 2;
const bundledNodeVersion = '22.24.0';
const output = path.join(root, 'updates', installerName);
if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the universal offline installer on Windows x64 with Node.js 20 or newer.');
}
if (Number(process.versions.node.split('.')[0]) < 20) {
  throw new Error(`Node.js 20 or newer is required to build the installer. Current version: ${process.versions.node}`);
}

const version = fs.readFileSync(path.join(root, 'VERSION.txt'), 'utf8').split(/\r?\n/)[0].trim().split(' ')[0] || 'update';
const updateArchiveName = `Pharmacy_Manager_update_${version}.zip`;
const updateArchivePath = [
  path.join(path.dirname(root), updateArchiveName),
  path.join(root, 'updates', updateArchiveName),
  path.join(root, 'updates', 'installed', updateArchiveName),
].find((candidate) => isUpdateArchive(candidate, updateArchiveName));
if (!updateArchivePath) {
  throw new Error(`Build and verify the matching update archive before the carry installer: ${updateArchiveName}`);
}
const downloadRetryAttempts = 3;

if (!fs.existsSync(path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')) ||
    !fs.existsSync(path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'))) {
  throw new Error('Project dependencies are missing. Run npm ci before building the offline installer.');
}

const work = fs.mkdtempSync(path.join(path.dirname(root), 'pharmacy-install-'));
const folderName = 'Pharmacy manager 2026';
const packageRoot = path.join(work, folderName);
const buildOutput = path.join(work, 'production-build');
const stagedOutput = path.join(work, installerName);
let packageVerified = false;

function runCheck(label, args) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed; the installer was not refreshed.`);
}

const checks = [
  ['system audit', ['scripts/audit-system.mjs']],
  ['TypeScript check', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.app.json']],
  ['business self-test', ['scripts/selftest.mjs']],
  ['production build', ['node_modules/vite/bin/vite.js', 'build', '--outDir', buildOutput, '--emptyOutDir']],
];
const packageFiles = [
  'package.json', 'package-lock.json', 'VERSION.txt', '.env.example',
  'INSTALL_PHARMACY.cmd', 'INSTALL_WINDOWS.ps1', 'INSTALL_UNIX.sh', 'OPEN_PHARMACY.vbs',
  'SETUP_LOCAL_NETWORK.cmd', 'SETUP_AUTO_START.cmd', 'START_HERE_FOR_BUSINESS_INSTALLATION.txt',
  'pharmacy-manager-icon.ico', 'updates/PUT_UPDATE_ZIP_FILES_HERE.txt',
];
const packageDocs = ['USER_GUIDE.md', 'INSTALL_UPDATE_AND_TROUBLESHOOTING.md'];
const packageScripts = [
  'central-server.mjs', 'efris.mjs', 'glovo-partner.mjs', 'keep-awake.mjs', 'network-info.mjs',
  'phone.mjs', 'restart-server.mjs', 'start-central-server.cmd', 'start-server.mjs', 'supervise.mjs',
  'tailscale.mjs', 'updater.mjs', 'update-files.mjs', 'update-finder.mjs',
  'update-archive.mjs',
  'installer-publish.mjs', 'open-pharmacy.mjs', 'setup-auto-start.ps1', 'setup-firewall.ps1', 'restore-sleep.ps1',
  'setup-unix-autostart.mjs', 'verify-installer.mjs', 'installer-integrity.mjs', 'remove-security-monitoring-data.mjs',
];
const packageBackend = ['central-server.mjs'];
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const targets = [
  { platform: 'win32', distribution: 'win', arch: 'x64', archive: 'zip', executable: 'node.exe' },
  { platform: 'win32', distribution: 'win', arch: 'arm64', archive: 'zip', executable: 'node.exe' },
  { platform: 'darwin', distribution: 'darwin', arch: 'x64', archive: 'tar.gz', executable: 'bin/node' },
  { platform: 'darwin', distribution: 'darwin', arch: 'arm64', archive: 'tar.gz', executable: 'bin/node' },
  { platform: 'linux', distribution: 'linux', arch: 'x64', archive: 'tar.gz', executable: 'bin/node' },
  { platform: 'linux', distribution: 'linux', arch: 'arm64', archive: 'tar.gz', executable: 'bin/node' },
];

async function fetchWithRetry(url, consume) {
  let lastError;
  for (let attempt = 1; attempt <= downloadRetryAttempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(300000) });
      if (!response.ok) throw new Error(`Could not download ${url} (HTTP ${response.status}).`);
      return await consume(response);
    } catch (error) {
      lastError = error;
      if (attempt === downloadRetryAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** (attempt - 1))));
      console.warn(`Download attempt ${attempt} failed for ${url}; retrying (${attempt + 1}/${downloadRetryAttempts}): ${error.message}`);
    }
  }
  throw new Error(`Could not download ${url} after ${downloadRetryAttempts} attempts: ${lastError.message}`);
}

async function fetchText(url) {
  return fetchWithRetry(url, (response) => response.text());
}

async function downloadFile(url, destination) {
  const contents = await fetchWithRetry(url, (response) => response.arrayBuffer());
  fs.writeFileSync(destination, Buffer.from(contents));
}

function runArchiveTool(args, label) {
  const result = spawnSync('tar', args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed.`);
}

async function bundleNodeRuntimes(runtimeRoot) {
  const nodeVersion = bundledNodeVersion;
  if (!/^\d+\.\d+\.\d+$/.test(nodeVersion)) throw new Error(`A stable Node.js release is required to build the installer (current: ${nodeVersion}).`);
  const baseUrl = `https://nodejs.org/dist/v${nodeVersion}`;
  const checksums = await fetchText(`${baseUrl}/SHASUMS256.txt`);
  const expected = new Map();
  for (const line of checksums.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line);
    if (match) expected.set(match[2], match[1]);
  }
  const runtimes = {};
  const sharedNpm = path.join(runtimeRoot, 'node_modules', 'npm');
  fs.mkdirSync(path.dirname(sharedNpm), { recursive: true });
  for (const target of targets) {
    const targetName = `${target.platform}-${target.arch}`;
    const archiveName = `node-v${nodeVersion}-${target.distribution}-${target.arch}.${target.archive}`;
    const expectedHash = expected.get(archiveName);
    if (!expectedHash) throw new Error(`The official Node.js checksums do not include ${archiveName}.`);
    const archiveFile = path.join(work, archiveName);
    const targetRoot = path.join(runtimeRoot, targetName);
    const archiveRoot = path.join(work, `${targetName}-extract`);
    fs.mkdirSync(targetRoot, { recursive: true });
    console.log(`\n=== Bundling official Node.js ${nodeVersion} for ${targetName} ===`);
    await downloadFile(`${baseUrl}/${archiveName}`, archiveFile);
    const actualHash = sha256(archiveFile);
    if (actualHash !== expectedHash) throw new Error(`SHA-256 verification failed for the official ${archiveName} download.`);
    fs.mkdirSync(archiveRoot);
    const extractedRoot = `node-v${nodeVersion}-${target.distribution}-${target.arch}`;
    if (target.platform === 'win32') {
      runArchiveTool(['-xf', archiveFile, '-C', archiveRoot], `Extracting ${archiveName}`);
      const source = path.join(archiveRoot, extractedRoot);
      fs.copyFileSync(path.join(source, 'node.exe'), path.join(targetRoot, 'node.exe'));
      if (target.arch === 'x64') {
        fs.cpSync(path.join(source, 'node_modules', 'npm'), sharedNpm, { recursive: true, dereference: true });
        for (const relativePath of ['docs', 'man', 'node_modules/qrcode-terminal/example', 'node_modules/node-gyp/CHANGELOG.md']) {
          fs.rmSync(path.join(sharedNpm, relativePath), { recursive: true, force: true });
        }
        const removeNpmTestAssets = (directory) => {
          for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory() && /^(?:test|tests|__tests__|fixtures)$/i.test(entry.name)) {
              fs.rmSync(file, { recursive: true, force: true });
            } else if (entry.isDirectory()) removeNpmTestAssets(file);
          }
        };
        removeNpmTestAssets(sharedNpm);
        const removeNpmDocumentation = (directory) => {
          for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory() && entry.name === '.github') {
              fs.rmSync(file, { recursive: true, force: true });
            } else if (entry.isDirectory()) removeNpmDocumentation(file);
            else if (/\.(?:md|mdx|markdown)$/i.test(entry.name)) fs.rmSync(file, { force: true });
          }
        };
        removeNpmDocumentation(sharedNpm);
      }
      const npmCmd = '@echo off\r\n"%~dp0node.exe" "%~dp0..\\node_modules\\npm\\bin\\npm-cli.js" %*\r\n';
      const npxCmd = '@echo off\r\n"%~dp0node.exe" "%~dp0..\\node_modules\\npm\\bin\\npx-cli.js" %*\r\n';
      fs.writeFileSync(path.join(targetRoot, 'npm.cmd'), npmCmd);
      fs.writeFileSync(path.join(targetRoot, 'npx.cmd'), npxCmd);
    } else {
      runArchiveTool([
        '-xzf', archiveFile, '-C', targetRoot, '--strip-components=1',
        `${extractedRoot}/bin/node`,
      ], `Extracting ${archiveName}`);
      const npmBin = `#!/bin/sh\nbasedir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$basedir/node" "$basedir/../../node_modules/npm/bin/npm-cli.js" "$@"\n`;
      const npxBin = `#!/bin/sh\nbasedir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$basedir/node" "$basedir/../../node_modules/npm/bin/npx-cli.js" "$@"\n`;
      fs.writeFileSync(path.join(targetRoot, 'bin', 'npm'), npmBin, { mode: 0o755 });
      fs.writeFileSync(path.join(targetRoot, 'bin', 'npx'), npxBin, { mode: 0o755 });
      fs.chmodSync(path.join(targetRoot, 'bin', 'node'), 0o755);
    }
    const executable = path.join(targetRoot, target.executable.split('/').join(path.sep));
    if (!fs.existsSync(executable)) throw new Error(`The official ${archiveName} did not contain its expected Node.js executable.`);
    runtimes[targetName] = {
      executable: `runtime/${targetName}/${target.executable}`,
      sha256: sha256(executable),
      archiveSha256: actualHash,
      supportFiles: Object.fromEntries((target.platform === 'win32'
        ? [`${targetName}/npm.cmd`, `${targetName}/npx.cmd`, 'node_modules/npm/bin/npm-cli.js']
        : [`${targetName}/bin/npm`, `${targetName}/bin/npx`, 'node_modules/npm/bin/npm-cli.js'])
        .map((relativePath) => {
          const packagePath = `runtime/${relativePath}`;
          return [packagePath, sha256(path.join(runtimeRoot, relativePath.split('/').join(path.sep)))];
        })),
    };
    fs.rmSync(archiveFile, { force: true });
    fs.rmSync(archiveRoot, { recursive: true, force: true });
  }
  return { nodeVersion, runtimes };
}

try {
  for (const [label, args] of checks) runCheck(label, args);
  if (!fs.existsSync(path.join(buildOutput, 'index.html'))) throw new Error('Production build did not create its index file.');

  fs.mkdirSync(packageRoot);
  fs.mkdirSync(path.join(packageRoot, 'scripts'));
  fs.mkdirSync(path.join(packageRoot, 'backend'));
  for (const relativePath of packageFiles) {
    const source = path.join(root, relativePath);
    if (fs.existsSync(source)) fs.cpSync(source, path.join(packageRoot, relativePath), { recursive: true, dereference: true });
  }
  for (const name of packageScripts) {
    fs.cpSync(path.join(root, 'scripts', name), path.join(packageRoot, 'scripts', name), { recursive: true, dereference: true });
  }
  for (const name of packageBackend) {
    fs.cpSync(path.join(root, 'backend', name), path.join(packageRoot, 'backend', name), { recursive: true, dereference: true });
  }
  const unixInstallerPath = path.join(packageRoot, 'INSTALL_UNIX.sh');
  fs.writeFileSync(unixInstallerPath, fs.readFileSync(unixInstallerPath, 'utf8').replace(/\r\n?/g, '\n'));
  fs.mkdirSync(path.join(packageRoot, 'docs'));
  for (const name of packageDocs) {
    fs.cpSync(path.join(root, 'docs', name), path.join(packageRoot, 'docs', name), { recursive: true, dereference: true });
  }
  fs.mkdirSync(path.join(packageRoot, 'node_modules'), { recursive: true });
  fs.cpSync(buildOutput, path.join(packageRoot, 'dist'), { recursive: true, dereference: true });
  fs.cpSync(path.join(root, 'node_modules', 'node-forge'), path.join(packageRoot, 'node_modules', 'node-forge'), { recursive: true, dereference: true });
  fs.mkdirSync(path.join(packageRoot, 'updates'), { recursive: true });
  fs.writeFileSync(
    path.join(packageRoot, 'updates', 'PUT_UPDATE_ZIP_FILES_HERE.txt'),
    'The matching Pharmacy Manager update is included in this folder. To update, open Settings > Updates > Check > Install update.\r\n',
    'utf8',
  );
  fs.copyFileSync(updateArchivePath, path.join(packageRoot, 'updates', updateArchiveName));

  const runtime = path.join(packageRoot, 'runtime');
  fs.mkdirSync(runtime, { recursive: true });
  const runtimeBundle = await bundleNodeRuntimes(runtime);

  const files = createPackageFileHashes(packageRoot);
  fs.writeFileSync(path.join(packageRoot, 'INSTALL_PACKAGE_MANIFEST.json'), `${JSON.stringify({
    formatVersion: 2,
    appVersion: version,
    platform: 'all-desktop',
    architecture: 'multi',
    nodeVersion: runtimeBundle.nodeVersion,
    buildChecks: ['audit', 'typecheck', 'selftest', 'production-build'],
    packageLockSha256: files['package-lock.json'],
    files,
    runtimes: runtimeBundle.runtimes,
  }, null, 2)}\n`, 'utf8');

  const archive = spawnSync('tar', ['--options', 'zip:compression-level=9', '-a', '-c', '-f', stagedOutput, folderName], { cwd: work, stdio: 'inherit', windowsHide: true });
  if (archive.error) throw new Error(`Could not start the Windows archive tool: ${archive.error.message}`);
  if (archive.status !== 0) throw new Error('Could not create the offline installer ZIP.');

  const size = fs.statSync(stagedOutput).size;
  if (size > maxInstallerBytes) throw new Error(`The installer is ${(size / 1024 ** 2).toFixed(1)} MiB, over the 230 MiB limit. The previous installer was left unchanged.`);

  const verify = spawnSync('tar', ['-tf', stagedOutput], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (verify.error || verify.status !== 0) throw new Error('The completed installer ZIP could not be read back.');
  const entries = verify.stdout.split(/\r?\n/);
  for (const required of [
    `${folderName}/INSTALL_PHARMACY.cmd`,
    `${folderName}/INSTALL_UNIX.sh`,
    `${folderName}/runtime/win32-x64/node.exe`,
    `${folderName}/runtime/win32-arm64/node.exe`,
    `${folderName}/runtime/darwin-x64/bin/node`,
    `${folderName}/runtime/darwin-arm64/bin/node`,
    `${folderName}/runtime/linux-x64/bin/node`,
    `${folderName}/runtime/linux-arm64/bin/node`,
    `${folderName}/node_modules/node-forge/lib/index.js`,
    `${folderName}/runtime/node_modules/npm/bin/npm-cli.js`,
    `${folderName}/backend/central-server.mjs`,
    `${folderName}/dist/index.html`,
    `${folderName}/updates/PUT_UPDATE_ZIP_FILES_HERE.txt`,
    `${folderName}/updates/${updateArchiveName}`,
    `${folderName}/INSTALL_PACKAGE_MANIFEST.json`,
  ]) {
    if (!entries.some((entry) => entry.replace(/\\/g, '/').replace(/\/$/, '') === required)) {
      throw new Error(`The installer ZIP is incomplete; missing ${required}`);
    }
  }
  const archiveVerificationRoot = path.join(work, 'archive-verification');
  fs.mkdirSync(archiveVerificationRoot);
  const extraction = spawnSync('tar', ['-xf', stagedOutput, '-C', archiveVerificationRoot], { encoding: 'utf8', windowsHide: true });
  if (extraction.error || extraction.status !== 0) {
    throw new Error(`The completed installer ZIP could not be fully extracted for verification: ${extraction.error?.message || extraction.stderr || 'unknown error'}`);
  }
  const extractedPackage = path.join(archiveVerificationRoot, folderName);
  const packageManifest = JSON.parse(fs.readFileSync(path.join(extractedPackage, 'INSTALL_PACKAGE_MANIFEST.json'), 'utf8'));
  if (packageManifest.appVersion !== version) {
    throw new Error(`The installer contains version ${packageManifest.appVersion}, but the current app version is ${version}.`);
  }
  const npmCheck = spawnSync(
    path.join(extractedPackage, 'runtime', 'win32-x64', 'node.exe'),
    [path.join(extractedPackage, 'runtime', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '--version'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (npmCheck.error || npmCheck.status !== 0) {
    throw new Error(`The packaged npm runtime is not executable: ${npmCheck.error?.message || npmCheck.stderr || 'unknown error'}`);
  }
  if (sha256(path.join(extractedPackage, 'updates', updateArchiveName)) !== sha256(updateArchivePath)) {
    throw new Error('The embedded update archive does not match the finalized release update ZIP.');
  }
  const bundleCheck = spawnSync(process.execPath, ['scripts/verify-installer.mjs'], { cwd: extractedPackage, encoding: 'utf8', windowsHide: true });
  if (bundleCheck.error || bundleCheck.status !== 0) {
    throw new Error(`The extracted offline package failed its integrity check: ${bundleCheck.error?.message || bundleCheck.stderr || 'unknown error'}`);
  }
  const forbidden = entries.filter((entry) => {
    const normalized = entry.replace(/\\/g, '/');
    return normalized === `${folderName}/.env` ||
      normalized.startsWith(`${folderName}/data/`) ||
      normalized.startsWith(`${folderName}/update-backups/`) ||
      normalized.startsWith(`${folderName}/demo-video/`) ||
      normalized.startsWith(`${folderName}/src/`) ||
      normalized.startsWith(`${folderName}/node_modules/vite/`);
  });
  if (forbidden.length) throw new Error(`The offline installer contains unnecessary or private files: ${forbidden.slice(0, 5).join(', ')}`);
  publishInstaller({ root, stagedOutput });
  packageVerified = true;
  console.log(`\nVerified offline installer created: ${output}`);
  console.log(`Included Pharmacy Manager version: ${version}`);
  console.log(`Size: ${(fs.statSync(output).size / 1024 ** 2).toFixed(1)} MiB (maximum 230 MiB).`);
  console.log('One offline package contains runtimes for Windows x64/ARM64, macOS x64/ARM64, and Linux x64/ARM64; local data and .env are excluded.');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
  if (!packageVerified) fs.rmSync(stagedOutput, { force: true });
}
