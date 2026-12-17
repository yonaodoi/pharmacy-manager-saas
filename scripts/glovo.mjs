import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function credentialFile() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Pharmacy Manager', 'glovo-business.json');
}

function dpapi(action, input) {
  if (process.platform !== 'win32') throw new Error('Glovo credential storage requires Windows DPAPI on the pharmacy host.');
  const protectScript = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$line=[Console]::In.ReadLine()',
    '$bytes=[Convert]::FromBase64String($line)',
    '$result=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const unprotectScript = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$line=[Console]::In.ReadLine()',
    '$protected=[Convert]::FromBase64String($line)',
    '$result=[Security.Cryptography.ProtectedData]::Unprotect($protected,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const encoded = Buffer.from(String(input), action === 'protect' ? 'utf8' : 'base64').toString('base64');
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', action === 'protect' ? protectScript : unprotectScript], {
    input: `${encoded}\n`,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0 || !result.stdout.trim()) {
    throw new Error(`Windows DPAPI ${action} failed${result.stderr ? `: ${result.stderr.trim().slice(0, 300)}` : '.'}`);
  }
  return action === 'protect' ? result.stdout.trim() : Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
}

export function configureGlovoCredentials({ apiKey, apiSecret, environment }) {
  if (process.platform !== 'win32') throw new Error('Configure Glovo on the Windows pharmacy host computer.');
  const key = String(apiKey || '').trim();
  const secret = String(apiSecret || '');
  if (!['sandbox', 'production'].includes(environment)) throw new Error('Choose Glovo sandbox or production.');
  if (!key || key.length > 512 || !secret.trim() || secret.length > 2048) throw new Error('Enter the Glovo API key and secret supplied for this environment.');
  const record = JSON.stringify({
    version: 1,
    environment,
    apiKeyDpapi: dpapi('protect', key),
    apiSecretDpapi: dpapi('protect', secret),
  });
  const file = credentialFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, record, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { configured: true, environment, credentialStore: 'windows-dpapi-current-user' };
}

export function clearGlovoCredentials() {
  const file = credentialFile();
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return { configured: false };
}

export function glovoCredentialStatus() {
  if (process.platform !== 'win32') {
    return { configured: false, environment: null, credentialStore: 'unsupported', reason: 'Glovo credentials are available only on the configured Windows pharmacy host.' };
  }
  try {
    const saved = JSON.parse(fs.readFileSync(credentialFile(), 'utf8'));
    if (saved.version !== 1 || !['sandbox', 'production'].includes(saved.environment) || !saved.apiKeyDpapi || !saved.apiSecretDpapi) {
      throw new Error('The saved Glovo configuration is invalid. Configure the credentials again.');
    }
    dpapi('unprotect', saved.apiKeyDpapi);
    dpapi('unprotect', saved.apiSecretDpapi);
    return { configured: true, environment: saved.environment, credentialStore: 'windows-dpapi-current-user' };
  } catch (error) {
    return { configured: false, environment: null, credentialStore: 'windows-dpapi-current-user', reason: String(error.message || error) };
  }
}
