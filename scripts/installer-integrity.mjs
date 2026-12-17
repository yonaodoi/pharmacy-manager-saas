import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const manifestName = 'INSTALL_PACKAGE_MANIFEST.json';

function packageFiles(root) {
  const files = [];
  const visit = (directory, prefix = '') => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (relativePath === manifestName || relativePath === 'updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip') continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file, relativePath);
      else if (entry.isFile()) files.push([relativePath, file]);
      else throw new Error(`Offline installer contains an unsupported payload entry: ${relativePath}`);
    }
  };
  visit(root);
  return files;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function createPackageFileHashes(root) {
  return Object.fromEntries(packageFiles(root).map(([relativePath, file]) => [relativePath, sha256(file)]));
}

export function verifyPackageFileHashes(root, expectedFiles) {
  if (!expectedFiles || typeof expectedFiles !== 'object' || Array.isArray(expectedFiles)) {
    throw new Error('Offline installer has an invalid payload integrity manifest.');
  }
  const actualFiles = packageFiles(root);
  const actualPaths = actualFiles.map(([relativePath]) => relativePath).sort();
  const expectedPaths = Object.keys(expectedFiles).sort();
  if (actualPaths.length !== expectedPaths.length || actualPaths.some((relativePath, index) => relativePath !== expectedPaths[index])) {
    const missing = expectedPaths.filter((relativePath) => !actualPaths.includes(relativePath));
    const unexpected = actualPaths.filter((relativePath) => !Object.hasOwn(expectedFiles, relativePath));
    throw new Error(`Offline installer payload inventory does not match its integrity manifest. Missing: ${missing.slice(0, 3).join(', ') || 'none'}; unexpected: ${unexpected.slice(0, 3).join(', ') || 'none'}.`);
  }
  for (const [relativePath, file] of actualFiles) {
    const expectedHash = expectedFiles[relativePath];
    if (typeof expectedHash !== 'string' || sha256(file) !== expectedHash.toLowerCase()) {
      throw new Error(`Offline installer file failed its integrity check: ${relativePath}`);
    }
  }
}
