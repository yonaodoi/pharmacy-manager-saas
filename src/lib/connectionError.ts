export function serverConnectionError(path: string, origin: string, cause: string, localComputer: boolean): string {
  const requestUrl = new URL(path, origin);
  const detail = cause.trim() || 'The browser could not establish a connection.';
  const hosted = requestUrl.protocol === 'https:';
  const guidance = localComputer
    ? 'Open Pharmacy Manager from the Desktop shortcut. If it still fails, check pharmacy-manager-server.log on this computer.'
    : hosted
      ? 'The hosted pharmacy server may be starting up; on the free hosting plan this can take up to a minute. Wait a moment, then try again.'
      : 'Check that the main computer and Pharmacy Manager server are on, and that this device is connected to its local Wi-Fi/network.';
  return `Cannot reach the pharmacy server at ${requestUrl.origin}${requestUrl.pathname}. ${guidance} Browser detail: ${detail}`;
}
