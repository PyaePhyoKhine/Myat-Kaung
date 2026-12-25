import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { isReadOnlyRole } from "../auth/roles";
import { downloadPartyWorkbook, parsePartyWorkbook, type PartyExcelRow } from "../lib/partyExcel";

type Customer = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  accountReceivable?: string;
};

function fmtMoney(s: string | undefined) {
  const n = Number(s ?? 0);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function CustomersPage() {
  const { user } = useAuth();
  const readOnly = isReadOnlyRole(user?.role);
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Customer[]>([]);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Customer | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const qs = debouncedSearch ? `?search=${encodeURIComponent(debouncedSearch)}` : "";
    setRows(await api<Customer[]>(`/api/customers${qs}`));
  }, [debouncedSearch]);

  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);

  async function exportAll() {
    const all = await api<Customer[]>("/api/customers");
    downloadPartyWorkbook(all, "customers.xlsx", "Customers");
  }

  async function importRows(file: File) {
    setError(null);
    setNotice(null);
    setImporting(true);
    try {
      const parsed = parsePartyWorkbook(await file.arrayBuffer());
      if (parsed.rows.length === 0) {
        setError(parsed.errors[0] ?? "Excel ထဲမှာ အမည်မရှိပါ။");
        return;
      }
      let created = 0;
      let updated = 0;
      let skipped = 0;
      const chunkSize = 200;
      for (let i = 0; i < parsed.rows.length; i += chunkSize) {
        const chunk = parsed.rows.slice(i, i + chunkSize);
        const preview = await api<{ created: number; updated: number; skipped: number; errors?: string[] }>("/api/customers/import", {
          method: "POST",
          json: { rows: chunk satisfies PartyExcelRow[], commit: false },
        });
        if (preview.errors && preview.errors.length > 0) {
          throw new Error(preview.errors.slice(0, 3).join(" "));
        }
        if (!window.confirm(`ဖောက်သည် အသစ် ${preview.created}၊ ပြင် ${preview.updated}၊ ကျော် ${preview.skipped}။ သိမ်းမလား။`)) continue;
        const result = await api<{ created: number; updated: number; skipped: number }>("/api/customers/import", {
          method: "POST",
          json: { rows: chunk satisfies PartyExcelRow[], commit: true },
        });
        created += result.created;
        updated += result.updated;
        skipped += result.skipped;
      }
      await load();
      setNotice(`အသစ် ${created.toLocaleString()} ခု။ ပြင်ထားတာ ${updated.toLocaleString()} ခု။ ကျော်ထားတာ ${skipped.toLocaleString()} ခု။`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/customers", {
        method: "POST",
        json: { name, phone: phone || null, address: address || null },
      });
      setName("");
      setPhone("");
      setAddress("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    }
  }

  async function saveEdit() {
    if (!editing) return;
    setError(null);
    try {
      await api(`/api/customers/${editing.id}`, {
        method: "PATCH",
        json: {
          name: editing.name,
          phone: editing.phone,
          address: editing.address,
        },
      });
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    }
  }

  async function remove(id: string) {
    if (!confirm("ဖျက်မလား?")) return;
    setError(null);
    try {
      await api(`/api/customers/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    }
  }

  return (
    <div>
      <div className="topbar">
        <h2 style={{ margin: 0 }}>ဝယ်သူ/ဖောက်သည်</h2>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button type="button" className="btn btn-export" onClick={() => void exportAll()}>
            Export
          </button>
          {!readOnly && (
            <>
              <button type="button" className="btn btn-primary" disabled={importing} onClick={() => fileRef.current?.click()}>
                {importing ? "Import..." : "Import"}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importRows(file);
                }}
              />
            </>
          )}
        </div>
      </div>
      {notice && <p className="muted">{notice}</p>}
      <div className="card" style={{ marginBottom: "1rem" }}>
        <h3 style={{ marginTop: 0 }}>အသစ်ထည့်မယ်</h3>
        <form onSubmit={create}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.75rem",
              alignItems: "flex-end",
              marginBottom: "0.75rem",
            }}
          >
            <div className="field" style={{ flex: "1 1 10rem", marginBottom: 0 }}>
              <label>အမည် *</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field" style={{ flex: "1 1 8rem", marginBottom: 0 }}>
              <label>ဖုန်း</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="field" style={{ flex: "2 1 12rem", marginBottom: 0 }}>
              <label>လိပ်စာ</label>
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="လိပ်စာ" />
            </div>
            <button type="submit" className="btn btn-primary" style={{ marginBottom: "0.2rem" }}>
              Save
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </form>
      </div>
      <div className="card">
        <div className="field" style={{ marginBottom: "0.75rem" }}>
          <label>ရှာရန် (အမည် / ဖုန်း / လိပ်စာ)</label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ဥပမာ: ဖောက်သည် / 09…"
          />
        </div>
        <table className="data line-grid">
          <colgroup>
            <col />
            <col className="w-phone" />
            <col className="w-note" />
            <col className="w-actions-sm" />
          </colgroup>
          <thead>
            <tr>
              <th>အမည်</th>
              <th>ဖုန်း</th>
              <th style={{ textAlign: "right" }}>ရရန်ကျန်</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>{c.phone ?? "—"}</td>
                <td style={{ textAlign: "right" }}>{fmtMoney(c.accountReceivable)}</td>
                <td>
                  <button type="button" className="btn btn-save" onClick={() => setEditing({ ...c })}>
                    Edit
                  </button>{" "}
                  <button type="button" className="btn btn-delete" onClick={() => void remove(c.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <div
          role="dialog"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgb(15 23 42 / 0.45)",
            display: "grid",
            placeItems: "center",
            padding: "1rem",
          }}
        >
          <div className="card" style={{ width: "100%", maxWidth: 720 }}>
            <h3 style={{ marginTop: 0 }}>Edit</h3>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                alignItems: "flex-end",
                marginBottom: "0.75rem",
              }}
            >
              <div className="field" style={{ flex: "1 1 10rem", marginBottom: 0 }}>
                <label>အမည်</label>
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </div>
              <div className="field" style={{ flex: "1 1 8rem", marginBottom: 0 }}>
                <label>ဖုန်း</label>
                <input
                  value={editing.phone ?? ""}
                  onChange={(e) => setEditing({ ...editing, phone: e.target.value || null })}
                />
              </div>
              <div className="field" style={{ flex: "2 1 12rem", marginBottom: 0 }}>
                <label>လိပ်စာ</label>
                <input
                  value={editing.address ?? ""}
                  onChange={(e) => setEditing({ ...editing, address: e.target.value || null })}
                  placeholder="လိပ်စာ"
                />
              </div>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => void saveEdit()}>
              Save
            </button>{" "}
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
