import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(process.argv[2] || '');
const runtime = `${process.platform}-${process.arch}`;
const node = path.join(root, 'runtime', runtime, process.platform === 'darwin' || process.platform === 'linux' ? 'bin' : '', 'node');
const supervisor = path.join(root, 'scripts', 'supervise.mjs');
if (!fs.existsSync(node) || !fs.existsSync(supervisor)) throw new Error('The installed Pharmacy Manager runtime or server supervisor is missing.');

const xml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const desktop = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

if (process.platform === 'darwin') {
  const agentDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
  const plist = path.join(agentDir, 'com.nayotec.pharmacymanager.plist');
  fs.mkdirSync(agentDir, { recursive: true });
  const entries = [node, supervisor].map((arg) => `    <string>${xml(arg)}</string>`).join('\n');
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>com.nayotec.pharmacymanager</string>\n  <key>ProgramArguments</key><array>\n${entries}\n  </array>\n  <key>WorkingDirectory</key><string>${xml(root)}</string>\n  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>\n  <key>StandardOutPath</key><string>${xml(path.join(root, 'pharmacy-manager-server.log'))}</string>\n  <key>StandardErrorPath</key><string>${xml(path.join(root, 'pharmacy-manager-server.log'))}</string>\n</dict></plist>\n`;
  fs.writeFileSync(plist, content, { mode: 0o600 });
  const result = spawnSync('launchctl', ['bootstrap', `gui/${process.getuid()}`, plist], { stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error(`Could not register the Pharmacy Manager login service: ${result.error?.message || `launchctl exited with ${result.status}`}`);
  console.log(`Created the macOS login service: ${plist}`);
} else if (process.platform === 'linux') {
  const autostartDir = path.join(os.homedir(), '.config', 'autostart');
  const desktopFile = path.join(autostartDir, 'pharmacy-manager-server.desktop');
  fs.mkdirSync(autostartDir, { recursive: true });
  fs.writeFileSync(desktopFile, [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Pharmacy Manager Server',
    'Comment=Start the local Pharmacy Manager server at login',
    `Exec="${desktop(node)}" "${desktop(supervisor)}"`,
    `Path=${desktop(root)}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n'), { mode: 0o600 });
  console.log(`Created the Linux login startup entry: ${desktopFile}`);
} else {
  throw new Error(`Automatic startup is not supported on ${process.platform}.`);
}
