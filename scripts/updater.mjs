/*
 * In-app updater for Pharmacy Manager.
 *
 * Workflow (Settings → Updates, administrators only):
 *   1. Put an update .zip in the "updates" folder of the installation (or upload it from the app).
 *   2. "Check" unpacks it to updates/staging and shows the new version and notes.
 *   3. "Install" backs up the database and current program, then - still in the staging copy,
 *      without touching the running system - type-checks, runs the business self-test and builds.
 *      Only if every step passes are the new program files copied in and the server restarted.
 *   4. "Roll back" restores the program files saved before the last update.
 * The data folder (database, change log, sessions, backups) and .env are never replaced.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { copyProgramFiles, restoreProgramFromSnapshot } from './update-files.mjs';
import { isUpdateArchive } from './update-archive.mjs';
import { isNewer, versionKey } from './update-finder.mjs';

const STORAGE_LIMIT_BYTES = 2_000_000_000;
const STORAGE_CLEANUP_THRESHOLD_BYTES = STORAGE_LIMIT_BYTES * 0.8;
const RUNTIME_TARGETS = ['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64'];

export function startInstallerRefresh({ root, log = console.log, spawnProcess = spawn, executable = process.execPath, platform = process.platform, arch = process.arch }) {
  if (platform !== 'win32' || arch !== 'x64') {
    log('The carry-along offline installer refresh is supported on Windows x64 only.');
    return false;
  }
  const builder = path.join(root, 'scripts', 'make-installer.mjs');
  const refreshLog = path.join(root, 'CARRY_ME_INSTALLER_REFRESH.log');
  let logFd;
  try {
    if (!fs.existsSync(builder)) throw new Error('Installer builder is missing.');
    logFd = fs.openSync(refreshLog, 'w');
    const child = spawnProcess(executable, [builder], {
      cwd: root,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, PHARMACY_SELFTEST: '1' },
    });
    child.once('error', (error) => {
      const message = `Could not start the installer refresh: ${error.message}\n`;
      try { fs.appendFileSync(refreshLog, message); } catch (logError) { log(`Could not record installer refresh failure: ${logError.message}`); }
    });
    child.unref();
    log(`Refreshing updates${path.sep}CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip in the background. Progress is logged to ${refreshLog}.`);
    return true;
  } catch (error) {
    log(`Update succeeded, but the installer refresh could not start: ${error.message}`);
    return false;
  } finally {
    if (logFd !== undefined) fs.closeSync(logFd);
  }
}

function validRollbackSnapshots(rollbackDir) {
  if (!fs.existsSync(rollbackDir)) return [];
  return fs.readdirSync(rollbackDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}_.+$/.test(entry.name))
    .map((entry) => entry.name)
    .filter((entry) =>
      fs.existsSync(path.join(rollbackDir, entry, 'package.json')) &&
      fs.existsSync(path.join(rollbackDir, entry, 'dist', 'index.html')))
    .sort()
    .reverse();
}

function directoryBytes(directory) {
  if (!fs.existsSync(directory)) return 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) bytes += directoryBytes(entryPath);
    else if (entry.isFile()) bytes += fs.statSync(entryPath).size;
  }
  return bytes;
}

export function regulateStorage(root, rollbackDir, {
  platform = process.platform,
  arch = process.arch,
  cleanupThresholdBytes = STORAGE_CLEANUP_THRESHOLD_BYTES,
} = {}) {
  const beforeBytes = directoryBytes(root);
  if (beforeBytes < cleanupThresholdBytes) {
    return { triggered: false, beforeBytes, afterBytes: beforeBytes, removedTargets: 0, freedBytes: 0 };
  }

  const activeTarget = `${platform}-${arch}`;
  if (!RUNTIME_TARGETS.includes(activeTarget)) {
    return { triggered: true, beforeBytes, afterBytes: beforeBytes, removedTargets: 0, freedBytes: 0 };
  }

  const programRoots = [root];
  const newestSnapshot = validRollbackSnapshots(rollbackDir)[0];
  if (newestSnapshot) programRoots.push(path.join(rollbackDir, newestSnapshot));

  let removedTargets = 0;
  let freedBytes = 0;
  for (const programRoot of programRoots) {
    const runtimeRoot = path.join(programRoot, 'runtime');
    for (const target of RUNTIME_TARGETS) {
      if (target === activeTarget) continue;
      const targetPath = path.join(runtimeRoot, target);
      let stat;
      try { stat = fs.lstatSync(targetPath); } catch { continue; }
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      freedBytes += directoryBytes(targetPath);
      fs.rmSync(targetPath, { recursive: true, force: true });
      removedTargets += 1;
    }
  }

  const afterBytes = directoryBytes(root);
  return { triggered: true, beforeBytes, afterBytes, removedTargets, freedBytes };
}

export function pruneRollbackSnapshots(rollbackDir) {
  if (!fs.existsSync(rollbackDir)) return 0;
  const rollbackDirectories = fs.readdirSync(rollbackDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}_.+$/.test(entry.name))
    .map((entry) => entry.name);
  const newestSnapshot = validRollbackSnapshots(rollbackDir)[0];
  const staleDirectories = rollbackDirectories.filter((entry) => entry !== newestSnapshot);
  for (const entry of staleDirectories) fs.rmSync(path.join(rollbackDir, entry), { recursive: true, force: true });
  return staleDirectories.length;
}

export function removePreviousInstalledUpdates(installedDir, currentFileName) {
  const currentName = path.basename(currentFileName).toLowerCase();
  let removed = 0;
  for (const entry of fs.readdirSync(installedDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.zip$/i.test(entry.name) || entry.name.toLowerCase() === currentName) continue;
    fs.rmSync(path.join(installedDir, entry.name), { force: true });
    removed += 1;
  }
  return removed;
}

export function createUpdater({ root, onBeforeRestart, log = console.log, pruneOnStartup = true }) {
  const UPDATES = path.join(root, 'updates');
  const STAGING = path.join(UPDATES, 'staging');
  const ROLLBACKS = path.join(root, 'update-backups');
  fs.mkdirSync(UPDATES, { recursive: true });
  const readme = path.join(UPDATES, 'PUT_UPDATE_ZIP_FILES_HERE.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, 'Copy Pharmacy Manager update .zip files into this folder,\r\nthen open the app: Settings > Updates > Check > Install update.\r\nZIP files are already compressed and are kept unchanged when added here.\r\n');

  let job = { state: 'idle', step: '', steps: [], log: [], error: null, file: null, from: null, to: null, startedAt: null, finishedAt: null };
  const inspected = new Map(); // file name -> info

  const say = (line) => { const l = `[${new Date().toLocaleTimeString('en-GB')}] ${line}`; job.log.push(l); if (job.log.length > 400) job.log.splice(0, job.log.length - 400); log(`[update] ${line}`); };
  const setStep = (name, status) => { const s = job.steps.find((x) => x.name === name); if (s) s.status = status; else job.steps.push({ name, status }); if (status === 'running') job.step = name; };

  function runStorageRegulator(context) {
    const result = regulateStorage(root, ROLLBACKS);
    if (!result.triggered) return;
    if (result.removedTargets > 0) {
      say(`${context}: storage cleanup removed ${result.removedTargets} unused platform runtime director${result.removedTargets === 1 ? 'y' : 'ies'} and freed ${(result.freedBytes / 1024 ** 2).toFixed(1)} MiB. The active runtime, pharmacy data, and newest valid rollback were preserved.`);
    }
    if (result.afterBytes >= STORAGE_LIMIT_BYTES) {
      say(`${context}: the app folder remains above 2 GB after safe cleanup (${(result.afterBytes / 1_000_000_000).toFixed(2)} GB). Pharmacy data was preserved and software updates remain enabled.`);
    } else {
      say(`${context}: app-folder usage is now ${(result.afterBytes / 1_000_000_000).toFixed(2)} GB, below the 2 GB target.`);
    }
  }

  if (pruneOnStartup) {
    try {
      const removed = pruneRollbackSnapshots(ROLLBACKS);
      if (removed > 0) say(`Startup cleanup retained the newest valid rollback snapshot and pruned ${removed} older or invalid rollback director${removed === 1 ? 'y' : 'ies'}.`);
    } catch (e) {
      say(`Could not prune older rollback snapshots on startup: ${e.message}`);
    }
    try { runStorageRegulator('Startup'); }
    catch (e) { say(`Startup storage cleanup could not finish; updates and pharmacy data remain available: ${e.message}`); }
  }

  function versionOf(dir) {
    try {
      const v = fs.readFileSync(path.join(dir, 'VERSION.txt'), 'utf8').split(/\r?\n/)[0].trim();
      if (v) return v;
    } catch { /* fall back */ }
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || 'unknown'; } catch { return 'unknown'; }
  }
  const currentVersion = () => versionOf(root);

  function list() {
    const files = fs.existsSync(UPDATES)
      ? fs.readdirSync(UPDATES).filter((f) => f.toLowerCase().endsWith('.zip') && isUpdateArchive(path.join(UPDATES, f), f))
      : [];
    const cur = currentVersion();
    // newer: false when the file is this version or older (already installed), so "Update ready" ignores it.
    return files.map((name) => { const st = fs.statSync(path.join(UPDATES, name)); const info = inspected.get(name) || null; const v = info?.version || name; const known = versionKey(v) && versionKey(cur); return { name, size: st.size, modified: st.mtime.toISOString(), inspected: info, newer: known ? isNewer(v, cur) : null }; }).sort((a, b) => b.modified.localeCompare(a.modified));
  }
  function rollbacks() {
    if (!fs.existsSync(ROLLBACKS)) return [];
    return fs.readdirSync(ROLLBACKS).filter((d) => !d.startsWith('.') && fs.existsSync(path.join(ROLLBACKS, d, 'package.json')) && fs.existsSync(path.join(ROLLBACKS, d, 'dist', 'index.html'))).sort().reverse().map((d) => ({ id: d, version: versionOf(path.join(ROLLBACKS, d)), created: fs.statSync(path.join(ROLLBACKS, d)).mtime.toISOString() }));
  }
  // Any ordinary file name ending in .zip is accepted (e.g. "Pharmacy Manager update (1).zip"
  // from a WhatsApp or browser download); only path and control characters are refused.
  const safeName = (name) => { const n = path.basename(String(name || '').replace(/\\/g, '/')); if (!/\.zip$/i.test(n) || /carry[_\s-]*me[_\s-]*only|carry[_\s-]*along/i.test(n) || n.length > 160 || /[\u0000-\u001f<>:"/\\|?*]/.test(n) || /^\.+$/.test(n.replace(/\.zip$/i, ''))) throw new Error('Choose a Pharmacy Manager update .zip file, not a carry-along installer.'); return n; };
  // Uploaded names are tidied rather than refused.
  const uploadName = (name) => { let n = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').trim(); if (!/\.zip$/i.test(n)) n += '.zip'; if (n.length > 160) n = n.slice(0, 156).replace(/\.+$/, '') + '.zip'; if (/^[._\s]*\.zip$/i.test(n)) n = `pharmacy-update-${Date.now()}.zip`; return n; };

  function saveUpload(req, name) {
    const file = safeName(uploadName(name));
    const target = path.join(UPDATES, file);
    const tmp = `${target}.${crypto.randomUUID()}.part`;
    return new Promise((resolve, reject) => {
      let size = 0; const out = fs.createWriteStream(tmp);
      req.on('data', (c) => { size += c.length; if (size > 600 * 1024 * 1024) { req.destroy(); out.destroy(); fs.rmSync(tmp, { force: true }); reject(new Error('Update file is too large (over 600 MB).')); } });
      req.pipe(out);
      out.on('finish', () => {
        const head = Buffer.alloc(4); const fd = fs.openSync(tmp, 'r'); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
        if (head.readUInt32LE(0) !== 0x04034b50 || !isUpdateArchive(tmp, file)) { fs.rmSync(tmp, { force: true }); reject(new Error('That file is not a valid Pharmacy Manager update archive. Carry-along installers are not update files.')); return; }
        fs.renameSync(tmp, target); inspected.delete(file); resolve({ name: file, size });
      });
      out.on('error', (e) => { fs.rmSync(tmp, { force: true }); reject(e); });
    });
  }
  function removeFile(name) { const file = safeName(name); fs.rmSync(path.join(UPDATES, file), { force: true }); inspected.delete(file); return true; }

  function unzip(zip, dest) {
    removeTree(dest); fs.mkdirSync(dest, { recursive: true });
    const attempts = process.platform === 'win32'
      ? [['tar', ['-xf', zip, '-C', dest]], ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`]]]
      : [['unzip', ['-q', '-o', zip, '-d', dest]], ['bsdtar', ['-xf', zip, '-C', dest]]];
    for (const [cmd, args] of attempts) {
      const r = spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      if (r.status === 0) return;
    }
    throw new Error('The update file could not be unpacked. Check that it is a complete, valid .zip file.');
  }
  function findAppRoot(dir, depth = 0) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'scripts', 'central-server.mjs'))) return dir;
    if (depth > 2) return null;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && d.name !== 'node_modules' && d.name !== '__MACOSX') { const f = findAppRoot(path.join(dir, d.name), depth + 1); if (f) return f; }
    return null;
  }

  function inspect(name) {
    if (job.state === 'running') throw new Error('An update is already being installed.');
    const file = safeName(name);
    const zip = path.join(UPDATES, file);
    if (!fs.existsSync(zip)) throw new Error('Update file not found in the updates folder.');
    if (!isUpdateArchive(zip, file)) throw new Error('This is not a valid Pharmacy Manager update archive. Carry-along installers cannot be installed as updates.');
    const dest = path.join(STAGING, file.replace(/\.zip$/i, ''));
    unzip(zip, dest);
    const appRoot = findAppRoot(dest);
    if (!appRoot) { removeTree(dest); throw new Error('This zip is not a Pharmacy Manager update (package.json and scripts/central-server.mjs were not found).'); }
    let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')); } catch { /* checked below */ }
    if (!pkg.scripts || !fs.existsSync(path.join(appRoot, 'src', 'main.tsx'))) throw new Error('This zip does not contain a complete Pharmacy Manager program.');
    const notesFile = ['VERSION.txt', 'docs/CHANGELOG_AND_VERIFICATION.md'].map((f) => path.join(appRoot, f)).find((f) => fs.existsSync(f));
    const notes = notesFile ? fs.readFileSync(notesFile, 'utf8').split(/\r?\n/).slice(0, 14).join('\n') : '';
    const lockSame = fileHash(path.join(appRoot, 'package-lock.json')) === fileHash(path.join(root, 'package-lock.json'));
    const includesNodeModules = fs.existsSync(path.join(appRoot, 'node_modules', 'vite'));
    const info = { name: file, version: versionOf(appRoot), current: currentVersion(), notes, dependenciesChanged: !lockSame || !includesNodeModules, includesNodeModules, stagingDir: appRoot, checkedAt: new Date().toISOString() };
    if (info.dependenciesChanged && !info.includesNodeModules) info.warning = 'This install needs application libraries for the first update. The computer needs internet access during installation (npm ci).';
    inspected.set(file, info);
    return info;
  }

  function fileHash(f) { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; } }

  function run(label, cmd, args, cwd, extraEnv = {}) {
    return new Promise((resolve, reject) => {
      say(`${label}…`);
      const child = spawn(cmd, args, { cwd, env: { ...process.env, ...extraEnv, FORCE_COLOR: '0' }, windowsHide: true, shell: process.platform === 'win32' && /\.cmd$/i.test(cmd) });
      const onData = (d) => String(d).split(/\r?\n/).filter((l) => l.trim()).forEach((l) => say(`  ${l.slice(0, 300)}`));
      child.stdout.on('data', onData); child.stderr.on('data', onData);
      child.on('error', (e) => reject(new Error(`${label} could not start: ${e.message}`)));
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${label} failed (exit code ${code}). See the log for details.`))));
    });
  }
  // Staging copies link to the real node_modules; unlink those links first so a recursive
  // delete can never follow them into the installed libraries.
  function removeTree(dir) {
    if (!fs.existsSync(dir)) return;
    const walk = (d, depth) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        let st; try { st = fs.lstatSync(p); } catch { continue; }
        if (st.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } }
        else if (st.isDirectory() && depth < 3 && e.name !== 'node_modules') walk(p, depth + 1);
      }
    };
    walk(dir, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  async function install(name) {
    if (job.state === 'running') throw new Error('An update is already being installed.');
    const file = safeName(name);
    const info = inspected.get(file) && fs.existsSync(inspected.get(file).stagingDir) ? inspected.get(file) : inspect(file);
    job = { state: 'running', step: '', steps: ['Back up database', 'Prepare libraries', 'Type check', 'Business self-test', 'Build', 'Back up current program', 'Install new files', 'Restart'].map((n) => ({ name: n, status: 'pending' })), log: [], error: null, file, from: currentVersion(), to: info.version, startedAt: new Date().toISOString(), finishedAt: null };
    const stage = info.stagingDir;
    (async () => {
      try {
        try { runStorageRegulator('Before update'); }
        catch (e) { say(`Storage cleanup before update could not finish; continuing the update: ${e.message}`); }

        setStep('Back up database', 'running');
        const dbCopy = onBeforeRestart.safetyCopy('pre-update');
        say(`Database copied to ${dbCopy}`); setStep('Back up database', 'done');

        setStep('Prepare libraries', 'running');
        const stagedModules = path.join(stage, 'node_modules');
        let ownModules = false;
        if (!info.dependenciesChanged) {
          removeTree(stagedModules);
          fs.symlinkSync(path.join(root, 'node_modules'), stagedModules, process.platform === 'win32' ? 'junction' : 'dir');
          say('Libraries unchanged - reusing the installed ones.');
        } else if (info.includesNodeModules) {
          ownModules = true; say('Using the libraries included in the update file.');
        } else {
          ownModules = true;
          await run('Downloading libraries (npm ci, needs internet)', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], stage);
        }
        setStep('Prepare libraries', 'done');

        setStep('Type check', 'running');
        await run('Type-checking the new version', process.execPath, [path.join(stage, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', 'tsconfig.app.json'], stage);
        setStep('Type check', 'done');

        setStep('Business self-test', 'running');
        await run('Running the business self-test on a temporary database', process.execPath, [path.join(stage, 'scripts', 'selftest.mjs')], stage);
        setStep('Business self-test', 'done');

        setStep('Build', 'running');
        const custom = process.env.PHARMACY_UPDATE_BUILD_CMD ? JSON.parse(process.env.PHARMACY_UPDATE_BUILD_CMD) : null;
        if (custom) await run('Building the new version', custom[0], custom.slice(1).map((a) => a.replace('{dir}', stage)), stage);
        else await run('Building the new version', process.execPath, [path.join(stage, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], stage);
        if (!fs.existsSync(path.join(stage, 'dist', 'index.html'))) throw new Error('The build did not produce dist/index.html.');
        setStep('Build', 'done');

        setStep('Back up current program', 'running');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const rb = path.join(ROLLBACKS, `${stamp}_${job.from.replace(/[^\w.-]+/g, '_').slice(0, 40)}`);
        fs.mkdirSync(rb, { recursive: true });
        copyProgramFiles(root, rb, { withDist: true });
        say(`Current program saved to ${rb}`);
        setStep('Back up current program', 'done');

        setStep('Install new files', 'running');
        const oldModules = path.join(rb, 'node_modules.previous');
        const rootModules = path.join(root, 'node_modules');
        let modulesMoved = false;
        let modulesInstalled = false;
        try {
          copyProgramFiles(stage, root, { withDist: false });
          fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
          fs.cpSync(path.join(stage, 'dist'), path.join(root, 'dist'), { recursive: true });
          if (ownModules) {
            if (fs.existsSync(rootModules)) {
              fs.renameSync(rootModules, oldModules);
              modulesMoved = true;
            }
            fs.renameSync(stagedModules, rootModules);
            modulesInstalled = true;
          }
        } catch (installError) {
          say('Application deployment failed; restoring the previous files.');
          try {
            if (modulesMoved) {
              removeTree(rootModules);
              fs.renameSync(oldModules, rootModules);
            } else if (modulesInstalled) {
              removeTree(rootModules);
            }
            restoreProgramFromSnapshot(rb, stage, root);
            say('Previous application files were restored. Pharmacy data was not changed.');
          } catch (restoreError) {
            throw new Error(`Deployment failed: ${installError.message}; automatic restore failed: ${restoreError.message}. Previous application files are saved in ${rb}.`);
          }
          throw installError;
        }
        say(`Installed version ${job.to}.`);
        setStep('Install new files', 'done');
        try {
          const removed = pruneRollbackSnapshots(ROLLBACKS);
          say(`Update succeeded; retained the newest valid rollback snapshot and pruned ${removed} older or invalid rollback director${removed === 1 ? 'y' : 'ies'}.`);
        } catch (e) {
          say(`Update succeeded, but could not prune older or invalid rollback directories: ${e.message}`);
        }
        try { removeTree(STAGING); } catch (e) { say(`Installed successfully; could not clear staging files (${e.message}).`); }
        inspected.clear();
        try {
          const done = path.join(UPDATES, 'installed');
          fs.mkdirSync(done, { recursive: true });
          fs.renameSync(path.join(UPDATES, file), path.join(done, file));
          const removed = removePreviousInstalledUpdates(done, file);
          say(`Update file moved to updates${path.sep}installed; removed ${removed} older update archive${removed === 1 ? '' : 's'}.`);
        } catch (e) {
          say(`Update installed, but could not archive it or remove older update archives: ${e.message}`);
        }
        try { runStorageRegulator('After update'); }
        catch (e) { say(`Post-update storage cleanup could not finish; the successful update remains installed: ${e.message}`); }
        startInstallerRefresh({ root, log: say });
        setStep('Restart', 'running');
        say('Restarting the pharmacy server. Screens reconnect automatically in a few seconds.');
        job.state = 'restarting';
        setTimeout(() => restart(), 800);
      } catch (e) {
        job.state = 'failed'; job.error = e.message; job.finishedAt = new Date().toISOString();
        const s = job.steps.find((x) => x.status === 'running'); if (s) s.status = 'failed';
        say(`UPDATE STOPPED: ${e.message}`);
        say(e.message.includes('automatic restore failed')
          ? 'Automatic recovery was incomplete. The previous application snapshot is preserved at the path above; do not restart until it is restored.'
          : 'The previous application files were preserved and pharmacy data was not changed.');
      }
    })();
    return { started: true, from: job.from, to: job.to };
  }

  function rollback(id) {
    if (job.state === 'running') throw new Error('An update is being installed. Wait for it to finish.');
    const list = rollbacks();
    const target = id ? list.find((r) => r.id === id) : list[0];
    if (!target) throw new Error('No previous version is saved.');
    const dir = path.join(ROLLBACKS, target.id);
    if (!fs.existsSync(path.join(dir, 'dist', 'index.html'))) throw new Error('That saved version is incomplete and cannot be restored.');
    onBeforeRestart.safetyCopy('pre-rollback');
    const from = currentVersion();
    const safety = path.join(ROLLBACKS, `.rollback-safety-${Date.now()}-${crypto.randomUUID()}`);
    const rootModules = path.join(root, 'node_modules');
    const savedModules = path.join(safety, 'node_modules.previous');
    const targetModules = path.join(dir, 'node_modules.previous');
    let rollbackModulesInstalled = false;
    fs.mkdirSync(safety, { recursive: true });
    copyProgramFiles(root, safety, { withDist: true });
    try {
      restoreProgramFromSnapshot(dir, root, root);
      if (fs.existsSync(targetModules)) {
        if (fs.existsSync(rootModules)) fs.renameSync(rootModules, savedModules);
        fs.renameSync(targetModules, rootModules);
        rollbackModulesInstalled = true;
      }
    } catch (rollbackError) {
      try {
        if (fs.existsSync(savedModules)) {
          removeTree(rootModules);
          fs.renameSync(savedModules, rootModules);
        } else if (rollbackModulesInstalled) removeTree(rootModules);
        restoreProgramFromSnapshot(safety, dir, root);
        fs.rmSync(safety, { recursive: true, force: true });
      } catch (recoveryError) {
        throw new Error(`Rollback failed: ${rollbackError.message}; restoring the current version also failed: ${recoveryError.message}. Current-version files are saved in ${safety}.`);
      }
      throw rollbackError;
    }
    try { fs.rmSync(safety, { recursive: true, force: true }); } catch (e) { say(`Rollback completed; could not clear its temporary safety copy (${e.message}).`); }
    job = { state: 'restarting', step: 'Restart', steps: [{ name: 'Restore previous program', status: 'done' }, { name: 'Restart', status: 'running' }], log: [], error: null, file: null, from, to: target.version, startedAt: new Date().toISOString(), finishedAt: null };
    say(`Rolled back from ${from} to ${target.version}. Restarting…`);
    try { runStorageRegulator('After rollback'); }
    catch (e) { say(`Post-rollback storage cleanup could not finish; the restored version remains available: ${e.message}`); }
    startInstallerRefresh({ root, log: say });
    setTimeout(() => restart(), 800);
    return { from, to: target.version };
  }

  function restart() {
    try { onBeforeRestart.flush(); } catch (e) { log(`Flush before restart failed: ${e.message}`); }
    const helper = path.join(root, 'scripts', 'restart-server.mjs');
    const logFile = path.join(root, 'pharmacy-manager-server.log');
    const out = fs.openSync(logFile, 'a');
    const child = spawn(process.execPath, [helper, String(process.pid)], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: process.env });
    child.unref();
    setTimeout(() => process.exit(0), 300);
  }

  return {
    status: () => ({ ...job, current: currentVersion(), updatesFolder: UPDATES }),
    list, rollbacks, saveUpload, removeFile, inspect, install, rollback, currentVersion,
  };
}
