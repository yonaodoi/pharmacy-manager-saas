export function tailscaleAccessUrl(secureUrl: string | null | undefined, tailscaleIp: string | null | undefined, port: number): string | null {
  if (secureUrl) return secureUrl;
  return tailscaleIp ? `http://${tailscaleIp}:${port}/` : null;
}
