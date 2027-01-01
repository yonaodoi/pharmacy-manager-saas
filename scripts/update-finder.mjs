/*
 * Finds new Pharmacy Manager updates by itself, so nobody has to copy the zip into the
 * updates folder:
 *  1. On this computer: Downloads, Desktop and Documents of every Windows user (also OneDrive
 *     and the WhatsApp download folder). Any "Pharmacy_Manager_update_<version>.zip" that is
 *     newer than the running version is copied into the updates folder.
 *  2. Online (optional): Settings → Updates → "Online update link". The link points to a small
 *     JSON file  {"version": "2026.11.01-R11", "url": "https://…/update.zip", "notes": "…"}
 *     or straight to an update .zip. A newer version is downloaded into the updates folder.
 * The app then shows "Update ready". Installing is still a click (Settings → Updates).
 * The folders are watched, so a zip is found within seconds of its download finishing
 * (browsers save to a temporary name and rename it when done). A full check also runs a few
 * seconds after start, every 2 minutes, and the online link every 30 minutes; "Check now" checks at once.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isUpdateArchive } from './update-archive.mjs';

/* "2026.11.01-R11.2.1 (notes)" -> [20261101, 11, 2, 1]; "…_R11.zip" -> [0, 11]. */
export function versionKey(text) {
  const t = String(text || '');
  const date = /(20\d\d)[.\-_](\d\d)[.\-_](\d\d)/.exec(t);
  const r = /R(\d+(?:\.\d+)*)/i.exec(t.replace(/^.*?(20\d\d[.\-_]\d\d[.\-_]\d\d)/, '$1'));
  if (!date && !r) return null;
  return [date ? Number(date[1] + date[2] + date[3]) : 0, ...(r ? r[1].split('.').map(Number) : [])];
}
/* A later release number is newer; a new R001 series may restart on a later release date. */
export function isNewer(candidate, current) {
  const a = versionKey(candidate); const b = versionKey(current);
  if (!a || !b) return false;
  if (a[0] > b[0] && a[1] === 1 && b[1] > 1) return true;
  if (a.length > 1 || b.length > 1) {
    const components = Math.max(a.length, b.length) - 1;
    for (let i = 1; i <= components; i += 1) {
      const av = a[i] || 0; const bv = b[i] || 0;
      if (av !== bv) return av > bv;
    }
    return a[0] > b[0] && a[0] > 0 && b[0] > 0;
  }
  return a[0] > b[0];
}
const UPDATE_NAME = /pharmacy[\s_-]*manager[\s_-]*update.*\.zip$/i;

