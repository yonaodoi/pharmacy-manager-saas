/*
 * Keeps the Pharmacy Manager server running: starts it and, if it ever stops because of an
 * unexpected error or is killed, starts it again after a few seconds. A normal stop (code 0,
 * also an update restart) or code 1 (e.g. port already in use) ends the supervisor.
 * Started by the desktop shortcut (start-server.mjs) and by the updater (restart-server.mjs).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeBin = path.dirname(process.execPath);
process.env.PATH = `${runtimeBin}${path.delimiter}${process.env.PATH || ''}`;
const serverFile = path.join(root, 'backend', 'central-server.mjs');
const logFile = path.join(root, 'pharmacy-manager-server.log');
const starts = [];
const log = (m) => { try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${m}\n`); } catch { /* ignore */ } };

function run() {
  const now = Date.now();
  while (starts.length && now - starts[0] > 60 * 60 * 1000) starts.shift();
  if (starts.length >= 20) { log('Server stopped 20 times within an hour; not restarting again. See the errors above.'); process.exit(1); }
  starts.push(now);
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [serverFile], { cwd: root, windowsHide: true, stdio: ['ignore', out, out], env: process.env });
  child.on('exit', (code, signal) => {
    try { fs.closeSync(out); } catch { /* ignore */ }
    if (code !== 0 && code !== 1) { log(`Server stopped unexpectedly (${signal || `code ${code}`}); starting it again in 3 seconds.`); setTimeout(run, 3000); return; }
    process.exit(0);
  });
}
run();
