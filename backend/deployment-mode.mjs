export function shouldBlockLegacyRequest(route, tenantSaaSMode) {
  if (!tenantSaaSMode) return false;
  if (route === '/api/health'
    || route.startsWith('/api/platform/')
    || route.startsWith('/api/tenant-auth/')) return false;
  return route.startsWith('/api/') || route.startsWith('/glovo/');
}
