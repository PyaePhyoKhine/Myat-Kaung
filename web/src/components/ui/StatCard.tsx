import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export type StatTone = "neutral" | "ok" | "warn" | "danger" | "info";

export type StatCardProps = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: StatTone;
  to?: string;
  className?: string;
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function StatCard({ label, value, hint, tone = "neutral", to, className }: StatCardProps) {
  const classNames = cx("mk-stat", tone !== "neutral" && `mk-stat--${tone}`, className);
  const inner = (
    <>
      <span className="mk-stat__label">{label}</span>
      <strong className="mk-stat__value">{value}</strong>
      {hint != null && hint !== "" ? <span className="mk-stat__hint">{hint}</span> : null}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={classNames}>
        {inner}
      </Link>
    );
  }
  return <div className={classNames}>{inner}</div>;
}
