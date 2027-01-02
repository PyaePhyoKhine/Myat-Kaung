import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Boxes,
  CalendarDays,
  ClipboardList,
  DatabaseBackup,
  FilePlus,
  HandCoins,
  Landmark,
  List,
  PackagePlus,
  PieChart,
  Printer,
  Receipt,
  Scale,
  ScrollText,
  Truck,
  Settings,
  Undo2,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useAuth, type User } from "../auth/AuthContext";
import { canEditModule, canViewModule } from "../auth/access";
import { isAdminRole, isReadOnlyRole } from "../auth/roles";
import { todayYangon } from "../lib/format";
import { BACKUP_REMINDER_DISMISS_KEY } from "../pages/BackupPage";
import { RibbonProvider, useRibbonSlot, type RibbonActionVariant } from "./RibbonContext";

const RIBBON_COLLAPSED_KEY = "mk-ribbon-collapsed";

type TabId = "today" | "sales" | "purchases" | "money" | "items" | "reports" | "system";

type Command = {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  show: boolean;
  dot?: boolean;
  active: (pathname: string, search?: string) => boolean;
};

const TABS: { id: TabId; label: string }[] = [
  { id: "today", label: "ဒီနေ့" },
  { id: "sales", label: "အရောင်း" },
  { id: "purchases", label: "အဝယ်" },
  { id: "money", label: "ငွေ" },
  { id: "items", label: "ပစ္စည်း" },
  { id: "reports", label: "အစီရင်ခံစာ" },
  { id: "system", label: "စနစ်" },
];

