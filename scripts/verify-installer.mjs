import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPackageFileHashes } from './installer-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(root, 'INSTALL_PACKAGE_MANIFEST.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const target = `${process.platform}-${process.arch}`;
const runtime = manifest.runtimes?.[target];
if (manifest.formatVersion !== 2 || manifest.platform !== 'all-desktop' || !runtime) {
  throw new Error(`This offline package does not include a supported runtime for ${target}.`);
}

function packageFile(relativePath) {
  if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || relativePath.includes('\\') ||
      relativePath.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error('Installer manifest contains an invalid file path.');
  }
  const resolved = path.resolve(root, ...relativePath.split('/'));
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error(`Installer manifest path escapes the package: ${relativePath}`);
  return resolved;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

verifyPackageFileHashes(root, manifest.files);

const executable = packageFile(runtime.executable);
if (!fs.existsSync(executable) || sha256(executable) !== String(runtime.sha256).toLowerCase()) {
  throw new Error(`The bundled Node.js runtime failed its integrity check for ${target}.`);
}
for (const [relativePath, expectedHash] of Object.entries(runtime.supportFiles || {})) {
  const file = packageFile(relativePath);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile() || sha256(file) !== String(expectedHash).toLowerCase()) {
    throw new Error(`The bundled package manager failed its integrity check: ${relativePath}`);
  }
}
if (manifest.packageLockSha256 !== manifest.files['package-lock.json']) {
  throw new Error('The offline installer dependency manifest is inconsistent.');
}
if (!Array.isArray(manifest.buildChecks) || !['audit', 'typecheck', 'selftest', 'production-build'].every((name) => manifest.buildChecks.includes(name))) {
  throw new Error('The offline installer is missing its successful build and test verification record.');
}
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('The offline installer is missing its production application.');
if (!fs.existsSync(path.join(root, 'updates', 'PUT_UPDATE_ZIP_FILES_HERE.txt'))) {
  throw new Error('The offline installer is missing its empty updates folder starter file.');
}
console.log(`Verified Pharmacy Manager ${manifest.appVersion} offline package for ${target}.`);
