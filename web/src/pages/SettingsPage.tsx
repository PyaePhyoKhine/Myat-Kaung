import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, InlineAlert, PageHeader, Panel, Skeleton } from "../components/ui";

type NegativeStockMode = "BLOCK" | "WARN" | "ALLOW";
type DefaultDateMode = "LAST_USED" | "TODAY";
type DefaultSettlement = "FULL_CREDIT" | "CASH_DOWN" | "PARTIAL_PAY" | "CASH_DOWN_PCT";

type ShopSettings = {
  overdueAfterDays: number | null;
  requireExpenseReceipt: boolean;
  negativeStockMode: NegativeStockMode;
  defaultDateMode: DefaultDateMode;
  defaultSettlement: DefaultSettlement;
};

const STOCK_OPTIONS: { value: NegativeStockMode; label: string; hint: string }[] = [
  { value: "BLOCK", label: "ပိတ်မည်", hint: "လက်ကျန်မလောက်လျှင် ရောင်း၍မရပါ။" },
  { value: "WARN", label: "သတိပေးမည်", hint: "သတိပေးပြီး အတည်ပြုမှ ရောင်း၍ရပါမည်။" },
  { value: "ALLOW", label: "ခွင့်ပြုမည်", hint: "သတိပေးမပြဘဲ လက်ကျန်အနှုတ်ဖြင့် ရောင်း၍ရပါမည်။" },
];

const DATE_OPTIONS: { value: DefaultDateMode; label: string }[] = [
  { value: "TODAY", label: "ယနေ့ရက်" },
  { value: "LAST_USED", label: "နောက်ဆုံးသိမ်းခဲ့သော စာရင်းရက်" },
];

const SETTLE_OPTIONS: { value: DefaultSettlement; label: string }[] = [
  { value: "FULL_CREDIT", label: "အကြွေး" },
  { value: "CASH_DOWN", label: "ငွေချေ" },
  { value: "PARTIAL_PAY", label: "တစ်စိတ်တစ်ပိုင်း" },
  { value: "CASH_DOWN_PCT", label: "ရာခိုင်နှုန်း" },
];

