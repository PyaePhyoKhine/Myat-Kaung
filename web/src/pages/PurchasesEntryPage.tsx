import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { canViewModule } from "../auth/access";
import { isReadOnlyRole } from "../auth/roles";
import { api } from "../api";
import { ITEMS_MASTER_LABEL } from "../lib/labels";
import { EntrySwitch } from "../components/EntrySwitch";
import { PurchaseLineGrid } from "../components/PurchaseLineGrid";
import { LocationSelect, useInventoryLocations } from "../components/LocationSelect";
import { useSessionBuyer } from "../lib/sessionBuyer";
import { loadPurchaseDraft } from "../lib/purchaseDraft";
import { compareSessionLines } from "../lib/sessionOrder";
import { useShopDefaults } from "../lib/shopDefaults";
import { todayYangon } from "../lib/format";

type Supplier = { id: string; name: string; code?: string };
type Buyer = { id: string; name: string; code?: string };
type ItemUnit = {
  id: string;
  code: string;
  label: string;
  quantityInBase: string;
  purchasePrice: string;
  salePrice: string;
};
type Item = { id: string; name: string; code?: string; units: ItemUnit[] };
type TemplateTx = {
  id: string;
  entrySource: string;
  supplier: { id: string };
  buyer: { id: string; name: string } | null;
  lines: Array<{
    itemId: string;
    unitId: string;
    quantity: string;
    unitPrice: string;
  }>;
};
type GridSessionTx = {
  id: string;
  entrySource: string;
  supplier: { id: string };
  buyer: { id: string; name: string } | null;
  lines: Array<{
    id: string;
    itemId: string;
    unitId: string;
    quantity: string;
    unitPrice: string;
    discountPercent?: string;
    createdAt?: string;
    bookOrder?: number | null;
  }>;
};
type GridSessionPayload = {
  purchaseDate: string;
  sequence: number;
  transactions: GridSessionTx[];
};

