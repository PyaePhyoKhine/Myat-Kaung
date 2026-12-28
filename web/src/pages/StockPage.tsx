import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { isAdminRole, isReadOnlyRole } from "../auth/roles";
import { api } from "../api";
import { CellAutocomplete } from "../components/CellAutocomplete";
import { stockAdjustmentLabel, stockLedgerEntryLabel, unitChoiceLabel } from "../lib/labels";
import { LocationSelect, useInventoryLocations } from "../components/LocationSelect";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FilterBar,
  InlineAlert,
  Num,
  PageHeader,
  Skeleton,
  SubTabs,
  TableWrap,
  useConfirm,
  useSubTab,
  type BadgeTone,
} from "../components/ui";
import { compareDecimal } from "../lib/decimalText";
import { fmtDate, fmtDateTime, fmtQty, monthStartYangon, todayYangon } from "../lib/format";
import { useEntryDate } from "../lib/shopDefaults";

type BalanceRow = {
  itemId: string;
  item: { id: string; name: string; code: string | null } | null;
  baseUnitLabel?: string;
  onHandBase: string | number;
};

type LedgerRow = {
  id: string;
  itemId: string;
  qtyBase: string;
  sourceType: string;
  sourceId: string;
  createdAt: string;
  item: { id: string; name: string; code: string | null };
  location?: { id: string; name: string } | null;
};

type ItemOpt = { id: string; name: string };
type UnitOpt = { id: string; code: string; label: string; quantityInBase: string };
type ItemWithUnits = { id: string; name: string; code: string | null; units: UnitOpt[]; minQty?: string | null };
type AdjustmentType = "DAMAGE" | "LOSS" | "MANUAL_PLUS" | "MANUAL_MINUS";
type AdjustmentRow = {
  id: string;
  itemId: string;
  unitId: string;
  adjustmentDate: string;
  adjustmentType: AdjustmentType;
  quantity: string;
  qtyBaseSigned: string;
  note: string | null;
  createdAt: string;
  item: { id: string; name: string; code: string | null };
  unit: { id: string; code: string; label: string };
  location?: { id: string; name: string } | null;
};

const STOCK_TABS = [
  { id: "balances", label: "လက်ကျန်" },
  { id: "adjustments", label: "ချိန်ညှိမှတ်တမ်း" },
  { id: "ledger", label: "Ledger" },
] as const;

const ADJUSTMENT_TYPES: AdjustmentType[] = ["DAMAGE", "LOSS", "MANUAL_PLUS", "MANUAL_MINUS"];

function hasMin(value: string | null | undefined): boolean {
  return value != null && String(value).trim() !== "";
}

function balanceStatus(onHand: string | number, minQty: string | null | undefined): { label: string; tone: BadgeTone } {
  const on = String(onHand);
  const vsZero = compareDecimal(on, "0");
  if (vsZero != null && vsZero < 0) return { label: "အနုတ်", tone: "danger" };
  if (hasMin(minQty)) {
    const vsMin = compareDecimal(on, String(minQty));
    if (vsMin != null && vsMin <= 0) return { label: "နည်း", tone: "warn" };
  }
  if (vsZero === 0) return { label: "၀", tone: "neutral" };
  return { label: "ရှိ", tone: "ok" };
}

function SignedQty({ value }: { value: string | number }) {
  const text = fmtQty(value);
  if (text === "—" || text === "0") return <span className="mk-num mk-num--zero">—</span>;
  const neg = text.startsWith("−") || text.startsWith("-");
  return <span className={neg ? "mk-num mk-num--neg" : "mk-num mk-num--pos"}>{neg ? text : `+${text}`}</span>;
}

