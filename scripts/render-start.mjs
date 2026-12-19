import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const stageRoot = path.join(root, '.render-update');

function findAppDir(dir) {
  if (!fs.existsSync(dir)) return null;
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
const cwd = appDir || root;
if (!appDir) console.warn('No extracted update package found; starting the repository source instead.');

const result = spawnSync(process.execPath, [path.join('backend', 'central-server.mjs')], {
  cwd,
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