export function PurchasesEntryPage() {
  const { user, loading } = useAuth();
  const canOpenStock = canViewModule(user?.role, user?.permissions, "stock");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const { locations, defaultId } = useInventoryLocations();
  const me = useSessionBuyer();
  const [locationId, setLocationId] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => todayYangon());
  const [draftDate, setDraftDate] = useState<string | null>(null);
  const [sequence, setSequence] = useState(() => loadPurchaseDraft()?.sequence ?? 1);
  const [searchParams] = useSearchParams();
  const templateTxId = searchParams.get("templateTxId");
  const headerEdited = useRef(false);
  const dateAppliedFor = useRef<string | null>(null);
  const [templateRows, setTemplateRows] = useState<
    Array<{
      supplierId: string;
      itemId: string;
      unitId: string;
      quantity: string;
      unitPrice: string;
      discountPercent: string;
      lineId?: string;
      transactionId?: string;
      buyerId: string;
      buyerName?: string;
    }> | null
  >(null);
  const [templateMsg, setTemplateMsg] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const { defaults, ready: defaultsReady } = useShopDefaults();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F1") {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (event.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const load = useCallback(async () => {
    const [s, b, it] = await Promise.all([
      api<Supplier[]>("/api/suppliers"),
      api<Buyer[]>("/api/buyers"),
      api<Item[]>("/api/items"),
    ]);
    setSuppliers(s);
    setBuyers(b);
    setItems(it);
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);

  useEffect(() => {
    setLocationId((prev) => prev || defaultId);
  }, [defaultId]);

  useEffect(() => {
    if (!defaultsReady || templateTxId || headerEdited.current) return;
    const draft = loadPurchaseDraft();
    const complete = Boolean(
      draft?.rows.some(
        (row) => row.lineId || row.transactionId || row.supplierId || row.itemId || row.quantity.trim() || row.supplierText.trim(),
      ),
    );
    if (complete && draft?.purchaseDate) {
      setPurchaseDate(draft.purchaseDate);
      setDraftDate(draft.purchaseDate);
      return;
    }
    setDraftDate(null);
    setPurchaseDate(defaults.suggestedDate);
  }, [defaultsReady, defaults.suggestedDate, templateTxId]);

  useEffect(() => {
    if (!me) return;
    setBuyers((prev) => (prev.some((b) => b.id === me.id) ? prev : [...prev, { id: me.id, name: me.name }]));
  }, [me, buyers]);

  useEffect(() => {
    if (!templateTxId) {
      dateAppliedFor.current = null;
      setTemplateRows(null);
      setTemplateMsg(null);
      return;
    }
    const txId = templateTxId;
    let cancelled = false;
    void (async () => {
      try {
        setError(null);
        const t = await api<TemplateTx>(`/api/purchases/transactions/${txId}`);
        if (cancelled) return;
        if (t.entrySource === "COMPANY_INVOICE_T2" || t.entrySource === "COMPANY_INVOICE_T3") {
          setTemplateRows(null);
          setTemplateMsg(null);
          setError(
            "ဒီ အဝယ်ကို အဝယ်(Voucher) နဲ့ ရိုက်ထားပါတယ်။ အသေးစိတ်မှာ Template ကိုနှိပ်ပါ — အဝယ်(Voucher) စာမျက်နှာမှာ ပြန်ဖွင့်ပေးပါမယ်။",
          );
          return;
        }
        const sess = await api<GridSessionPayload>(`/api/purchases/transactions/${txId}/session`);
        if (cancelled) return;
        const gridTxs = sess.transactions.filter((x) => x.entrySource === "GRID");
        if (gridTxs.length === 0) {
          setTemplateRows(null);
          setTemplateMsg(null);
          setError("ဒီ အမှတ်အသားတွင် GRID အဝယ် မတွေ့ပါ။");
          return;
        }
        if (dateAppliedFor.current !== txId) {
          if (!headerEdited.current) {
            const match = String(sess.purchaseDate).match(/^(\d{4}-\d{2}-\d{2})/);
            if (match) setPurchaseDate(match[1]);
            setSequence(sess.sequence);
          }
          dateAppliedFor.current = txId;
        }
        const next = gridTxs
          .flatMap((gt) =>
            gt.lines.map((ln) => ({
              supplierId: gt.supplier.id,
              itemId: ln.itemId,
              unitId: ln.unitId,
              quantity: String(ln.quantity),
              unitPrice: String(ln.unitPrice),
              discountPercent: String(ln.discountPercent ?? 0),
              purchaseDate: String(sess.purchaseDate).slice(0, 10),
              lineId: ln.id,
              transactionId: gt.id,
              buyerId: gt.buyer?.id ?? "",
              buyerName: gt.buyer?.name ?? "",
              createdAt: ln.createdAt ?? "",
              bookOrder: ln.bookOrder ?? null,
            })),
          )
          .sort(compareSessionLines)
          .map((row) => ({
            supplierId: row.supplierId,
            itemId: row.itemId,
            unitId: row.unitId,
            quantity: row.quantity,
            unitPrice: row.unitPrice,
            discountPercent: row.discountPercent,
            purchaseDate: row.purchaseDate,
            lineId: row.lineId,
            transactionId: row.transactionId,
            buyerId: row.buyerId,
            buyerName: row.buyerName,
          }));
        setTemplateRows(next);
        setTemplateMsg(
          gridTxs.length > 1
            ? `ရက်စွဲ/အမှတ်စဉ်တူသော ဖြန့်ဖြူးသူ ${gridTxs.length} ယောက်မှ လိုင်း ${next.length} ကို ပြန်ထည့်ထားပါတယ်။`
            : `ပုံစံ (${next.length} လိုင်း) ကို ပြန်ထည့်ထားပါတယ်။`,
        );
      } catch (e) {
        if (cancelled) return;
        setTemplateRows(null);
        setTemplateMsg(null);
        setError(e instanceof Error ? e.message : "Template load failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [templateTxId]);

  if (loading) {
    return (
      <div className="main">
        <p className="muted">လုပ်ဆောင်နေပါတယ်…</p>
      </div>
    );
  }
  if (isReadOnlyRole(user?.role)) {
    return <Navigate to="/purchases/transactions" replace />;
  }

  return (
    <div className="book-entry">
      <h2 className="visually-hidden">အဝယ်သွင်း</h2>
      <div className="voucher-bar">
        <EntrySwitch kind="purchase" />
        <label className="voucher-bar__field">
          <span>လိုင်းအသစ်ရက်စွဲ</span>
          <input
            className="voucher-bar__date"
            type="date"
            value={purchaseDate}
            onChange={(e) => {
              headerEdited.current = true;
              setDraftDate(null);
              setPurchaseDate(e.target.value);
            }}
          />
        </label>
        {draftDate ? (
          <p className="muted">
            မူကြမ်းမှ ပြန်ယူထားသည် (ရက်စွဲ {draftDate}) ·{" "}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                headerEdited.current = true;
                setDraftDate(null);
                setPurchaseDate(todayYangon());
              }}
            >
              ယနေ့သို့ပြောင်း
            </button>
          </p>
        ) : null}
        <label className="voucher-bar__field">
          <span>ဘောက်ချာအမှတ်စဉ်</span>
          <input
            className="voucher-bar__seq"
            type="number"
            min={1}
            value={sequence}
            onChange={(e) => {
              headerEdited.current = true;
              setSequence(Number(e.target.value) || 1);
            }}
          />
        </label>
        <label className="voucher-bar__field voucher-bar__loc">
          <span>ဂိုဒေါင်</span>
          <LocationSelect value={locationId} locations={locations} onChange={setLocationId} />
        </label>
        <div className="voucher-bar__end">
          <button
            type="button"
            className="btn btn-ghost voucher-bar__help"
            aria-expanded={helpOpen}
            aria-controls="purchase-book-help"
            title="အသုံးပြုပုံ"
            onClick={() => setHelpOpen((open) => !open)}
          >
            ?
          </button>
          {canOpenStock ? <Link to="/stock/opening">အဖွင့်ကုန်လက်ကျန်</Link> : null}
        </div>
      </div>
      {templateMsg && <p className="status-ok book-entry__flash">{templateMsg}</p>}
      {helpOpen && (
        <div className="book-help" id="purchase-book-help" role="dialog" aria-label="အသုံးပြုပုံ">
          <div className="book-help__bar">
            <strong>အသုံးပြုပုံ</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setHelpOpen(false)}>
              ပိတ်မည်
            </button>
          </div>
          <p className="muted">ပုံမှန်အဝယ်ဘောက်ချာ။ အဖွင့်ကုန်လက်ကျန် voucher မဟုတ်ပါ။</p>
          <p className="muted">ဖြည့်ပြီးသားလိုင်း၏ ရက်စွဲကို ဇယား Date ကော်လံတွင်သာ ပြင်ပါ။ အလွတ်လိုင်းများသည် အပေါ်က ရက်စွဲကို လိုက်ပါသည်။</p>
          <p className="muted">
            မသိမ်းရသေးတဲ့ အတန်းက ဒီ browser မှာပဲ ကျန်ပြီး နောက်လာရင် ပြန်မြင်မယ်။ သိမ်းပြီးသား အဝယ်ကို ဖျက်လိုက်ရင် ဒီစာမျက်နှာမှာ ပြန်မပေါ်တော့ပါ။ အမျိုးအမည်တူ၊ supplier တူပြီး ကျန်နေသေးတဲ့ အဝယ်ရှိရင် ဈေးကို ပြန်ဖြည့်ပေးပါသေးတယ်။
          </p>
          <p className="muted">
            အရင် transaction ကိုပုံစံတူပြန်တင်ချင်ရင် <Link to="/purchases/transactions">အဝယ်စာရင်းများ</Link> အသေးစိတ်မှ Template ကိုနှိပ်ပါ။
            လိုင်းတိုင်းမှာ ဖြန့်ဖြူးရောင်းချသူ၊ နှုတ် %၊ ရောင်းပေးသူ/ဝယ်ပေးသူ၊ Date ပါပါတယ်။ Excel ကနေလည်း ထုတ်၊ ပြန်သွင်းလို့ရပါတယ်။ Save နှိပ်မှ သိမ်းပါတယ်။
          </p>
          <p className="muted">↑↓=စာရင်းရွေး • Tab=ရွေးပြီး နောက်ကွက် • နှုတ်ပြီး Tab=နောက်တစ်ကြောင်း ဖြန့်ဖြူးရောင်းချသူ • Enter=လိုင်းအောက် • အောက်က Save ကိုနှိပ်ပြီး သိမ်းပါ</p>
        </div>
      )}
      {items.length === 0 ? (
        <p className="error">အမျိုးအမည် မရှိသေးပါ — {ITEMS_MASTER_LABEL} မှာ အရင်ထည့်ပါ။</p>
      ) : (
        <PurchaseLineGrid
          items={items}
          suppliers={suppliers}
          buyers={buyers}
          purchaseDate={purchaseDate}
          sequence={sequence}
          locationId={locationId}
          currentBuyer={me}
          templateRows={templateRows}
          onCommitted={(count) =>
            setMessage(`${count.toLocaleString()} လိုင်း သိမ်းပြီးပါပြီ။`)
          }
          onError={setError}
          notice={message}
          bannerError={error}
          onSupplierCreated={(supplier) =>
            setSuppliers((prev) =>
              prev.some((row) => row.id === supplier.id)
                ? prev
                : [...prev, supplier].sort((a, b) => a.name.localeCompare(b.name)),
            )
          }
        />
      )}
    </div>
  );
}