function readCollapsed() {
  try {
    return localStorage.getItem(RIBBON_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function isUnder(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

function searchTab(search: string): string | null {
  return new URLSearchParams(search).get("tab") || null;
}

function searchFrom(search: string): "settle" | "payments" | null {
  const value = new URLSearchParams(search).get("from");
  return value === "settle" || value === "payments" ? value : null;
}

function isVoucherPath(pathname: string, listPath: string) {
  if (!pathname.startsWith(`${listPath}/`)) return false;
  const rest = pathname.slice(listPath.length + 1);
  return rest.length > 0 && !rest.includes("/");
}

function listActive(pathname: string, search: string, listPath: string) {
  if (!isUnder(pathname, listPath)) return false;
  if (searchFrom(search) && isVoucherPath(pathname, listPath)) return false;
  return true;
}

function roleLabel(role: string) {
  if (role === "ADMIN") return "Admin";
  if (role === "READ_ONLY") return "ဖတ်ရှုသာ";
  return "ပုံမှန်အသုံးပြုသူ";
}

function variantClass(variant: RibbonActionVariant | undefined) {
  if (variant === "secondary") return "btn btn-line";
  if (variant === "danger") return "btn btn-delete";
  if (variant === "ghost") return "btn btn-ghost";
  return "btn btn-primary";
}

function buildCommands(user: User | null, showBackupTip: boolean): Record<TabId, Command[]> {
  const readOnly = isReadOnlyRole(user?.role);
  const isAdmin = isAdminRole(user?.role);
  const allow = (module: Parameters<typeof canViewModule>[2], write = false) =>
    write ? canEditModule(user?.role, user?.permissions, module) && !readOnly : canViewModule(user?.role, user?.permissions, module);

  const salesEntryTo = allow("sales", true) ? "/sales/customer-invoice-t1" : "/sales/transactions";
  const purchaseEntryTo = allow("purchases", true) ? "/purchases/company-invoice-t3" : "/purchases/transactions";

  return {
    today: [],
    sales: [
      {
        id: "sales-entry",
        label: "အရောင်းသွင်း",
        to: salesEntryTo,
        icon: FilePlus,
        show: allow("sales"),
        active: (pathname) =>
          isUnder(pathname, "/sales") &&
          !isUnder(pathname, "/sales/transactions") &&
          !isUnder(pathname, "/sales/print-layout"),
      },
      {
        id: "sales-returns",
        label: "ပြန်အမ်း",
        to: "/returns?kind=sales",
        icon: Undo2,
        show: allow("sales"),
        active: (pathname, search = "") => isUnder(pathname, "/returns") && new URLSearchParams(search).get("kind") !== "purchases",
      },
      {
        id: "sales-list",
        label: "အရောင်းစာရင်း",
        to: "/sales/transactions",
        icon: List,
        show: allow("sales"),
        active: (pathname, search = "") => listActive(pathname, search, "/sales/transactions"),
      },
      {
        id: "sales-customers",
        label: "ဝယ်သူ",
        to: "/masters/customers",
        icon: Users,
        show: allow("customers"),
        active: (pathname) => isUnder(pathname, "/masters/customers"),
      },
      {
        id: "sales-receivable",
        label: "ရရန်",
        to: "/settle/receivable",
        icon: HandCoins,
        show: allow("sales"),
        active: (pathname) => isUnder(pathname, "/settle/receivable"),
      },
      {
        id: "sales-print",
        label: "ဘောက်ချာပုံစံ",
        to: "/sales/print-layout",
        icon: Printer,
        show: isAdmin,
        active: (pathname) => isUnder(pathname, "/sales/print-layout"),
      },
    ],
    purchases: [
      {
        id: "purchase-entry",
        label: "အဝယ်သွင်း",
        to: purchaseEntryTo,
        icon: FilePlus,
        show: allow("purchases"),
        active: (pathname) => isUnder(pathname, "/purchases") && !isUnder(pathname, "/purchases/transactions"),
      },
      {
        id: "purchase-returns",
        label: "ပြန်အမ်း",
        to: "/returns?kind=purchases",
        icon: Undo2,
        show: allow("purchases"),
        active: (pathname, search = "") => isUnder(pathname, "/returns") && new URLSearchParams(search).get("kind") === "purchases",
      },
      {
        id: "purchase-list",
        label: "အဝယ်စာရင်း",
        to: "/purchases/transactions",
        icon: List,
        show: allow("purchases"),
        active: (pathname, search = "") => listActive(pathname, search, "/purchases/transactions"),
      },
      {
        id: "purchase-suppliers",
        label: "ဖြန့်ဖြူးသူ",
        to: "/masters/suppliers",
        icon: Truck,
        show: allow("suppliers"),
        active: (pathname) => isUnder(pathname, "/masters/suppliers"),
      },
      {
        id: "purchase-payable",
        label: "ပေးရန်",
        to: "/settle/payable",
        icon: Wallet,
        show: allow("purchases"),
        active: (pathname) => isUnder(pathname, "/settle/payable"),
      },
    ],
    money: [
      {
        id: "money-receivable",
        label: "ရရန်",
        to: "/settle/receivable",
        icon: HandCoins,
        show: allow("sales"),
        active: (pathname, search = "") =>
          isUnder(pathname, "/settle/receivable") ||
          (searchFrom(search) === "settle" && isVoucherPath(pathname, "/sales/transactions")),
      },
      {
        id: "money-payable",
        label: "ပေးရန်",
        to: "/settle/payable",
        icon: Wallet,
        show: allow("purchases"),
        active: (pathname, search = "") =>
          isUnder(pathname, "/settle/payable") ||
          (searchFrom(search) === "settle" && isVoucherPath(pathname, "/purchases/transactions")),
      },
      {
        id: "money-received",
        label: "ငွေလက်ခံမှတ်တမ်း",
        to: "/payments/received",
        icon: ScrollText,
        show: allow("sales"),
        active: (pathname, search = "") =>
          isUnder(pathname, "/payments/received") ||
          (searchFrom(search) === "payments" && isVoucherPath(pathname, "/sales/transactions")),
      },
      {
        id: "money-paid",
        label: "ငွေပေးမှတ်တမ်း",
        to: "/payments/paid",
        icon: BookOpen,
        show: allow("purchases"),
        active: (pathname, search = "") =>
          isUnder(pathname, "/payments/paid") ||
          (searchFrom(search) === "payments" && isVoucherPath(pathname, "/purchases/transactions")),
      },
      {
        id: "money-cash",
        label: "ငွေသား/ဘဏ်",
        to: "/cash",
        icon: Landmark,
        show: isAdmin,
        active: (pathname, search = "") => {
          if (!isUnder(pathname, "/cash")) return false;
          const tab = searchTab(search);
          return tab == null || tab === "balance";
        },
      },
      {
        id: "money-expense",
        label: "အသုံးစရိတ်",
        to: "/cash?tab=expense",
        icon: Receipt,
        show: isAdmin,
        active: (pathname, search = "") => isUnder(pathname, "/cash") && searchTab(search) === "expense",
      },
      {
        id: "money-recon",
        label: "ဘဏ်ကိုက်ညှိ",
        to: "/cash?tab=recon",
        icon: Scale,
        show: isAdmin,
        active: (pathname, search = "") => isUnder(pathname, "/cash") && searchTab(search) === "recon",
      },
    ],
    items: [
      {
        id: "items-master",
        label: "ပစ္စည်းစာရင်း",
        to: "/masters/items",
        icon: Boxes,
        show: allow("items"),
        active: (pathname) => isUnder(pathname, "/masters/items"),
      },
      {
        id: "items-warehouse",
        label: "ဂိုဒေါင်",
        to: "/inventory",
        icon: Warehouse,
        show: allow("inventory"),
        active: (pathname) => isUnder(pathname, "/inventory"),
      },
      {
        id: "items-stock",
        label: "ပစ္စည်းလက်ကျန်စာရင်း",
        to: "/stock",
        icon: ClipboardList,
        show: allow("stock"),
        active: (pathname) => pathname === "/stock",
      },
      {
        id: "items-opening",
        label: "အဖွင့်ကုန်လက်ကျန်",
        to: "/stock/opening",
        icon: PackagePlus,
        show: allow("stock"),
        active: (pathname) => isUnder(pathname, "/stock/opening"),
      },
    ],
    reports: [
      {
        id: "reports-sheets",
        label: "အရောင်းအဝယ် အစီရင်ခံစာ",
        to: "/reports",
        icon: PieChart,
        show: allow("reports"),
        active: (pathname) => isUnder(pathname, "/reports"),
      },
      {
        id: "reports-accounting",
        label: "စာရင်းကိုင်",
        to: "/accounting/accounts",
        icon: BookOpen,
        show: isAdmin,
        active: (pathname) => isUnder(pathname, "/accounting"),
      },
    ],
    system: [
      {
        id: "system-users",
        label: "အသုံးပြုသူခွင့်",
        to: "/users",
        icon: Users,
        show: isAdmin,
        active: (pathname) => isUnder(pathname, "/users"),
      },
      {
        id: "system-settings",
        label: "ဆိုင်ဆက်တင်",
        to: "/settings",
        icon: Settings,
        show: isAdmin,
        active: (pathname) => isUnder(pathname, "/settings"),
      },
      {
        id: "system-audit",
        label: "မှတ်တမ်းပြန်ကြည့်ခြင်း",
        to: "/audit",
        icon: ScrollText,
        show: isAdmin,
        active: (pathname) => isUnder(pathname, "/audit"),
      },
      {
        id: "system-backup",
        label: "အရန်သိမ်း",
        to: "/backup",
        icon: DatabaseBackup,
        show: isAdmin,
        dot: showBackupTip,
        active: (pathname) => isUnder(pathname, "/backup"),
      },
    ],
  };
}

function tabHasPath(id: TabId, pathname: string, search: string, commands: Record<TabId, Command[]>) {
  if (id === "today") return pathname === "/";
  return commands[id].some((cmd) => cmd.show && cmd.active(pathname, search));
}

function tabForPath(pathname: string, search: string, commands: Record<TabId, Command[]>, preferred: TabId | null) {
  if (preferred && tabHasPath(preferred, pathname, search, commands)) return preferred;
  return TABS.find((tab) => tabHasPath(tab.id, pathname, search, commands))?.id ?? null;
}

export function ribbonClaim(pathname: string, search: string, user: User | null) {
  const commands = buildCommands(user, false);
  const tab = tabForPath(pathname, search, commands, null);
  const active = (Object.keys(commands) as TabId[]).flatMap((id) =>
    commands[id].filter((cmd) => cmd.show && cmd.active(pathname, search)).map((cmd) => cmd.id),
  );
  return { tab, active };
}

export function ribbonMenu(user: User | null) {
  const commands = buildCommands(user, false);
  return (Object.keys(commands) as TabId[]).flatMap((tab) =>
    commands[tab].filter((cmd) => cmd.show).map((cmd) => ({ tab, id: cmd.id, label: cmd.label, to: cmd.to })),
  );
}

function CommandLink({
  cmd,
  kind,
  pathname,
  search,
  onPick,
}: {
  cmd: Command;
  kind: "ribbon" | "drawer";
  pathname: string;
  search: string;
  onPick: () => void;
}) {
  const Icon = cmd.icon;
  const active = cmd.active(pathname, search);
  const className = kind === "ribbon" ? "ribbon__cmd" + (active ? " active" : "") : active ? "active" : undefined;
  return (
    <Link to={cmd.to} className={className} aria-current={active ? "page" : undefined} title={cmd.label} onClick={onPick}>
      <Icon size={kind === "ribbon" ? 18 : 16} strokeWidth={1.75} aria-hidden />
      <span>{cmd.label}</span>
      {cmd.dot ? <span className="ribbon__dot" role="img" aria-label="အရန်သိမ်း သတိပေးချက်" /> : null}
    </Link>
  );
}

function AppShell() {
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { actions, actionsRef } = useRibbonSlot();
  const [showBackupTip, setShowBackupTip] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [compact, setCompact] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [preferred, setPreferred] = useState<TabId | null>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const commands = useMemo(() => buildCommands(user, showBackupTip), [user, showBackupTip]);
  const activeTab = tabForPath(pathname, search, commands, preferred);
  const bodyOpen = !collapsed && (!compact || actions.length > 0);
  const bodyCommands = activeTab && activeTab !== "today" ? commands[activeTab].filter((cmd) => cmd.show) : [];
  const activeLabel = TABS.find((tab) => tab.id === activeTab)?.label;

  useEffect(() => {
    const previous = document.title;
    const onBeforePrint = () => {
      document.title = " ";
    };
    const onAfterPrint = () => {
      document.title = previous;
    };
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    let dismissed: string | null = null;
    try {
      dismissed = localStorage.getItem(BACKUP_REMINDER_DISMISS_KEY);
    } catch {
      /* storage blocked: show the reminder */
    }
    setShowBackupTip(dismissed !== todayYangon());
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(RIBBON_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      /* private mode or a full store */
    }
  }, [collapsed]);

  useEffect(() => {
    setNavOpen(false);
    setUserOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!compact) setNavOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!navOpen && !userOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setNavOpen(false);
      setUserOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen, userOpen]);

  useEffect(() => {
    if (!userOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!userRef.current?.contains(event.target as Node)) setUserOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [userOpen]);

  useLayoutEffect(() => {
    const slot = slotRef.current;
    const measure = measureRef.current;
    if (!slot || !measure) return;
    const apply = () => {
      const needed = measure.getBoundingClientRect().width;
      const available = slot.getBoundingClientRect().width;
      setCompact((current) => (current ? needed > available - 16 : needed > available + 1));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(slot);
    observer.observe(measure);
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) apply();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [showBackupTip]);

  function selectTab(id: TabId) {
    setPreferred(id);
    setUserOpen(false);
    if (id === "today") {
      if (pathname !== "/") navigate("/");
      return;
    }
    const visible = commands[id].filter((cmd) => cmd.show);
    if (visible.some((cmd) => cmd.active(pathname, search))) return;
    const first = visible[0];
    if (first) navigate(first.to);
  }

  function dismissBackup() {
    try {
      localStorage.setItem(BACKUP_REMINDER_DISMISS_KEY, todayYangon());
    } catch {
      /* storage blocked: hidden until the next load */
    }
    setShowBackupTip(false);
  }

  const layoutClass = ["layout", compact && navOpen ? "layout--nav-open" : "", bodyOpen ? "" : "layout--ribbon-collapsed"]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={layoutClass}>
      {compact && navOpen && (
        <button type="button" className="layout__backdrop no-print" aria-label="မီနူးပိတ်မည်" onClick={() => setNavOpen(false)} />
      )}
      {compact && (
        <aside className="sidebar" id="app-sidebar" aria-hidden={!navOpen} inert={!navOpen}>
          <h1>မြတ်ကောင်း</h1>
          <nav aria-label="မီနူး" onClick={() => setNavOpen(false)}>
            <Link
              to="/"
              className={pathname === "/" ? "active" : undefined}
              aria-current={pathname === "/" ? "page" : undefined}
              onClick={() => setPreferred("today")}
            >
              <CalendarDays size={16} strokeWidth={1.75} aria-hidden />
              <span>ဒီနေ့</span>
            </Link>
            {TABS.filter((tab) => tab.id !== "today").map((tab) => {
              const visible = commands[tab.id].filter((cmd) => cmd.show);
              if (!visible.length) return null;
              return (
                <div key={tab.id}>
                  <div className="sidebar__group">{tab.label}</div>
                  {visible.map((cmd) => (
                    <CommandLink
                      key={cmd.id}
                      cmd={cmd}
                      kind="drawer"
                      pathname={pathname}
                      search={search}
                      onPick={() => setPreferred(tab.id)}
                    />
                  ))}
                </div>
              );
            })}
          </nav>
          <div className="sidebar__footer">
            <div>{user?.email}</div>
            {user?.role && <div style={{ marginTop: "0.25rem", opacity: 0.9 }}>{roleLabel(user.role)}</div>}
            <button type="button" className="btn btn-ghost" onClick={logout}>
              ထွက်မယ်
            </button>
          </div>
        </aside>
      )}

      <div className="layout__maincol">
        <header className="ribbon no-print">
          <div className="ribbon__tabs">
            {compact && (
              <button
                type="button"
                className="app-header__menu"
                onClick={() => setNavOpen((open) => !open)}
                aria-expanded={navOpen}
                aria-controls="app-sidebar"
                aria-label={showBackupTip ? "မီနူး၊ အရန်သိမ်း သတိပေးချက် ရှိပါတယ်" : "မီနူး"}
              >
                {navOpen ? "✕" : "☰"}
                {showBackupTip ? <span className="ribbon__dot" role="img" aria-label="အရန်သိမ်း သတိပေးချက်" /> : null}
              </button>
            )}
            <div className="ribbon__brand">မြတ်ကောင်း</div>
            <div className="ribbon__slot" ref={slotRef}>
              {!compact && (
                <nav className="ribbon__tablist" role="tablist" aria-label="အပိုင်း">
                  {TABS.map((tab) => {
                    const selected = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        className={"ribbon__tab" + (selected ? " is-active" : "")}
                        aria-selected={selected}
                        tabIndex={selected || (activeTab === null && tab.id === "today") ? 0 : -1}
                        onClick={() => selectTab(tab.id)}
                      >
                        {tab.label}
                        {showBackupTip && tab.id === "system" ? (
                          <span className="ribbon__dot" role="img" aria-label="အရန်သိမ်း သတိပေးချက်" />
                        ) : null}
                      </button>
                    );
                  })}
                </nav>
              )}
            </div>
            <div className="ribbon__user" ref={userRef}>
              <button
                type="button"
                className="ribbon__userbtn"
                aria-expanded={userOpen}
                aria-haspopup="menu"
                title={user?.email}
                onClick={() => setUserOpen((open) => !open)}
              >
                <span className="ribbon__email">{user?.email}</span>
              </button>
              {userOpen && (
                <div className="ribbon__usermenu" role="menu">
                  <div className="ribbon__useremail">{user?.email}</div>
                  {user?.role && <div className="ribbon__userrole">{roleLabel(user.role)}</div>}
                  <button type="button" className="btn btn-ghost" role="menuitem" onClick={logout}>
                    ထွက်မယ်
                  </button>
                </div>
              )}
            </div>
            {!compact && (
              <button
                type="button"
                className={"ribbon__fold" + (collapsed ? " is-collapsed" : "")}
                aria-expanded={!collapsed}
                aria-controls="ribbon-body"
                title={collapsed ? "ဖွင့်မည်" : "ချုံ့မည်"}
                onClick={() => setCollapsed((value) => !value)}
              >
                ⌃
              </button>
            )}
            <div className="ribbon__measure" ref={measureRef} aria-hidden>
              {TABS.map((tab) => (
                <button key={tab.id} type="button" tabIndex={-1} className="ribbon__tab">
                  {tab.label}
                  {showBackupTip && tab.id === "system" ? <span className="ribbon__dot" /> : null}
                </button>
              ))}
            </div>
          </div>
          {bodyOpen && (
            <div className="ribbon__body" id="ribbon-body">
              {bodyCommands.length > 0 && !compact && (
                <nav className="ribbon__commands" aria-label={activeLabel ?? "လုပ်ဆောင်ချက်"}>
                  <div className="ribbon__group">
                    {bodyCommands.map((cmd) => (
                      <CommandLink
                        key={cmd.id}
                        cmd={cmd}
                        kind="ribbon"
                        pathname={pathname}
                        search={search}
                        onPick={() => {
                          if (activeTab) setPreferred(activeTab);
                        }}
                      />
                    ))}
                  </div>
                </nav>
              )}
              <div className="ribbon__actions" aria-label={actions.length ? "စာမျက်နှာလုပ်ဆောင်ချက်" : undefined}>
                {actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className={variantClass(action.variant)}
                    disabled={action.disabled}
                    title={action.title ?? action.label}
                    onClick={() => actionsRef.current.find((item) => item.id === action.id)?.onClick()}
                  >
                    {action.icon}
                    {action.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </header>
        <main className="main">
          <Outlet />
        </main>
        <footer className={"statusbar no-print" + (showBackupTip ? " statusbar--warn" : "")}>
          {showBackupTip && (
            <>
              <span className="statusbar__text">
                နေ့စဉ် database backup ယူဖို့ သတိပေးချက် — <Link to="/backup">လမ်းညွှန်ကြည့်ရန်</Link>
              </span>
              <button type="button" className="btn btn-ghost" onClick={dismissBackup}>
                ယနေ့ပိတ်မည်
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

export function AppLayout() {
  return (
    <RibbonProvider>
      <AppShell />
    </RibbonProvider>
  );
}
