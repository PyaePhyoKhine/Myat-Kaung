import type { ReactNode } from "react";
import { Button } from "./Button";

export type AlertTone = "ok" | "warn" | "danger" | "info";

export type InlineAlertProps = {
  tone?: AlertTone;
  onDismiss?: () => void;
  children: ReactNode;
  className?: string;
};

export function InlineAlert({ tone = "info", onDismiss, children, className }: InlineAlertProps) {
  return (
    <div
      className={["mk-alert", `mk-alert--${tone}`, className].filter(Boolean).join(" ")}
      role={tone === "danger" ? "alert" : "status"}
    >
      <div className="mk-alert__body">{children}</div>
      {onDismiss ? (
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          ပိတ်မယ်
        </Button>
      ) : null}
    </div>
  );
}
