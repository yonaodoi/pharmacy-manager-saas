/*
 * Hosted release publishing for the platform control plane.
 *
 * Render deploys the hosted app from the GitHub branch connected to the service.
 * When RENDER_DEPLOY_HOOK_URL is configured (Render -> service -> Settings -> Deploy Hook),
 * the platform administrator can request a fresh deployment of the latest code on that
 * branch from inside /platform. The hook URL stays on the server and is never returned
 * to the browser. Without a hook, publishing remains unavailable and reports how to set it up.
 */
const DEFAULT_TIMEOUT_MS = 15_000;
const HOSTED_ENV_KEYS = ['RENDER', 'RENDER_GIT_COMMIT', 'RENDER_GIT_BRANCH', 'RENDER_SERVICE_NAME', 'RENDER_EXTERNAL_URL'];

export function deployedVersion(appVersion, env = process.env) {
  const base = String(appVersion || 'unknown').trim() || 'unknown';
  const commit = String(env?.RENDER_GIT_COMMIT || '').trim();
  return commit ? `${base}+${commit.slice(0, 7)}` : base;
}

export function parseDeployHook(value) {
  const raw = String(value || '').trim();
  if (!raw) return { url: null, error: null };
  try {
    const parsed = new URL(raw);
    const valid = parsed.protocol === 'https:'
      && parsed.hostname === 'api.render.com'
      && !parsed.username
      && !parsed.password
      && /^\/deploy\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname);
    if (!valid) {
      return {
        url: null,
        error: 'Enter a Render deploy hook URL from Render → service Settings → Deploy Hook (https://api.render.com/deploy/...).',
      };
    }
    return { url: parsed.toString(), error: null };
  } catch {
    return { url: null, error: 'The Render deploy hook must be a valid HTTPS URL.' };
  }
}

export function createReleasePublisher({
  env = process.env,
  version = 'unknown',
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const hook = parseDeployHook(env.RENDER_DEPLOY_HOOK_URL);
  const commit = String(env.RENDER_GIT_COMMIT || '').trim() || null;
  const branch = String(env.RENDER_GIT_BRANCH || '').trim() || null;
  const serviceName = String(env.RENDER_SERVICE_NAME || '').trim() || null;
  const hosted = HOSTED_ENV_KEYS.some((key) => String(env[key] || '').trim());
  let lastRequest = null;

  const status = () => ({
    version: deployedVersion(version, env),
    baseVersion: String(version || 'unknown'),
    commit,
    branch,
    serviceName,
    hosted,
    deployHookConfigured: Boolean(hook.url),
    deployHookError: hook.error,
    lastRequest,
  });

  const publish = async (options = {}) => {
    // A hook saved from the /platform panel can be passed in; otherwise the
    // RENDER_DEPLOY_HOOK_URL environment setting is used.
    const activeHook = options?.deployHookUrl ? parseDeployHook(options.deployHookUrl) : hook;
    if (!activeHook.url) {
      return {
        ok: false,
        status: 503,
        error: activeHook.error || 'Release publishing is not connected. Connect a Render deploy hook from the Update publishing panel in /platform, then try again.',
      };
    }
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 503, error: 'Release publishing requires the Node.js fetch API.' };
    }
    try {
      const response = await fetchImpl(activeHook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'pharmacy-manager-platform',
        },
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const responseText = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
      if (!response.ok) {
        const message = `Render rejected the deploy request (HTTP ${response.status}).`;
        lastRequest = { at: new Date().toISOString(), ok: false, error: message };
        return { ok: false, status: 502, error: message };
      }
      let deployId = null;
      try {
        const parsed = JSON.parse(responseText);
        deployId = parsed?.deploy?.id || parsed?.id || null;
      } catch {
        // Render may return an empty body or plain text; the accepted request is enough.
      }
      lastRequest = { at: new Date().toISOString(), ok: true, deployId };
      return { ok: true, deployId, message: 'Deployment requested.' };
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      const message = timedOut
        ? 'Render deploy request timed out.'
        : `Could not reach Render: ${error?.message || 'network error'}.`;
      lastRequest = { at: new Date().toISOString(), ok: false, error: message };
      return { ok: false, status: 502, error: message };
    }
  };

  return { status, publish };
}
