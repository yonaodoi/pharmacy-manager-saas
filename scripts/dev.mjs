import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PHARMACY_PORT || process.env.PORT || 4174);
const healthUrl = `http://127.0.0.1:${port}/api/health`;
let serverProcess = null;
let viteProcess = null;
let stopping = false;

async function getHealth() {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(700) });
    if (!response.ok) return false;
    const body = await response.json();
    return body?.ok === true && body?.storage === 'central-local-json';
  } catch { return false; }
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  if (viteProcess && !viteProcess.killed) viteProcess.kill();
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
  await delay(100);
  process.exit(code);
}

process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

if (!(await getHealth())) {
  serverProcess = spawn(process.execPath, [path.join(root, 'backend', 'central-server.mjs')], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    windowsHide: true,
  });
  serverProcess.on('error', (error) => {
    console.error(`Could not start the pharmacy central server: ${error.message}`);
    void stop(1);
  });
  serverProcess.on('exit', (code) => {
    if (!stopping && code !== 0 && code !== null) {
      console.error(`Pharmacy central server exited with code ${code}.`);
      void stop(code || 1);
    }
  });
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await getHealth()) { ready = true; break; }
    if (serverProcess.exitCode !== null) break;
    await delay(250);
  }
  if (!ready) {
    console.error(`Pharmacy central server did not become ready at ${healthUrl}. Check whether the port is already in use.`);
    await stop(1);
  }
} else {
  console.log(`Using the already-running Pharmacy Manager API at ${healthUrl}`);
}

viteProcess = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), ...process.argv.slice(2)], {
  cwd: root,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});
viteProcess.on('error', (error) => {
  console.error(`Could not start Vite: ${error.message}`);
  void stop(1);
});
viteProcess.on('exit', (code) => void stop(code || 0));
