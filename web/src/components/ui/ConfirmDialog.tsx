import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

export type ConfirmTone = "primary" | "danger";

export type ConfirmOptions = {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  /** Confirm stays disabled until the user types this text, for example "RESTORE". */
  requireText?: string;
};

export type ConfirmDialogProps = ConfirmOptions & {
  open: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "မလုပ်တော့ပါ",
  tone = "primary",
  requireText,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState("");
  const label = confirmLabel ?? (tone === "danger" ? "ဖျက်မယ်" : "လုပ်မယ်");
  const matches = !requireText || typed.trim() === requireText;

  useEffect(() => {
    if (open) setTyped("");
  }, [open, requireText]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} onClick={() => matches && onConfirm()} disabled={!matches}>
            {label}
          </Button>
        </>
      }
    >
      {body ? <p className="mk-confirm__body">{body}</p> : null}
      {requireText ? (
        <label className="mk-field">
          <span>အတည်ပြုရန် {requireText} ဟု ရိုက်ပါ</span>
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            data-mk-autofocus
            onKeyDown={(event) => {
              if (event.key === "Enter" && typed.trim() === requireText) {
                event.preventDefault();
                onConfirm();
              }
            }}
          />
        </label>
      ) : null}
    </Dialog>
  );
}

type Pending = {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
};

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const finish = useCallback((value: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(value);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    pendingRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next = { options, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending ? (
        <ConfirmDialog
          open
          title={pending.options.title}
          body={pending.options.body}
          confirmLabel={pending.options.confirmLabel}
          cancelLabel={pending.options.cancelLabel}
          tone={pending.options.tone}
          requireText={pending.options.requireText}
          onConfirm={() => finish(true)}
          onClose={() => finish(false)}
        />
      ) : null}
    </ConfirmContext.Provider>
  );
}

/** Opens ConfirmDialog and resolves true only when the user confirms. */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used within ConfirmProvider");
  return confirm;
}
