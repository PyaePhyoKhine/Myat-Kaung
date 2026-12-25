import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AUTH_LOGOUT_EVENT, api, getToken, setToken } from "../api";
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

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const r = await api<{ user: User }>("/api/auth/me");
      setUser(asUser(r.user));
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onLogout = () => {
      setToken(null);
      setUser(null);
      setLoading(false);
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, onLogout);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: User; token: string }>("/api/auth/login", {
      method: "POST",
      json: { email, password },
    });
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
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, refresh }),
    [user, loading, login, register, logout, refresh],
  );

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