export function SettingsPage() {
  const [overdueDays, setOverdueDays] = useState("");
  const [requireReceipt, setRequireReceipt] = useState(false);
  const [negativeStockMode, setNegativeStockMode] = useState<NegativeStockMode>("BLOCK");
  const [defaultDateMode, setDefaultDateMode] = useState<DefaultDateMode>("TODAY");
  const [defaultSettlement, setDefaultSettlement] = useState<DefaultSettlement>("FULL_CREDIT");
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [overdueError, setOverdueError] = useState<string | null>(null);
  const [overdueNotice, setOverdueNotice] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [choiceNotice, setChoiceNotice] = useState<string | null>(null);
  const [savingOverdue, setSavingOverdue] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError(null);
    void api<ShopSettings>("/api/shop-settings")
      .then((setting) => {
        if (!live) return;
        setOverdueDays(setting.overdueAfterDays == null ? "" : String(setting.overdueAfterDays));
        setRequireReceipt(setting.requireExpenseReceipt);
        setNegativeStockMode(setting.negativeStockMode ?? "BLOCK");
        setDefaultDateMode(setting.defaultDateMode ?? "TODAY");
        setDefaultSettlement(setting.defaultSettlement ?? "FULL_CREDIT");
      })
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  async function saveOverdue() {
    setOverdueError(null);
    setOverdueNotice(null);
    const trimmed = overdueDays.trim();
    const days = trimmed === "" ? null : Number(trimmed);
    if (days != null && (!Number.isInteger(days) || days < 0)) {
      setOverdueError("ရက်ကျော်သတ်မှတ်ချက်သည် ၀ သို့မဟုတ် ကိန်းပြည့် ဖြစ်ရမည်");
      return;
    }
    setSavingOverdue(true);
    try {
      await api("/api/shop-settings", {
        method: "PATCH",
        json: { overdueAfterDays: days },
      });
      setOverdueNotice("ရက်ကျော်သတ်မှတ်ချက် သိမ်းပြီးပါပြီ။");
    } catch (err) {
      setOverdueError(err instanceof Error ? err.message : "မသိမ်းနိုင်ပါ");
    } finally {
      setSavingOverdue(false);
    }
  }

  async function saveReceipt(next: boolean) {
    const previous = requireReceipt;
    setRequireReceipt(next);
    setReceiptError(null);
    setReceiptNotice(null);
    try {
      await api("/api/shop-settings", { method: "PATCH", json: { requireExpenseReceipt: next } });
      setReceiptNotice("သိမ်းပြီးပါပြီ");
    } catch (err) {
      setRequireReceipt(previous);
      setReceiptError(err instanceof Error ? err.message : "ဆက်တင် မသိမ်းနိုင်ပါ");
    }
  }

  async function saveChoice(patch: Partial<ShopSettings>, apply: () => void, revert: () => void) {
    setChoiceError(null);
    setChoiceNotice(null);
    apply();
    try {
      await api("/api/shop-settings", { method: "PATCH", json: patch });
      setChoiceNotice("သိမ်းပြီးပါပြီ");
    } catch (err) {
      revert();
      setChoiceError(err instanceof Error ? err.message : "ဆက်တင် မသိမ်းနိုင်ပါ");
    }
  }

  return (
    <div className="desk mk-page mk-settings">
      <PageHeader title="ဆိုင်ဆက်တင်" />
      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {loading ? (
        <Skeleton lines={6} />
      ) : loadError ? null : (
        <div className="mk-stack">
          <Panel title="ရက်ကျော်သတ်မှတ်ချက်">
            <p className="mk-note">
              ဗလာထားရင် ရက်ကျော်စာရင်း မပြပါ။ ဂဏန်းထည့်မှ ဘောက်ချာရက်ကနေ ဒီရက်ကျော်လျှင် သတိပေးသည်။
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void saveOverdue();
              }}
            >
              <div className="mk-inline">
                <label className="mk-field mk-field--grow">
                  <span className="mk-sr">ရက်ကျော်သတ်မှတ်ချက်</span>
                  <input
                    value={overdueDays}
                    onChange={(event) => setOverdueDays(event.target.value)}
                    placeholder="ဥပမာ 30"
                    inputMode="numeric"
                  />
                </label>
                <Button type="submit" variant="primary" disabled={savingOverdue}>
                  {savingOverdue ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
                </Button>
              </div>
            </form>
            {overdueError ? <InlineAlert tone="danger">{overdueError}</InlineAlert> : null}
            {overdueNotice ? <InlineAlert tone="ok">{overdueNotice}</InlineAlert> : null}
          </Panel>
          <Panel title="အသုံးစရိတ်တိုင်းမှာ ပြေစာ ပူးတွဲရန် မဖြစ်မနေလို">
            <p className="mk-note">ဖွင့်ထားရင် အသုံးစရိတ်သိမ်းတိုင်း ပြေစာပါမှ သိမ်းလို့ရသည်။</p>
            <label className="mk-switch">
              <input
                type="checkbox"
                role="switch"
                checked={requireReceipt}
                onChange={(event) => void saveReceipt(event.target.checked)}
              />
              <span>{requireReceipt ? "လိုအပ်သည်" : "မလိုအပ်ပါ"}</span>
            </label>
            {receiptNotice ? <InlineAlert tone="ok">{receiptNotice}</InlineAlert> : null}
            {receiptError ? <InlineAlert tone="danger">{receiptError}</InlineAlert> : null}
          </Panel>
          <Panel title="ကုန်ပစ္စည်းမရှိလျှင် ရောင်းခွင့်">
            <p className="mk-note">အရောင်းစာအုပ်၊ အရောင်းဘောက်ချာ၊ ချေးထုတ်ခြင်းနှင့် ရောင်းပြီးလိုင်း ပြင်ခြင်းတွင် သုံးသည်။</p>
            {STOCK_OPTIONS.map((option) => (
              <label key={option.value} className="mk-switch">
                <input
                  type="radio"
                  name="negative-stock"
                  checked={negativeStockMode === option.value}
                  onChange={() => {
                    const previous = negativeStockMode;
                    void saveChoice(
                      { negativeStockMode: option.value },
                      () => setNegativeStockMode(option.value),
                      () => setNegativeStockMode(previous),
                    );
                  }}
                />
                <span>
                  {option.label} — {option.hint}
                </span>
              </label>
            ))}
          </Panel>
          <Panel title="ရက်စွဲ ပုံသေ">
            <p className="mk-note">စာရင်းအသစ်ထည့်ရာတွင် (အရောင်း၊ အဝယ်၊ ချေး၊ ပြန်အမ်း၊ ငွေပေး/ငွေလက်ခံ၊ အသုံးစရိတ်၊ ကုန်လွှဲ၊ ကုန်စာရင်းညှိ၊ အဖွင့်ကုန်၊ ဂျာနယ်) ဤရက်ကို အရင်ပြသည်။ အစီရင်ခံစာနှင့် စာရင်းရှာဖွေရာ ရက်များကို မသက်ရောက်ပါ။</p>
            {DATE_OPTIONS.map((option) => (
              <label key={option.value} className="mk-switch">
                <input
                  type="radio"
                  name="default-date"
                  checked={defaultDateMode === option.value}
                  onChange={() => {
                    const previous = defaultDateMode;
                    void saveChoice(
                      { defaultDateMode: option.value },
                      () => setDefaultDateMode(option.value),
                      () => setDefaultDateMode(previous),
                    );
                  }}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </Panel>
          <Panel title="ငွေပေးချေမှု ပုံသေ">
            <p className="mk-note">ဘောက်ချာအသစ်၏ ပုံသေဖြစ်သည်။ ဘောက်ချာပေါ်တွင် လိုအပ်လျှင် ပြောင်းနိုင်သည်။ ပုံသေအကြွေးဖြစ်လျှင် သိမ်းပြီး ငွေပေးအဆင့်ကို ကျော်သည်။</p>
            {SETTLE_OPTIONS.map((option) => (
              <label key={option.value} className="mk-switch">
                <input
                  type="radio"
                  name="default-settlement"
                  checked={defaultSettlement === option.value}
                  onChange={() => {
                    const previous = defaultSettlement;
                    void saveChoice(
                      { defaultSettlement: option.value },
                      () => setDefaultSettlement(option.value),
                      () => setDefaultSettlement(previous),
                    );
                  }}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </Panel>
          {choiceNotice ? <InlineAlert tone="ok">{choiceNotice}</InlineAlert> : null}
          {choiceError ? <InlineAlert tone="danger">{choiceError}</InlineAlert> : null}
        </div>
      )}
    </div>
  );
}
