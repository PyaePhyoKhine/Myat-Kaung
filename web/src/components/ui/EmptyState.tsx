import type { ReactNode } from "react";

export type EmptyStateProps = {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ title, body, action, className }: EmptyStateProps) {
  return (
    <div className={["mk-empty", className].filter(Boolean).join(" ")}>
      <p className="mk-empty__title">{title}</p>
      {body ? <p className="mk-empty__body">{body}</p> : null}
      {action}
    </div>
  );
}
