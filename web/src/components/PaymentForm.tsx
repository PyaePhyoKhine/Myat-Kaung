import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, InlineAlert } from "./ui";
import { useEntryDate } from "../lib/shopDefaults";
import { moneyAccountKindLabel } from "../lib/labels";
import { pickDefaultMoneyAccountId, useMoneyAccounts } from "../lib/useMoneyAccounts";

const AMOUNT_REQUIRED = "ပမာဏ ထည့်ပါ။";
const AMOUNT_OVER = "ကျန်ငွေထက် မပိုရပါ။";

export type PaymentPayload = {
  paymentDate: string;
  amount: string;
  note: string | null;
  moneyAccountId: string | null;
};

type Draft = { amount: string; cents: number };

type Props = {
  kind: "receipt" | "payment";
  remaining: string | number;
  remainingCents?: bigint | number;
  defaultDate?: string;
  disabled?: boolean;
  busy?: boolean;
  /** Voucher preview rendered inside the form, above the fields. */
  preview?: (draft: Draft) => ReactNode;
  onSubmit: (payload: PaymentPayload) => Promise<void>;
};

function toCents(value: string | number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function capCents(remaining: string | number, remainingCents: bigint | number | undefined): number {
  if (remainingCents != null) return typeof remainingCents === "bigint" ? Number(remainingCents) : remainingCents;
  return toCents(typeof remaining === "number" ? remaining : remaining.replace(/,/g, ""));
}

function clearAmountError(current: string | null) {
  return current === AMOUNT_REQUIRED || current === AMOUNT_OVER ? null : current;
}

function rememberMoneyAccount(id: string) {
  try {
    if (id) localStorage.setItem("mk.lastMoneyAccountId", id);
  } catch {
    /* storage unavailable */
  }
}

export function PaymentForm({
  kind,
  remaining,
  remainingCents,
  defaultDate,
  disabled = false,
  busy = false,
  preview,
  onSubmit,
}: Props) {
  const amountRef = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const touched = useRef(false);
  const amountLabelId = useId();
  const amountErrorId = useId();
  const { accounts } = useMoneyAccounts();
  const [entryDate, setEntryDate] = useEntryDate();
  const [pickedDate, setPickedDate] = useState(defaultDate ?? "");
  const payDate = pickedDate || entryDate;
  const setPayDate = (next: string) => {
    setPickedDate(next);
    setEntryDate(next);
  };
  const [amount, setAmount] = useState(() =>
    remainingCents == null ? "" : String(capCents(remaining, remainingCents) / 100),
  );
  const [note, setNote] = useState("");
  const [moneyAccountId, setMoneyAccountId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (disabled) return;
    amountRef.current?.focus({ preventScroll: true });
  }, [disabled]);

  useEffect(() => {
    if (touched.current || accounts.length === 0) return;
    setMoneyAccountId(pickDefaultMoneyAccountId(accounts));
  }, [accounts]);

  const cap = capCents(remaining, remainingCents);
  const enteredCents = toCents(amount.replace(/,/g, ""));
  const over = enteredCents > cap;
  const liveAmountError = formError === AMOUNT_REQUIRED || formError === AMOUNT_OVER ? formError : over ? AMOUNT_OVER : null;
  const saving = busy || submitting;
  const locked = disabled || saving || over;

  async function submit() {
    if (lock.current || disabled || busy || submitting) return;
    const cents = toCents(amount.replace(/,/g, ""));
    if (!Number.isFinite(cents) || cents <= 0) {
      setFormError(AMOUNT_REQUIRED);
      return;
    }
    if (cents > capCents(remaining, remainingCents)) {
      setFormError(AMOUNT_OVER);
      return;
    }
    lock.current = true;
    setSubmitting(true);
    setApiError(null);
    setFormError(null);
    try {
      await onSubmit({
        paymentDate: payDate,
        amount: String(cents / 100),
        note: note.trim() || null,
        moneyAccountId: moneyAccountId || null,
      });
      rememberMoneyAccount(moneyAccountId);
    } catch (caught) {
      setApiError(caught instanceof Error ? caught.message : "မှတ်မရပါ");
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    if (locked) return;
    event.currentTarget.requestSubmit();
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={onKeyDown}
    >
      {preview?.({ amount, cents: enteredCents })}
      <label className="mk-field">
        <span>ရက်စွဲ</span>
        <input type="date" value={payDate} disabled={disabled} onChange={(event) => setPayDate(event.target.value)} />
      </label>
      <div className="mk-field">
        <span id={amountLabelId}>ပမာဏ</span>
        <div className="mk-inline">
          <input
            ref={amountRef}
            value={amount}
            inputMode="decimal"
            disabled={disabled}
            data-mk-autofocus
            aria-labelledby={amountLabelId}
            aria-invalid={liveAmountError ? true : undefined}
            aria-describedby={liveAmountError ? amountErrorId : undefined}
            onChange={(event) => {
              setAmount(event.target.value);
              setFormError(clearAmountError);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              setAmount(String(capCents(remaining, remainingCents) / 100));
              setFormError(clearAmountError);
            }}
          >
            ကျန်အကုန်
          </Button>
        </div>
        {liveAmountError ? (
          <span id={amountErrorId} className="mk-field__error">
            {liveAmountError}
          </span>
        ) : null}
      </div>
      <label className="mk-field">
        <span>ငွေသား/ဘဏ်</span>
        <select
          value={moneyAccountId}
          disabled={disabled}
          onChange={(event) => {
            touched.current = true;
            setMoneyAccountId(event.target.value);
          }}
        >
          {accounts.length === 0 ? <option value="">ငွေသား</option> : null}
          {accounts.map((row) => (
            <option key={row.id} value={row.id}>
              {moneyAccountKindLabel(row.kind)} · {row.name}
            </option>
          ))}
        </select>
      </label>
      <label className="mk-field">
        <span>မှတ်ချက်</span>
        <input value={note} disabled={disabled} onChange={(event) => setNote(event.target.value)} />
      </label>
      {apiError ? <InlineAlert tone="danger">{apiError}</InlineAlert> : null}
      <Button className="mk-cash__submit" type="submit" variant="primary" disabled={locked}>
        {saving ? "သိမ်းနေသည်…" : kind === "receipt" ? "ငွေရမှတ်မယ်" : "ငွေပေးမှတ်မယ်"}
      </Button>
    </form>
  );
}
