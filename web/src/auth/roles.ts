export type AppRole = "ADMIN" | "ENTRY" | "READ_ONLY";

export function normalizeRole(r: string | undefined | null): AppRole {
  const s = String(r ?? "")
    .trim()
    .toUpperCase();
  if (s === "READ_ONLY" || s === "ENTRY" || s === "ADMIN") return s;
  return "READ_ONLY";
}

export function isReadOnlyRole(r: string | undefined | null): boolean {
  return normalizeRole(r) === "READ_ONLY";
}

export function isAdminRole(r: string | undefined | null): boolean {
  return normalizeRole(r) === "ADMIN";
}
