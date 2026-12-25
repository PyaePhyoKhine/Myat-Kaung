import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { canEditModule, canViewModule } from "../auth/access";
import { isAdminRole } from "../auth/roles";
import { fmtDateTime, fmtMoney, fmtQty, moneyTone } from "../lib/format";
import { moneyAccountKindLabel } from "../lib/labels";
import {
  Badge,
  Button,
  EmptyState,
  InlineAlert,
  PageHeader,
  Panel,
  Skeleton,
  StatCard,
  type BadgeTone,
} from "../components/ui";

type HomeData = {
  today: string;
  sales: { transactionCount: number; totalAmount: string; openCount: number; openBalance: string } | null;
  purchases: { openCount: number; openBalance: string } | null;
  receipts: { count: number; amount: string } | null;
  payments: { count: number; amount: string } | null;
  negativeStock: Array<{ id: string; name: string; code: string | null; onHandBase: string }> | null;
  lowStock: Array<{ id: string; name: string; code: string | null; onHandBase: string; minQty: string }> | null;
  overdueAfterDays: number | null;
  overdueReceivable: { count: number; balance: string } | null;
  overduePayable: { count: number; balance: string } | null;
};

type MoneyAccount = { id: string; name: string; kind: string; balance?: string };

type QuickAction = { to: string; label: string; primary?: boolean };

const LIST_CAP = 5;

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

function yangonClock(date: Date): string {
  const text = fmtDateTime(date);
  const at = text.lastIndexOf(" ");
  return at >= 0 ? text.slice(at + 1) : text;
}

function MoneyText({ value }: { value: string | number | null | undefined }) {
  const neg = moneyTone(value) === "neg";
  return <span className={neg ? "mk-num mk-num--neg" : "mk-num"}>{fmtMoney(value)}</span>;
}

function QtyText({ value }: { value: string }) {
  const text = fmtQty(value);
  return <span className={text.startsWith("−") ? "mk-num mk-num--neg" : "mk-num"}>{text}</span>;
}

function hasAnyBlock(data: HomeData): boolean {
  return (
    data.sales != null ||
    data.purchases != null ||
    data.receipts != null ||
    data.payments != null ||
    data.negativeStock != null ||
    data.lowStock != null ||
    data.overdueReceivable != null ||
    data.overduePayable != null
  );
}

function kindTone(kind: string): BadgeTone {
  if (kind === "BANK") return "info";
  if (kind === "CASH") return "ok";
  return "neutral";
}

function itemName(name: string, code: string | null): string {
  return code ? `${name} (${code})` : name;
}

function HomeError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <InlineAlert tone="danger" className="mk-home__error">
      <div className="mk-home__error-row">
        <span>{message}</span>
        <Button size="sm" onClick={onRetry}>
          ပြန်စမ်းမယ်
        </Button>
      </div>
    </InlineAlert>
  );
}

function ActionLink({ action }: { action: QuickAction }) {
  return (
    <Link to={action.to} className={cx("mk-btn", "mk-btn--sm", action.primary ? "mk-btn--primary" : "mk-btn--secondary")}>
      {action.label}
    </Link>
  );
}

function SkelCards({ count }: { count: number }) {
  return (
    <div className="mk-home__cards">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="mk-home__skel-card" aria-hidden="true">
          <Skeleton lines={3} />
        </div>
      ))}
    </div>
  );
}

