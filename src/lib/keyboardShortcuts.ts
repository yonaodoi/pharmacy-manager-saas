export function directShortcutLabel(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index > 9) return null;
  return `Alt+${index === 9 ? '0' : index + 1}`;
}

export function directShortcutIndex(key: string, itemCount: number): number {
  if (!/^[0-9]$/.test(key)) return -1;
  const index = key === '0' ? 9 : Number(key) - 1;
  return index < itemCount ? index : -1;
}

export function navigationIndexForKey(key: string, currentIndex: number, itemCount: number, axis: 'horizontal' | 'vertical' | 'both'): number {
  if (itemCount <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return itemCount - 1;
  const forward = (axis !== 'horizontal' && key === 'ArrowDown') || (axis !== 'vertical' && key === 'ArrowRight');
  const backward = (axis !== 'horizontal' && key === 'ArrowUp') || (axis !== 'vertical' && key === 'ArrowLeft');
  if (!forward && !backward) return currentIndex;
  return (currentIndex + (forward ? 1 : -1) + itemCount) % itemCount;
}

export function sortAlphabetically<T>(items: readonly T[], label: (item: T) => string): T[] {
  const collator = new Intl.Collator('en', { sensitivity: 'base' });
  return [...items].sort((a, b) => collator.compare(label(a), label(b)));
}

export function isShortcutTargetEditable(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== 'function') return false;
  const element = target as HTMLElement;
  return element.isContentEditable || !!element.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="dialog"], [aria-modal="true"]');
}

export function isFullscreenShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>): boolean {
  return event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'f';
}

export function listenForAltNumberShortcuts(itemCount: number | (() => number), onSelect: (index: number) => void, isEnabled: () => boolean = () => true): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isEnabled() || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || isShortcutTargetEditable(event.target)) return;
    const index = directShortcutIndex(event.key, typeof itemCount === 'function' ? itemCount() : itemCount);
    if (index < 0) return;
    event.preventDefault();
    onSelect(index);
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export function listenForQuickOpen(onOpen: () => void): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'k') || event.repeat || isShortcutTargetEditable(event.target)) return;
    event.preventDefault();
    onOpen();
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
