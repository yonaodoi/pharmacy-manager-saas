import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function credentialFile() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Pharmacy Manager', 'glovo-partner-pos.json');
}

function protect(action, value) {
  if (process.platform !== 'win32') throw new Error('Glovo Partner credentials require Windows DPAPI on the pharmacy host.');
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$line=[Console]::In.ReadLine()',
    '$bytes=[Convert]::FromBase64String($line)',
    action === 'protect'
      ? '$result=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)'
      : '$result=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const encoded = action === 'protect' ? Buffer.from(value, 'utf8').toString('base64') : value;
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    input: `${encoded}\n`, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0 || !result.stdout.trim()) {
    throw new Error(`Windows DPAPI ${action} failed${result.stderr ? `: ${result.stderr.trim().slice(0, 300)}` : '.'}`);
  }
  return action === 'protect' ? result.stdout.trim() : Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
}

function readConfig() {
  const saved = JSON.parse(fs.readFileSync(credentialFile(), 'utf8'));
  if (saved.version !== 1 || !['stage', 'production'].includes(saved.environment) || !saved.storeId || !saved.tokenDpapi) {
    throw new Error('The saved Glovo Partner configuration is invalid. Configure it again.');
  }
  return {
    environment: saved.environment,
    storeId: saved.storeId,
    publicBaseUrl: saved.publicBaseUrl,
    token: protect('unprotect', saved.tokenDpapi),
  };
}

export function configureGlovoPartner({ environment, storeId, token, publicBaseUrl }) {
  if (process.platform !== 'win32') throw new Error('Configure Glovo on the Windows pharmacy host computer.');
  if (!['stage', 'production'].includes(environment)) throw new Error('Choose Glovo stage or production.');
  const id = String(storeId || '').trim();
  const sharedToken = String(token || '').trim();
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(id)) throw new Error('Enter the Glovo store address external ID supplied by Glovo.');
  if (!sharedToken || sharedToken.length > 4096) throw new Error('Enter the shared webhook token supplied by Glovo.');
  let base;
  try { base = new URL(String(publicBaseUrl || '').trim()); } catch { throw new Error('Enter the public HTTPS base URL for this pharmacy.'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
    throw new Error('The public base URL must be an HTTPS origin only, for example https://orders.example.com.');
  }
  const record = JSON.stringify({
    version: 1,
    environment,
    storeId: id,
    publicBaseUrl: base.origin,
    tokenDpapi: protect('protect', sharedToken),
  });
  const file = credentialFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, record, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { configured: true, environment, storeId: id, publicBaseUrl: base.origin, credentialStore: 'windows-dpapi-current-user' };
}

export function glovoPartnerConfig() {
  if (!fs.existsSync(credentialFile())) return null;
  return readConfig();
}

export function glovoPartnerStatus() {
  if (process.platform !== 'win32') return { configured: false, credentialStore: 'unsupported', reason: 'Glovo Partner credentials are available only on the configured Windows pharmacy host.' };
  try {
    const config = readConfig();
    return {
      configured: true,
      environment: config.environment,
      storeId: config.storeId,
      publicBaseUrl: config.publicBaseUrl,
      dispatchedUrl: `${config.publicBaseUrl}/glovo/orders/dispatched`,
      pickedUpUrl: `${config.publicBaseUrl}/glovo/orders/picked_up`,
      cancelledUrl: `${config.publicBaseUrl}/glovo/orders/cancelled`,
      credentialStore: 'windows-dpapi-current-user',
      publicReachabilityVerified: false,
    };
  } catch (error) {
    return { configured: false, credentialStore: 'windows-dpapi-current-user', reason: String(error.message || error) };
  }
}

export function clearGlovoPartner() {
  const file = credentialFile();
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return { configured: false };
}
