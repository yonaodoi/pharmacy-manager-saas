export function appendPurchaseImportLines<T extends { id: number }>(
  existing: readonly T[],
  imported: readonly T[],
  nextId: number,
) {
  const firstId = existing.reduce((next, line) => Math.max(next, line.id + 1), Math.max(1, nextId));
  const appended = imported.map((line, index) => ({ ...line, id: firstId + index }));
  return { lines: [...existing, ...appended], nextId: firstId + appended.length };
}
