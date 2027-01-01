import fs from 'node:fs';
import path from 'node:path';

export function removeSecurityMonitoringData(dataDir) {
  const root = path.resolve(dataDir);
  const monitoringDir = path.join(root, 'security');
  if (path.dirname(monitoringDir) !== root) throw new Error('Invalid application data directory.');
  if (!fs.existsSync(monitoringDir)) return false;
  fs.rmSync(monitoringDir, { recursive: true, force: true });
  return true;
}
