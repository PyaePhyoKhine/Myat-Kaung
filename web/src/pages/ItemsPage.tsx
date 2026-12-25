import { useCallback, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { isReadOnlyRole } from "../auth/roles";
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
  TableWrap,
  useConfirm,
  type BadgeTone,
} from "../components/ui";
import { compareDecimal } from "../lib/decimalText";
import { fmtMoney, fmtQty } from "../lib/format";
import { downloadItemsWorkbook, parseItemWorkbook, type ItemExcelItem } from "../lib/itemExcel";
import { uid } from "../lib/uid";
import { ItemHistoryDialog } from "../components/ItemHistoryDialog";

type ItemUnit = {
  id: string;
  code: string;
  label: string;
  quantityInBase: string;
  purchasePrice: string;
  salePrice: string;
  sortOrder: number;
  locked?: boolean;
};

type Item = {
  id: string;
  code: string | null;
  name: string;
  units: ItemUnit[];
  /** Sum of stock ledger qty in base units (stock page). */
  onHandBase?: string;
  minQty?: string | null;
};

type ItemDraft = { name: string; code: string; minQty: string; units: ItemUnit[] };
type NewUnit = {
  key: string;
  name: string;
  quantityInBase: string;
  purchasePrice: string;
  salePrice: string;
};

type StockChip = "all" | "low" | "neg" | "zero";

const PAGE_SIZE = 20;

const STOCK_CHIPS: Array<{ id: StockChip; label: string }> = [
  { id: "all", label: "အားလုံး" },
  { id: "low", label: "လက်ကျန်နည်း" },
  { id: "neg", label: "လက်ကျန်အနုတ်" },
  { id: "zero", label: "လက်ကျန် ၀" },
];

function draftFromItem(it: Item): ItemDraft {
  return {
    name: it.name,
    code: it.code ?? "",
    minQty: it.minQty ?? "",
    units: it.units.map((u) => ({ ...u })),
  };
}

function starterUnits(): NewUnit[] {
  return [
    { key: uid("u"), name: "လုံး", quantityInBase: "1", purchasePrice: "0", salePrice: "0" },
    { key: uid("u"), name: "ပါကင်", quantityInBase: "6", purchasePrice: "0", salePrice: "0" },
    { key: uid("u"), name: "ဖာ", quantityInBase: "48", purchasePrice: "0", salePrice: "0" },
  ];
}

function baseUnitName(units: { label?: string; name?: string; quantityInBase: string }[]) {
  const hit = units.find((u) => Number(u.quantityInBase) === 1);
  const raw = hit?.label ?? hit?.name ?? units[0]?.label ?? units[0]?.name ?? "လုံး";
  return raw.trim() || "လုံး";
}

function roundPrice(n: number) {
  if (!Number.isFinite(n)) return "0";
  return String(Math.round(n * 100) / 100);
}

function vs(left: string | number | null | undefined, right: string): number | null {
  if (left == null || String(left).trim() === "") return compareDecimal("0", right);
  return compareDecimal(String(left), right);
}

function matchesChip(it: Item, chip: StockChip): boolean {
  const onHand = it.onHandBase ?? "0";
  const againstZero = vs(onHand, "0");
  if (chip === "neg") return againstZero != null && againstZero < 0;
  if (chip === "zero") return againstZero === 0;
  if (chip === "low") {
    const min = it.minQty?.trim() ?? "";
    if (!min) return false;
    const againstMin = vs(onHand, min);
    return againstMin != null && againstMin <= 0;
  }
  return true;
}

function stockBadge(it: Item): { label: string; tone: BadgeTone } | null {
  const againstZero = vs(it.onHandBase ?? "0", "0");
  if (againstZero != null && againstZero < 0) return { label: "အနုတ်", tone: "danger" };
  const min = it.minQty?.trim() ?? "";
  if (min) {
    const againstMin = vs(it.onHandBase ?? "0", min);
    if (againstMin != null && againstMin <= 0) return { label: "နည်း", tone: "warn" };
  }
  return null;
}

