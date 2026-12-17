import fs from 'node:fs';
import path from 'node:path';

const PRESERVED_ENTRIES = new Set([
  'node_modules',
  'node_modules.previous',
  'data',
  '.git',
  'updates',
  'update-backups',
  'CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip',
  '.env',
  'dist-ssr',
]);
const isPreservedProgramEntry = (name) =>
  PRESERVED_ENTRIES.has(name) || name.startsWith('.CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip.');

function listProgramFiles(root) {
  const files = [];
  function visit(directory, relativeDirectory = '') {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!relativeDirectory && isPreservedProgramEntry(entry.name)) continue;
      if (entry.name.endsWith('.log')) continue;
      const relativePath = path.join(relativeDirectory, entry.name);
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolutePath, relativePath);
      else if (entry.isFile()) files.push(relativePath);
    }
  }
  visit(root);
  return files;
}

export function copyProgramFiles(from, to, { withDist = false } = {}) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (isPreservedProgramEntry(entry.name) || (!withDist && entry.name === 'dist')) continue;
    if (entry.name.endsWith('.log')) continue;
    fs.cpSync(path.join(from, entry.name), path.join(to, entry.name), { recursive: true, force: true });
  }
}

export function restoreProgramFromSnapshot(snapshotRoot, changedRoot, targetRoot) {
  const snapshotFiles = new Set(listProgramFiles(snapshotRoot));
  const target = path.resolve(targetRoot);
  for (const relativePath of listProgramFiles(changedRoot)) {
    if (snapshotFiles.has(relativePath)) continue;
    const destination = path.resolve(target, relativePath);
    const relativeDestination = path.relative(target, destination);
    if (relativeDestination === '..' || relativeDestination.startsWith(`..${path.sep}`) || path.isAbsolute(relativeDestination)) {
      throw new Error(`Refusing to remove an update path outside the installation: ${relativePath}`);
    }
    fs.rmSync(destination, { recursive: true, force: true });
  }
  copyProgramFiles(snapshotRoot, target, { withDist: true });
}
