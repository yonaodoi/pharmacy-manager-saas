import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NOTIFICATION_RECIPIENT = 'nayotecsolutions@gmail.com';
const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const WINDOWS_RENAME_RETRY_DELAYS_MS = [25, 50, 100, 200, 400, 800];
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`Could not read security state ${file}:`, error.message);
    return fallback;
  }
};

export async function replaceFileAtomically(file, contents, {
  platform = process.platform,
  rename = fs.promises.rename,
  retryDelaysMs = WINDOWS_RENAME_RETRY_DELAYS_MS,
} = {}) {
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(tmp, contents, { mode: 0o600, flag: 'wx' });
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(tmp, file);
        return;
      } catch (error) {
        const retryable = platform === 'win32'
          && ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)
          && attempt < retryDelaysMs.length;
        if (!retryable) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
      }
    }
  } catch (error) {
    try { await fs.promises.unlink(tmp); }
    catch (cleanupError) {
      if (cleanupError?.code !== 'ENOENT') {
        throw new AggregateError([error, cleanupError], 'Queue replacement failed and its temporary file could not be removed.');
      }
    }
    throw error;
  }
}

export function createSecurityMonitor({
  root,
  dataDir,
  appVersion,
  endpoint = process.env.NAYOTEC_SECURITY_API_URL || '',
  installationToken = process.env.NAYOTEC_INSTALLATION_TOKEN || '',
  heartbeatEnabled = process.env.NAYOTEC_HEARTBEAT_ENABLED === '1',
  notificationEnabled = true,
}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const securityDir = path.join(dataDir, 'security');
  fs.mkdirSync(securityDir, { recursive: true });
  const queueFile = path.join(securityDir, 'security-events.jsonl');
  const stateFile = path.join(securityDir, 'security-state.json');
  const baselineFile = path.join(securityDir, 'integrity-baseline.json');
  let flushTask = null;
  let heartbeatTask = null;
  let notificationsEnabled = notificationEnabled === true;
  const savedState = readJson(stateFile, {});
  const state = savedState && typeof savedState === 'object' && !Array.isArray(savedState) ? savedState : {};
  let unreadableQueueEvidence = false;
  const installationId = /^[a-f0-9-]{36}$/i.test(state.installationId || '') ? state.installationId : crypto.randomUUID();
  state.installationId = installationId;
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });

  const protectedPaths = [
    'backend/central-server.mjs',
    'backend/security-monitor.mjs',
    'scripts/updater.mjs',
    'scripts/update-files.mjs',
    'scripts/verify-installer.mjs',
    'src/lib/auth.tsx',
    'src/lib/local-db.ts',
    'src/components/MainAdmin.tsx',
    'VERSION.txt',
    'package.json',
  ].map((relative) => path.join(root, relative));

  function appendQueue(event) {
    const fd = fs.openSync(queueFile, 'a', 0o600);
    try { fs.writeSync(fd, JSON.stringify(event) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  }

  function readQueue() {
    unreadableQueueEvidence = false;
    if (!fs.existsSync(queueFile)) return [];
    const events = [];
    for (const line of fs.readFileSync(queueFile, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event?.eventId) events.push(event);
      } catch { unreadableQueueEvidence = true; }
    }
    return events;
  }

  async function writeQueue(events) {
    await replaceFileAtomically(queueFile, events.map((event) => JSON.stringify(event)).join('\n') + (events.length ? '\n' : ''));
  }

  function verifyChain(events) {
    if (unreadableQueueEvidence) return false;
    let previousHash = '0'.repeat(64);
    for (const event of events) {
      if (event.previousHash !== previousHash) return false;
      const payload = { ...event };
      for (const key of ['previousHash', 'recordHash', 'transmissionStatus', 'attemptCount', 'nextAttemptAt', 'transmittedAt', 'lastError']) delete payload[key];
      if (event.recordHash !== sha256(previousHash + JSON.stringify(payload))) return false;
      previousHash = event.recordHash;
    }
    return true;
  }

  function record({ classification = 'medium', eventType, description, component = null, userId = null, source = 'backend', severity = null }) {
    const events = readQueue();
    const previousHash = events.at(-1)?.recordHash || '0'.repeat(64);
    const detectedAt = new Date().toISOString();
    const event = {
      eventId: crypto.randomUUID(),
      installationId,
      detectedAt,
      classification,
      eventType,
      description,
      component,
      userId,
      source,
      severity: severity || ({ critical: 'critical', high: 'high', medium: 'medium', informational: 'informational' }[classification] || 'medium'),
      transmissionStatus: 'pending',
      attemptCount: 0,
      nextAttemptAt: detectedAt,
      transmittedAt: null,
    };
    event.previousHash = previousHash;
    const stable = { ...event };
    for (const key of ['previousHash', 'recordHash', 'transmissionStatus', 'attemptCount', 'nextAttemptAt', 'transmittedAt', 'lastError']) delete stable[key];
    event.recordHash = sha256(previousHash + JSON.stringify(stable));
    appendQueue(event);
    return event;
  }

  function ensureBaseline() {
    const hadBaseline = fs.existsSync(baselineFile);
    const existing = hadBaseline ? readJson(baselineFile, null) : null;
    if (existing?.formatVersion === 2 && existing.appVersion === String(appVersion)) return existing;
    const files = {};
    for (const file of protectedPaths) {
      if (fs.existsSync(file)) files[path.relative(root, file).split(path.sep).join('/')] = sha256(fs.readFileSync(file));
    }
    const generated = { formatVersion: 2, appVersion: String(appVersion), algorithm: 'sha256', createdAt: new Date().toISOString(), signed: false, files };
    fs.writeFileSync(baselineFile, JSON.stringify(generated, null, 2), { mode: 0o600 });
    if (hadBaseline) {
      record({
        classification: 'informational',
        eventType: 'integrity_baseline_refreshed',
        description: 'The local integrity baseline was refreshed for an application or baseline-format change.',
        source: 'integrity_monitor',
      });
    }
    return generated;
  }

  function scanIntegrity() {
    const baseline = ensureBaseline();
    const mismatches = [];
    for (const [relative, expected] of Object.entries(baseline?.files || {})) {
      const file = path.resolve(root, relative);
      const relativePath = path.relative(root, file);
      if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) continue;
      if (!fs.existsSync(file)) mismatches.push({ relative, issue: 'deleted' });
      else if (sha256(fs.readFileSync(file)) !== String(expected).toLowerCase()) mismatches.push({ relative, issue: 'modified' });
    }
    if (mismatches.length) {
      const signature = mismatches.map((item) => `${item.relative}:${item.issue}`).sort().join('|');
      if (state.lastIntegritySignature !== signature) {
        state.lastIntegritySignature = signature;
        fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
        record({
          classification: 'critical',
          eventType: 'protected_file_integrity_failure',
          description: 'Protected application file integrity verification found modified or deleted components.',
          component: signature.slice(0, 1000),
          source: 'integrity_monitor',
        });
      }
    } else if (state.lastIntegritySignature) {
      delete state.lastIntegritySignature;
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
    }
    const chainValid = verifyChain(readQueue());
    if (!chainValid && !state.queueChainInvalid) {
      state.queueChainInvalid = true;
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
      record({
        classification: 'critical',
        eventType: 'security_event_queue_integrity_failure',
        description: 'The local security event hash chain is invalid.',
        source: 'integrity_monitor',
      });
    } else if (chainValid && state.queueChainInvalid) {
      delete state.queueChainInvalid;
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
    }
    return mismatches;
  }

  async function transmitEvent(event) {
    const body = {
      kind: 'security_event',
      installationId: event.installationId,
      installationName: state.installationName || null,
      applicationVersion: appVersion,
      event,
      recipient: NOTIFICATION_RECIPIENT,
    };
    const response = await postNotification(body);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `Security notification service returned HTTP ${response.status}.`);
  }

  async function postNotification(body) {
    if (!endpoint) throw new Error('Security notification endpoint is not configured.');
    if (!installationToken) throw new Error('Security notification credential is not configured.');
    let target;
    try { target = new URL(endpoint); }
    catch { throw new Error('Security notification endpoint is not a valid URL.'); }
    if (target.protocol !== 'https:') throw new Error('Security notification endpoint must use HTTPS.');
    if (target.username || target.password) throw new Error('Security notification endpoint must not contain embedded credentials.');
    const headers = { 'Content-Type': 'application/json', 'User-Agent': `PharmacyManager/${appVersion}` };
    headers.Authorization = 'Bearer ' + installationToken;
    return fetch(target, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000) });
  }

  async function heartbeat() {
    if (!heartbeatEnabled) return { enabled: false, sent: false };
    if (heartbeatTask) return heartbeatTask;
    heartbeatTask = sendHeartbeat();
    try { return await heartbeatTask; }
    finally { heartbeatTask = null; }
  }

  async function sendHeartbeat() {
    const now = Date.now();
    const nextAttempt = Date.parse(state.nextHeartbeatAt || '');
    if (Number.isFinite(nextAttempt) && nextAttempt > now) return { enabled: true, sent: false };
    const lastHeartbeat = Date.parse(state.lastHeartbeatAt || '');
    if (!state.nextHeartbeatAt && Number.isFinite(lastHeartbeat) && now - lastHeartbeat < HEARTBEAT_INTERVAL_MS) return { enabled: true, sent: false };
    const sentAt = new Date().toISOString();
    try {
      const response = await postNotification({
        kind: 'heartbeat',
        installationId,
        installationName: state.installationName || null,
        applicationVersion: appVersion,
        sentAt,
        idempotencyKey: `${installationId}:${sentAt.slice(0, 10)}`,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `Security notification service returned HTTP ${response.status}.`);
      state.lastHeartbeatAt = sentAt;
      state.nextHeartbeatAt = new Date(now + HEARTBEAT_INTERVAL_MS).toISOString();
      delete state.heartbeatError;
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
      return { enabled: true, sent: true };
    } catch (error) {
      state.heartbeatError = String(error?.message || error).slice(0, 500);
      state.nextHeartbeatAt = new Date(now + 60 * 60 * 1000).toISOString();
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
      throw error;
    }
  }

  async function flush() {
    if (flushTask) return flushTask;
    flushTask = flushQueue();
    try { return await flushTask; }
    finally { flushTask = null; }
  }

  async function flushQueue() {
    const events = readQueue();
    if (!notificationsEnabled) return { transmitted: 0, pending: events.filter((event) => event.transmissionStatus !== 'transmitted').length, disabled: true };
    if (!verifyChain(events)) return { transmitted: 0, pending: events.length, integrityFailure: true };
    let transmitted = 0;
    for (const event of events) {
      if (event.transmissionStatus === 'transmitted') continue;
      if (Date.parse(event.nextAttemptAt || event.detectedAt) > Date.now()) continue;
      event.attemptCount = Number(event.attemptCount || 0) + 1;
      try {
        await transmitEvent(event);
        event.transmissionStatus = 'transmitted';
        event.transmittedAt = new Date().toISOString();
        event.lastError = null;
        transmitted++;
      } catch (error) {
        event.transmissionStatus = 'failed';
        event.lastError = String(error?.message || error).slice(0, 500);
        const delay = Math.min(60 * 60 * 1000, 60 * 1000 * (2 ** Math.min(event.attemptCount - 1, 6)));
        event.nextAttemptAt = new Date(Date.now() + delay).toISOString();
      }
    }
    const latest = readQueue();
    if (!verifyChain(latest)) return { transmitted, pending: latest.length, integrityFailure: true };
    const updates = new Map(events.map((event) => [event.eventId, event]));
    const merged = latest.map((event) => updates.get(event.eventId) || event);
    await writeQueue(merged);
    return { transmitted, pending: merged.filter((event) => event.transmissionStatus !== 'transmitted').length };
  }

  function setInstallationName(name) {
    state.installationName = String(name || '').trim().slice(0, 200) || null;
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  }

  function setNotificationsEnabled(enabled) {
    notificationsEnabled = enabled === true;
  }

  function status() {
    const events = readQueue();
    const baseline = ensureBaseline();
    return {
      enabled: true,
      installationId,
      notificationEndpointConfigured: Boolean(endpoint),
      notificationCredentialConfigured: Boolean(installationToken),
      notificationReady: Boolean(endpoint && installationToken),
      notificationDeliveryEnabled: notificationsEnabled,
      notificationRecipient: NOTIFICATION_RECIPIENT,
      heartbeatEnabled,
      pendingEvents: events.filter((event) => event.transmissionStatus !== 'transmitted').length,
      transmittedEvents: events.filter((event) => event.transmissionStatus === 'transmitted').length,
      failedEvents: events.filter((event) => event.transmissionStatus === 'failed').length,
      queueHashChainValid: verifyChain(events),
      integrityBaseline: {
        signed: false,
        trust: 'local_untrusted',
        createdAt: baseline?.createdAt || null,
        fileCount: Object.keys(baseline?.files || {}).length,
      },
      lastHeartbeatAt: state.lastHeartbeatAt || null,
      heartbeatError: state.heartbeatError || null,
    };
  }

  return { installationId, record, scanIntegrity, flush, heartbeat, status, setInstallationName, setNotificationsEnabled, readQueue, ensureBaseline };
}