function unitChip(unit: { label: string; quantityInBase: string; salePrice: string }): string {
  const qty = fmtQty(unit.quantityInBase);
  const price = fmtMoney(unit.salePrice);
  const times = qty === "—" ? "" : ` ×${qty}`;
  const sale = price === "—" ? "" : ` · ရောင်း ${price}`;
  return `${unit.label}${times}${sale}`;
}

export function ItemsPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [search, setSearch] = useState("");
  const [stockChip, setStockChip] = useState<StockChip>("all");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [newUnits, setNewUnits] = useState<NewUnit[]>(starterUnits);
  const [scalePrices, setScalePrices] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [savingIds, setSavingIds] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({});
  const [page, setPage] = useState(1);
  const [historyItem, setHistoryItem] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    const data = await api<Item[]>("/api/items");
    setItems(data);
  }, []);

  useEffect(() => {
    let live = true;
    void load()
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [load]);

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const it of items) {
        if (!next[it.id]) next[it.id] = draftFromItem(it);
      }
      return next;
    });
  }, [items]);

  useEffect(() => {
    if (editingId && !items.some((it) => it.id === editingId)) setEditingId(null);
  }, [items, editingId]);

  function scaledUnits(units: NewUnit[], enabled: boolean) {
    if (!enabled) return units;
    const base = units.find((u) => Number(u.quantityInBase) === 1) ?? units[0];
    if (!base) return units;
    const p = Number(base.purchasePrice);
    const s = Number(base.salePrice);
    return units.map((u) => {
      if (u.key === base.key) return u;
      const q = Number(u.quantityInBase);
      if (!Number.isFinite(q) || q <= 0) return u;
      return {
        ...u,
        purchasePrice: Number.isFinite(p) ? roundPrice(p * q) : u.purchasePrice,
        salePrice: Number.isFinite(s) ? roundPrice(s * q) : u.salePrice,
      };
    });
  }

  function patchNewUnit(key: string, patch: Partial<NewUnit>, fromOwnPrice = false) {
    setNewUnits((prev) => {
      const next = prev.map((u) => (u.key === key ? { ...u, ...patch } : u));
      const base = next.find((u) => Number(u.quantityInBase) === 1) ?? next[0];
      if (fromOwnPrice && base && key !== base.key) return next;
      return scaledUnits(next, scalePrices);
    });
  }

  async function retry() {
    setLoadError(null);
    setLoading(true);
    try {
      await load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function importItems(file: File) {
    setError(null);
    setNotice(null);
    setImporting(true);
    try {
      const parsed = parseItemWorkbook(await file.arrayBuffer());
      if (parsed.items.length === 0) {
        setError(parsed.errors[0] ?? "Excel ထဲမှာ အမည်မရှိပါ။");
        return;
      }
      let created = 0;
      let unitsAdded = 0;
      let skipped = 0;
      const errors = [...parsed.errors];
      const chunkSize = 200;
      for (let i = 0; i < parsed.items.length; i += chunkSize) {
        const chunk = parsed.items.slice(i, i + chunkSize);
        const preview = await api<{ created: number; unitsAdded: number; skipped: number; errors: string[]; committed: boolean }>("/api/items/import", {
          method: "POST",
          json: { items: chunk satisfies ItemExcelItem[], commit: false },
        });
        if (preview.errors.length > 0) {
          errors.push(...preview.errors);
          continue;
        }
        const ok = await confirm({
          title: "Excel သွင်းမယ်",
          confirmLabel: "သိမ်းမယ်",
          body: `ပစ္စည်းအသစ် ${preview.created} ခု၊ ယူနစ်ထပ် ${preview.unitsAdded} ခု၊ ကျော် ${preview.skipped} ခု။ သိမ်းမလား။`,
        });
        if (!ok) continue;
        const result = await api<{ created: number; unitsAdded: number; skipped: number; errors: string[] }>("/api/items/import", {
          method: "POST",
          json: { items: chunk satisfies ItemExcelItem[], commit: true },
        });
        created += result.created;
        unitsAdded += result.unitsAdded;
        skipped += result.skipped;
        errors.push(...result.errors);
      }
      await load();
      const parts = [`ပစ္စည်းအသစ် ${created.toLocaleString()} ခု။`];
      if (unitsAdded > 0) parts.push(`ရှိပြီးသားပစ္စည်းမှာ ယူနစ် ${unitsAdded.toLocaleString()} ခု ထပ်ထည့်ထားပါတယ်။ အခြေခံယူနစ်ကို မပြင်ပါ။`);
      if (skipped > 0) parts.push(`ယူနစ်အသစ်မရှိတဲ့ ${skipped.toLocaleString()} ခုကို ကျော်ထားပါတယ်။`);
      const extra = errors.length > 0 ? ` ပြဿနာ ${errors.length} ခု။ ${errors.slice(0, 3).join(" ")}` : "";
      setNotice(`${parts.join(" ")}${extra}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Excel သွင်း မရပါ");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function createItem() {
    setError(null);
    try {
      if (!name.trim()) {
        setError("အမျိုးအမည် ဖြည့်ရန်လိုအပ်ပါတယ်");
        return;
      }
      if (newUnits.length === 0) {
        setError("ယူနစ် အနည်းဆုံး တစ်ခု ထည့်ပါ");
        return;
      }
      const used = new Set<string>();
      const units: Array<{
        code: string;
        label: string;
        quantityInBase: string;
        purchasePrice: number;
        salePrice: number;
        sortOrder: number;
      }> = [];
      let hasBase = false;
      for (let i = 0; i < newUnits.length; i += 1) {
        const u = newUnits[i];
        const label = u.name.trim();
        const q = Number(u.quantityInBase);
        const p = Number(u.purchasePrice);
        const s = Number(u.salePrice);
        if (!label) {
          setError(`ယူနစ်အတန်း ${i + 1}: အမည် ဖြည့်ပါ (ဥပမာ လုံး / ပါကင် / ဖာ)`);
          return;
        }
        if (!Number.isFinite(q) || q <= 0) {
          setError(`${label}: ဦးရေ မှန်ကန်စွာ ဖြည့်ပါ`);
          return;
        }
        if (q === 1) hasBase = true;
        if (!Number.isFinite(p) || p < 0 || !Number.isFinite(s) || s < 0) {
          setError(`${label}: ဝယ်ဈေး/ရောင်းဈေး မှန်ကန်စွာ ဖြည့်ပါ`);
          return;
        }
        let unitCode = label.toLowerCase();
        let n = 2;
        while (used.has(unitCode)) unitCode = `${label.toLowerCase()}-${n++}`;
        used.add(unitCode);
        units.push({
          code: unitCode,
          label,
          quantityInBase: u.quantityInBase.trim(),
          purchasePrice: p,
          salePrice: s,
          sortOrder: i,
        });
      }
      if (!hasBase) {
        setError("အခြေခံယူနစ် (ဥပမာ လုံး) ကို 1 ထားပါ။ ပါကင်နဲ့ ဖာ က အဲဒီဦးရေနဲ့ ပြောပါ။");
        return;
      }
      await api("/api/items", {
        method: "POST",
        json: { name, code: code || null, units },
      });
      setName("");
      setCode("");
      setNewUnits(starterUnits());
      setScalePrices(true);
      setCreateOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "မအောင်မြင်ပါ");
    }
  }

  async function removeItem(id: string) {
    const ok = await confirm({
      title: "ဖျက်မယ်",
      tone: "danger",
      confirmLabel: "ဖျက်မယ်",
      body: "ဒီပစ္စည်းနဲ့ ယူနစ်အားလုံးကို ဖျက်မလား?",
    });
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/items/${id}`, { method: "DELETE" });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (editingId === id) setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "မအောင်မြင်ပါ");
    }
  }

  function updateDraft(itemId: string, patch: Partial<ItemDraft>) {
    setDrafts((prev) => ({ ...prev, [itemId]: { ...prev[itemId], ...patch } }));
  }

  function updateUnit(itemId: string, idx: number, patch: Partial<ItemUnit>) {
    const d = drafts[itemId];
    if (!d) return;
    const units = [...d.units];
    units[idx] = { ...units[idx], ...patch };
    updateDraft(itemId, { units });
  }

  function addUnit(itemId: string) {
    const d = drafts[itemId];
    if (!d) return;
    const i = d.units.length + 1;
    updateDraft(itemId, {
      units: [
        ...d.units,
        {
          id: uid("new"),
          code: `u${i}`,
          label: "",
          quantityInBase: "1",
          purchasePrice: "0",
          salePrice: "0",
          sortOrder: d.units.length,
        },
      ],
    });
  }

  function removeUnit(itemId: string, idx: number) {
    const d = drafts[itemId];
    if (!d || d.units.length <= 1 || d.units[idx]?.locked) return;
    updateDraft(itemId, { units: d.units.filter((_, i) => i !== idx) });
  }

  async function saveItemAll(itemId: string) {
    const d = drafts[itemId];
    if (!d) return;
    setError(null);
    setSavingIds((prev) => ({ ...prev, [itemId]: true }));
    try {
      if (!d.name.trim()) {
        setError("အမည် ဖြည့်ပါ။");
        return;
      }
      if (d.units.length === 0) {
        setError("ယူနစ် အနည်းဆုံး တစ်ခု ထည့်ပါ။");
        return;
      }
      const codeSet = new Set<string>();
      for (let i = 0; i < d.units.length; i += 1) {
        const u = d.units[i];
        const unitCode = u.code.trim().toLowerCase();
        const label = u.label.trim();
        const q = Number(u.quantityInBase);
        const p = Number(u.purchasePrice);
        const s = Number(u.salePrice);
        if (!unitCode) {
          setError(`ယူနစ်အတန်း ${i + 1}: ကုဒ် မရှိပါ။`);
          return;
        }
        if (codeSet.has(unitCode)) {
          setError(`ယူနစ်အတန်း ${i + 1}: ကုဒ် ထပ်နေသည်။`);
          return;
        }
        codeSet.add(unitCode);
        if (!label) {
          setError(`ယူနစ်အတန်း ${i + 1}: ယူနစ်အမည် ဖြည့်ပါ။`);
          return;
        }
        if (!Number.isFinite(q) || q <= 0) {
          setError(`ယူနစ်အတန်း ${i + 1}: အခြေခံဦးရေ မှန်ကန်စွာ ဖြည့်ပါ။`);
          return;
        }
        if (!Number.isFinite(p) || p < 0 || !Number.isFinite(s) || s < 0) {
          setError(`ယူနစ်အတန်း ${i + 1}: ဝယ်ဈေး/ရောင်းဈေး မှန်ကန်စွာ ဖြည့်ပါ။`);
          return;
        }
      }
      await api(`/api/items/${itemId}`, {
        method: "PATCH",
        json: { name: d.name, code: d.code || null, minQty: d.minQty.trim() === "" ? null : d.minQty },
      });
      await api(`/api/items/${itemId}/units`, {
        method: "PUT",
        json: {
          units: d.units.map((u, i) => ({
            code: u.code || `u${i + 1}`,
            label: u.label || `ယူနစ် ${i + 1}`,
            quantityInBase: (u.quantityInBase || "1").trim(),
            purchasePrice: Number(u.purchasePrice || "0"),
            salePrice: Number(u.salePrice || "0"),
            sortOrder: i,
          })),
        },
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      await load();
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "မအောင်မြင်ပါ");
    } finally {
      setSavingIds((prev) => ({ ...prev, [itemId]: false }));
    }
  }

  function closeEdit() {
    const it = items.find((row) => row.id === editingId);
    if (it) setDrafts((prev) => ({ ...prev, [it.id]: draftFromItem(it) }));
    setEditingId(null);
    setError(null);
  }

  const filteredItems = items.filter((it) => {
    const q = search.trim().toLowerCase();
    const matchesQuery = !q || it.name.toLowerCase().includes(q) || (it.code ?? "").toLowerCase().includes(q);
    return matchesQuery && matchesChip(it, stockChip);
  });
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const pageStart = (page - 1) * PAGE_SIZE;
  const pagedItems = filteredItems.slice(pageStart, pageStart + PAGE_SIZE);
  const rangeFrom = filteredItems.length === 0 ? 0 : pageStart + 1;
  const rangeTo = Math.min(pageStart + PAGE_SIZE, filteredItems.length);
  const editing = editingId ? items.find((it) => it.id === editingId) ?? null : null;
  const editingDraft = editing ? drafts[editing.id] ?? draftFromItem(editing) : null;

  useEffect(() => {
    setPage(1);
  }, [search, stockChip]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const baseForNew = baseUnitName(newUnits.map((x) => ({ name: x.name, quantityInBase: x.quantityInBase })));

  return (
    <div className="desk mk-page">
      <PageHeader
        title="ပစ္စည်းစာရင်း"
        help="ယူနစ်တစ်ခုချင်းစီမှာ အခြေခံ (လုံး) ဘယ်နှစ်ခုပါလဲ ဆိုတာ ရေးပါ။ ဥပမာ မိဂသီက ဖာ 48၊ ပါကင် 6။ ထွန်းရွှေဝါက ဖာ 24၊ ပါကင် 12။"
      />
      <FilterBar>
        <label className="mk-field mk-field--filter">
          <span className="mk-sr">ရှာရန်</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ရှာရန် — အမည် / ကုဒ်"
            aria-label="ရှာရန် — အမည် / ကုဒ်"
          />
        </label>
        <div className="mk-chips" role="group" aria-label="လက်ကျန်စစ်">
          {STOCK_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={stockChip === chip.id ? "mk-chip is-on" : "mk-chip"}
              aria-pressed={stockChip === chip.id}
              onClick={() => setStockChip(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="mk-bar-end">
          <Button variant="secondary" onClick={() => downloadItemsWorkbook(items)}>
            Excel ထုတ်မယ်
          </Button>
          {!readOnly && (
            <>
              <Button variant="secondary" disabled={importing} onClick={() => fileRef.current?.click()}>
                {importing ? "သွင်းနေသည်…" : "Excel သွင်းမယ်"}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                hidden
                aria-label="Excel သွင်းမယ်"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importItems(file);
                }}
              />
            </>
          )}
          <Button
            variant="primary"
            onClick={() => {
              setError(null);
              setEditingId(null);
              setCreateOpen(true);
            }}
          >
            ပစ္စည်းအသစ်
          </Button>
        </div>
      </FilterBar>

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
      {notice ? (
        <InlineAlert tone="ok" onDismiss={() => setNotice(null)}>
          {notice}
        </InlineAlert>
      ) : null}
      {error && !createOpen && !editing ? (
        <InlineAlert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </InlineAlert>
      ) : null}

      <div className="mk-table-card">
        {loading ? (
          <Skeleton lines={6} />
        ) : loadError && items.length === 0 ? null : pagedItems.length === 0 ? (
          <EmptyState title={items.length === 0 ? "ပစ္စည်း မရှိသေးပါ" : "မတွေ့ပါ"} />
        ) : (
          <TableWrap viewport>
            <DataTable compact>
              <thead>
                <tr>
                  <th>ကုဒ်</th>
                  <th>အမည်</th>
                  <th>
                    <span className="mk-num">လက်ကျန်</span>
                  </th>
                  <th>ယူနစ်</th>
                  <th>
                    <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagedItems.map((it) => {
                  const badge = stockBadge(it);
                  const negative = vs(it.onHandBase ?? "0", "0");
                  return (
                    <tr key={it.id}>
                      <td>{it.code || "—"}</td>
                      <td>{it.name}</td>
                      <td>
                        <span className="mk-num-badge">
                          <Num mode="qty" value={it.onHandBase ?? "0"} className={negative != null && negative < 0 ? "mk-num--neg" : undefined} />
                          {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
                        </span>
                      </td>
                      <td className="mk-wrap">
                        {it.units.length === 0 ? (
                          "—"
                        ) : (
                          <span className="mk-pills">
                            {it.units.map((unit) => (
                              <span key={unit.id} className="mk-pill" title={unitChip(unit)}>
                                {unitChip(unit)}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="mk-row-actions">
                          <Button size="sm" variant="secondary" onClick={() => setHistoryItem({ id: it.id, name: it.name })}>
                            History
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setError(null);
                              setCreateOpen(false);
                              setDrafts((prev) => ({ ...prev, [it.id]: draftFromItem(it) }));
                              setEditingId(it.id);
                            }}
                          >
                            ပြင်မယ်
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableWrap>
        )}
        <div className="mk-pager">
          <span className="mk-num">
            {filteredItems.length === 0 ? "0 / 0" : `${rangeFrom}–${rangeTo} / ${filteredItems.length}`}
          </span>
          <div className="mk-pager__nav">
            <Button size="sm" variant="secondary" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
              ရှေ့သို့
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
              နောက်သို့
            </Button>
          </div>
        </div>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="ပစ္စည်းအသစ်"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" type="submit" form="mk-item-create">
              သိမ်းမယ်
            </Button>
          </>
        }
      >
        <form
          id="mk-item-create"
          onSubmit={(event) => {
            event.preventDefault();
            void createItem();
          }}
        >
          {createOpen && error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          <div className="mk-grid-2">
            <label className="mk-field">
              <span>အမည်</span>
              <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="မိဂသီ အကြောပြေလိမ်းဆေး" data-mk-autofocus />
            </label>
            <label className="mk-field">
              <span>ကုဒ်</span>
              <input value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
          </div>
          <TableWrap>
            <DataTable compact>
              <thead>
                <tr>
                  <th>ယူနစ်</th>
                  <th>၁ ခုမှာ အခြေခံ ဘယ်နှစ်ခု</th>
                  <th>ဝယ်ဈေး</th>
                  <th>ရောင်းဈေး</th>
                  <th>
                    <span className="mk-sr">ဖျက်မယ်</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {newUnits.map((u) => {
                  const q = Number(u.quantityInBase);
                  const hint =
                    u.name.trim() && Number.isFinite(q) && q > 0
                      ? q === 1
                        ? `1 ${u.name.trim()} = အခြေခံ`
                        : `1 ${u.name.trim()} = ${Number.isInteger(q) ? q : q} ${baseForNew}`
                      : "";
                  return (
                    <tr key={u.key}>
                      <td>
                        <input value={u.name} onChange={(e) => patchNewUnit(u.key, { name: e.target.value })} placeholder="လုံး" aria-label="ယူနစ်" />
                      </td>
                      <td>
                        <input
                          value={u.quantityInBase}
                          onChange={(e) => patchNewUnit(u.key, { quantityInBase: e.target.value })}
                          aria-label="၁ ခုမှာ အခြေခံ ဘယ်နှစ်ခု"
                        />
                        {hint ? <div className="mk-field__hint">{hint}</div> : null}
                      </td>
                      <td>
                        <input
                          value={u.purchasePrice}
                          onChange={(e) => patchNewUnit(u.key, { purchasePrice: e.target.value }, true)}
                          aria-label="ဝယ်ဈေး"
                        />
                      </td>
                      <td>
                        <input value={u.salePrice} onChange={(e) => patchNewUnit(u.key, { salePrice: e.target.value }, true)} aria-label="ရောင်းဈေး" />
                      </td>
                      <td>
                        <Button
                          size="sm"
                          variant="danger-ghost"
                          aria-label="ဖျက်မယ်"
                          title="ဖျက်မယ်"
                          disabled={newUnits.length <= 1}
                          onClick={() => setNewUnits((prev) => scaledUnits(prev.filter((x) => x.key !== u.key), scalePrices))}
                        >
                          <Trash2 size={16} aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableWrap>
          <div className="mk-line-foot">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setNewUnits((prev) =>
                  scaledUnits(
                    [
                      ...prev,
                      {
                        key: uid("u"),
                        name: "",
                        quantityInBase: "1",
                        purchasePrice: "0",
                        salePrice: "0",
                      },
                    ],
                    scalePrices,
                  ),
                )
              }
            >
              + ယူနစ်ထည့်
            </Button>
            <label className="mk-check">
              <input
                type="checkbox"
                checked={scalePrices}
                onChange={(e) => {
                  const on = e.target.checked;
                  setScalePrices(on);
                  if (on) setNewUnits((prev) => scaledUnits(prev, true));
                }}
              />
              <span>ဝယ်/ရောင်းဈေးကို ဦးရေနဲ့ မြှောက်</span>
            </label>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(editing && editingDraft)}
        onClose={closeEdit}
        title={editing ? editing.name : "ပြင်မယ်"}
        size="lg"
        side="right"
        footer={
          editing && editingDraft ? (
            <>
              <Button variant="danger-ghost" className="mk-foot-start" disabled={savingIds[editing.id]} onClick={() => void removeItem(editing.id)}>
                ဖျက်မယ်
              </Button>
              <Button variant="secondary" onClick={closeEdit}>
                မလုပ်တော့ပါ
              </Button>
              <Button variant="primary" disabled={savingIds[editing.id]} onClick={() => void saveItemAll(editing.id)}>
                {savingIds[editing.id] ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
              </Button>
            </>
          ) : null
        }
      >
        {editing && editingDraft ? (
          <>
            {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
            <p className="mk-note">လက်ကျန် {fmtQty(editing.onHandBase ?? "0")}</p>
            <div className="mk-grid-2">
              <label className="mk-field">
                <span>အမည်</span>
                <input value={editingDraft.name} onChange={(e) => updateDraft(editing.id, { name: e.target.value })} data-mk-autofocus />
              </label>
              <label className="mk-field">
                <span>ကုဒ်</span>
                <input value={editingDraft.code} onChange={(e) => updateDraft(editing.id, { code: e.target.value })} />
              </label>
              <label className="mk-field mk-span-2">
                <span>အနည်းဆုံးလက်ကျန်</span>
                <input value={editingDraft.minQty} onChange={(e) => updateDraft(editing.id, { minQty: e.target.value })} inputMode="decimal" />
                <span className="mk-field__hint">မထည့်လို့ရ — ထည့်ထားမှ ဒီနေ့စာမျက်နှာမှာ သတိပေးမည်</span>
              </label>
            </div>
            <TableWrap>
              <DataTable compact>
                <thead>
                  <tr>
                    <th>ယူနစ်</th>
                    <th>၁ ခုမှာ အခြေခံ ဘယ်နှစ်ခု</th>
                    <th>ဝယ်ဈေး</th>
                    <th>ရောင်းဈေး</th>
                    <th>
                      <span className="mk-sr">လုပ်ဆောင်ချက်</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {editingDraft.units.map((u, idx) => (
                    <tr key={u.id}>
                      <td>
                        <input
                          value={u.label}
                          disabled={Boolean(u.locked)}
                          onChange={(e) => updateUnit(editing.id, idx, { label: e.target.value })}
                          placeholder="ဖာ"
                          aria-label="ယူနစ်"
                        />
                      </td>
                      <td>
                        <input
                          value={String(u.quantityInBase)}
                          disabled={Boolean(u.locked)}
                          onChange={(e) => updateUnit(editing.id, idx, { quantityInBase: e.target.value })}
                          aria-label="၁ ခုမှာ အခြေခံ ဘယ်နှစ်ခု"
                        />
                      </td>
                      <td>
                        <input
                          value={String(u.purchasePrice)}
                          onChange={(e) => updateUnit(editing.id, idx, { purchasePrice: e.target.value })}
                          aria-label="ဝယ်ဈေး"
                        />
                      </td>
                      <td>
                        <input
                          value={String(u.salePrice)}
                          onChange={(e) => updateUnit(editing.id, idx, { salePrice: e.target.value })}
                          aria-label="ရောင်းဈေး"
                        />
                      </td>
                      <td>
                        {u.locked ? (
                          <span className="mk-tip" title="သုံးပြီးသား — ယူနစ်အမည်နှင့် အချိုးကို မပြင်ရ၊ ဈေးကို ပြင်နိုင်သည်">
                            <Badge>သုံးပြီး</Badge>
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            variant="danger-ghost"
                            aria-label="ဖျက်မယ်"
                            title="ဖျက်မယ်"
                            disabled={editingDraft.units.length <= 1}
                            onClick={() => removeUnit(editing.id, idx)}
                          >
                            <Trash2 size={16} aria-hidden />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </TableWrap>
            <Button variant="ghost" onClick={() => addUnit(editing.id)}>
              + ယူနစ်ထည့်
            </Button>
          </>
        ) : null}
      </Dialog>
      {historyItem ? <ItemHistoryDialog item={historyItem} onClose={() => setHistoryItem(null)} /> : null}
    </div>
  );
}
