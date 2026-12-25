export const MODULE_KEYS = [
  "buyers",
  "items",
  "suppliers",
  "customers",
  "purchases",
  "sales",
  "inventory",
  "stock",
  "reports",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];
export type ModuleAccess = "none" | "view" | "edit";
export type RowScope = "all" | "own";

export type UserPermissions = {
  modules: Record<ModuleKey, ModuleAccess>;
  rows: { sales: RowScope; purchases: RowScope };
};

export type AccessUser = {
  role: string;
  buyerId: string | null;
  permissions: UserPermissions;
};

const NONE_ID = "__none__";

function allModules(access: ModuleAccess): Record<ModuleKey, ModuleAccess> {
  return {
    buyers: access,
    items: access,
    suppliers: access,
    customers: access,
    purchases: access,
    sales: access,
    inventory: access,
    stock: access,
    reports: access,
  };
}

export function defaultPermissions(role: string): UserPermissions {
  if (role === "ADMIN" || role === "ENTRY") {
    return { modules: allModules("edit"), rows: { sales: "all", purchases: "all" } };
  }
  if (role === "READ_ONLY") {
    return { modules: allModules("view"), rows: { sales: "all", purchases: "all" } };
  }
  return { modules: allModules("none"), rows: { sales: "own", purchases: "own" } };
}

function asAccess(value: unknown): ModuleAccess | null {
  return value === "none" || value === "view" || value === "edit" ? value : null;
}

function asScope(value: unknown): RowScope | null {
  return value === "all" || value === "own" ? value : null;
}

export function resolvePermissions(role: string, stored: unknown): UserPermissions {
  const base = defaultPermissions(role);
  if (role === "ADMIN" || !stored || typeof stored !== "object") return base;
  const raw = stored as { modules?: Record<string, unknown>; rows?: Record<string, unknown> };
  for (const key of MODULE_KEYS) {
    const access = asAccess(raw.modules?.[key]);
    if (access) base.modules[key] = access;
  }
  const sales = asScope(raw.rows?.sales);
  const purchases = asScope(raw.rows?.purchases);
  if (sales) base.rows.sales = sales;
  if (purchases) base.rows.purchases = purchases;
  return base;
}

export function moduleAllows(user: AccessUser, module: ModuleKey, write: boolean): boolean {
  if (user.role === "ADMIN") return true;
  const access = user.permissions.modules[module];
  if (access === "none") return false;
  if (write) return access === "edit";
  return access === "view" || access === "edit";
}

/** Undefined means every voucher row. A string limits rows to that buyer. */
export function scopedBuyerId(user: AccessUser, kind: "sales" | "purchases"): string | undefined {
  if (user.role === "ADMIN") return undefined;
  if (user.permissions.rows[kind] !== "own") return undefined;
  return user.buyerId || NONE_ID;
}

export function hidesRow(user: AccessUser, kind: "sales" | "purchases", buyerId: string | null | undefined): boolean {
  const scoped = scopedBuyerId(user, kind);
  if (scoped === undefined) return false;
  return buyerId !== scoped;
}

export function accountDisabled(stored: unknown): boolean {
  if (!stored || typeof stored !== "object") return false;
  return (stored as { disabled?: unknown }).disabled === true;
}

export function permissionsForStorage(permissions: UserPermissions, disabled: boolean): UserPermissions & { disabled?: true } {
  if (!disabled) return permissions;
  return { ...permissions, disabled: true };
}

export function assignOwnBuyer(
  user: AccessUser,
  kind: "sales" | "purchases",
  incoming: string | null | undefined,
): { ok: true; buyerId: string | null | undefined } | { ok: false; error: string } {
  const scoped = scopedBuyerId(user, kind);
  if (scoped === undefined) return { ok: true, buyerId: incoming };
  if (scoped === NONE_ID) return { ok: false, error: "ရောင်းပေးသူ/ဝယ်ပေးသူ နဲ့ မချိတ်ရသေးပါ" };
  return { ok: true, buyerId: scoped };
}
