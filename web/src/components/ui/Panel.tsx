import type { ReactNode } from "react";

export type PanelProps = {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function Panel({ title, actions, children, className }: PanelProps) {
  const showHead = title != null || actions != null;
  return (
    <section className={["mk-panel", className].filter(Boolean).join(" ")}>
      {showHead ? (
        <header className="mk-panel__head">
          {title != null ? <h2 className="mk-panel__title">{title}</h2> : <span />}
          {actions ? <div className="mk-panel__actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className="mk-panel__body">{children}</div>
    </section>
  );
}
