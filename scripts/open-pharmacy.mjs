import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeBin = path.dirname(process.execPath);
process.env.PATH = `${runtimeBin}${path.delimiter}${process.env.PATH || ''}`;
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !Object.prototype.hasOwnProperty.call(process.env, match[1])) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const port = Number(process.env.PHARMACY_PORT || 4174);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PHARMACY_PORT must be a valid TCP port.');
const url = `http://127.0.0.1:${port}/`;
const starter = path.join(root, 'scripts', 'start-server.mjs');
const child = spawn(process.execPath, [starter], {
  cwd: root,
  detached: true,
  stdio: 'ignore',
  env: { ...process.env, PHARMACY_DATA_DIR: process.env.PHARMACY_DATA_DIR || path.join(root, 'data') },
});
child.on('error', (error) => { throw new Error(`Could not start Pharmacy Manager: ${error.message}`); });
child.unref();

let ready = false;
for (let attempt = 0; attempt < 120; attempt++) {
  try {
    const response = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(1000), cache: 'no-store' });
    const health = await response.json();
    if (response.ok && health.ok === true && health.storage === 'central-local-json') {
      ready = true;
      break;
    }
  } catch { /* Wait for the local server to start. */ }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (!ready) throw new Error(`The server did not become ready after 60 seconds. Check ${path.join(root, 'pharmacy-manager-server.log')}.`);

const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
try {
  execFileSync(opener, [url], { stdio: 'ignore' });
} catch (error) {
  throw new Error(`The server is ready at ${url}, but the default browser could not be opened: ${error.message}`);
}