function HomeSkeleton({
  todayCount,
  openCount,
  showRight,
  rightTitle,
}: {
  todayCount: number;
  openCount: number;
  showRight: boolean;
  rightTitle: string;
}) {
  return (
    <div className="mk-home__body">
      <span className="mk-sr">လုပ်ဆောင်နေပါတယ်…</span>
      {todayCount + openCount > 0 ? (
        <div className="mk-home__kpis" aria-hidden="true">
          {todayCount > 0 ? (
            <div className="mk-home__group" data-n={todayCount}>
              <span className="mk-home__group-label">ယနေ့</span>
              <SkelCards count={todayCount} />
            </div>
          ) : null}
          {openCount > 0 ? (
            <div className="mk-home__group" data-n={openCount}>
              <span className="mk-home__group-label">စုစုပေါင်းကျန်</span>
              <SkelCards count={openCount} />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={cx("mk-home__cols", !showRight && "mk-home__cols--single")}>
        <Panel title="သတိပေးချက်" className="mk-home__panel">
          <div aria-hidden="true">
            <Skeleton lines={4} />
          </div>
        </Panel>
        {showRight ? (
          <Panel title={rightTitle} className="mk-home__panel">
            <div aria-hidden="true">
              <Skeleton lines={4} />
            </div>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}

export function HomePage() {
  const { user } = useAuth();
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [cash, setCash] = useState<MoneyAccount[] | null | undefined>(undefined);

  const salesEdit = canEditModule(user?.role, user?.permissions, "sales");
  const purchaseEdit = canEditModule(user?.role, user?.permissions, "purchases");
  const salesView = canViewModule(user?.role, user?.permissions, "sales");
  const stockView = canViewModule(user?.role, user?.permissions, "stock");
  const purchaseView = canViewModule(user?.role, user?.permissions, "purchases");
  const admin = isAdminRole(user?.role);

  const quick: QuickAction[] = [];
  if (salesEdit) quick.push({ to: "/sales/customer-invoice-t1", label: "အရောင်းသွင်း", primary: true });
  if (purchaseEdit) quick.push({ to: "/purchases/company-invoice-t3", label: "အဝယ်သွင်း" });
  if (salesView) quick.push({ to: "/settle/receivable", label: "ငွေလက်ခံ" });
  if (purchaseView) quick.push({ to: "/settle/payable", label: "ငွေပေး" });
  if (stockView) quick.push({ to: "/stock/opening", label: "အဖွင့်ကုန်လက်ကျန်" });

  function reload() {
    setError(null);
    if (data) setRefreshing(true);
    else setLoading(true);
    setReloadKey((key) => key + 1);
  }

  useEffect(() => {
    let live = true;
    api<HomeData>("/api/home")
      .then((row) => {
        if (!live) return;
        setData(row);
        setRefreshedAt(new Date());
        setError(null);
      })
      .catch((err) => {
        if (!live) return;
        setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (!live) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!admin) return;
    let live = true;
    api<MoneyAccount[]>("/api/cash/money-accounts")
      .then((rows) => {
        if (!live) return;
        setCash(Array.isArray(rows) ? rows : null);
      })
      .catch(() => {
        if (live) setCash(null);
      });
    return () => {
      live = false;
    };
  }, [admin, reloadKey]);

  const todayCount = (salesView ? 2 : 0) + (purchaseView ? 1 : 0);
  const openCount = (salesView ? 1 : 0) + (purchaseView ? 1 : 0);
  const showQuick = !admin && quick.length > 0;
  const showCash = admin && cash !== null;
  const showRight = showCash || showQuick;
  const rightTitle = admin ? "ငွေသား / ဘဏ် လက်ကျန်" : "အမြန်ရွေးချယ်ရန်";

  const header = (
    <PageHeader
      className="mk-home__header"
      title="ဒီနေ့"
      subtitle={data ? `${data.today} · မြန်မာစံတော်ချိန်` : "\u00a0"}
      actions={
        <div className="mk-home__actions">
          {quick.map((action) => (
            <ActionLink key={action.to} action={action} />
          ))}
          <div className={cx("mk-home__refresh", quick.length > 0 && "mk-home__refresh--split")}>
            <span className="mk-home__refreshed">နောက်ဆုံးပြန်တင်ချိန် {refreshedAt ? yangonClock(refreshedAt) : "—"}</span>
            <Button
              variant="ghost"
              size="sm"
              className="mk-home__icon-btn"
              title="ပြန်တင်မယ်"
              aria-label="ပြန်တင်မယ်"
              aria-busy={loading || refreshing}
              onClick={reload}
            >
              <RefreshCw size={16} strokeWidth={1.75} aria-hidden className={loading || refreshing ? "mk-home__spin" : undefined} />
            </Button>
          </div>
        </div>
      }
    />
  );

  return (
    <div className="mk-home" aria-busy={loading}>
      {header}
      {loading && !data ? (
        <HomeSkeleton todayCount={todayCount} openCount={openCount} showRight={admin || showQuick} rightTitle={rightTitle} />
      ) : error && !data ? (
        <HomeError message={error} onRetry={reload} />
      ) : data && !hasAnyBlock(data) ? (
        <>
          {error ? <HomeError message={error} onRetry={reload} /> : null}
          <EmptyState className="mk-home__page-empty" title="ပြစရာ မရှိပါ" />
        </>
      ) : data ? (
        <div className="mk-home__body">
          {error ? <HomeError message={error} onRetry={reload} /> : null}
          <HomeKpis data={data} salesView={salesView} purchaseView={purchaseView} />
          <div className={cx("mk-home__cols", !showRight && "mk-home__cols--single")}>
            <AlertsPanel data={data} salesView={salesView} purchaseView={purchaseView} stockView={stockView} />
            {showCash ? <CashPanel accounts={cash} /> : null}
            {showQuick ? <QuickPanel actions={quick} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function HomeKpis({
  data,
  salesView,
  purchaseView,
}: {
  data: HomeData;
  salesView: boolean;
  purchaseView: boolean;
}) {
  const today: ReactNode[] = [];
  const open: ReactNode[] = [];
  if (data.sales) {
    today.push(
      <StatCard
        key="sales"
        className="mk-home__stat"
        label="ယနေ့အရောင်း"
        value={<MoneyText value={data.sales.totalAmount} />}
        hint={`ဘောက်ချာ ${data.sales.transactionCount} ခု`}
        to={salesView ? "/sales/transactions" : undefined}
      />,
    );
    open.push(
      <StatCard
        key="receivable"
        className="mk-home__stat"
        label="ရရန်ကျန်"
        value={<MoneyText value={data.sales.openBalance} />}
        hint={`မရှင်းရသေးသော အရောင်း ${data.sales.openCount} ခု`}
        tone={data.overdueReceivable != null ? "warn" : "neutral"}
        to={salesView ? "/settle/receivable" : undefined}
      />,
    );
  }
  if (data.receipts) {
    today.push(
      <StatCard
        key="receipts"
        className="mk-home__stat"
        label="ယနေ့ငွေလက်ခံ"
        value={<MoneyText value={data.receipts.amount} />}
        hint={`${data.receipts.count} ကြိမ်`}
        to={salesView ? "/settle/receivable" : undefined}
      />,
    );
  }
  if (data.payments) {
    today.push(
      <StatCard
        key="payments"
        className="mk-home__stat"
        label="ယနေ့ငွေပေး"
        value={<MoneyText value={data.payments.amount} />}
        hint={`${data.payments.count} ကြိမ်`}
        to={purchaseView ? "/settle/payable" : undefined}
      />,
    );
  }
  if (data.purchases) {
    open.push(
      <StatCard
        key="payable"
        className="mk-home__stat"
        label="ပေးရန်ကျန်"
        value={<MoneyText value={data.purchases.openBalance} />}
        hint={`မရှင်းရသေးသော အဝယ် ${data.purchases.openCount} ခု`}
        tone={data.overduePayable != null ? "warn" : "neutral"}
        to={purchaseView ? "/settle/payable" : undefined}
      />,
    );
  }
  if (today.length === 0 && open.length === 0) return null;
  return (
    <div className="mk-home__kpis">
      {today.length > 0 ? <KpiGroup label="ယနေ့" cards={today} /> : null}
      {open.length > 0 ? <KpiGroup label="စုစုပေါင်းကျန်" cards={open} /> : null}
    </div>
  );
}

function KpiGroup({ label, cards }: { label: string; cards: ReactNode[] }) {
  return (
    <div className="mk-home__group" data-n={cards.length}>
      <span className="mk-home__group-label">{label}</span>
      <div className="mk-home__cards">{cards}</div>
    </div>
  );
}

function AlertsPanel({
  data,
  salesView,
  purchaseView,
  stockView,
}: {
  data: HomeData;
  salesView: boolean;
  purchaseView: boolean;
  stockView: boolean;
}) {
  const negative = data.negativeStock ?? [];
  const low = data.lowStock ?? [];
  const showAr = data.overdueReceivable != null && data.overdueReceivable.count > 0;
  const showAp = data.overduePayable != null && data.overduePayable.count > 0;
  const showNegative = negative.length > 0;
  const showLow = low.length > 0;
  const hasAlerts = showAr || showAp || showNegative || showLow;
  const showSettingNote = data.overdueAfterDays == null && (salesView || purchaseView);

  return (
    <Panel title="သတိပေးချက်" className="mk-home__panel">
      <div className="mk-home__scroll">
        {showSettingNote ? (
          <p className="mk-home__note">
            <Link to="/settings">Admin က ဆိုင်ဆက်တင်မှာ ရက်ထည့်ပါ။</Link>
          </p>
        ) : null}
        {hasAlerts ? (
          <ul className="mk-home__alerts">
            {showAr && data.overdueReceivable ? (
              <li className="mk-home__alert">
                <div className="mk-home__alert-row">
                  <Badge tone="danger">အရေးကြီး</Badge>
                  <span className="mk-home__alert-title">ရက်ကျော်ရရန်</span>
                  <span className="mk-home__alert-meta">
                    {data.overdueReceivable.count} ခု · <MoneyText value={data.overdueReceivable.balance} />
                  </span>
                  {salesView ? (
                    <Link className="mk-home__alert-link" to="/settle/receivable">
                      ကြည့်မယ်
                    </Link>
                  ) : null}
                </div>
              </li>
            ) : null}
            {showAp && data.overduePayable ? (
              <li className="mk-home__alert">
                <div className="mk-home__alert-row">
                  <Badge tone="danger">အရေးကြီး</Badge>
                  <span className="mk-home__alert-title">ရက်ကျော်ပေးရန်</span>
                  <span className="mk-home__alert-meta">
                    {data.overduePayable.count} ခု · <MoneyText value={data.overduePayable.balance} />
                  </span>
                  {purchaseView ? (
                    <Link className="mk-home__alert-link" to="/settle/payable">
                      ကြည့်မယ်
                    </Link>
                  ) : null}
                </div>
              </li>
            ) : null}
            {showNegative ? (
              <li className="mk-home__alert">
                <div className="mk-home__alert-row">
                  <Badge tone="danger">အရေးကြီး</Badge>
                  <span className="mk-home__alert-title">လက်ကျန်အနုတ်</span>
                  <span className="mk-home__alert-meta">{negative.length} ခု</span>
                </div>
                <ul className="mk-home__items">
                  {negative.slice(0, LIST_CAP).map((item) => (
                    <li key={item.id}>
                      {itemName(item.name, item.code)} — <QtyText value={item.onHandBase} />
                    </li>
                  ))}
                </ul>
                {stockView ? (
                  <div className="mk-home__more">
                    <Link to="/stock">အားလုံးကြည့်မယ် ({negative.length})</Link>
                  </div>
                ) : null}
              </li>
            ) : null}
            {showLow ? (
              <li className="mk-home__alert">
                <div className="mk-home__alert-row">
                  <Badge tone="warn">သတိ</Badge>
                  <span className="mk-home__alert-title">အနည်းဆုံးပမာဏအောက်</span>
                  <span className="mk-home__alert-meta">{low.length} ခု</span>
                </div>
                <ul className="mk-home__items">
                  {low.slice(0, LIST_CAP).map((item) => (
                    <li key={item.id}>
                      {item.name} — လက်ကျန် <QtyText value={item.onHandBase} /> / အနည်းဆုံး <QtyText value={item.minQty} />
                    </li>
                  ))}
                </ul>
                <p className="mk-home__help">အနည်းဆုံးပမာဏ မထားသော ပစ္စည်းကို မပြပါ။</p>
                {stockView ? (
                  <div className="mk-home__more">
                    <Link to="/stock">အားလုံးကြည့်မယ် ({low.length})</Link>
                  </div>
                ) : null}
              </li>
            ) : null}
          </ul>
        ) : (
          <EmptyState className="mk-home__clear" title="သတိပေးစရာ မရှိပါ" />
        )}
      </div>
    </Panel>
  );
}

function CashPanel({ accounts }: { accounts: MoneyAccount[] | null | undefined }) {
  if (accounts === null) return null;
  return (
    <Panel title="ငွေသား / ဘဏ် လက်ကျန်" className="mk-home__panel">
      <div className="mk-home__scroll">
        {accounts === undefined ? (
          <Skeleton lines={4} />
        ) : accounts.length === 0 ? (
          <p className="mk-home__help">အကောင့် မရှိသေးပါ။</p>
        ) : (
          <ul className="mk-home__accounts">
            {accounts.map((row) => (
              <li key={row.id} className="mk-home__account">
                <span className="mk-home__account-name">{row.name}</span>
                <Badge tone={kindTone(row.kind)}>{moneyAccountKindLabel(row.kind)}</Badge>
                <span className="mk-home__account-bal">
                  <MoneyText value={row.balance} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Link className="mk-home__footer" to="/cash">
        စီမံမယ် →
      </Link>
    </Panel>
  );
}

function QuickPanel({ actions }: { actions: QuickAction[] }) {
  return (
    <Panel title="အမြန်ရွေးချယ်ရန်" className="mk-home__panel">
      <div className="mk-home__scroll">
        <ul className="mk-home__quick">
          {actions.map((action) => (
            <li key={action.to}>
              <Link to={action.to}>{action.label}</Link>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
