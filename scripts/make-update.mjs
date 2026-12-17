/*
 * Builds a verified update ZIP for Settings > Updates.
 * Usage: npm run make-update -- 2026.11.12-R54
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { isNewer } from './update-finder.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folderName = 'Pharmacy manager 2026';
const skip = new Set([
  'node_modules', 'data', 'dist', 'dist-ssr', '.git', 'updates', 'update-backups',
  'CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip',
  'INSTALL_PACKAGE_MANIFEST.json',
  '.env', 'runtime', 'demo-video', 'TEST_DATA',
  'pharmacy-manager-40s-promo.html', 'pharmacy-manager-40s-promo.webm',
  'pharmacy-manager-promo-refresh.html',
]);
const installedVersion = fs.readFileSync(path.join(root, 'VERSION.txt'), 'utf8').split(/\r?\n/)[0].trim();
const version = String(process.argv[2] || '').trim();
if (!/^20\d{2}\.\d{2}\.\d{2}-R\d+(?:\.\d+)*$/.test(version) || !isNewer(version, installedVersion)) {
  throw new Error(`Provide a newer release version. Installed version is ${installedVersion}; example: npm run make-update -- 2026.11.12-R54`);
}

const safeVersion = version.replace(/[^\w.-]+/g, '_');
const output = path.join(path.dirname(root), `Pharmacy_Manager_update_${safeVersion}.zip`);
if (fs.existsSync(output)) throw new Error(`Refusing to overwrite an existing update package: ${output}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-update-'));
const packageRoot = path.join(work, folderName);
let packageVerified = false;

function runCheck(label, args) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed; the update ZIP was not created.`);
}

try {
  runCheck('system audit', ['scripts/audit-system.mjs']);
  runCheck('TypeScript check', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.app.json']);
  runCheck('business self-test', ['scripts/selftest.mjs']);
  const buildOutput = path.join(work, 'build-verification');
  runCheck('production build', ['node_modules/vite/bin/vite.js', 'build', '--outDir', buildOutput]);
  if (!fs.existsSync(path.join(buildOutput, 'index.html'))) throw new Error('Production build did not create its index file.');
  fs.rmSync(buildOutput, { recursive: true, force: true });

  fs.mkdirSync(packageRoot);
  for (const name of fs.readdirSync(root)) {
    if (skip.has(name) || name.startsWith('.CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip.') || name.toLowerCase().endsWith('.log') || name.toLowerCase().endsWith('.zip')) continue;
    fs.cpSync(path.join(root, name), path.join(packageRoot, name), { recursive: true, dereference: true });
  }
  fs.writeFileSync(path.join(packageRoot, 'VERSION.txt'), `${version}\r\n`, 'utf8');

  const zipEntries = Object.create(null);
  let uncompressedBytes = 0;
  const addFiles = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) addFiles(file);
      else if (entry.isFile()) {
        const relative = path.relative(work, file).split(path.sep).join('/');
        const content = fs.readFileSync(file);
        zipEntries[relative] = content;
        uncompressedBytes += content.length;
      }
    }
  };
  addFiles(packageRoot);
  fs.writeFileSync(output, Buffer.from(zipSync(zipEntries, { level: 9 })));

  const verify = spawnSync('tar', ['-tf', output], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (verify.error || verify.status !== 0) throw new Error('The update ZIP could not be read back.');
  const entries = verify.stdout.split(/\r?\n/).filter(Boolean).map((entry) => entry.replace(/\\/g, '/'));
  for (const required of [
    `${folderName}/VERSION.txt`,
    `${folderName}/package.json`,
    `${folderName}/scripts/updater.mjs`,
    `${folderName}/scripts/update-files.mjs`,
    `${folderName}/scripts/selftest.mjs`,
    `${folderName}/SETUP_LOCAL_NETWORK.cmd`,
    `${folderName}/scripts/setup-firewall.ps1`,
  ]) {
    if (!entries.includes(required)) throw new Error(`The update ZIP is incomplete; missing ${required}`);
  }
  const forbidden = entries.filter((entry) =>
    entry === `${folderName}/.env` ||
    entry === `${folderName}/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` ||
    entry === `${folderName}/INSTALL_PACKAGE_MANIFEST.json` ||
    entry.startsWith(`${folderName}/.CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip.`) ||
    [`${folderName}/data/`, `${folderName}/node_modules/`, `${folderName}/dist/`, `${folderName}/updates/`, `${folderName}/update-backups/`, `${folderName}/runtime/`].some((prefix) => entry.startsWith(prefix)));
  if (forbidden.length) throw new Error(`The update ZIP includes excluded local or install files: ${forbidden.slice(0, 5).join(', ')}`);
  packageVerified = true;
  console.log(`\nVerified update package created: ${output}`);
  console.log(`Release ${version}; ${(fs.statSync(output).size / 1024 / 1024).toFixed(1)} MB at maximum ZIP deflate compression (${(uncompressedBytes / 1024 / 1024).toFixed(1)} MB before compression).`);
  console.log('The ZIP excludes data, .env, dependencies, production build, runtime, update cache, and logs. Existing .zip files are not rewritten when dropped into the updates folder.');
  console.log('Load it from Settings > Updates on the existing installation.');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
  if (!packageVerified) fs.rmSync(output, { force: true });
}