export function createUpdateFinder({ updatesDir, currentVersion, getSettings, log = console.log, onFound = () => {} }) {
  let last = { at: null, found: [], error: null, searched: [], online: null };
  let running = false;

  function searchDirs() {
    if (process.env.PHARMACY_UPDATE_SEARCH_DIRS) return process.env.PHARMACY_UPDATE_SEARCH_DIRS.split(path.delimiter).filter(Boolean);
    const homes = new Set([os.homedir()]);
    if (process.platform === 'win32') {
      // The server may run as the start-at-boot task (SYSTEM): look in every user's folders.
      const users = path.join(process.env.SystemDrive || 'C:', '\\', 'Users');
      try { for (const u of fs.readdirSync(users)) if (!/^(Public|Default|Default User|All Users|desktop\.ini)$/i.test(u)) homes.add(path.join(users, u)); } catch { /* ignore */ }
    }
    const dirs = [];
    for (const h of homes) for (const sub of ['Downloads', 'Desktop', 'Documents', path.join('OneDrive', 'Desktop'), path.join('OneDrive', 'Downloads'), path.join('OneDrive', 'Documents'), path.join('Documents', 'WhatsApp Downloads'), path.join('Downloads', 'WhatsApp')]) {
      const d = path.join(h, sub); if (fs.existsSync(d)) dirs.push(d);
    }
    return dirs;
  }
  const isZip = (file) => { try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd); return b.readUInt32LE(0) === 0x04034b50; } catch { return false; } };
  const zipComplete = (file, size) => { try { const n = Math.min(size, 65557); const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n); fs.closeSync(fd); for (let i = n - 22; i >= 0; i--) if (b.readUInt32LE(i) === 0x06054b50) return true; return false; } catch { return false; } };
  const have = () => new Set((fs.existsSync(updatesDir) ? fs.readdirSync(updatesDir) : [])
    .filter((f) => /\.zip$/i.test(f) && isUpdateArchive(path.join(updatesDir, f), f))
    .map((f) => f.toLowerCase()));

  function scanLocal(auto = false) {
    const found = []; const searched = searchDirs(); const already = have(); const current = currentVersion();
    for (const dir of searched) {
      let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (!UPDATE_NAME.test(name) || !isNewer(name, current) || already.has(name.toLowerCase())) continue;
        const src = path.join(dir, name);
        try {
          const st = fs.statSync(src);
          if (!st.isFile() || st.size < 1024 || st.size > 600 * 1024 * 1024) continue;
          // Still being written (download finishing, copy in progress): look again shortly.
          // A complete zip ends with its directory record, so it is taken at once.
          if (auto && Date.now() - st.mtimeMs < 4000 && !zipComplete(src, st.size)) { soon(); continue; }
          if (!isZip(src) || !isUpdateArchive(src, name)) continue;
          const tmp = path.join(updatesDir, `${name}.part`);
          fs.copyFileSync(src, tmp); fs.renameSync(tmp, path.join(updatesDir, name));
          already.add(name.toLowerCase());
          found.push({ name, from: src });
          log(`[update] Found ${name} in ${dir}`);
        } catch (e) { log(`[update] Could not copy ${src}: ${e.message}`); }
      }
    }
    return { found, searched };
  }

  async function scanOnline() {
    const link = String(getSettings().update_url || '').trim();
    if (!link) return null;
    if (!/^https?:\/\//i.test(link)) return { error: 'The online update link must start with https://' };
    const get = async (u, ms) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); try { return await fetch(u, { signal: c.signal, redirect: 'follow' }); } finally { clearTimeout(t); } };
    try {
      let version = null; let zipUrl = null; let notes = null;
      if (/\.zip(\?|$)/i.test(link)) { zipUrl = link; version = decodeURIComponent(link.split('?')[0].split('/').pop()); }
      else {
        const r = await get(link, 15000);
        if (!r.ok) return { error: `Online check failed (${r.status}).` };
        const j = await r.json();
        version = String(j.version || ''); zipUrl = j.url ? new URL(String(j.url), link).href : null; notes = j.notes ? String(j.notes).slice(0, 500) : null;
      }
      const current = currentVersion();
      if (!version || !zipUrl) return { error: 'The online update link does not give a version and a download.' };
      if (!isNewer(version, current)) return { latest: version, upToDate: true };
      const name = `Pharmacy_Manager_update_${version.replace(/\.zip$/i, '').replace(/[^\w.-]+/g, '_')}.zip`;
      if (have().has(name.toLowerCase())) return { latest: version, name, already: true, notes };
      const r = await get(zipUrl, 10 * 60 * 1000);
      if (!r.ok) return { error: `Download failed (${r.status}).` };
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 600 * 1024 * 1024 || buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) return { error: 'The downloaded file is not an update .zip.' };
      const tmp = path.join(updatesDir, `${name}.part`);
      fs.writeFileSync(tmp, buf);
      if (!isUpdateArchive(tmp, name)) { fs.rmSync(tmp, { force: true }); return { error: 'The downloaded file is not a valid Pharmacy Manager update archive.' }; }
      fs.renameSync(tmp, path.join(updatesDir, name));
      log(`[update] Downloaded ${name}`);
      return { latest: version, name, downloaded: true, notes };
    } catch (e) { return { error: e.name === 'AbortError' ? 'Online check timed out.' : `Online check failed: ${e.message}` }; }
  }

  let soonTimer = null;
  function soon(ms = 5000) { if (soonTimer) return; soonTimer = setTimeout(() => { soonTimer = null; void scan({ local: true }); }, ms); soonTimer.unref?.(); }
  let lastOnline = 0;
  async function scan({ local = false } = {}) {
    if (running) { soon(); return last; }
    running = true;
    try {
      fs.mkdirSync(updatesDir, { recursive: true });
      const localRes = scanLocal(local);
      // The online link is checked at most every 30 minutes (and on "Check now").
      const doOnline = !local;
      const online = doOnline ? await scanOnline() : last.online;
      if (doOnline) lastOnline = Date.now();
      const found = [...localRes.found, ...(doOnline && online?.downloaded ? [{ name: online.name, from: 'online' }] : [])];
      last = { at: new Date().toISOString(), found: found.length ? found : last.found.filter((f) => fs.existsSync(path.join(updatesDir, f.name))), error: online?.error || null, searched: localRes.searched, online };
      for (const f of found) { try { onFound(f.name); } catch { /* ignore */ } }
    } catch (e) { last = { ...last, at: new Date().toISOString(), error: e.message }; }
    finally { running = false; }
    return last;
  }
  /* Watches the download folders: a finished download (renamed from .crdownload / .part /
   * .tmp to .zip) triggers a check within seconds. */
  const watchers = [];
  function watch() {
    for (const w of watchers.splice(0)) { try { w.close(); } catch { /* ignore */ } }
    for (const dir of searchDirs()) {
      try {
        const w = fs.watch(dir, { persistent: false }, (_e, name) => { if (!name || UPDATE_NAME.test(String(name)) || /\.(crdownload|part|tmp|download)$/i.test(String(name))) soon(UPDATE_NAME.test(String(name)) ? 1500 : 5000); });
        w.on('error', () => { try { w.close(); } catch { /* ignore */ } });
        watchers.push(w);
      } catch { /* folder cannot be watched: the 2-minute check covers it */ }
    }
  }
  function start() {
    if (process.env.PHARMACY_UPDATE_SCAN === '0') return;
    setTimeout(() => { void scan(); watch(); }, Number(process.env.PHARMACY_UPDATE_SCAN_DELAY_MS || 5000)).unref();
    setInterval(() => void scan({ local: true }), 2 * 60 * 1000).unref();
    setInterval(() => void scan(), 30 * 60 * 1000).unref();
    // New user folders (e.g. OneDrive set up later): re-attach the watchers now and then.
    setInterval(watch, 30 * 60 * 1000).unref();
  }
  return { scan, start, status: () => ({ ...last, running }), isNewer };
}
