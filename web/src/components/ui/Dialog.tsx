import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type DialogSize = "sm" | "md" | "lg";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: DialogSize;
  /** Right-edge drawer. Omit for a centered dialog. */
  side?: "right";
};

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

let bodyLocks = 0;
let previousOverflow = "";

function lockBody() {
  if (bodyLocks === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  bodyLocks += 1;
}

function unlockBody() {
  bodyLocks = Math.max(0, bodyLocks - 1);
  if (bodyLocks === 0) document.body.style.overflow = previousOverflow;
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest("[hidden]")) return false;
    return true;
  });
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Dialog({ open, onClose, title, children, footer, size = "md", side }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockBody();
    const panel = panelRef.current;
    const preferred = panel?.querySelector<HTMLElement>("[data-mk-autofocus]");
    (preferred ?? panel)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = focusableIn(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first || active === panel) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlockBody();
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;

  const drawer = side === "right";
  return createPortal(
    <div
      className={cx("mk-dialog__backdrop", drawer && "is-drawer")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={cx("mk-dialog__panel", `is-${size}`, drawer && "is-drawer")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="mk-dialog__head">
          <h2 id={titleId} className="mk-dialog__title">
            {title}
          </h2>
          <button type="button" className="mk-btn mk-btn--ghost mk-btn--sm" onClick={onClose}>
            ပိတ်မယ်
          </button>
        </header>
        <div className="mk-dialog__body">{children}</div>
        {footer ? <footer className="mk-dialog__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
