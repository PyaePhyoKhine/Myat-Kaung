let inc = 0;

export function uid(prefix = "id"): string {
  const g = globalThis as typeof globalThis & {
    crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint32Array) => Uint32Array };
  };
  if (g.crypto?.randomUUID) return `${prefix}-${g.crypto.randomUUID()}`;
  if (g.crypto?.getRandomValues) {
    const a = new Uint32Array(2);
    g.crypto.getRandomValues(a);
    return `${prefix}-${a[0].toString(16)}${a[1].toString(16)}`;
  }
  inc += 1;
  return `${prefix}-${Date.now().toString(36)}-${inc.toString(36)}`;
}
