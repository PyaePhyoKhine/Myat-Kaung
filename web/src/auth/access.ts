import { isAdminRole, normalizeRole, type AppRole } from "./roles";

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

export const MODULE_LABELS: Record<ModuleKey, string> = {
  buyers: "ရောင်းပေးသူ/ဝယ်ပေးသူ",
  items: "ကုန်ပစ္စည်း",
  suppliers: "ဖြန့်ဖြူးရောင်းချသူ",
  customers: "ဝယ်သူ/ဖောက်သည်",
  purchases: "အဝယ်",
  sales: "အရောင်း",
  inventory: "ဂိုဒေါင်",
  stock: "ပစ္စည်းလက်ကျန်",
  reports: "အရောင်းအဝယ် အစီရင်ခံစာ",
};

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
  if (normalizeRole(role) === "READ_ONLY") {
    return { modules: allModules("view"), rows: { sales: "all", purchases: "all" } };
  }
  return { modules: allModules("edit"), rows: { sales: "all", purchases: "all" } };
}

export function moduleAccess(role: AppRole | string | undefined, permissions: UserPermissions | undefined, module: ModuleKey): ModuleAccess {
  if (isAdminRole(role)) return "edit";
  return permissions?.modules[module] ?? defaultPermissions(role ?? "ENTRY").modules[module];
}

export function canViewModule(role: AppRole | string | undefined, permissions: UserPermissions | undefined, module: ModuleKey): boolean {
  return moduleAccess(role, permissions, module) !== "none";
}

export function canEditModule(role: AppRole | string | undefined, permissions: UserPermissions | undefined, module: ModuleKey): boolean {
  return moduleAccess(role, permissions, module) === "edit";
}
