export type LinkClipboardPayload = { text: string; href: string; html: string };

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function linkClipboardPayload(text: string, _title?: string | null): LinkClipboardPayload | null {
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // The visible pasted text must be the address itself, not a brand name.
    // This makes messaging and document apps paste a real URL rather than
    // only a plain/hidden hyperlink label.
    const label = url.href;
    return {
      text: url.href,
      href: url.href,
      html: `<a href="${escapeHtml(url.href)}" style="color:#0369a1;text-decoration-line:underline;text-decoration-style:dotted;text-decoration-thickness:2px;text-underline-offset:2px">${escapeHtml(label)}</a>`,
    };
  } catch {
    return null;
  }
}