export function StockPage() {
  const { user } = useAuth();
  const isAdmin = isAdminRole(user?.role);
  const readOnly = isReadOnlyRole(user?.role);
  const confirm = useConfirm();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const tab = useSubTab(STOCK_TABS, "balances");
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [adjustments, setAdjustments] = useState<AdjustmentRow[]>([]);
  const [items, setItems] = useState<ItemOpt[]>([]);
  const [itemsWithUnits, setItemsWithUnits] = useState<ItemWithUnits[]>([]);
  const { locations, defaultId, error: locationError } = useInventoryLocations();
  const [locationId, setLocationId] = useState("");
  const [adjLocationId, setAdjLocationId] = useState("");
  const [itemId, setItemId] = useState("");
  const [from, setFrom] = useState(() => monthStartYangon());
  const [to, setTo] = useState(() => todayYangon());
  const [showZeros, setShowZeros] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjItemId, setAdjItemId] = useState("");
  const [adjUnitId, setAdjUnitId] = useState("");
  const [adjDate, setAdjDate] = useEntryDate();
  const [adjType, setAdjType] = useState<AdjustmentType>("LOSS");
  const [adjUnitCost, setAdjUnitCost] = useState("");
  const [adjCostConfirmed, setAdjCostConfirmed] = useState(false);
  const [adjQty, setAdjQty] = useState("");
  const [adjNote, setAdjNote] = useState("");
  const [savingAdj, setSavingAdj] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildMsg, setRebuildMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadBalances = useCallback(async () => {
    const qs = new URLSearchParams();
    if (itemId) qs.set("itemId", itemId);
    if (locationId) qs.set("locationId", locationId);
    setBalances(await api<BalanceRow[]>(`/api/stock/balances?${qs.toString()}`));
  }, [itemId, locationId]);

  const loadLedger = useCallback(async () => {
    const qs = new URLSearchParams();
    if (itemId) qs.set("itemId", itemId);
    if (locationId) qs.set("locationId", locationId);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    setLedger(await api<LedgerRow[]>(`/api/stock/ledger?${qs.toString()}`));
  }, [itemId, locationId, from, to]);

  const loadAdjustments = useCallback(async () => {
    const qs = new URLSearchParams();
    if (itemId) qs.set("itemId", itemId);
    if (locationId) qs.set("locationId", locationId);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    setAdjustments(await api<AdjustmentRow[]>(`/api/stock/adjustments?${qs.toString()}`));
  }, [itemId, locationId, from, to]);

  const loadItems = useCallback(async () => {
    const data = await api<ItemWithUnits[]>("/api/items");
    setItems(data.map((x) => ({ id: x.id, name: x.name })));
    setItemsWithUnits(data);
    setAdjItemId((prev) => prev || data[0]?.id || "");
  }, []);

  useEffect(() => {
    const it = itemsWithUnits.find((x) => x.id === adjItemId);
    if (!it) return;
    setAdjUnitId((prev) => (it.units.some((u) => u.id === prev) ? prev : it.units[0]?.id ?? ""));
  }, [adjItemId, itemsWithUnits]);

  useEffect(() => {
    void loadItems().catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [loadItems]);

  useEffect(() => {
    setAdjLocationId((prev) => prev || defaultId);
  }, [defaultId]);

  useEffect(() => {
    let live = true;
    void Promise.all([loadBalances(), loadLedger(), loadAdjustments()])
      .then(() => {
        if (live) setLoadError(null);
      })
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [loadBalances, loadLedger, loadAdjustments]);

  const selectedAdjItem = itemsWithUnits.find((x) => x.id === adjItemId);
  const minById = new Map(itemsWithUnits.map((item) => [item.id, item.minQty ?? null]));
  const showMin = itemsWithUnits.some((item) => hasMin(item.minQty));
  const shownBalances = balances.filter((row) => {
    if (showZeros || itemId) return true;
    const cmp = compareDecimal(String(row.onHandBase), "0");
    return cmp !== 0;
  });

  async function reloadLists() {
    setLoadError(null);
    try {
      await Promise.all([loadBalances(), loadLedger(), loadAdjustments()]);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }

  async function rebuildLedger() {
    if (menuRef.current) menuRef.current.open = false;
    const ok = await confirm({
      title: "Ledger ပြန်တည်ဆောက်မယ်",
      tone: "danger",
      confirmLabel: "ပြန်တည်ဆောက်မယ်",
      body: "Stock ledger အားလုံးကို ဖျက်ပြီး purchase / sale / adjustment မှ ပြန်တွက်မည်။ ဆက်မလား?",
    });
    if (!ok) return;
    setError(null);
    setRebuildMsg(null);
    setRebuilding(true);
    try {
      const r = await api<{
        ok: boolean;
        purchaseLines: number;
        saleLines: number;
        adjustments: number;
        transfers?: number;
      }>("/api/stock/rebuild-ledger", { method: "POST", json: { confirm: true } });
      setRebuildMsg(`ပြန်တည်ဆောက်ပြီးပါပြီ — အဝယ်လိုင်း ${r.purchaseLines}၊ အရောင်းလိုင်း ${r.saleLines}၊ ချိန်ညှိ ${r.adjustments}`);
      await Promise.all([loadBalances(), loadLedger(), loadAdjustments()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ပြန်တည်ဆောက် မရပါ");
    } finally {
      setRebuilding(false);
    }
  }

  async function saveAdjustment() {
    setError(null);
    const qty = adjQty.trim();
    if (!adjItemId || !adjUnitId || !adjDate || !qty) {
      setError("ပစ္စည်း၊ ယူနစ်၊ ရက်စွဲ၊ ဦးရေ ဖြည့်ပါ။");
      return;
    }
    setSavingAdj(true);
    try {
      await api("/api/stock/adjustments", {
        method: "POST",
        json: {
          itemId: adjItemId,
          unitId: adjUnitId,
          adjustmentDate: adjDate,
          adjustmentType: adjType,
          quantity: qty,
          locationId: adjLocationId || undefined,
          note: adjNote || null,
          unitCost: adjType === "MANUAL_PLUS" ? adjUnitCost : undefined,
          costConfirmed: adjType === "MANUAL_PLUS" ? adjCostConfirmed : false,
        },
      });
      setAdjQty("");
      setAdjNote("");
      await Promise.all([loadBalances(), loadLedger(), loadAdjustments()]);
      setAdjustOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ချိန်ညှိ မသိမ်းနိုင်ပါ");
    } finally {
      setSavingAdj(false);
    }
  }

  async function fillLastCost() {
    if (!adjItemId) return;
    try {
      const row = await api<{ suggestedUnitCost: string | null }>(`/api/stock/last-cost?itemId=${adjItemId}`);
      if (row.suggestedUnitCost) setAdjUnitCost(row.suggestedUnitCost);
    } catch (e) {
      setError(e instanceof Error ? e.message : "နောက်ဆုံးဝယ်ဈေး မရပါ");
    }
  }

  const emptyBalances = balances.length === 0;
  const zerosHidden = !emptyBalances && shownBalances.length === 0;

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader
          title="ပစ္စည်းလက်ကျန်စာရင်း"
          help="ဝယ်လိုင်း တိုင်းအတွက် အခြေခံယူနစ် ဦးရေ (+)၊ ရောင်းလိုင်း (−) ledger မှာ မှတ်ပါတယ်။"
        />
        <FilterBar>
          <label className="mk-field mk-field--filter">
            <span>ဂိုဒေါင်</span>
            <LocationSelect value={locationId} locations={locations} onChange={setLocationId} allowAll />
          </label>
          <label className="mk-field mk-field--filter">
            <span>အမျိုးအမည်</span>
            <CellAutocomplete
              value={items.find((i) => i.id === itemId)?.name ?? "အားလုံး"}
              options={[{ id: "", label: "အားလုံး" }, ...items.map((i) => ({ id: i.id, label: i.name }))]}
              placeholder="အမျိုးအမည်..."
              onSelect={(opt) => setItemId(opt.id)}
            />
          </label>
          <label className="mk-field mk-field--date">
            <span>Ledger မှ</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="mk-field mk-field--date">
            <span>ထိ</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <Button variant="secondary" onClick={() => void reloadLists()}>
            ပြန်တင်မယ်
          </Button>
          {!readOnly || isAdmin ? (
            <div className="mk-bar-end">
              {!readOnly && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setError(null);
                    setAdjustOpen(true);
                  }}
                >
                  ချိန်ညှိမယ်
                </Button>
              )}
              {isAdmin && (
                <details className="mk-kebab mk-kebab--count" ref={menuRef}>
                  <summary>အဆင့်မြင့်</summary>
                  <div className="mk-kebab__menu">
                    <Button variant="ghost" size="sm" disabled={rebuilding} onClick={() => void rebuildLedger()}>
                      {rebuilding ? "လုပ်ဆောင်နေပါတယ်…" : "Ledger ပြန်တည်ဆောက်မယ်"}
                    </Button>
                  </div>
                </details>
              )}
            </div>
          ) : null}
        </FilterBar>
        <SubTabs tabs={STOCK_TABS} defaultTab="balances" />
      </div>

      {locationError ? <InlineAlert tone="danger">{locationError}</InlineAlert> : null}
      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button size="sm" onClick={() => void reloadLists()}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {error && !adjustOpen ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </InlineAlert>
      ) : null}
      {rebuilding ? <InlineAlert tone="info">လုပ်ဆောင်နေပါတယ်…</InlineAlert> : null}
      {rebuildMsg ? (
        <InlineAlert tone="ok" onDismiss={() => setRebuildMsg(null)}>
          {rebuildMsg}
        </InlineAlert>
      ) : null}

      {tab === "balances" ? (
        loading && balances.length === 0 && !loadError ? (
          <Skeleton lines={6} />
        ) : (
          <div className="mk-stack">
            <label className="mk-check">
              <input type="checkbox" checked={showZeros} onChange={(e) => setShowZeros(e.target.checked)} />
              <span>လက်ကျန် ၀ ပါပြ</span>
            </label>
            {emptyBalances && !loadError ? (
              <EmptyState title="အမျိုးအမည် မရှိသေးပါ" />
            ) : emptyBalances ? null : zerosHidden ? (
              <EmptyState title="လက်ကျန် ၀ သာ ရှိသည်" />
            ) : (
              <TableWrap viewport>
                <DataTable compact>
                  <thead>
                    <tr>
                      <th>ကုဒ်</th>
                      <th>အမျိုးအမည်</th>
                      <th>
                        <span className="mk-num">လက်ကျန်</span>
                      </th>
                      {showMin ? (
                        <th>
                          <span className="mk-num">အနည်းဆုံး</span>
                        </th>
                      ) : null}
                      <th>အခြေအနေ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownBalances.map((b) => {
                      const minQty = minById.get(b.itemId);
                      const status = balanceStatus(b.onHandBase, minQty);
                      const negative = compareDecimal(String(b.onHandBase), "0");
                      return (
                        <tr key={b.itemId}>
                          <td>{b.item?.code || "—"}</td>
                          <td>{b.item?.name ?? b.itemId}</td>
                          <td>
                            <span className="mk-num-badge">
                              <Num mode="qty" value={b.onHandBase} className={negative != null && negative < 0 ? "mk-num--neg" : undefined} />
                              {b.baseUnitLabel ? <span className="mk-sub">{b.baseUnitLabel}</span> : null}
                            </span>
                          </td>
                          {showMin ? (
                            <td>{hasMin(minQty) ? <span className="mk-num">{fmtQty(minQty)}</span> : "—"}</td>
                          ) : null}
                          <td>
                            <Badge tone={status.tone}>{status.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </DataTable>
              </TableWrap>
            )}
          </div>
        )
      ) : null}

      {tab === "adjustments" ? (
        loading && adjustments.length === 0 && !loadError ? (
          <Skeleton lines={5} />
        ) : adjustments.length === 0 && !loadError ? (
          <EmptyState title="မရှိပါ" />
        ) : adjustments.length === 0 ? null : (
          <TableWrap viewport>
            <DataTable compact>
              <thead>
                <tr>
                  <th>ရက်စွဲ</th>
                  <th>ဂိုဒေါင်</th>
                  <th>ပစ္စည်း</th>
                  <th>အမျိုးအစား</th>
                  <th>
                    <span className="mk-num">ဦးရေ</span>
                  </th>
                  <th>
                    <span className="mk-num">အခြေခံဦးရေ (±)</span>
                  </th>
                  <th>မှတ်ချက်</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td>{fmtDate(a.adjustmentDate)}</td>
                    <td>{a.location?.name ?? "—"}</td>
                    <td>
                      {a.item.name} ({a.unit.label})
                    </td>
                    <td>{stockAdjustmentLabel(a.adjustmentType)}</td>
                    <td>
                      <Num mode="qty" value={a.quantity} />
                    </td>
                    <td>
                      <SignedQty value={a.qtyBaseSigned} />
                    </td>
                    <td>{a.note?.trim() ? a.note : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableWrap>
        )
      ) : null}

      {tab === "ledger" ? (
        loading && ledger.length === 0 && !loadError ? (
          <Skeleton lines={5} />
        ) : ledger.length === 0 && !loadError ? (
          <EmptyState title="မရှိပါ" />
        ) : ledger.length === 0 ? null : (
          <TableWrap viewport>
            <DataTable compact>
              <thead>
                <tr>
                  <th>အချိန်</th>
                  <th>ဂိုဒေါင်</th>
                  <th>အမျိုးအမည်</th>
                  <th>အမျိုးအစား</th>
                  <th>
                    <span className="mk-num">အခြေခံဦးရေ (±)</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id}>
                    <td>{fmtDateTime(e.createdAt)}</td>
                    <td>{e.location?.name ?? "—"}</td>
                    <td>{e.item.name}</td>
                    <td>{stockLedgerEntryLabel(e.sourceType)}</td>
                    <td>
                      <SignedQty value={e.qtyBase} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableWrap>
        )
      ) : null}

      <Dialog
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="ချိန်ညှိမယ်"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjustOpen(false)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" disabled={savingAdj} onClick={() => void saveAdjustment()}>
              {savingAdj ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {adjustOpen && error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        <div className="mk-grid-2">
          <label className="mk-field">
            <span>ဂိုဒေါင်</span>
            <LocationSelect value={adjLocationId} locations={locations} onChange={setAdjLocationId} />
          </label>
          <label className="mk-field">
            <span>ပစ္စည်း</span>
            <CellAutocomplete
              value={itemsWithUnits.find((i) => i.id === adjItemId)?.name ?? ""}
              options={itemsWithUnits.map((i) => ({ id: i.id, label: i.name }))}
              placeholder="အမျိုးအမည်..."
              onSelect={(opt) => setAdjItemId(opt.id)}
            />
          </label>
          <label className="mk-field">
            <span>ယူနစ်</span>
            <CellAutocomplete
              disabled={!selectedAdjItem}
              value={
                selectedAdjItem?.units.find((u) => u.id === adjUnitId)
                  ? unitChoiceLabel(selectedAdjItem.units.find((u) => u.id === adjUnitId)!, selectedAdjItem.units)
                  : ""
              }
              options={(selectedAdjItem?.units ?? []).map((u) => ({
                id: u.id,
                label: unitChoiceLabel(u, selectedAdjItem?.units),
              }))}
              placeholder="ယူနစ်..."
              onSelect={(opt) => setAdjUnitId(opt.id)}
            />
          </label>
          <label className="mk-field">
            <span>ရက်စွဲ</span>
            <input type="date" value={adjDate} onChange={(e) => setAdjDate(e.target.value)} />
          </label>
          <label className="mk-field">
            <span>အမျိုးအစား</span>
            <select value={adjType} onChange={(e) => setAdjType(e.target.value as AdjustmentType)}>
              {ADJUSTMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {stockAdjustmentLabel(type)}
                </option>
              ))}
            </select>
          </label>
          <label className="mk-field">
            <span>ဦးရေ</span>
            <input value={adjQty} onChange={(e) => setAdjQty(e.target.value)} placeholder="0" data-mk-autofocus />
          </label>
          <label className="mk-field mk-span-2">
            <span>မှတ်ချက်</span>
            <input value={adjNote} onChange={(e) => setAdjNote(e.target.value)} />
          </label>
        </div>
        {adjType === "MANUAL_PLUS" ? (
          <section className="mk-section">
            <h3 className="mk-section__title">တန်ဖိုး</h3>
            <label className="mk-field">
              <span>တစ်ယူနစ်ကုန်ကျတန်ဖိုး</span>
              <input
                value={adjUnitCost}
                onChange={(e) => setAdjUnitCost(e.target.value)}
                placeholder="နောက်ဆုံးဝယ်ဈေးကို ကြိုဖြည့်နိုင်သည်"
              />
            </label>
            <div className="mk-line-foot">
              <Button variant="secondary" size="sm" onClick={() => void fillLastCost()}>
                နောက်ဆုံးဝယ်ဈေး
              </Button>
              <label className="mk-check">
                <input type="checkbox" checked={adjCostConfirmed} onChange={(e) => setAdjCostConfirmed(e.target.checked)} />
                <span>အတည်ပြုသည်</span>
              </label>
            </div>
          </section>
        ) : null}
      </Dialog>
    </div>
  );
}
