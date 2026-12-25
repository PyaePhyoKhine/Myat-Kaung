import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import { isAdminRole } from "../auth/roles";
import { PasswordInput } from "../components/PasswordInput";
import { useSessionBuyer } from "../lib/sessionBuyer";

type BuyerAccount = { id: string; email: string; name: string | null; role?: string };
type Buyer = {
  id: string;
  name: string;
  phone: string | null;
  userId: string | null;
  user: BuyerAccount | null;
};

export function BuyersPage() {
  const { user, refresh } = useAuth();
  const me = useSessionBuyer();
  const [rows, setRows] = useState<Buyer[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Buyer | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setRows(await api<Buyer[]>("/api/buyers"));
  }, []);

  useEffect(() => {
    void load().catch((e) => setError(String(e)));
  }, [load]);

  useEffect(() => {
    if (!me) return;
    void load().catch((e) => setError(String(e)));
  }, [me, load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/api/buyers", {
        method: "POST",
        json: { name, phone: phone || null },
      });
      setName("");
      setPhone("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    }
  }

  function openEdit(row: Buyer) {
    setError(null);
    setEditing({ ...row });
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  function closeEdit() {
    setEditing(null);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError(null);
  }

  async function saveEdit() {
    if (!editing) return;
    setError(null);
    const isSelf = Boolean(editing.userId && editing.userId === user?.id);
    const canSetPassword = Boolean(editing.user) && (isSelf || isAdminRole(user?.role));
    const wantsPassword = Boolean(currentPassword || newPassword || confirmPassword);
    if (wantsPassword) {
      if (!canSetPassword) {
        setError("ဒီအကောင့်ရဲ့ စကားဝှက်ကို မပြောင်းနိုင်ပါ");
        return;
      }
      if (newPassword.length < 6) {
        setError("စကားဝှက် အနည်းဆုံး ၆ လုံး ထည့်ပါ");
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("စကားဝှက် နှစ်ကြိမ် မတူပါ");
        return;
      }
      if (isSelf && !currentPassword) {
        setError("လက်ရှိစကားဝှက် ထည့်ပါ");
        return;
      }
    }
    setSaving(true);
    try {
      await api(`/api/buyers/${editing.id}`, {
        method: "PATCH",
        json: { name: editing.name.trim(), phone: editing.phone },
      });
      if (wantsPassword) {
        await api(`/api/buyers/${editing.id}/password`, {
          method: "POST",
          json: {
            currentPassword: currentPassword || undefined,
            newPassword,
          },
        });
      }
      if (isSelf) await refresh();
      closeEdit();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: Buyer) {
    const message = row.user
      ? `${row.name} ကို ဖျက်မလား? Login အကောင့် (${row.user.email}) က ဆက်ရှိနေပါမယ်။`
      : `${row.name} ကို ဖျက်မလား?`;
    if (!confirm(message)) return;
    setError(null);
    try {
      await api(`/api/buyers/${row.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    }
  }

  const editingSelf = Boolean(editing?.userId && editing.userId === user?.id);
  const canEditPassword = Boolean(editing?.user) && (editingSelf || isAdminRole(user?.role)) && !(editing?.user && isAdminRole(editing.user.role) && !isAdminRole(user?.role));

  function lockedLabel(row: Buyer): string | null {
    if (isAdminRole(user?.role) || !row.userId) return null;
    if (row.user && isAdminRole(row.user.role)) return "Admin အကောင့်";
    if (row.userId !== user?.id) return "သူများအကောင့်";
    return null;
  }

  return (
    <div>
      <div className="topbar">
        <h2 style={{ margin: 0 }}>ရောင်းပေးသူ/ဝယ်ပေးသူ</h2>
      </div>
      <div className="card" style={{ marginBottom: "1rem" }}>
        <h3 style={{ marginTop: 0 }}>အသစ်ထည့်မယ်</h3>
        <form onSubmit={create}>
          <div className="field">
            <label>အမည် *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>ဖုန်း</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          {error && !editing && <p className="error">{error}</p>}
          <button type="submit" className="btn btn-primary">
            Save
          </button>
        </form>
      </div>
      <div className="card">
        <table className="data line-grid">
          <colgroup>
            <col />
            <col className="w-phone" />
            <col className="w-actions-sm" />
          </colgroup>
          <thead>
            <tr>
              <th>အမည်</th>
              <th>ဖုန်း</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>
                  {b.name}
                  {b.user && (
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      Login · {b.user.email}
                    </div>
                  )}
                </td>
                <td>{b.phone ?? "—"}</td>
                <td>
                  {lockedLabel(b) ? (
                    <span className="muted">{lockedLabel(b)}</span>
                  ) : (
                    <>
                      <button type="button" className="btn btn-save" onClick={() => openEdit(b)}>
                        Edit
                      </button>{" "}
                      {(!b.userId || isAdminRole(user?.role)) && (
                        <button type="button" className="btn btn-delete" onClick={() => void remove(b)}>
                          Delete
                        </button>
                      )}
                    </>
                  )}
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
          <div className="card" style={{ width: "100%", maxWidth: 420 }}>
            <h3 style={{ marginTop: 0 }}>Edit</h3>
            {editing.user && (
              <p className="muted" style={{ marginTop: 0 }}>
                Login အကောင့် · {editing.user.email}
              </p>
            )}
            <div className="field">
              <label>အမည်</label>
              <input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>ဖုန်း</label>
              <input
                value={editing.phone ?? ""}
                onChange={(e) => setEditing({ ...editing, phone: e.target.value || null })}
              />
            </div>
            {canEditPassword && (
              <>
                <h3 style={{ marginBottom: "0.4rem" }}>စကားဝှက်ပြောင်းမယ်</h3>
                <p className="muted" style={{ marginTop: 0 }}>
                  မပြောင်းချင်ရင် ဗလာထားပါ။
                </p>
                {editingSelf && (
                  <div className="field">
                    <label>လက်ရှိစကားဝှက်</label>
                    <PasswordInput
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                  </div>
                )}
                <div className="field">
                  <label>စကားဝှက်အသစ်</label>
                  <PasswordInput
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>စကားဝှက် ထပ်ရိုက်ပါ</label>
                  <PasswordInput
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </>
            )}
            {error && <p className="error">{error}</p>}
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveEdit()}>
              Save
            </button>{" "}
            <button type="button" className="btn btn-ghost" onClick={closeEdit}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
