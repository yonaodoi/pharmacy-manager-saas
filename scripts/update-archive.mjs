import fs from 'node:fs';
import path from 'node:path';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;

export function zipEntryNames(file) {
  let fd;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size < 22) return null;
    fd = fs.openSync(file, 'r');
    const tailSize = Math.min(stat.size, 65_557);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);
    let endOffset = -1;
    for (let offset = tailSize - 22; offset >= 0; offset -= 1) {
      if (tail.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY
        && offset + 22 + tail.readUInt16LE(offset + 20) === tailSize) {
        endOffset = offset;
        break;
      }
    }
    if (endOffset < 0 || tail.readUInt16LE(endOffset + 4) !== 0 || tail.readUInt16LE(endOffset + 6) !== 0) return null;
    const entryCount = tail.readUInt16LE(endOffset + 10);
    const directorySize = tail.readUInt32LE(endOffset + 12);
    const directoryOffset = tail.readUInt32LE(endOffset + 16);
    if (entryCount > 100_000 || directorySize > 64 * 1024 * 1024 || directoryOffset + directorySize > stat.size) return null;
    const directory = Buffer.alloc(directorySize);
    if (fs.readSync(fd, directory, 0, directorySize, directoryOffset) !== directorySize) return null;
    const names = [];
    let offset = 0;
    while (offset < directory.length) {
      if (directory.length - offset < 46 || directory.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) return null;
      const nameLength = directory.readUInt16LE(offset + 28);
      const extraLength = directory.readUInt16LE(offset + 30);
      const commentLength = directory.readUInt16LE(offset + 32);
      const next = offset + 46 + nameLength + extraLength + commentLength;
      if (next > directory.length) return null;
      names.push(directory.subarray(offset + 46, offset + 46 + nameLength).toString('utf8'));
      offset = next;
    }
    return names.length === entryCount ? names : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function normalizedNames(names) {
  return names.map((name) => name.replace(/\\/g, '/').replace(/^\.\/+/, '').toLowerCase());
}

export function isCarryArchive(file, name = path.basename(file)) {
  if (/carry[_\s-]*me[_\s-]*only|carry[_\s-]*along/i.test(name)) return true;
  const entries = zipEntryNames(file);
  if (!entries) return false;
  const names = normalizedNames(entries);
  return names.some((entry) =>
    /(^|\/)install_package_manifest\.json$/.test(entry)
    || /(^|\/)runtime\//.test(entry)
    || /(^|\/)updates\/[^/]+\.zip$/.test(entry));
}

export function isUpdateArchive(file, name = path.basename(file)) {
  if (isCarryArchive(file, name)) return false;
  const entries = zipEntryNames(file);
  if (!entries) return false;
  const names = normalizedNames(entries);
  const has = (suffix) => names.some((entry) => entry === suffix || entry.endsWith(`/${suffix}`));
  return has('version.txt')
    && has('package.json')
    && has('scripts/updater.mjs')
    && has('backend/central-server.mjs')
    && has('src/main.tsx');
}
