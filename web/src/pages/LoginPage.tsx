import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { PasswordInput } from "../components/PasswordInput";

export function LoginPage() {
  const { user, loading, login, register } = useAuth();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordAgain, setPasswordAgain] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/auth/setup")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { needsSetup?: boolean; error?: string };
        if (!live) return;
        if (!res.ok) {
          setError(typeof data.error === "string" ? data.error : "ဆာဗာ မအသင့်ဖြစ်သေးပါ");
          return;
        }
        setNeedsSetup(Boolean(data.needsSetup));
        if (data.needsSetup) setMode("register");
      })
      .catch(() => {
        if (live) setError("ဆာဗာနဲ့ မချိတ်နိုင်ပါ");
      });
    return () => {
      live = false;
    };
  }, []);

  if (!loading && user) return <Navigate to="/" replace />;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else {
        if (password !== passwordAgain) {
          setError("စကားဝှက် နှစ်ကြိမ် မတူပါ");
          return;
        }
        await register(email, password, name || undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="main" style={{ maxWidth: 420, margin: "0 auto" }}>
      <div className="card" style={{ marginTop: "3rem" }}>
        <h2 style={{ marginTop: 0 }}>ဝင်ရောက်ရန်</h2>
        <p className="muted">
          {needsSetup === null
            ? "စနစ်အခြေအနေ စစ်နေပါတယ်…"
            : needsSetup
              ? "ပထမဆုံး အကောင့်က Admin ဖြစ်ပါတယ်။ နောက်မှ အကောင့်သစ်ကို Admin ကသာ ဖွင့်ပေးနိုင်ပါသည်။"
              : "အကောင့်ရှိပြီးသားပါ။ အသစ်ဖွင့်ချင်ရင် Admin ကို ပြောပါ။"}
        </p>
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
          <button
            type="button"
            className={"btn " + (mode === "login" ? "btn-primary" : "btn-ghost")}
            onClick={() => setMode("login")}
          >
            Login
          </button>
          {needsSetup && (
            <button
              type="button"
              className={"btn " + (mode === "register" ? "btn-primary" : "btn-ghost")}
              onClick={() => setMode("register")}
            >
              ပထမ Admin
            </button>
          )}
        </div>
        <form onSubmit={onSubmit}>
          {mode === "register" && (
            <div className="field">
              <label>အမည် (မထည့်လို့ရ)</label>
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label>Email</label>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label>{mode === "register" ? "Password (အနည်းဆုံး ၈ လုံး)" : "Password"}</label>
            <PasswordInput
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => setCapsLock(e.getModifierState("CapsLock"))}
              onKeyUp={(e) => setCapsLock(e.getModifierState("CapsLock"))}
              onBlur={() => setCapsLock(false)}
            />
            {capsLock ? <p className="muted">Caps Lock ဖွင့်ထားပါတယ်</p> : null}
          </div>
          {mode === "register" ? (
            <div className="field">
              <label>Password ထပ်ရိုက်ပါ</label>
              <PasswordInput
                autoComplete="new-password"
                required
                minLength={8}
                value={passwordAgain}
                onChange={(e) => setPasswordAgain(e.target.value)}
              />
            </div>
          ) : null}
          {error && <p className="error">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "…" : mode === "login" ? "ဝင်မယ်" : "ဖွင့်မယ်"}
          </button>
        </form>
      </div>
    </div>
  );
}
