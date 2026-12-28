import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { CellAutocomplete } from "../components/CellAutocomplete";
import { useAuth } from "../auth/AuthContext";
import { isReadOnlyRole } from "../auth/roles";
import { LocationSelect, useInventoryLocations, type InventoryLocation } from "../components/LocationSelect";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  InlineAlert,
  Num,
  PageHeader,
  Skeleton,
  SubTabs,
  TableWrap,
  useConfirm,
  useSubTab,
} from "../components/ui";
import { compareDecimal } from "../lib/decimalText";
import { fmtDate, fmtQty } from "../lib/format";
import { unitChoiceLabel } from "../lib/labels";
import { uid } from "../lib/uid";
import { useEntryDate } from "../lib/shopDefaults";

type OverviewRow = {
  itemId: string;
  item: { id: string; name: string; code: string | null };
  baseUnitLabel: string;
  total: string;
  byLocation: Record<string, string>;
};

type Overview = {
  locations: InventoryLocation[];
  rows: OverviewRow[];
};

type ItemUnit = { id: string; label: string; quantityInBase: string };
type Item = { id: string; name: string; code?: string | null; units: ItemUnit[] };

type DraftLine = { key: string; itemId: string; unitId: string; quantity: string };

type Transfer = {
  id: string;
  transferDate: string;
  sequence: number;
  note: string | null;
  fromLocation: { id: string; name: string };
  toLocation: { id: string; name: string };
  lines: Array<{
    id: string;
    quantity: string;
    item: { name: string };
    unit: { label: string };
  }>;
};

function kindLabel(kind: string) {
  return kind === "WAREHOUSE" ? "ဂိုဒေါင်" : "ဆိုင်";
}

function emptyLine(): DraftLine {
  return { key: uid("xfer"), itemId: "", unitId: "", quantity: "" };
}

function isNegative(value: string): boolean {
  const cmp = compareDecimal(value, "0");
  return cmp != null && cmp < 0;
}

