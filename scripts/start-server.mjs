import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverFile = path.join(root, 'backend', 'central-server.mjs');
const supervisor = path.join(root, 'scripts', 'supervise.mjs');
const logFile = path.join(root, 'pharmacy-manager-server.log');
const port = Number(process.env.PHARMACY_PORT || process.env.PORT || 4174);
const healthUrl = `http://127.0.0.1:${port}/api/health`;
const startupLog = (message) => { try { appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`); } catch { /* The launcher still reports the log path if writing fails. */ } };
if (!existsSync(serverFile) || !existsSync(path.join(root, 'dist', 'index.html'))) {
  startupLog('Cannot start Pharmacy Manager: server source or production build is missing.');
  process.exit(1);
}
try {
  const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1000), cache: 'no-store' });
  if (response.ok) {
    const health = await response.json();
    if (health?.ok === true && health?.storage === 'central-local-json') process.exit(0);
  }
} catch { /* Start the local server below. */ }
const logFd = openSync(logFile, 'a');
// The supervisor starts the server and starts it again if it stops after an unexpected error.
const child = spawn(process.execPath, [existsSync(supervisor) ? supervisor : serverFile], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', logFd, logFd] });
child.on('error', (error) => startupLog(`Could not launch the Pharmacy Manager server: ${error.message}`));
child.unref();
process.exitCode = 0;
