import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { canEditModule } from "../auth/access";
import { EntrySwitch } from "../components/EntrySwitch";
import { LocationSelect, useInventoryLocations } from "../components/LocationSelect";
import { initialLoanRows, LoanLineGrid, type LoanGridRow } from "../components/LoanLineGrid";
import { Badge, Button, ConfirmDialog, DataTable, DateRangeFilter, Dialog, EmptyState, FilterBar, TableWrap, type BadgeTone } from "../components/ui";
import { todayYangon } from "../lib/format";
import { useSessionBuyer } from "../lib/sessionBuyer";
import { useShopDefaults } from "../lib/shopDefaults";
import { isNegativeStockWarn, shortageMessage, type StockShortage } from "../lib/negativeStockUi";

type PartyType = "CUSTOMER" | "SUPPLIER";
type Party = { id: string; name: string };
type Buyer = { id: string; name: string };
type ItemUnit = { id: string; label: string; quantityInBase?: string };
type Item = { id: string; name: string; units: ItemUnit[] };
type LoanLine = {
  id: string;
  quantity: string;
  remainingQty: string;
  convertedQty: string;
  returnedQty: string;
  status: string;
  item: { name: string };
  unit: { label: string };
  buyer?: Party | null;
  saleLines?: Array<{ transactionId: string; transaction: { id: string; saleDate: string; sequence: number } }>;
  purchaseLines?: Array<{ transactionId: string; transaction: { id: string; purchaseDate: string; sequence: number } }>;
};
type LoanVoucher = {
  id: string;
  loanDate: string;
  sequence: number;
  customer?: Party | null;
  supplier?: Party | null;
  buyer?: Party | null;
  lines: LoanLine[];
};

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  OPEN: { label: "ကျန်ရှိ", tone: "warn" },
  PARTIAL: { label: "တစ်စိတ်", tone: "info" },
  CONVERTED: { label: "ရောင်း/ဝယ်ပြောင်းပြီး", tone: "ok" },
  RETURNED: { label: "ပြန်အပ်ပြီး", tone: "neutral" },
};

