import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AUTH_LOGOUT_EVENT, ApiError, api, getToken, setToken } from "../api";
import { defaultPermissions, type UserPermissions } from "./access";
import { normalizeRole, type AppRole } from "./roles";

export type User = {
  id: string;
  email: string;
  name: string | null;
  role: AppRole;
  buyerId: string | null;
  permissions: UserPermissions;
};

type AuthState = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

const RETRY_MS = 5_000;

/* Per email, and kept after logout: the server uses it so strangers cannot lock this browser out. */
const DEVICE_KEY = "myat_kaung_devices";

function deviceTokens(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function asUser(user: User): User {
  const role = normalizeRole(user.role);
  return {
    ...user,
    role,
    buyerId: user.buyerId ?? null,
    permissions: user.permissions ?? defaultPermissions(role),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  /** A token exists but the server could not be asked who it belongs to. */
  const [unreachable, setUnreachable] = useState(false);

  const refresh = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const r = await api<{ user: User }>("/api/auth/me");
      // Someone else signed in or out while this was waiting.
      if (getToken() !== token) return;
      setUser(asUser(r.user));
      setUnreachable(false);
    } catch (error) {
      // A 401 has already cleared the token. Any other answer for an old sign-in is dropped.
      const current = getToken();
      if (current !== token && !(current === null && error instanceof ApiError && error.status === 401)) return;
      // Only the server saying "no" ends the session. A network or server error keeps the token.
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setToken(null);
        setUser(null);
        setUnreachable(false);
      } else {
        setUnreachable(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Try again while the sign-in check is still waiting for the server.
  const waiting = unreachable && !user;
  useEffect(() => {
    if (!waiting) return;
    const retry = () => void refresh();
    const timer = window.setInterval(retry, RETRY_MS);
    window.addEventListener("online", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [waiting, refresh]);

  useEffect(() => {
    const onLogout = () => {
      setToken(null);
      setUser(null);
      setUnreachable(false);
      setLoading(false);
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, onLogout);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const account = email.trim().toLowerCase();
    const r = await api<{ user: User; token: string; deviceToken?: string }>("/api/auth/login", {
      method: "POST",
      json: { email, password, deviceToken: deviceTokens()[account] },
    });
    if (r.deviceToken) {
      try {
        localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...deviceTokens(), [account]: r.deviceToken }));
      } catch {
        /* storage blocked: the login itself still works */
      }
    }
    setToken(r.token);
    setUser(asUser(r.user));
  }, []);

  const register = useCallback(
    async (email: string, password: string, name?: string) => {
      const r = await api<{ user: User; token: string }>("/api/auth/register", {
        method: "POST",
        json: { email, password, name },
      });
      setToken(r.token);
      setUser(asUser(r.user));
    },
    [],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setUnreachable(false);
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, refresh }),
    [user, loading, login, register, logout, refresh],
  );

  return (
    <AuthContext.Provider value={value}>
      {waiting ? (
        <div className="main" role="alert">
          <p>ဆာဗာနှင့် ချိတ်ဆက်မရသေးပါ။ အလိုလို ထပ်ကြိုးစားနေပါတယ်…</p>
          <button type="button" onClick={() => void refresh()}>
            ပြန်ကြိုးစားမယ်
          </button>{" "}
          <button type="button" onClick={logout}>
            ထွက်မယ်
          </button>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
