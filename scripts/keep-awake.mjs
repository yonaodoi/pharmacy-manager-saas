/*
 * Keeps the main computer serving other devices when it locks itself or the screen turns off.
 *
 * Locking never stops the server; what stops it is Windows going to sleep on its own
 * afterwards. While the server runs, a small hidden PowerShell helper holds two Windows
 * "power requests" (PowerSetRequest: SystemRequired + ExecutionRequired) and refreshes
 * SetThreadExecutionState. Windows then does not fall asleep on its own, also on newer
 * laptops with "Modern Standby", but the screen still turns off and locks normally, and the
 * Sleep / power button still work: pressing Sleep really puts the computer to sleep. While it
 * sleeps, tills keep selling offline and send their sales when it wakes.
 *
 * restoreSleep() undoes the R9 setup that switched the Sleep button off.
 */
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TASK_NAME = 'Pharmacy Manager Server';

const HELPER = (parent) => [
  '$sig = @"',
  '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);',
  '[DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr PowerCreateRequest(ref REASON r);',
  '[DllImport("kernel32.dll")] public static extern bool PowerSetRequest(IntPtr h, int t);',
  '[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct REASON { public uint Version; public uint Flags; [MarshalAs(UnmanagedType.LPWStr)] public string Text; }',
  '"@',
  '$k = Add-Type -MemberDefinition $sig -Name PmAwake -Namespace PharmacyManager -PassThru',
  '$r = New-Object PharmacyManager.PmAwake+REASON; $r.Version = 0; $r.Flags = 1; $r.Text = "Pharmacy Manager is serving tills"',
  'try { $h = $k::PowerCreateRequest([ref]$r); [void]$k::PowerSetRequest($h, 1); [void]$k::PowerSetRequest($h, 3) } catch {}',
  'while ($true) {',
  '  [void]$k::SetThreadExecutionState([uint32]"0x80000001")',
  `  if (-not (Get-Process -Id ${parent} -ErrorAction SilentlyContinue)) { break }`,
  '  Start-Sleep -Seconds 30',
  '}',
].join('\n');

export function createKeepAwake() {
  let child = null;
  let state = { active: false, platform: process.platform, reason: null, since: null, modernStandby: null };
  const disabled = process.env.PHARMACY_KEEP_AWAKE === '0';

  function start() {
    if (disabled) { state = { ...state, active: false, reason: 'Turned off (PHARMACY_KEEP_AWAKE=0).' }; return; }
    if (process.platform !== 'win32') { state = { ...state, active: false, reason: 'Only needed on Windows.' }; return; }
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', HELPER(process.pid)], { stdio: 'ignore', windowsHide: true });
      child.on('error', (e) => { state = { ...state, active: false, reason: `Helper did not start: ${e.message}` }; child = null; });
      child.on('exit', () => { if (child) state = { ...state, active: false, reason: 'Helper stopped.' }; child = null; });
      child.unref();
      state = { ...state, active: true, reason: null, since: new Date().toISOString() };
    } catch (e) { state = { ...state, active: false, reason: e.message }; }
    process.once('exit', () => { try { child?.kill(); } catch { /* ignore */ } });
    // Newer laptops ("Modern Standby", S0 Low Power Idle) behave differently when the screen is off.
    execFile('powercfg.exe', ['/a'], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return;
      const text = String(out); const avail = text.split(/not available/i)[0];
      state = { ...state, modernStandby: /S0 Low Power Idle/i.test(avail) };
    });
  }

  let cached = null; let cachedAt = 0;
  function autoStartStatus(fresh = false) {
    if (!fresh && cached && Date.now() - cachedAt < 60000) return Promise.resolve(cached);
    return new Promise((resolve0) => {
      const resolve = (v) => { cached = v; cachedAt = Date.now(); resolve0(v); };
      if (process.platform !== 'win32') return resolve({ supported: false, installed: false });
      execFile('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/FO', 'LIST'], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
        if (err) return resolve({ supported: true, installed: false });
        const status = /Status:\s*(.+)/i.exec(String(stdout))?.[1]?.trim() || null;
        resolve({ supported: true, installed: true, status, task: TASK_NAME });
      });
    });
  }

  /* Runs a setup script with administrator rights. If the server already runs elevated (the
   * start-at-boot task runs as SYSTEM) it runs directly; otherwise Windows asks for permission
   * on the main computer's screen. */
  function runElevated(root, script) {
    if (process.platform !== 'win32') throw new Error('Only available on Windows.');
    const ps1 = path.join(root, 'scripts', script);
    return new Promise((resolve) => {
      execFile('net.exe', ['session'], { windowsHide: true, timeout: 5000 }, (err) => {
        const elevated = !err;
        const c = elevated
          ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Quiet'], { stdio: 'ignore', detached: true, windowsHide: true })
          : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${ps1.replace(/'/g, "''")}"'`], { stdio: 'ignore', detached: true, windowsHide: true });
        c.unref(); cached = null;
        resolve({ elevated });
      });
    });
  }
  const runSetup = (root) => runElevated(root, 'setup-auto-start.ps1');
  const restoreSleep = (root) => runElevated(root, 'restore-sleep.ps1');

  /* At start: if R9 switched the Sleep button off and the server may change it (it runs as the
   * start-at-boot task), switch it back on without asking. */
  function autoRestoreSleep(root, dataDir) {
    if (process.platform !== 'win32') return;
    for (const f of [path.join(dataDir, 'auto-start-setup.json'), path.join(root, 'data', 'auto-start-setup.json')]) {
      let j = null; try { j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { continue; }
      if (!j?.buttons) return;
      if (j.sleepPrompted) return; // asked once already; the app shows a "Restore Sleep button" button
      try { fs.writeFileSync(f, JSON.stringify({ ...j, sleepPrompted: new Date().toISOString() })); } catch { /* ignore */ }
      // Elevated (start-at-boot task): runs silently. Otherwise Windows asks once for permission.
      void runElevated(root, 'restore-sleep.ps1').then((r) => console.log(r.elevated ? 'Restoring the Sleep button.' : 'Asked Windows for permission to restore the Sleep button.')).catch(() => undefined);
      return;
    }
  }

  return { start, status: () => ({ ...state }), autoStartStatus, runSetup, restoreSleep, autoRestoreSleep };
}
