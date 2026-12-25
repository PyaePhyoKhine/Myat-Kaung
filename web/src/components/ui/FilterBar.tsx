import type { ReactNode } from "react";

export type FilterBarProps = {
  children: ReactNode;
  className?: string;
};

export function FilterBar({ children, className }: FilterBarProps) {
  return <div className={["mk-filter-bar", className].filter(Boolean).join(" ")}>{children}</div>;
}