export function LoansPage({ partyType }: { partyType: PartyType }) {
  const { user } = useAuth();
  const sale = partyType === "CUSTOMER";
  const canEdit = canEditModule(user?.role, user?.permissions, sale ? "sales" : "purchases");
  const { defaults } = useShopDefaults();
  const me = useSessionBuyer();
  const { locations, defaultId } = useInventoryLocations();
  const [parties, setParties] = useState<Party[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [vouchers, setVouchers] = useState<LoanVoucher[]>([]);
  const [loanDate, setLoanDate] = useState(todayYangon());
  const headerEdited = useRef(false);
  const [sequence, setSequence] = useState(1);
  const [locationId, setLocationId] = useState("");
  const [rows, setRows] = useState<LoanGridRow[]>(() => initialLoanRows());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [pane, setPane] = useState<"entry" | "saved">("entry");
  const [savedFlash, setSavedFlash] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [convert, setConvert] = useState<{ lineId: string; qty: string; price: string; discount: string; date: string } | null>(null);
  const [editQty, setEditQty] = useState<{ lineId: string; qty: string } | null>(null);
  const [pendingReturn, setPendingReturn] = useState<{ lineId: string; qty: string } | null>(null);
  const [stockWarn, setStockWarn] = useState<StockShortage[] | null>(null);
  const [convertedLink, setConvertedLink] = useState<{ kind: "sale" | "purchase"; transactionId: string } | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ partyType });
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (partyFilter) qs.set("partyId", partyFilter);
    const [partyRows, itemRows, buyerRows, loans] = await Promise.all([
      api<Party[]>(sale ? "/api/customers" : "/api/suppliers"),
      api<Item[]>("/api/items"),
      api<Buyer[]>("/api/buyers"),
      api<LoanVoucher[]>(`/api/loans?${qs.toString()}`),
    ]);
    setParties(partyRows);
    setItems(itemRows);
    setBuyers(buyerRows);
    setVouchers(loans);
  }, [partyType, sale, from, to, partyFilter]);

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

  useEffect(() => {
    if (headerEdited.current) return;
    setLoanDate(defaults.suggestedDate);
  }, [defaults.suggestedDate]);

  useEffect(() => {
    setLocationId((prev) => prev || defaultId);
  }, [defaultId]);

  useEffect(() => {
    if (!me) return;
    setBuyers((prev) => (prev.some((row) => row.id === me.id) ? prev : [...prev, { id: me.id, name: me.name }]));
    setRows((prev) => prev.map((row) => (row.buyerId ? row : { ...row, buyerId: me.id, buyerText: me.name })));
  }, [me]);

  useEffect(() => {
    void load().catch((err) => setError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"));
  }, [load]);

  const listRows = useMemo(
    () =>
      vouchers.flatMap((voucher) =>
        voucher.lines.map((line) => ({
          voucher,
          line,
        })),
      ),
    [vouchers],
  );

  function resetGrid() {
    setRows(initialLoanRows(me));
    setLoanDate(defaults.suggestedDate || todayYangon());
    setSequence(1);
    setLocationId(defaultId);
    headerEdited.current = false;
    setError(null);
    setNotice(null);
    setCancelOpen(false);
  }

  async function saveLoan(confirmNegativeStock = false) {
    setError(null);
    setNotice(null);
    const filled = rows.filter((row) => row.partyId && row.itemId && row.unitId && row.quantity);
    if (!filled.length) {
      setError("အနည်းဆုံး တစ်ကြောင်း ဖြည့်ပါ");
      return;
    }
    const groups = new Map<string, LoanGridRow[]>();
    for (const row of filled) {
      const list = groups.get(row.partyId) ?? [];
      list.push(row);
      groups.set(row.partyId, list);
    }
    setSaving(true);
    try {
      for (const [partyId, group] of groups) {
        await api("/api/loans", {
          method: "POST",
          json: {
            partyType,
            customerId: sale ? partyId : undefined,
            supplierId: sale ? undefined : partyId,
            loanDate,
            // One sequence cannot serve several parties: the server numbers each one.
            sequence: groups.size === 1 ? sequence : undefined,
            locationId: locationId || undefined,
            buyerId: group[0]?.buyerId || me?.id || undefined,
            confirmNegativeStock: confirmNegativeStock || undefined,
            lines: group.map((row) => ({
              itemId: row.itemId,
              unitId: row.unitId,
              quantity: row.quantity,
              buyerId: row.buyerId || undefined,
            })),
          },
        });
        // Saved rows leave the grid, so a retry after a later failure cannot save them twice.
        setRows((current) => current.filter((row) => !group.includes(row)));
      }
      setStockWarn(null);
      setRows(initialLoanRows(me));
      setNotice("ချေးစာရင်းသိမ်းပြီး");
      setSavedFlash(true);
      await load();
    } catch (err) {
      if (isNegativeStockWarn(err)) {
        setStockWarn((err.shortages as StockShortage[]) ?? []);
        setError(shortageMessage((err.shortages as StockShortage[]) ?? []));
      } else {
        setError(err instanceof Error ? err.message : "မသိမ်းနိုင်ပါ");
      }
    } finally {
      setSaving(false);
    }
  }

  const helpId = sale ? "sale-loan-help" : "purchase-loan-help";

  return (
    <div className="book-entry loan-entry">
      <h2 className="visually-hidden">{sale ? "ချေးထုတ်စာရင်း" : "ချေးယူစာရင်း"}</h2>
      <div className="voucher-bar">
        <EntrySwitch kind={sale ? "sale" : "purchase"} />
        <label className="voucher-bar__field">
          <span>ရက်စွဲ</span>
          <input
            className="voucher-bar__date"
            type="date"
            value={loanDate}
            onChange={(e) => {
              headerEdited.current = true;
              setLoanDate(e.target.value);
            }}
          />
        </label>
        <label className="voucher-bar__field">
          <span>ဘောက်ချာအမှတ်စဉ်</span>
          <input className="voucher-bar__seq" type="number" min={1} value={sequence} onChange={(e) => setSequence(Number(e.target.value) || 1)} />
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
            aria-controls={helpId}
            title="အသုံးပြုပုံ"
            onClick={() => setHelpOpen((open) => !open)}
          >
            ?
          </button>
        </div>
      </div>
      {helpOpen && (
        <div className="book-help" id={helpId} role="dialog" aria-label="အသုံးပြုပုံ">
          <div className="book-help__bar">
            <strong>အသုံးပြုပုံ</strong>
            <button type="button" className="btn btn-ghost" onClick={() => setHelpOpen(false)}>
              ပိတ်မည်
            </button>
          </div>
          <p className="muted">
            {sale ? "ဖောက်သည်သို့ ချေးထုတ်စာရင်း။" : "ဖြန့်ဖြူးရောင်းချသူထံမှ ချေးယူစာရင်း။"} ရက်စွဲ၊ အမှတ်စဉ်၊ ဂိုဒေါင်ကို အပေါ်ဘားတွင် ထားပါ။
          </p>
          <p className="muted">↑↓=စာရင်းရွေး • Tab=ရွေးပြီး နောက်ကွက် • Enter=လိုင်းအောက် • အောက်က သိမ်းမည် ကိုနှိပ်ပြီး သိမ်းပါ</p>
        </div>
      )}
      {notice ? <p className="status-ok book-entry__flash">{notice}</p> : null}
      {error ? <p className="error book-entry__flash">{error}</p> : null}
      {convertedLink ? (
        <p className="status-ok book-entry__flash">
          ပြောင်းပြီးပါပြီ။{" "}
          <Link to={convertedLink.kind === "sale" ? `/sales/transactions/${convertedLink.transactionId}` : `/purchases/transactions/${convertedLink.transactionId}`}>
            ဘောက်ချာ ဖွင့်မည်
          </Link>
        </p>
      ) : null}
      {canEdit ? (
        <div className="loan-pane-switch" role="tablist" aria-label="ချေးစာမျက်နှာ">
          <button
            type="button"
            role="tab"
            id="loan-tab-entry"
            aria-selected={pane === "entry"}
            aria-controls="loan-pane-entry"
            className={pane === "entry" ? "active" : undefined}
            onClick={() => setPane("entry")}
          >
            ထည့်သွင်း
          </button>
          <button
            type="button"
            role="tab"
            id="loan-tab-saved"
            aria-selected={pane === "saved"}
            aria-controls="loan-pane-saved"
            className={[pane === "saved" ? "active" : "", savedFlash ? "loan-pane-switch__flash" : ""].filter(Boolean).join(" ") || undefined}
            onClick={() => {
              setPane("saved");
              setSavedFlash(false);
            }}
          >
            သိမ်းပြီးစာရင်း
            {savedFlash ? <span className="loan-saved-badge">အသစ်</span> : null}
          </button>
        </div>
      ) : null}
      {canEdit ? (
        <div
          id="loan-pane-entry"
          className="loan-pane"
          role="tabpanel"
          aria-labelledby="loan-tab-entry"
          hidden={pane !== "entry"}
        >
          <LoanLineGrid
            sale={sale}
            items={items}
            parties={parties}
            buyers={buyers}
            rows={rows}
            onRowsChange={setRows}
            currentBuyer={me}
            onSave={() => void saveLoan()}
            onCancel={() => setCancelOpen(true)}
            saving={saving}
            notice={notice}
            bannerError={error}
          />
        </div>
      ) : null}
      <section
        id="loan-pane-saved"
        className="loan-saved"
        role={canEdit ? "tabpanel" : undefined}
        aria-labelledby={canEdit ? "loan-tab-saved" : undefined}
        hidden={canEdit && pane !== "saved"}
      >
        <FilterBar>
          <DateRangeFilter
            from={from}
            to={to}
            onChange={(next) => {
              setFrom(next.from);
              setTo(next.to);
            }}
          />
          <label className="mk-field mk-field--filter">
            <span>{sale ? "ဖောက်သည်" : "ဖြန့်ဖြူးရောင်းချသူ"}</span>
            <select value={partyFilter} onChange={(e) => setPartyFilter(e.target.value)}>
              <option value="">အားလုံး</option>
              {parties.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        </FilterBar>
        {listRows.length === 0 ? (
          <EmptyState title="ချေးစာရင်း မရှိပါ" />
        ) : (
          <TableWrap>
            <DataTable>
              <thead>
                <tr>
                  <th>ရက်စွဲ</th>
                  <th>အမှတ်စဉ်</th>
                  <th>{sale ? "ဖောက်သည်" : "ဖြန့်ဖြူးရောင်းချသူ"}</th>
                  <th>{sale ? "ရောင်းပေးသူ" : "ဝယ်ပေးသူ"}</th>
                  <th>ပစ္စည်း</th>
                  <th>ယူနစ်</th>
                  <th>ကျန်</th>
                  <th>အခြေအနေ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {listRows.map(({ voucher, line }) => {
                  const status = STATUS[line.status] ?? { label: line.status, tone: "neutral" as const };
                  return (
                    <tr key={line.id}>
                      <td>{String(voucher.loanDate).slice(0, 10)}</td>
                      <td>{voucher.sequence}</td>
                      <td>{voucher.customer?.name ?? voucher.supplier?.name ?? "—"}</td>
                      <td>{line.buyer?.name ?? voucher.buyer?.name ?? "—"}</td>
                      <td>{line.item.name}</td>
                      <td>{line.unit.label}</td>
                      <td>{line.remainingQty}</td>
                      <td>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </td>
                      <td>
                        <div className="mk-row-actions">
                          {(line.saleLines ?? []).map((row) => (
                            <Link key={row.transactionId} to={`/sales/transactions/${row.transactionId}`}>
                              ရောင်း #{row.transaction.sequence}
                            </Link>
                          ))}
                          {(line.purchaseLines ?? []).map((row) => (
                            <Link key={row.transactionId} to={`/purchases/transactions/${row.transactionId}`}>
                              ဝယ် #{row.transaction.sequence}
                            </Link>
                          ))}
                          {canEdit && Number(line.remainingQty) > 0 ? (
                            <>
                              <Button size="sm" variant="secondary" onClick={() => setEditQty({ lineId: line.id, qty: line.remainingQty })}>
                                ပမာဏပြင်
                              </Button>
                              <Button size="sm" onClick={() => setConvert({ lineId: line.id, qty: line.remainingQty, price: "", discount: "0", date: defaults.suggestedDate || loanDate })}>
                                {sale ? "ရောင်းသို့ပြောင်း" : "ဝယ်သို့ပြောင်း"}
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setPendingReturn({ lineId: line.id, qty: line.remainingQty })}>
                                ပြန်အပ်
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableWrap>
        )}
      </section>
      <ConfirmDialog
        open={cancelOpen}
        title="မသိမ်းရသေးသော ချေးစာရင်းကို ပယ်ဖျက်မည်"
        body="ဤစာမျက်နှာရှိ မသိမ်းရသေးသော အတန်းများကိုသာ ရှင်းမည်။ သိမ်းပြီးသား စာရင်းကို မထိပါ။"
        confirmLabel="ပယ်ဖျက်မည်"
        tone="danger"
        onClose={() => setCancelOpen(false)}
        onConfirm={resetGrid}
      />
      <ConfirmDialog
        open={Boolean(stockWarn)}
        title="လက်ကျန်မလောက်ပါ"
        body={stockWarn ? shortageMessage(stockWarn) : ""}
        confirmLabel="ဆက်ချေးမည်"
        onClose={() => setStockWarn(null)}
        onConfirm={() => {
          setStockWarn(null);
          void saveLoan(true);
        }}
      />
      <Dialog
        open={Boolean(convert)}
        title={sale ? "ရောင်းသို့ပြောင်းမည်" : "ဝယ်သို့ပြောင်းမည်"}
        onClose={() => setConvert(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConvert(null)}>
              မလုပ်တော့
            </Button>
            <Button
              onClick={() => {
                if (!convert) return;
                void api<{ kind: "sale" | "purchase"; transactionId: string }>(`/api/loans/lines/${convert.lineId}/convert`, {
                  method: "POST",
                  json: { quantity: convert.qty, unitPrice: convert.price, discountPercent: convert.discount, date: convert.date },
                })
                  .then((result) => {
                    setConvertedLink(result);
                    return load();
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "မပြောင်းနိုင်ပါ"));
                setConvert(null);
              }}
            >
              ပြောင်းမည်
            </Button>
          </>
        }
      >
        {convert ? (
          <>
            <label className="mk-field">
              <span>အရေအတွက်</span>
              <input value={convert.qty} onChange={(e) => setConvert({ ...convert, qty: e.target.value })} data-mk-autofocus />
            </label>
            <label className="mk-field">
              <span>ဈေးနှုန်း</span>
              <input value={convert.price} onChange={(e) => setConvert({ ...convert, price: e.target.value })} />
            </label>
            <label className="mk-field">
              <span>ဈေးလျော့ %</span>
              <input value={convert.discount} onChange={(e) => setConvert({ ...convert, discount: e.target.value })} />
            </label>
            <label className="mk-field">
              <span>ရက်စွဲ</span>
              <input type="date" value={convert.date} onChange={(e) => setConvert({ ...convert, date: e.target.value })} />
            </label>
            <p className="mk-note">ငွေရှင်းပုံ — အကြွေး (ဘောက်ချာ default)</p>
          </>
        ) : null}
      </Dialog>
      <Dialog
        open={Boolean(editQty)}
        title="ချေးပမာဏ ပြင်မည်"
        onClose={() => setEditQty(null)}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditQty(null)}>
              မလုပ်တော့
            </Button>
            <Button
              onClick={() => {
                if (!editQty) return;
                void api(`/api/loans/lines/${editQty.lineId}`, { method: "PATCH", json: { remainingQty: editQty.qty } })
                  .then(() => load())
                  .catch((err) => setError(err instanceof Error ? err.message : "မပြင်နိုင်ပါ"));
                setEditQty(null);
              }}
            >
              ပြင်မည်
            </Button>
          </>
        }
      >
        {editQty ? (
          <label className="mk-field">
            <span>ကျန်အရေအတွက်</span>
            <input value={editQty.qty} onChange={(e) => setEditQty({ ...editQty, qty: e.target.value })} data-mk-autofocus />
          </label>
        ) : null}
      </Dialog>
      <Dialog
        open={Boolean(pendingReturn)}
        title="ပြန်အပ်မည်"
        onClose={() => setPendingReturn(null)}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingReturn(null)}>
              မလုပ်တော့
            </Button>
            <Button
              onClick={() => {
                if (!pendingReturn) return;
                void api(`/api/loans/lines/${pendingReturn.lineId}/return`, {
                  method: "POST",
                  json: { quantity: pendingReturn.qty },
                })
                  .then(() => load())
                  .catch((err) => setError(err instanceof Error ? err.message : "ပြန်မအပ်နိုင်ပါ"));
                setPendingReturn(null);
              }}
            >
              ပြန်အပ်မည်
            </Button>
          </>
        }
      >
        {pendingReturn ? (
          <label className="mk-field">
            <span>အရေအတွက်</span>
            <input value={pendingReturn.qty} onChange={(e) => setPendingReturn({ ...pendingReturn, qty: e.target.value })} data-mk-autofocus />
          </label>
        ) : null}
      </Dialog>
    </div>
  );
}
