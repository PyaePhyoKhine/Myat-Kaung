import { useCallback, useEffect, useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth/AuthContext";
import {
  MODULE_KEYS,
  MODULE_LABELS,
  type ModuleAccess,
  type ModuleKey,
  type RowScope,
  type UserPermissions,
} from "../auth/access";
import type { AppRole } from "../auth/roles";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  InlineAlert,
  PageHeader,
  Skeleton,
  TableWrap,
  type BadgeTone,
} from "../components/ui";

type Account = {
  id: string;
  email: string;
  name: string | null;
  role: AppRole;
  buyer: { id: string; name: string } | null;
  permissions: UserPermissions;
  disabled?: boolean;
};

const ROLE_LABEL: Record<AppRole, string> = {
  ADMIN: "Admin",
  ENTRY: "ပုံမှန်အသုံးပြုသူ",
  READ_ONLY: "ဖတ်ရှုသာ",
};

const ROLE_OPTIONS: Array<{ value: AppRole; label: string }> = [
  { value: "ENTRY", label: ROLE_LABEL.ENTRY },
  { value: "READ_ONLY", label: ROLE_LABEL.READ_ONLY },
  { value: "ADMIN", label: ROLE_LABEL.ADMIN },
];

const ACCESS_LABEL: Record<ModuleAccess, string> = {
  none: "မသုံး",
  view: "ကြည့်ရှု",
  edit: "ပြင်ဆင်",
};

const ACCESS_OPTIONS = Object.keys(ACCESS_LABEL) as ModuleAccess[];

const ROW_OPTIONS: Array<{ value: RowScope; label: string }> = [
  { value: "all", label: "စာရင်းအားလုံး" },
  { value: "own", label: "ကိုယ့်စာကြောင်းပဲ" },
];

function roleTone(role: AppRole): BadgeTone {
  if (role === "ADMIN") return "info";
  if (role === "READ_ONLY") return "warn";
  return "neutral";
}

function scopeText(row: Account): string {
  if (row.role === "ADMIN") return "အားလုံး";
  const sales = row.permissions.rows.sales === "own" ? "ကိုယ့်စာကြောင်း" : "အားလုံး";
  const purchases = row.permissions.rows.purchases === "own" ? "ကိုယ့်စာကြောင်း" : "အားလုံး";
  return `အရောင်း: ${sales} · အဝယ်: ${purchases}`;
}

