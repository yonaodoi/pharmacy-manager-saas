import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const zipRelative = process.env.RENDER_UPDATE_ZIP || 'updates/Pharmacy_Manager_update_2026.12.19-R98.11.11.zip';
const zipPath = path.resolve(root, zipRelative);
const stageRoot = path.join(root, '.render-update');

if (!fs.existsSync(zipPath)) {
  console.error(`Update package not found: ${zipPath}`);
  process.exit(1);
}

fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(stageRoot, { recursive: true });

console.log(`Extracting ${zipRelative} into ${stageRoot}`);
try {
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', stageRoot], { stdio: 'inherit' });
} catch {
  execFileSync('tar', ['-xf', zipPath, '-C', stageRoot], { stdio: 'inherit' });
}

function findAppDir(dir) {
  const direct = path.join(dir, 'package.json');
  if (fs.existsSync(direct) && fs.existsSync(path.join(dir, 'backend', 'central-server.mjs'))) return dir;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const found = findAppDir(path.join(dir, entry.name));
    if (found) return found;
  }
  return null;
}

const appDir = findAppDir(stageRoot);
if (!appDir) {
  console.error('The update package does not contain a Pharmacy Manager app (package.json and backend/central-server.mjs).');
  process.exit(1);
}

console.log(`Installing dependencies inside ${appDir}`);
execSync('npm ci --no-audit --no-fund', { cwd: appDir, stdio: 'inherit', env: process.env });

console.log('Building the extracted app');
execSync('npm run build', { cwd: appDir, stdio: 'inherit', env: process.env });

console.log(`Update package build complete: ${path.relative(root, appDir)}`);
