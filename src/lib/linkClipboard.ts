export type LinkClipboardPayload = { text: string; href: string; html: string };

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function linkClipboardPayload(text: string): LinkClipboardPayload | null {
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return { text, href: url.href, html: `<a href="${escapeHtml(url.href)}">${escapeHtml(text)}</a>` };
  } catch {
    return null;
  }
}
