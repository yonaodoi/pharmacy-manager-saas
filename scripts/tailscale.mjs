/*
 * Tailscale VPN helper for Pharmacy Manager.
 *
 * Reads connection status, peer addresses, and Serve configuration, and can run a
 * peer reachability check. Sign-in, account selection, and configuration changes
 * belong to the official Tailscale client in the interactive user's session.
 *
 * Everything goes through the official `tailscale` command-line tool that ships with
 * the Tailscale app. Nothing is sent anywhere by Pharmacy Manager itself.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';

const DOWNLOAD = {
  win32: 'https://tailscale.com/download/windows',
  darwin: 'https://tailscale.com/download/mac',
  linux: 'https://tailscale.com/download/linux',
};
const isIPv4 = (ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || ''));
export const isTailscaleIP = (ip) => /^100\.(?:6[4-9]|[7-9]\d|1(?:[01]\d|2[0-7]))\./.test(String(ip || ''));

function expandWindowsEnvironment(value, env) {
  const values = new Map(Object.entries(env).map(([key, item]) => [key.toLowerCase(), String(item)]));
  return String(value || '').replace(/%([^%]+)%/g, (match, key) => values.get(key.toLowerCase()) || match);
}

function serviceExecutable(output, env) {
  const line = String(output || '').match(/^\s*BINARY_PATH_NAME\s*:\s*(.*?)\s*$/im)?.[1]?.trim();
  if (!line) return null;
  const quoted = line.match(/^"([^"]+\.exe)"(?:\s|$)/i);
  const unquoted = line.match(/^(.+?\.exe)(?:\s|$)/i);
  const executable = expandWindowsEnvironment((quoted || unquoted)?.[1], env);
  return path.win32.isAbsolute(executable) ? executable : null;
}

export function tailscaleCandidates({ platform = process.platform, env = process.env, serviceImagePath = null } = {}) {
  const join = platform === 'win32' ? path.win32.join : path.join;
  const list = [];
  const add = (candidate) => { if (candidate && !list.includes(candidate)) list.push(candidate); };
  add(env.PHARMACY_TAILSCALE_CMD);
  if (platform === 'win32') {
    const installRoots = [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)'];
    for (const root of installRoots) {
      if (!root) continue;
      for (const folder of ['Tailscale', 'Tailscale IPN']) add(join(root, folder, 'tailscale.exe'));
    }
    if (env.LOCALAPPDATA) {
      for (const folder of ['Tailscale', 'Tailscale IPN']) {
        add(join(env.LOCALAPPDATA, folder, 'tailscale.exe'));
        add(join(env.LOCALAPPDATA, 'Programs', folder, 'tailscale.exe'));
      }
    }
    if (env.APPDATA) {
      for (const folder of ['Tailscale', 'Tailscale IPN']) add(join(env.APPDATA, folder, 'tailscale.exe'));
    }
    if (serviceImagePath) {
      const serviceDir = path.win32.dirname(serviceImagePath);
      add(path.win32.join(serviceDir, 'tailscale.exe'));
      add(path.win32.join(serviceDir, '..', 'tailscale.exe'));
    }
    for (const entry of String(env.PATH || env.Path || '').split(';')) {
      const directory = expandWindowsEnvironment(entry.trim().replace(/^"(.*)"$/, '$1'), env);
      if (path.win32.isAbsolute(directory)) add(path.win32.join(directory, 'tailscale.exe'));
    }
    add('tailscale.exe');
  } else if (platform === 'darwin') {
    for (const candidate of ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', 'tailscale']) add(candidate);
  } else {
    for (const candidate of ['tailscale', '/usr/bin/tailscale', '/usr/sbin/tailscale', '/usr/local/bin/tailscale']) add(candidate);
  }
  return list;
}

export function createTailscale({ execFileImpl = execFile, platform = process.platform, env = process.env } = {}) {
  let command = null; // resolved path of the tailscale CLI

  function runFile(file, args, timeout) {
    return new Promise((resolve) => {
      execFileImpl(file, args, { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, errorCode: err?.code, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    });
  }

  async function windowsServiceInfo() {
    if (platform !== 'win32') return { installed: false, imagePath: null, permissionDenied: false, checked: false, knownAbsent: false };
    const systemRoot = env.SystemRoot || env.windir || 'C:\\Windows';
    const candidates = [path.win32.join(systemRoot, 'System32', 'sc.exe'), 'sc.exe'];
    let permissionDenied = false;
    for (const candidate of [...new Set(candidates)]) {
      const result = await runFile(candidate, ['qc', 'Tailscale'], 2500);
      if (result.errorCode === 'EACCES' || result.code === 5 || /access is denied|permission denied/i.test(`${result.stderr}\n${result.stdout}`)) { permissionDenied = true; continue; }
      if (result.errorCode === 'ENOENT' || result.errorCode === 'UNKNOWN') continue;
      const output = `${result.stdout}\n${result.stderr}`;
      const installed = result.ok && /SERVICE_NAME\s*:\s*Tailscale\b/i.test(output);
      if (installed) return { installed: true, imagePath: serviceExecutable(output, env), permissionDenied, checked: true, knownAbsent: false };
      if (result.code === 1060 || /OpenService FAILED 1060|service does not exist/i.test(output)) {
        return { installed: false, imagePath: null, permissionDenied, checked: true, knownAbsent: true };
      }
      if (result.errorCode !== undefined) break;
    }
    return { installed: false, imagePath: null, permissionDenied, checked: false, knownAbsent: false };
  }

  function missingMessage(result) {
    if (result.permissionDenied) return 'Windows denied Pharmacy Manager permission to run the Tailscale command-line tool. Open Tailscale from its app icon; if the issue continues, ask support to check the Tailscale installation permissions.';
    return result.serviceInstalled
      ? 'The Tailscale service is installed, but its command-line tool could not be found.'
      : 'Tailscale is not installed on this computer.';
  }

  function exec(args, timeout = 8000) {
    const list = [...new Set([command, ...tailscaleCandidates({ platform, env })].filter(Boolean))];
    return new Promise((resolve) => {
      let permissionDenied = false;
      let candidatesChecked = 0;
      const tryList = (candidates, i, onMissing) => {
        if (i >= candidates.length) { onMissing(); return; }
        const candidate = candidates[i];
        candidatesChecked += 1;
        runFile(candidate, args, timeout).then((result) => {
          if (result.errorCode === 'EACCES') { permissionDenied = true; tryList(candidates, i + 1, onMissing); return; }
          if (result.errorCode === 'ENOENT' || result.errorCode === 'UNKNOWN') { tryList(candidates, i + 1, onMissing); return; }
          command = candidate;
          const configured = candidate === env.PHARMACY_TAILSCALE_CMD;
          const fromPath = platform === 'win32' && tailscaleCandidates({ platform, env }).filter((entry) => entry.includes('tailscale.exe')).some((entry) => entry.toLowerCase() === candidate.toLowerCase() && String(env.PATH || env.Path || '').toLowerCase().includes(path.win32.dirname(candidate).toLowerCase()));
          resolve({ ...result, timedOut: result.errorCode === 'ETIMEDOUT', candidatesChecked, executableSource: configured ? 'configured path' : fromPath ? 'PATH or standard install directory' : 'known install path', serviceCheck: 'not-needed' });
        });
      };
      tryList(list, 0, async () => {
        command = null;
        const service = await windowsServiceInfo();
        permissionDenied = permissionDenied || service.permissionDenied;
        const serviceCheck = service.installed ? 'found' : service.knownAbsent ? 'absent' : service.permissionDenied ? 'permission-denied' : service.checked ? 'inconclusive' : platform === 'win32' ? 'unavailable' : 'not-applicable';
        if (!service.installed) { resolve({ missing: true, serviceInstalled: false, permissionDenied, serviceCheck, candidatesChecked }); return; }
        const serviceCandidates = tailscaleCandidates({ platform, env, serviceImagePath: service.imagePath }).filter((candidate) => !list.includes(candidate));
        if (!serviceCandidates.length) { resolve({ missing: true, serviceInstalled: true, permissionDenied, serviceCheck, candidatesChecked }); return; }
        tryList(serviceCandidates, 0, () => resolve({ missing: true, serviceInstalled: true, permissionDenied, serviceCheck, candidatesChecked }));
      });
    });
  }

  async function status() {
    const base = { platform, downloadUrl: DOWNLOAD[platform] || 'https://tailscale.com/download', checkedAt: new Date().toISOString() };
    const r = await exec(['status', '--json']);
    const diagnostics = { processArchitecture: process.arch, candidatesChecked: r.candidatesChecked || 0, executableSource: r.executableSource || null, serviceCheck: r.serviceCheck || 'not-checked' };
    const withDiagnostics = (result) => ({ ...base, ...result, diagnostics });
    if (r.missing) return r.permissionDenied
      ? withDiagnostics({ installed: true, state: 'AccessDenied', message: missingMessage(r) })
      : r.serviceInstalled
        ? withDiagnostics({ installed: true, state: 'CliUnavailable', message: missingMessage(r) })
        : platform !== 'win32' || r.serviceCheck === 'absent'
          ? withDiagnostics({ installed: false, state: 'NotInstalled', message: missingMessage(r) })
          : withDiagnostics({ installed: false, state: 'DetectionFailed', message: 'Pharmacy Manager could not verify Tailscale through its command-line search or Windows service check. No Tailscale account or connection was changed. Do not reinstall based only on this message; open Tailscale and refresh, or ask support to check the diagnostic details.' });
    if (r.errorCode === 'EACCES' || r.code === 5 || /access is denied|permission denied/i.test(`${r.stderr}\n${r.stdout}`)) {
      return withDiagnostics({ installed: true, state: 'AccessDenied', message: missingMessage({ permissionDenied: true }) });
    }
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { /* not JSON: service not running */ }
    if (!j) {
      const msg = (r.stderr || r.stdout || '').trim();
      return withDiagnostics({ installed: true, state: 'NotRunning', message: msg || 'The Tailscale command-line tool was found, but the service did not return status. Open the Tailscale app on this computer and refresh.' });
    }
    const users = j.User || {};
    const self = j.Self || {};
    const me = users[self.UserID] || {};
    const ips = (self.TailscaleIPs || j.TailscaleIPs || []).filter(isIPv4);
    const peers = Object.values(j.Peer || {}).map((p) => ({
      name: p.HostName || (p.DNSName || '').split('.')[0] || 'device',
      dnsName: (p.DNSName || '').replace(/\.$/, ''),
      os: p.OS || '',
      ips: (p.TailscaleIPs || []).filter(isIPv4),
      online: !!p.Online,
      lastSeen: p.LastSeen && !String(p.LastSeen).startsWith('0001') ? p.LastSeen : null,
      user: users[p.UserID]?.LoginName || null,
    })).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    const state = j.BackendState || 'Unknown';
    return {
      ...base,
      diagnostics,
      installed: true,
      state, // NeedsLogin | NeedsMachineAuth | Starting | Running | Stopped | NoState
      version: j.Version || null,
      tailnet: j.CurrentTailnet?.Name || null,
      magicDNSSuffix: j.MagicDNSSuffix || j.CurrentTailnet?.MagicDNSSuffix || null,
      user: me.LoginName || null,
      displayName: me.DisplayName || null,
      self: { name: self.HostName || null, dnsName: (self.DNSName || '').replace(/\.$/, '') || null, ips, online: self.Online !== false },
      peers,
      health: Array.isArray(j.Health) ? j.Health.slice(0, 5) : [],
    };
  }

  /* Tailscale IPv4 addresses of this computer, for the "Connect other devices" list. */
  async function selfIPs() {
    const r = await exec(['ip', '-4'], 4000);
    if (!r.ok) return [];
    return r.stdout.split(/\r?\n/).map((x) => x.trim()).filter(isTailscaleIP);
  }

  async function pingPeer(ip) {
    const r = await exec(['ping', '--timeout=5s', ip], 7000);
    if (r.missing) throw new Error(missingMessage(r));
    const output = (r.stdout || r.stderr).trim();
    return {
      reachable: r.ok,
      message: r.ok
        ? `Tailscale can reach ${ip}.${output ? ` ${output.split(/\r?\n/).filter(Boolean).slice(-1)[0]}` : ''}`
        : cleanError(output) || `Tailscale could not reach ${ip}.`,
    };
  }

  /*
   * Secure (https) address through Tailscale Serve: https://<computer>.<tailnet>.ts.net
   * forwards to this server. Previously cached HTTPS app shells may reopen the POS offline,
   * but live data through this proxy still requires this computer and server to be running.
   * The address works only for devices signed in to the same Tailscale.
   */
  async function serveStatus(port, dnsName) {
    const r = await exec(['serve', 'status', '--json'], 6000);
    if (r.missing) return { supported: false, active: false };
    let j = null; try { j = JSON.parse(r.stdout || '{}'); } catch { /* older Tailscale */ }
    let host = null;
    for (const [hp, cfg] of Object.entries(j?.Web || {})) {
      for (const h of Object.values(cfg?.Handlers || {})) if (String(h?.Proxy || '').match(new RegExp(`:${port}/?$`))) host = hp.replace(/:443$/, '');
    }
    if (!dnsName && !host) { const st = await status().catch(() => null); dnsName = st?.self?.dnsName || null; }
    return { supported: true, active: !!host, url: host ? `https://${host}/` : null, expectedUrl: dnsName ? `https://${dnsName}/` : null };
  }
  return { status, selfIPs, pingPeer, serveStatus };
}

function cleanError(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  if (/access is denied|permission denied|requires root|use 'sudo/i.test(t)) return 'Tailscale refused this diagnostic request because Pharmacy Manager is not allowed to control it. Use the official Tailscale client to manage the account.';
  if (/failed to connect to local tailscale|is tailscaled running|tailscaled.*not running/i.test(t)) return 'The Tailscale service is not running. Open the official Tailscale client on this computer, then try again.';
  return t.split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 400);
}
