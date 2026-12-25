import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { canEditModule } from "../../auth/access";
import { EntrySwitch } from "../EntrySwitch";
import type { PaymentPayload } from "../PaymentForm";
import { SaleVoucher, type SaleVoucherData } from "../SaleVoucher";
import { Button, EmptyState, InlineAlert, Skeleton, useConfirm, type BadgeTone } from "../ui";
import { fmtDate, fmtMoney } from "../../lib/format";
import { notifyPaymentsChanged } from "../../lib/paymentEvents";
import { outstandingAmount } from "../../lib/payStatus";
import { DEFAULT_PRINT_LAYOUT, normalizePrintLayout, type PrintLayout } from "../../lib/printLayout";
import { useSessionBuyer } from "../../lib/sessionBuyer";
import { BuyerPanel } from "./BuyerPanel";
import {
  type LineDeleteResult,
  type LinePatch,
  type SessionView,
  type VoucherConfig,
  type VoucherKind,
  type VoucherReturn,
  type VoucherView,
} from "./config";
import { PaymentsPanel } from "./PaymentsPanel";
import { ReturnsPanel } from "./ReturnsPanel";
import { SplitSessionList } from "./SplitSessionList";
import { VoucherHeader } from "./VoucherHeader";
import { VoucherLinesTable } from "./VoucherLinesTable";
import { VoucherSummaryStrip } from "./VoucherSummaryStrip";

type Buyer = { id: string; name: string };
type Bundle = {
  data: unknown;
  buyers: Buyer[];
  session: SessionView | null;
  view: VoucherView;
  returns: VoucherReturn[];
};