function Segmented<T extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const labelId = useId();
  return (
    <div className="mk-field">
      <span id={labelId}>{label}</span>
      <div className="mk-seg" role="radiogroup" aria-labelledby={labelId}>
        {options.map((option) => (
          <label key={option.value} className="mk-seg__opt">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  shown,
  onToggle,
  placeholder,
  autoComplete,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  shown: boolean;
  onToggle: () => void;
  placeholder?: string;
  autoComplete?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="mk-field">
      <label htmlFor={id}>{label}</label>
      <span className="mk-secret">
        <input
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          data-mk-autofocus={autoFocus ? "" : undefined}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={shown}
          aria-label={shown ? "စကားဝှက်ဖျောက်မယ်" : "စကားဝှက်ပြမယ်"}
          onClick={onToggle}
        >
          {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </Button>
      </span>
    </div>
  );
}

export function UsersPage() {
  const { user, refresh } = useAuth();
  const [rows, setRows] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account | null>(null);
  const [password, setPassword] = useState("");
  const [passwordAgain, setPasswordAgain] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordAgain, setShowPasswordAgain] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordAgain, setNewPasswordAgain] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showNewPasswordAgain, setShowNewPasswordAgain] = useState(false);
  const [newRole, setNewRole] = useState<AppRole>("ENTRY");
  const [creating, setCreating] = useState(false);
  const createEmailId = useId();
  const createNameId = useId();
  const createPasswordId = useId();
  const createPasswordAgainId = useId();
  const editEmailId = useId();
  const editNameId = useId();
  const editPasswordId = useId();
  const editPasswordAgainId = useId();

  const load = useCallback(async () => {
    setRows(await api<Account[]>("/api/users"));
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError(null);
    void load()
      .catch((err) => {
        if (live) setLoadError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [load]);

  function setRole(role: AppRole) {
    setEditing((current) => (current ? { ...current, role } : current));
  }

  function setModule(key: ModuleKey, access: ModuleAccess) {
    setEditing((current) =>
      current
        ? { ...current, permissions: { ...current.permissions, modules: { ...current.permissions.modules, [key]: access } } }
        : current,
    );
  }

  function setRow(key: "sales" | "purchases", scope: RowScope) {
    setEditing((current) =>
      current
        ? { ...current, permissions: { ...current.permissions, rows: { ...current.permissions.rows, [key]: scope } } }
        : current,
    );
  }

  function openEdit(row: Account) {
    setFormError(null);
    setPassword("");
    setPasswordAgain("");
    setShowPassword(false);
    setShowPasswordAgain(false);
    setEditing({ ...structuredClone(row), name: row.buyer?.name || row.name || "" });
  }

  function closeEdit() {
    setEditing(null);
    setPassword("");
    setPasswordAgain("");
    setShowPassword(false);
    setShowPasswordAgain(false);
    setFormError(null);
  }

  function openCreate() {
    setFormError(null);
    setCreateOpen(true);
  }

  function closeCreate() {
    setCreateOpen(false);
    setShowNewPassword(false);
    setShowNewPasswordAgain(false);
    setNewPasswordAgain("");
    setFormError(null);
  }

  async function save() {
    if (!editing) return;
    const email = editing.email.trim();
    const name = (editing.name || "").trim();
    if (!email || !name) {
      setFormError("Login နဲ့ အမည် ထည့်ပါ");
      return;
    }
    if (password || passwordAgain) {
      if (password.length < 8) {
        setFormError("စကားဝှက် အနည်းဆုံး ၈ လုံး");
        return;
      }
      if (password !== passwordAgain) {
        setFormError("စကားဝှက် နှစ်ကြိမ် မတူပါ");
        return;
      }
    }
    setSaving(true);
    setFormError(null);
    let saved = false;
    try {
      await api(`/api/users/${editing.id}`, {
        method: "PATCH",
        json: {
          email,
          name,
          role: editing.role,
          permissions: editing.permissions,
          disabled: Boolean(editing.disabled),
          ...(password ? { password } : {}),
        },
      });
      if (user?.id === editing.id) await refresh();
      saved = true;
      setNotice("သိမ်းပြီးပါပြီ");
      closeEdit();
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error";
      if (saved) setLoadError(message);
      else setFormError(message);
    } finally {
      setSaving(false);
    }
  }

  async function createUser() {
    const email = newEmail.trim();
    const name = newName.trim();
    if (!email || !name || newPassword.length < 8) {
      setFormError("Login၊ အမည်၊ စကားဝှက် (အနည်းဆုံး ၈ လုံး) ထည့်ပါ");
      return;
    }
    if (newPassword !== newPasswordAgain) {
      setFormError("စကားဝှက် နှစ်ကြိမ် မတူပါ");
      return;
    }
    setCreating(true);
    setFormError(null);
    setNotice(null);
    let saved = false;
    try {
      await api("/api/users", {
        method: "POST",
        json: { email, name, password: newPassword, role: newRole },
      });
      saved = true;
      setNewEmail("");
      setNewName("");
      setNewPassword("");
      setNewPasswordAgain("");
      setNewRole("ENTRY");
      setShowNewPassword(false);
      setShowNewPasswordAgain(false);
      setNotice("အကောင့်သစ် ဖွင့်ပြီးပါပြီ");
      closeCreate();
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error";
      if (saved) setLoadError(message);
      else setFormError(message);
    } finally {
      setCreating(false);
    }
  }

  const match = !password && !passwordAgain ? null : password === passwordAgain ? "ok" : "bad";

  return (
    <div className="desk mk-page">
      <PageHeader
        title="အသုံးပြုသူခွင့်"
        help="အကောင့်သစ်ကို Admin ကသာ ဖွင့်ပေးနိုင်ပါသည်။ ပထမဆုံး Admin ကို စနစ်စတင်ချိန်တွင်သာ ကိုယ်တိုင်ဖွင့်နိုင်ပါသည်။"
        actions={
          <Button variant="primary" onClick={openCreate}>
            အကောင့်သစ်
          </Button>
        }
      />
      {notice ? (
        <InlineAlert tone="ok" onDismiss={() => setNotice(null)}>
          {notice}
        </InlineAlert>
      ) : null}
      {loadError ? (
        <InlineAlert tone="danger">
          <div className="mk-alert-row">
            <span>{loadError}</span>
            <Button
              size="sm"
              onClick={() => {
                setLoading(true);
                setLoadError(null);
                void load()
                  .catch((err) => setLoadError(err instanceof Error ? err.message : "မဖွင့်နိုင်ပါ"))
                  .finally(() => setLoading(false));
              }}
            >
              ပြန်စမ်းမယ်
            </Button>
          </div>
        </InlineAlert>
      ) : null}
      {loading ? (
        <Skeleton lines={6} />
      ) : loadError && rows.length === 0 ? null : rows.length === 0 ? (
        <EmptyState title="အကောင့် မရှိသေးပါ" />
      ) : (
        <TableWrap viewport>
          <DataTable>
            <thead>
              <tr>
                <th>အကောင့်</th>
                <th>အဆင့်</th>
                <th>အခြေအနေ</th>
                <th>ကြည့်ခွင့်အတိုင်းအတာ</th>
                <th>
                  <span className="mk-sr">ချိန်ညှိ</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={row.disabled ? "mk-row-off" : undefined}>
                  <td>
                    <div>{row.email}</div>
                    <div className="mk-sub">{row.buyer?.name || row.name || "—"}</div>
                  </td>
                  <td>
                    <Badge tone={roleTone(row.role)}>{ROLE_LABEL[row.role]}</Badge>
                  </td>
                  <td>
                    <Badge tone={row.disabled ? "danger" : "ok"}>{row.disabled ? "ပိတ်ထား" : "သုံးနေ"}</Badge>
                  </td>
                  <td>{scopeText(row)}</td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => openEdit(row)}>
                      ချိန်ညှိ
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableWrap>
      )}

      <Dialog
        open={createOpen}
        onClose={closeCreate}
        title="အကောင့်သစ်"
        size="md"
        footer={
          <Button type="submit" form="create-user" variant="primary" disabled={creating}>
            {creating ? "လုပ်ဆောင်နေပါတယ်…" : "ဖွင့်မယ်"}
          </Button>
        }
      >
        <form
          id="create-user"
          onSubmit={(event) => {
            event.preventDefault();
            void createUser();
          }}
        >
          <div className="mk-grid-2">
            <div className="mk-field">
              <label htmlFor={createEmailId}>Login (Email)</label>
              <input
                id={createEmailId}
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
                autoComplete="off"
                data-mk-autofocus=""
              />
            </div>
            <div className="mk-field">
              <label htmlFor={createNameId}>အမည်</label>
              <input id={createNameId} value={newName} onChange={(event) => setNewName(event.target.value)} />
            </div>
            <div className="mk-span-2">
              <PasswordField
                id={createPasswordId}
                label="စကားဝှက် (အနည်းဆုံး ၈ လုံး)"
                value={newPassword}
                onChange={setNewPassword}
                shown={showNewPassword}
                onToggle={() => setShowNewPassword((value) => !value)}
                autoComplete="new-password"
              />
            </div>
            <div className="mk-span-2">
              <PasswordField
                id={createPasswordAgainId}
                label="စကားဝှက် ထပ်ရိုက်ပါ"
                value={newPasswordAgain}
                onChange={setNewPasswordAgain}
                shown={showNewPasswordAgain}
                onToggle={() => setShowNewPasswordAgain((value) => !value)}
                autoComplete="new-password"
              />
            </div>
            <div className="mk-span-2">
              <Segmented
                label="အဆင့်"
                name="create-role"
                value={newRole}
                options={ROLE_OPTIONS}
                onChange={setNewRole}
              />
            </div>
          </div>
          {formError ? <InlineAlert tone="danger">{formError}</InlineAlert> : null}
        </form>
      </Dialog>

      <Dialog
        open={editing != null}
        onClose={closeEdit}
        title="အကောင့်ချိန်ညှိ"
        side="right"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeEdit} disabled={saving}>
              မလုပ်တော့ပါ
            </Button>
            <Button type="submit" form="edit-user" variant="primary" disabled={saving}>
              {saving ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {editing ? (
          <form
            id="edit-user"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h3 className="mk-section">Login နှင့် အမည်</h3>
            <div className="mk-grid-2">
              <div className="mk-field">
                <label htmlFor={editEmailId}>Login (Email)</label>
                <input
                  id={editEmailId}
                  value={editing.email}
                  onChange={(event) => setEditing({ ...editing, email: event.target.value })}
                  autoComplete="off"
                  data-mk-autofocus=""
                />
              </div>
              <div className="mk-field">
                <label htmlFor={editNameId}>အမည်</label>
                <input
                  id={editNameId}
                  value={editing.name ?? ""}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                />
                <span className="mk-field__hint">ရောင်းပေးသူ/ဝယ်ပေးသူ</span>
              </div>
            </div>
            <h3 className="mk-section">စကားဝှက်အသစ်</h3>
            <PasswordField
              id={editPasswordId}
              label="စကားဝှက်အသစ် (အနည်းဆုံး ၈ လုံး)"
              value={password}
              onChange={setPassword}
              shown={showPassword}
              onToggle={() => setShowPassword((value) => !value)}
              placeholder="မပြောင်းရင် ဗလာထား"
              autoComplete="new-password"
            />
            <PasswordField
              id={editPasswordAgainId}
              label="ထပ်ရိုက်"
              value={passwordAgain}
              onChange={setPasswordAgain}
              shown={showPasswordAgain}
              onToggle={() => setShowPasswordAgain((value) => !value)}
              placeholder="မပြောင်းရင် ဗလာထား"
              autoComplete="new-password"
            />
            {match ? (
              <p className={match === "ok" ? "mk-match mk-match--ok" : "mk-match mk-match--bad"} role="status">
                {match === "ok" ? "စကားဝှက် တူပါတယ်" : "စကားဝှက် မတူသေးပါ"}
              </p>
            ) : null}
            <Segmented label="အဆင့်" name="edit-role" value={editing.role} options={ROLE_OPTIONS} onChange={setRole} />
            {editing.role === "ADMIN" ? (
              <p className="mk-note">အပိုင်းအားလုံး သုံးနိုင်ပါတယ်။</p>
            ) : (
              <>
                <h3 className="mk-section">အပိုင်းခွင့်</h3>
                <div className="mk-matrix-wrap">
                  <table className="mk-matrix">
                    <thead>
                      <tr>
                        <th scope="col">အပိုင်း</th>
                        {ACCESS_OPTIONS.map((access) => (
                          <th key={access} scope="col">
                            {ACCESS_LABEL[access]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {MODULE_KEYS.filter((key) => key !== "buyers").map((key) => (
                        <tr key={key}>
                          <th scope="row">{MODULE_LABELS[key]}</th>
                          {ACCESS_OPTIONS.map((access) => (
                            <td key={access}>
                              <input
                                type="radio"
                                name={`module-${key}`}
                                value={access}
                                checked={editing.permissions.modules[key] === access}
                                onChange={() => setModule(key, access)}
                                aria-label={`${MODULE_LABELS[key]} ${ACCESS_LABEL[access]}`}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <h3 className="mk-section">စာကြောင်းခွင့်</h3>
                <Segmented
                  label="အရောင်း"
                  name="rows-sales"
                  value={editing.permissions.rows.sales}
                  options={ROW_OPTIONS}
                  onChange={(scope) => setRow("sales", scope)}
                />
                <Segmented
                  label="အဝယ်"
                  name="rows-purchases"
                  value={editing.permissions.rows.purchases}
                  options={ROW_OPTIONS}
                  onChange={(scope) => setRow("purchases", scope)}
                />
              </>
            )}
            <section className="mk-danger-zone">
              <h3 className="mk-section">အန္တရာယ်ရှိသောအပိုင်း</h3>
              <label className="mk-check">
                <input
                  type="checkbox"
                  checked={Boolean(editing.disabled)}
                  onChange={(event) => setEditing({ ...editing, disabled: event.target.checked })}
                />
                <span>အကောင့်ပိတ်မယ်</span>
              </label>
            </section>
            {formError ? <InlineAlert tone="danger">{formError}</InlineAlert> : null}
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}