export function InventoryPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const confirm = useConfirm();
  const tabs = [
    { id: "overview", label: "လက်ကျန်" },
    ...(!readOnly ? [{ id: "transfer", label: "လွှဲပြောင်း" }] : []),
    { id: "history", label: "လွှဲပြောင်းမှတ်တမ်း" },
    ...(!readOnly ? [{ id: "locations", label: "ဂိုဒေါင်စီမံမယ်" }] : []),
  ];
  const tab = useSubTab(tabs, "overview");
  const { locations, defaultId, reload: reloadLocations, error: locationError } = useInventoryLocations();
  const [names, setNames] = useState<Record<string, string>>({});
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<"SHOP" | "WAREHOUSE">("WAREHOUSE");
  const [savingLocationId, setSavingLocationId] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [query, setQuery] = useState("");
  const [stockOnly, setStockOnly] = useState(true);
  const [transferDate, setTransferDate] = useEntryDate();
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [board, catalog, history] = await Promise.all([
      api<Overview>("/api/inventory/overview"),
      api<Item[]>("/api/items"),
      api<Transfer[]>("/api/inventory/transfers"),
    ]);
    setOverview(board);
    setItems(catalog);
    setTransfers(history);
  }, []);

  useEffect(() => {
    let live = true;
    void load()
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : "ဖတ်မရပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [load]);

  useEffect(() => {
    if (!defaultId || locations.length === 0) return;
    setFromId((prev) => (locations.some((loc) => loc.id === prev) ? prev : defaultId));
    setToId((prev) => {
      if (locations.some((loc) => loc.id === prev)) return prev;
      return locations.find((loc) => loc.id !== defaultId)?.id || defaultId;
    });
  }, [defaultId, locations]);

  const boardLocations = overview?.locations ?? locations;

  useEffect(() => {
    setNames(Object.fromEntries(boardLocations.map((loc) => [loc.id, loc.name])));
  }, [boardLocations]);

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (overview?.rows ?? []).filter((row) => {
      if (stockOnly && Number(row.total) === 0) return false;
      if (!q) return true;
      return row.item.name.toLowerCase().includes(q) || (row.item.code ?? "").toLowerCase().includes(q);
    });
  }, [overview, query, stockOnly]);

  function patchLine(key: string, partial: Partial<DraftLine>) {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...partial } : line)));
  }

  function onHandAtFrom(itemId: string) {
    const row = overview?.rows.find((item) => item.itemId === itemId);
    return row?.byLocation[fromId] ?? "0";
  }

  async function retry() {
    setLoadError(null);
    setLoading(true);
    try {
      await load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "ဖတ်မရပါ");
    } finally {
      setLoading(false);
    }
  }

  async function saveTransfer() {
    setError(null);
    setMessage(null);
    const filled = lines.filter((line) => line.itemId && line.unitId && line.quantity.trim());
    if (!fromId || !toId) {
      setError("ထုတ်မယ့်နေရာနဲ့ သွင်းမယ့်နေရာ ရွေးပါ");
      return;
    }
    if (fromId === toId) {
      setError("ထုတ်မယ့်နေရာနဲ့ သွင်းမယ့်နေရာ မတူရပါ");
      return;
    }
    if (filled.length === 0) {
      setError("ပစ္စည်း အနည်းဆုံး တစ်ကြောင်း ဖြည့်ပါ");
      return;
    }
    setSaving(true);
    try {
      await api("/api/inventory/transfers", {
        method: "POST",
        json: {
          transferDate,
          fromLocationId: fromId,
          toLocationId: toId,
          note: note.trim() || null,
          lines: filled.map((line) => ({
            itemId: line.itemId,
            unitId: line.unitId,
            quantity: line.quantity.trim(),
          })),
        },
      });
      setLines([emptyLine()]);
      setNote("");
      setMessage("လွှဲပြောင်းပြီးပါပြီ။ လက်ကျန်ကို နေရာနှစ်ခုမှာ ပြင်ပြီးပါပြီ။");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "လွှဲပြောင်း မရပါ");
    } finally {
      setSaving(false);
    }
  }

  async function refreshLocations() {
    await Promise.all([load(), reloadLocations()]);
  }

  function startRename(id: string) {
    const current = boardLocations.find((loc) => loc.id === id)?.name ?? "";
    setNames((prev) => ({ ...prev, [id]: current }));
    setEditingLocationId(id);
  }

  function cancelRename(id: string) {
    const current = boardLocations.find((loc) => loc.id === id)?.name ?? "";
    setNames((prev) => ({ ...prev, [id]: current }));
    setEditingLocationId(null);
  }

  async function renameLocation(id: string) {
    const name = (names[id] ?? "").trim();
    const current = boardLocations.find((loc) => loc.id === id)?.name ?? "";
    if (!name) {
      setError("နာမည် ဖြည့်ပါ");
      return;
    }
    if (name === current) {
      setEditingLocationId(null);
      return;
    }
    setError(null);
    setMessage(null);
    setSavingLocationId(id);
    try {
      await api(`/api/inventory/locations/${id}`, { method: "PATCH", json: { name } });
      setMessage("နာမည်ပြောင်းပြီးပါပြီ။ အဝယ်၊ အရောင်း၊ လက်ကျန်တွေမှာ နာမည်အသစ်ပဲ ပေါ်ပါမယ်။");
      setEditingLocationId(null);
      await refreshLocations();
    } catch (e) {
      setError(e instanceof Error ? e.message : "နာမည် မပြောင်းနိုင်ပါ");
    } finally {
      setSavingLocationId(null);
    }
  }

  async function deleteLocation(id: string, name: string) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: `${name} ကို ဖျက်မလား?`,
    });
    if (!ok) return;
    setError(null);
    setMessage(null);
    setSavingLocationId(id);
    try {
      await api(`/api/inventory/locations/${id}`, { method: "DELETE" });
      setMessage("ဖျက်ပြီးပါပြီ။");
      if (editingLocationId === id) setEditingLocationId(null);
      await refreshLocations();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဖျက်မရပါ");
    } finally {
      setSavingLocationId(null);
    }
  }

  async function addLocation() {
    const name = newName.trim();
    if (!name) {
      setError("ဂိုဒေါင်အသစ် နာမည် ဖြည့်ပါ");
      return;
    }
    setError(null);
    setMessage(null);
    setSavingLocationId("new");
    try {
      await api("/api/inventory/locations", { method: "POST", json: { name, kind: newKind } });
      setNewName("");
      setAddOpen(false);
      setMessage("ဂိုဒေါင်အသစ် ထည့်ပြီးပါပြီ။ လက်ကျန်က သုညကနေ စပါတယ်။");
      await refreshLocations();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဂိုဒေါင်အသစ် မထည့်နိုင်ပါ");
    } finally {
      setSavingLocationId(null);
    }
  }

  async function removeTransfer(id: string) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: "ဒီလွှဲပြောင်းကို ဖျက်ပြီး လက်ကျန်ကို ပြန်ထားမလား?",
    });
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/inventory/transfers/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "ဖျက်မရပါ");
    }
  }

  return (
    <div className="desk mk-page">
      <div className="mk-sticky-head">
        <PageHeader
          title="ဂိုဒေါင်"
          help="ပင်ရင်းဆိုင်က ပုံမှန်ပါ။ အဝယ်ဝင်တာနဲ့ အရောင်းထွက်တာကို ရွေးထားတဲ့နေရာမှာ မှတ်ပါတယ်။ နေရာချင်းရွှေ့ရင် လွှဲပြောင်း တဘ်ကို သုံးပါ။ အရင်လက်ကျန်အားလုံးကို ပင်ရင်းဆိုင်မှာ ထားထားပါတယ်။"
        />
        <SubTabs tabs={tabs} defaultTab="overview" />
      </div>

      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button size="sm" onClick={() => void retry()}>
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {message ? (
        <InlineAlert tone="ok" onDismiss={() => setMessage(null)}>
          {message}
        </InlineAlert>
      ) : null}
      {error && !addOpen ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </InlineAlert>
      ) : null}
      {locationError && tab === "locations" ? <InlineAlert tone="danger">{locationError}</InlineAlert> : null}

      {tab === "overview" ? (
        loading && !overview ? (
          <Skeleton lines={6} />
        ) : (
          <>
            <div className="mk-inline-bar">
              <label className="mk-field mk-field--filter">
                <span>ရှာရန်</span>
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="အမည် / ကုဒ်" />
              </label>
              <label className="mk-check">
                <input type="checkbox" checked={stockOnly} onChange={(e) => setStockOnly(e.target.checked)} />
                <span>လက်ကျန်ရှိသောပစ္စည်းသာ</span>
              </label>
            </div>
            {visibleRows.length === 0 ? (
              (overview?.rows.length ?? 0) === 0 ? (
                <EmptyState
                  title="ပြစရာ မရှိသေးပါ"
                  body={
                    <>
                      အဖွင့်လက်ကျန်ထည့်ချင်ရင် <Link to="/stock">ပစ္စည်းလက်ကျန်စာရင်း</Link> မှာ အဖွင့်လက်ကျန် ချိန်ညှိပါ။
                    </>
                  }
                />
              ) : (
                <EmptyState title="မတွေ့ပါ" />
              )
            ) : (
              <TableWrap viewport>
                <DataTable compact>
                  <thead>
                    <tr>
                      <th className="mk-sticky-col">ပစ္စည်း</th>
                      {boardLocations.map((loc) => (
                        <th key={loc.id}>
                          <span className="mk-num">{loc.name}</span>
                        </th>
                      ))}
                      <th>
                        <span className="mk-num">စုစုပေါင်း</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.itemId}>
                        <td className="mk-sticky-col">
                          {row.item.name}
                          {row.baseUnitLabel ? <span className="mk-sub"> · {row.baseUnitLabel}</span> : null}
                        </td>
                        {boardLocations.map((loc) => {
                          const qty = row.byLocation[loc.id] ?? "0";
                          return (
                            <td key={loc.id}>
                              <Num mode="qty" value={qty} className={isNegative(qty) ? "mk-num--neg" : undefined} />
                            </td>
                          );
                        })}
                        <td>
                          <strong>
                            <Num mode="qty" value={row.total} className={isNegative(row.total) ? "mk-num--neg" : undefined} />
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </TableWrap>
            )}
          </>
        )
      ) : null}

      {tab === "transfer" && !readOnly ? (
        <div className="mk-stack">
          <div className="mk-voucher-bar">
            <label className="mk-field mk-field--date">
              <span>ရက်စွဲ</span>
              <input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} />
            </label>
            <label className="mk-field">
              <span>ထုတ်မယ့်နေရာ</span>
              <LocationSelect value={fromId} locations={locations} onChange={setFromId} />
            </label>
            <label className="mk-field">
              <span>သွင်းမယ့်နေရာ</span>
              <LocationSelect value={toId} locations={locations} onChange={setToId} />
            </label>
            <label className="mk-field mk-field--grow">
              <span>မှတ်ချက်</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <div className="mk-grid-scroll">
            <table className="data grid-table line-grid">
              <colgroup>
                <col />
                <col className="w-unit" />
                <col className="w-qty" />
                <col className="w-buyer" />
                <col className="w-actions-sm" />
              </colgroup>
              <thead>
                <tr>
                  <th>ပစ္စည်း</th>
                  <th>ယူနစ်</th>
                  <th className="num">ဦးရေ</th>
                  <th className="num" title="ထုတ်မယ့်နေရာ လက်ကျန်">
                    ထုတ်မယ့်နေရာ လက်ကျန်
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const item = items.find((row) => row.id === line.itemId);
                  const onHand = line.itemId ? onHandAtFrom(line.itemId) : null;
                  const onHandText = onHand == null ? "—" : fmtQty(onHand);
                  return (
                    <tr key={line.key}>
                      <td>
                        <CellAutocomplete
                          value={item?.name ?? ""}
                          options={items.map((row) => ({ id: row.id, label: row.name }))}
                          placeholder="အမျိုးအမည်..."
                          onSelect={(opt) => {
                            const next = items.find((row) => row.id === opt.id);
                            patchLine(line.key, { itemId: opt.id, unitId: next?.units[0]?.id ?? "" });
                          }}
                        />
                      </td>
                      <td>
                        <CellAutocomplete
                          disabled={!item}
                          value={
                            item?.units.find((unit) => unit.id === line.unitId)
                              ? unitChoiceLabel(item.units.find((unit) => unit.id === line.unitId)!, item.units)
                              : ""
                          }
                          options={(item?.units ?? []).map((unit) => ({
                            id: unit.id,
                            label: unitChoiceLabel(unit, item?.units),
                          }))}
                          placeholder="ယူနစ်..."
                          onSelect={(opt) => patchLine(line.key, { unitId: opt.id })}
                        />
                      </td>
                      <td className="num">
                        <input
                          value={line.quantity}
                          onChange={(e) => patchLine(line.key, { quantity: e.target.value })}
                          placeholder="0"
                          aria-label="ဦးရေ"
                        />
                      </td>
                      <td className="num">
                        <div className={onHand != null && isNegative(onHand) ? "amount-cell mk-num mk-num--neg" : "amount-cell"}>{onHandText}</div>
                      </td>
                      <td>
                        <Button
                          size="sm"
                          variant="danger-ghost"
                          aria-label="ဖျက်မယ်"
                          title="ဖျက်မယ်"
                          disabled={lines.length === 1}
                          onClick={() => setLines((prev) => prev.filter((row) => row.key !== line.key))}
                        >
                          <Trash2 size={16} aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mk-line-foot">
            <Button size="sm" variant="ghost" aria-label="လိုင်းထည့်မယ်" onClick={() => setLines((prev) => [...prev, emptyLine()])}>
              <Plus size={16} aria-hidden />
              လိုင်းထည့်မယ်
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void saveTransfer()}>
              {saving ? "သိမ်းနေသည်…" : "လွှဲမယ်"}
            </Button>
          </div>
        </div>
      ) : null}

      {tab === "history" ? (
        loading && transfers.length === 0 && !loadError ? (
          <Skeleton lines={5} />
        ) : transfers.length === 0 && !loadError ? (
          <EmptyState title="လွှဲပြောင်း မရှိသေးပါ" />
        ) : transfers.length === 0 ? null : (
          <TableWrap viewport>
            <DataTable compact>
              <thead>
                <tr>
                  <th>ရက်စွဲ</th>
                  <th>ထုတ်မယ့်နေရာ</th>
                  <th>သွင်းမယ့်နေရာ</th>
                  <th>ပစ္စည်း</th>
                  <th>မှတ်ချက်</th>
                  <th>
                    <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {fmtDate(row.transferDate)} #{row.sequence}
                    </td>
                    <td>{row.fromLocation.name}</td>
                    <td>{row.toLocation.name}</td>
                    <td className="mk-wrap">
                      {row.lines.map((line) => `${line.item.name} ${fmtQty(line.quantity)} ${line.unit.label}`).join("၊ ")}
                    </td>
                    <td>{row.note?.trim() ? row.note : "—"}</td>
                    <td>
                      {!readOnly && (
                        <Button size="sm" variant="danger-ghost" onClick={() => void removeTransfer(row.id)}>
                          ဖျက်မယ်
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableWrap>
        )
      ) : null}

      {tab === "locations" && !readOnly ? (
        <div className="mk-stack">
          <div className="mk-line-foot">
            <Button
              variant={editingLocationId ? "secondary" : "primary"}
              onClick={() => {
                setError(null);
                setAddOpen(true);
              }}
            >
              ဂိုဒေါင်အသစ်
            </Button>
          </div>
          {boardLocations.length === 0 ? (
            <EmptyState title="ဂိုဒေါင် မရှိသေးပါ" />
          ) : (
            <TableWrap>
              <DataTable compact>
                <thead>
                  <tr>
                    <th>အမည်</th>
                    <th>အမျိုးအစား</th>
                    <th>ပုံမှန်</th>
                    <th>
                      <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {boardLocations.map((loc) => {
                    const editing = editingLocationId === loc.id;
                    const draft = names[loc.id] ?? loc.name;
                    return (
                      <tr key={loc.id}>
                        <td>
                          {editing ? (
                            <input
                              value={draft}
                              aria-label={`${loc.name} နာမည်`}
                              autoFocus
                              onChange={(e) => setNames((prev) => ({ ...prev, [loc.id]: e.target.value }))}
                            />
                          ) : (
                            loc.name
                          )}
                        </td>
                        <td>
                          <Badge tone={loc.kind === "WAREHOUSE" ? "info" : "ok"}>{kindLabel(loc.kind)}</Badge>
                        </td>
                        <td>{loc.isDefault ? <Badge>ပုံမှန်</Badge> : "—"}</td>
                        <td>
                          <div className="mk-row-actions">
                            {editing ? (
                              <>
                                <Button size="sm" variant="primary" disabled={savingLocationId === loc.id} onClick={() => void renameLocation(loc.id)}>
                                  {savingLocationId === loc.id ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
                                </Button>
                                <Button size="sm" variant="secondary" onClick={() => cancelRename(loc.id)}>
                                  မလုပ်တော့ပါ
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button size="sm" variant="secondary" onClick={() => startRename(loc.id)}>
                                  ပြင်မယ်
                                </Button>
                                {!loc.isDefault && (
                                  <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    disabled={savingLocationId === loc.id}
                                    onClick={() => void deleteLocation(loc.id, loc.name)}
                                  >
                                    ဖျက်မယ်
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            </TableWrap>
          )}
        </div>
      ) : null}

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="ဂိုဒေါင်အသစ်"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" disabled={savingLocationId === "new"} onClick={() => void addLocation()}>
              {savingLocationId === "new" ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {addOpen && error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        <label className="mk-field">
          <span>အမည်</span>
          <input value={newName} onChange={(e) => setNewName(e.target.value)} data-mk-autofocus />
        </label>
        <label className="mk-field">
          <span>အမျိုးအစား</span>
          <select value={newKind} onChange={(e) => setNewKind(e.target.value as "SHOP" | "WAREHOUSE")}>
            <option value="SHOP">ဆိုင်</option>
            <option value="WAREHOUSE">ဂိုဒေါင်</option>
          </select>
        </label>
      </Dialog>
    </div>
  );
}