function message(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

function paymentStatus(kind: VoucherKind, status: string): { label: string; tone: BadgeTone } {
  if (status === "PAID") return { label: kind === "sale" ? "ရပြီး" : "ပေးပြီး", tone: "ok" };
  if (status === "PARTIAL") return { label: "တစ်စိတ်တစ်ပိုင်း", tone: "warn" };
  if (status === "OPEN") return { label: "မရှင်းရသေး", tone: "warn" };
  return { label: status, tone: "neutral" };
}

type FlowFrom = "settle" | "payments" | null;

function readFrom(params: URLSearchParams): FlowFrom {
  const value = params.get("from");
  return value === "settle" || value === "payments" ? value : null;
}

function withFrom(path: string, from: FlowFrom) {
  if (!from) return path;
  const [base, query = ""] = path.split("?");
  const next = new URLSearchParams(query);
  next.set("from", from);
  const text = next.toString();
  return text ? `${base}?${text}` : base;
}

function VoucherCrumbs({
  config,
  from,
  party,
}: {
  config: VoucherConfig;
  from: FlowFrom;
  party: { id: string; name: string } | null;
}) {
  const nav = useNavigate();
  const location = useLocation();
  if (from === "payments") {
    const label = config.kind === "sale" ? "ငွေလက်ခံမှတ်တမ်း" : "ငွေပေးမှတ်တမ်း";
    const fallback = config.kind === "sale" ? "/payments/received" : "/payments/paid";
    return (
      <nav className="mk-voucher__crumbs">
        <Link
          className="mk-back"
          to={fallback}
          onClick={(event) => {
            if (location.key === "default") return;
            event.preventDefault();
            nav(-1);
          }}
        >
          ← {label}
        </Link>
        {party ? <Link to={config.settlePath(party.id)}>{config.settleLabel}</Link> : null}
      </nav>
    );
  }
  if (from === "settle") {
    const label = config.kind === "sale" ? "ရရန်" : "ပေးရန်";
    const indexPath = config.kind === "sale" ? "/settle/receivable" : "/settle/payable";
    return (
      <nav className="mk-voucher__crumbs">
        <Link className="mk-back" to={party ? config.settlePath(party.id) : indexPath}>
          {party ? `← ${label} · ${party.name}` : `← ${label}`}
        </Link>
      </nav>
    );
  }
  return (
    <nav className="mk-voucher__crumbs">
      <Link className="mk-back" to={config.listPath}>
        ← ရက်စွဲအလိုက်
      </Link>
      {party ? <Link to={config.settlePath(party.id)}>{config.settleLabel}</Link> : null}
    </nav>
  );
}

function isSalePrint(data: unknown): data is SaleVoucherData {
  if (!data || typeof data !== "object") return false;
  const row = data as SaleVoucherData;
  return typeof row.saleDate === "string" && Boolean(row.customer) && Array.isArray(row.lines);
}

function useWide(query = "(min-width: 1100px)") {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export function VoucherDetail({ config }: { config: VoucherConfig }) {
  const { id } = useParams();
  const nav = useNavigate();
  const confirm = useConfirm();
  const { user } = useAuth();
  const canEdit = canEditModule(user?.role, user?.permissions, config.module);
  const appliedLockTitle = "ပြန်အမ်းနှုတ်ထားသောကြောင့် ဖျက်၍/ပြင်၍မရ";
  const me = useSessionBuyer();
  const buyerDefaulted = useRef(false);
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const from = readFrom(params);
  const [trackedId, setTrackedId] = useState(id);
  const [tx, setTx] = useState<VoucherView | null>(null);
  const [returns, setReturns] = useState<VoucherReturn[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [buyerId, setBuyerId] = useState<string | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [payKey, setPayKey] = useState(0);
  const [tick, setTick] = useState(0);
  const [layout, setLayout] = useState<PrintLayout>(DEFAULT_PRINT_LAYOUT);
  const [layoutReady, setLayoutReady] = useState(false);
  const [printSource, setPrintSource] = useState<SaleVoucherData | null>(null);

  if (id !== trackedId) {
    setTrackedId(id);
    buyerDefaulted.current = false;
    setLoading(true);
    setTx(null);
    setReturns([]);
    setSession(null);
    setPrintSource(null);
    setError(null);
    setNotice(null);
    setEditing(false);
    setPayOpen(false);
  }

  const pull = useCallback(
    async (voucherId: string): Promise<Bundle> => {
      const [data, buyerRows, returnRows] = await Promise.all([
        api<unknown>(config.txPath(voucherId)),
        api<Buyer[]>(config.buyersPath),
        api<unknown>(config.returnsPath(voucherId)),
      ]);
      let nextSession: SessionView | null = null;
      if (config.sessionPath) {
        try {
          nextSession = config.normalizeSession?.(await api<unknown>(config.sessionPath(voucherId))) ?? null;
        } catch {
          nextSession = null;
        }
      }
      return {
        data,
        buyers: buyerRows,
        session: nextSession,
        view: config.normalize(data),
        returns: config.normalizeReturns(returnRows),
      };
    },
    [config],
  );

  const applyBundle = useCallback(
    (bundle: Bundle) => {
      setTx(bundle.view);
      setReturns(bundle.returns);
      setBuyerId(bundle.view.buyer?.id ?? null);
      setBuyers(bundle.buyers);
      setSession(bundle.session);
      setPrintSource(config.print && isSalePrint(bundle.data) ? bundle.data : null);
    },
    [config.print],
  );

  const load = useCallback(async () => {
    if (!id) return;
    applyBundle(await pull(id));
  }, [id, pull, applyBundle]);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const bundle = await pull(id);
        if (cancelled) return;
        applyBundle(bundle);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setTx(null);
        setReturns([]);
        setError(err instanceof ApiError && err.status === 404 ? null : message(err, "မအောင်ပါ"));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, tick, pull, applyBundle]);

  useEffect(() => {
    if (!me) return;
    setBuyers((prev) => (prev.some((row) => row.id === me.id) ? prev : [...prev, { id: me.id, name: me.name }]));
  }, [me, buyers]);

  useEffect(() => {
    if (!me || !tx || buyerDefaulted.current) return;
    const currentBuyerId = buyerId ?? "";
    if (!currentBuyerId) {
      buyerDefaulted.current = true;
      setBuyerId(me.id);
      return;
    }
    if (buyers.length === 0) return;
    buyerDefaulted.current = true;
    if (!buyers.some((row) => row.id === currentBuyerId)) setBuyerId(me.id);
  }, [me, buyers, buyerId, tx]);

  useEffect(() => {
    if (!canEdit) setEditing(false);
  }, [canEdit]);

  useEffect(() => {
    if (!config.print) return;
    let cancelled = false;
    void api<PrintLayout>("/api/print-layout")
      .then((row) => {
        if (!cancelled) setLayout(normalizePrintLayout(row));
      })
      .catch(() => {
        if (!cancelled) setLayout(DEFAULT_PRINT_LAYOUT);
      })
      .finally(() => {
        if (!cancelled) setLayoutReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [config.print]);

  useEffect(() => {
    if (!config.print || !printSource || !layoutReady || params.get("print") !== "1") return;
    const timer = window.setTimeout(() => {
      window.print();
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("print");
          return next;
        },
        { replace: true },
      );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [config.print, printSource, layoutReady, params, setParams]);

  async function saveBuyer() {
    if (!id) return false;
    setError(null);
    try {
      await api(config.patchTxPath(id), { method: "PATCH", json: { buyerId } });
      await load();
      return true;
    } catch (err) {
      setError(message(err, "မအောင်ပါ"));
      return false;
    }
  }

  async function updateLine(line: VoucherView["lines"][number], patch: LinePatch) {
    if (!id) return;
    setError(null);
    try {
      await api(config.patchLinePath(line.id), {
        method: "PATCH",
        json: {
          quantity: patch.quantity != null ? patch.quantity.trim() : line.quantity,
          unitPrice: patch.unitPrice != null ? Number(patch.unitPrice) : Number(line.unitPrice),
          discountPercent:
            patch.discountPercent != null ? Number(patch.discountPercent) : Number(line.discountPercent ?? 0),
        },
      });
      await load();
    } catch (err) {
      setError(message(err, "မအောင်ပါ"));
      throw err;
    }
  }

  async function deleteLine(lineId: string) {
    const lastLine = (tx?.lines.length ?? 0) <= 1;
    const ok = await confirm({
      title: "ဖျက်မယ်",
      body: config.deleteLineBody(lastLine),
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
    });
    if (!ok || !id) return;
    setError(null);
    try {
      const result = await api<LineDeleteResult>(config.deleteLinePath(lineId), { method: "DELETE" });
      config.forgetLine(result, lineId);
      if (result.transactionDeleted) {
        nav(config.deletedPath);
        return;
      }
      await load();
    } catch (err) {
      setError(message(err, "မအောင်ပါ"));
    }
  }

  async function deleteTransaction() {
    if (!id || !tx) return;
    const ok = await confirm({
      title: "ဘောက်ချာဖျက်မယ်",
      body: config.deleteTxBody(tx.party.name, fmtDate(tx.date)),
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
    });
    if (!ok) return;
    setError(null);
    try {
      const removed = await api<{ lineIds: string[] }>(config.deleteTxPath(id), { method: "DELETE" });
      config.forgetTx(id, removed.lineIds);
      nav(config.deletedPath);
    } catch (err) {
      setError(message(err, "ဖျက်မရပါ"));
    }
  }

  async function addPayment(payload: PaymentPayload) {
    if (!id) return;
    setError(null);
    await api(config.paymentPath(id), {
      method: "POST",
      json: {
        paymentDate: payload.paymentDate,
        amount: payload.amount,
        note: payload.note,
        moneyAccountId: payload.moneyAccountId,
      },
    });
    notifyPaymentsChanged();
    setNotice(config.successNotice);
    try {
      await load();
      setPayKey((key) => key + 1);
      setPayOpen(false);
    } catch (err) {
      setError(message(err, "မအောင်ပါ"));
    }
  }

  async function removePayment(paymentId: string) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      body: "ဒီ payment ကိုဖျက်မလား?",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
    });
    if (!ok) return;
    setError(null);
    try {
      await api(config.deletePaymentPath(paymentId), { method: "DELETE" });
      notifyPaymentsChanged();
      await load();
    } catch (err) {
      setError(message(err, "မအောင်ပါ"));
    }
  }

  function openPay() {
    if (wide) {
      const panel = document.getElementById("mk-voucher-pay");
      panel?.scrollIntoView({ block: "nearest" });
      panel?.querySelector<HTMLElement>("[data-mk-autofocus]")?.focus();
      return;
    }
    setPayOpen(true);
  }

  let body: ReactNode;
  if (loading) {
    body = (
      <>
        <VoucherCrumbs config={config} from={from} party={null} />
        <Skeleton lines={8} />
      </>
    );
  } else if (!tx && error) {
    body = (
      <>
        <VoucherCrumbs config={config} from={from} party={null} />
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => setTick((n) => n + 1)}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      </>
    );
  } else if (!tx) {
    body = (
      <EmptyState
        title="ဘောက်ချာ မတွေ့ပါ"
        action={<VoucherCrumbs config={config} from={from} party={null} />}
      />
    );
  } else {
    const due = outstandingAmount(tx.totalAmount, tx.returnCredit, tx.settledAmount);
    const payable = due > 0 ? due : 0;
    const gross = tx.lines.reduce((sum, line) => sum + Number(line.lineAmount), 0);
    const note = tx.showGrossNote ? (
      <>
        လိုင်းပေါင်း (gross): <strong>{fmtMoney(gross)}</strong> Ks · {config.discountCaption}:{" "}
        <strong>{Number(tx.subtotalDiscountPercent ?? 0)}</strong> · စုစုပေါင်း:{" "}
        <strong>{fmtMoney(tx.totalAmount)}</strong> Ks
      </>
    ) : null;
    const help =
      session && session.transactions.length > 1 && config.sessionHelp ? config.sessionHelp(session) : undefined;
    const title = `${tx.party.name} — ${fmtDate(tx.date)} (#${tx.sequence})${tx.locationName ? ` · ${tx.locationName}` : ""}`;
    const appliedLocked = returns.some(
      (row) => (row.appliedToTransactionId ?? row.sourceTransactionId) === tx.id,
    );
    const returnsListPath = config.kind === "sale" ? "/returns?kind=sales" : "/returns?kind=purchases";
    body = (
      <>
        <VoucherCrumbs config={config} from={from} party={tx.party} />
        <VoucherHeader
          title={title}
          help={help}
          status={paymentStatus(config.kind, tx.status)}
          entryLabel={tx.entryLabel}
          invoiceRef={tx.invoiceRef}
          canEdit={canEdit}
          deleteLocked={appliedLocked}
          deleteLockTitle={appliedLockTitle}
          payLabel={config.payAction}
          onPay={openPay}
          onTemplate={() => nav(config.templatePath(tx.id, tx.entrySource))}
          onPrint={config.print ? () => window.print() : undefined}
          onDelete={() => void deleteTransaction()}
        />
        <VoucherSummaryStrip
          total={tx.totalAmount}
          returnCredit={tx.returnCredit}
          settled={tx.settledAmount}
          settledLabel={config.settledLabel}
          note={note}
        />
        {notice ? (
          <InlineAlert tone="ok" onDismiss={() => setNotice(null)}>
            {notice}
          </InlineAlert>
        ) : null}
        {error ? (
          <InlineAlert tone="danger" onDismiss={() => setError(null)}>
            {error}
          </InlineAlert>
        ) : null}
        {appliedLocked ? (
          <InlineAlert tone="warn">
            {appliedLockTitle}{" "}
            <Link to={returnsListPath}>Return စာရင်း</Link>
          </InlineAlert>
        ) : null}
        <div className="mk-voucher__cols">
          <div className="mk-voucher__main">
            <VoucherLinesTable
              lines={tx.lines}
              canEdit={canEdit}
              editing={editing && !appliedLocked}
              warning={config.editWarning}
              itemMissing={config.itemMissing}
              unitMissing={config.unitMissing}
              onToggle={() => setEditing((open) => !open)}
              onSave={updateLine}
              onDelete={(lineId) => void deleteLine(lineId)}
              editLocked={appliedLocked}
              editLockTitle={appliedLockTitle}
            />
            {returns.length > 0 ? (
              <ReturnsPanel
                returns={returns}
                creditLabel={config.returnCreditLabel}
                itemMissing={config.itemMissing}
                unitMissing={config.unitMissing}
                voucherPath={(id) => config.detailPath(id)}
                listPath={returnsListPath}
              />
            ) : null}
          </div>
          <div className="mk-voucher__side">
            <div className="mk-voucher__side-scroll">
              <PaymentsPanel
                title={config.paymentTitle}
                kind={config.paymentKind}
                empty={config.paymentEmpty}
                payments={tx.payments}
                canEdit={canEdit}
                wide={wide}
                formKey={payKey}
                remaining={payable}
                remainingCents={Math.round(payable * 100)}
                dialogOpen={payOpen}
                onDialogClose={() => setPayOpen(false)}
                onSubmit={addPayment}
                onDelete={(paymentId) => void removePayment(paymentId)}
              />
              <BuyerPanel
                buyerId={buyerId}
                saved={tx.buyer}
                buyers={buyers}
                me={me}
                canEdit={canEdit}
                error={error}
                onChange={setBuyerId}
                onSave={saveBuyer}
              />
              {session ? (
                <SplitSessionList
                  key={tx.id}
                  kind={config.kind}
                  items={session.transactions}
                  currentId={tx.id}
                  href={(id) => withFrom(config.detailPath(id), from)}
                  settleHref={config.settlePath}
                />
              ) : null}
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {config.print && printSource ? <SaleVoucher tx={printSource} layout={layout} /> : null}
      <div className={config.print ? "no-print mk-voucher" : "mk-voucher"}>
        <EntrySwitch kind={config.entrySwitch} />
        {body}
      </div>
    </>
  );
}
