import { NavLink, Outlet } from "react-router-dom";

const GROUPS: { label: string; links: [string, string][] }[] = [
  {
    label: "စာရင်း",
    links: [
      ["/accounting/accounts", "အကောင့်ဇယား"],
      ["/accounting/journal", "ဂျာနယ်"],
      ["/accounting/ledger", "စာရင်းကြီး"],
    ],
  },
  {
    label: "ရှင်းတမ်း",
    links: [
      ["/accounting/trial-balance", "လက်ကျန်စမ်းသပ်ချက်"],
      ["/accounting/profit-loss", "အမြတ်အရှုံး"],
      ["/accounting/balance-sheet", "လက်ကျန်ရှင်းတမ်း"],
    ],
  },
];

export function AccountingLayout() {
  return (
    <div className="acct-module desk">
      <nav className="mk-acct-tabs no-print" aria-label="စာရင်းကိုင်">
        {GROUPS.map((group) => (
          <div key={group.label} className="mk-acct-tabs__group">
            <span className="mk-acct-tabs__label">{group.label}</span>
            {group.links.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) => (isActive ? "mk-tab is-active" : "mk-tab")}
              >
                {label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
