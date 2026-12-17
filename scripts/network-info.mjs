import { isIPv4 } from 'node:net';

const VIRTUAL_ADAPTER = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Docker|Loopback|vmnet|vboxnet|Bluetooth|ZeroTier|Npcap|TAP|Hamachi|OpenVPN|WireGuard|Radmin|br-|docker|virbr|veth/i;

export function isWindowsHotspotInterface(name, address, platform = process.platform) {
  return platform === 'win32' && (
    address === '192.168.137.1' ||
    /^(?:Local Area Connection(?:\s*\*)?|Wi-Fi Direct)/i.test(name)
  );
}

export const WINDOWS_HOTSPOT_SUBNET = '192.168.137.0/24';

export function mergeWindowsNetworkInterfaces(nativeInterfaces, powershellOutput) {
  const merged = Object.fromEntries(Object.entries(nativeInterfaces).map(([name, entries]) => [name, [...(entries || [])]]));
  const decoded = JSON.parse(String(powershellOutput).replace(/^\uFEFF/, ''));
  const rows = Array.isArray(decoded) ? decoded : [decoded];
  for (const row of rows) {
    const name = String(row?.interface || '').trim();
    if (!name) continue;
    for (const value of Array.isArray(row.addresses) ? row.addresses : [row.addresses]) {
      const address = String(value || '').trim();
      if (!isIPv4(address) || address.startsWith('127.') || address.startsWith('169.254.')) continue;
      const entries = merged[name] || (merged[name] = []);
      if (!entries.some((entry) => entry.address === address && entry.family === 'IPv4')) {
        entries.push({ address, family: 'IPv4', internal: false });
      }
    }
  }
  return merged;
}

export function choosePrimaryLan(lan, preferred, virtualPattern = VIRTUAL_ADAPTER) {
  const usable = lan.filter((entry) => entry.hotspot || !virtualPattern.test(entry.interface));
  if (!usable.length) return null;
  const selected = usable.find((entry) => entry.address === preferred);
  if (selected) return selected;
  const score = (entry) => (entry.hotspot ? 30 : 0)
    + (/wi-?fi|wlan|wireless|wl/i.test(entry.interface) ? 20 : /ethernet|eth|en\d|lan/i.test(entry.interface) ? 15 : 0)
    + (entry.address.startsWith('192.168.') ? 10 : entry.address.startsWith('10.') ? 5 : 0)
    - (/\.(56|99)\.1$/.test(entry.address) ? 30 : 0);
  return [...usable].sort((a, b) => score(b) - score(a))[0];
}
