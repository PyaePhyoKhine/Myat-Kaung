import { NavLink } from "react-router-dom";

const PURCHASE = [
  ["/purchases/company-invoice-t3", "ဘောက်ချာ"],
  ["/purchases/entry", "စာအုပ်"],
  ["/purchases/loans", "ချေးစာရင်း"],
] as const;

const SALE = [
  ["/sales/customer-invoice-t1", "ဘောက်ချာ"],
  ["/sales/entry", "စာအုပ်"],
  ["/sales/loans", "ချေးစာရင်း"],
] as const;

export function EntrySwitch({ kind }: { kind: "purchase" | "sale" }) {
  const links = kind === "purchase" ? PURCHASE : SALE;
  return (
    <nav className="entry-switch" aria-label={kind === "purchase" ? "အဝယ်သွင်း" : "အရောင်းသွင်း"}>
      {links.map(([to, label]) => (
        <NavLink key={to} to={to}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
