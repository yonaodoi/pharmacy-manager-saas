/*
 * Started by the in-app updater: waits for the old server process to exit and its port
 * to be free, then starts the (new) server in the background, the same way the desktop
 * shortcut does.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const oldPid = Number(process.argv[2] || 0);
const port = Number(process.env.PHARMACY_PORT || 4174);
const host = process.env.PHARMACY_HOST || '0.0.0.0';
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const portFree = () => new Promise((resolve) => { const s = net.createServer(); s.once('error', () => resolve(false)); s.once('listening', () => s.close(() => resolve(true))); s.listen(port, host); });

for (let i = 0; i < 100 && alive(oldPid); i++) await new Promise((r) => setTimeout(r, 200));
for (let i = 0; i < 100 && !(await portFree()); i++) await new Promise((r) => setTimeout(r, 200));
const out = fs.openSync(path.join(root, 'pharmacy-manager-server.log'), 'a');
const sup = path.join(root, 'scripts', 'supervise.mjs');
const server = path.join(root, 'backend', 'central-server.mjs');
const child = spawn(process.execPath, [fs.existsSync(sup) ? sup : server], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', fs.existsSync(sup) ? 'ignore' : out, fs.existsSync(sup) ? 'ignore' : out], env: process.env });
child.unref();
console.log(`[${new Date().toISOString()}] Pharmacy Manager restarted by the updater (pid ${child.pid}).`);
process.exit(0);
