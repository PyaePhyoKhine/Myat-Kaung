export function normalizeText(v: string): string {
  return v.trim().toLowerCase();
}

export function displayLabel(v: { name: string; code?: string }): string {
  return v.code?.trim() ? `${v.code} - ${v.name}` : v.name;
}

export function findItemMatches<T extends { name: string; code?: string }>(list: T[], raw: string): T[] {
  const q = normalizeText(raw);
  if (!q) return [];
  const exactCode = list.filter((x) => normalizeText(x.code ?? "") === q);
  if (exactCode.length > 0) return exactCode;
  const exactLabel = list.filter((x) => normalizeText(displayLabel(x)) === q);
  if (exactLabel.length > 0) return exactLabel;
  const exactName = list.filter((x) => normalizeText(x.name) === q);
  if (exactName.length > 0) return exactName;
  return list.filter((x) => normalizeText(x.code ?? "").includes(q) || normalizeText(x.name).includes(q));
}
