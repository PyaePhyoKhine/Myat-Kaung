const TOKEN_KEY = "myat_kaung_token";
export const AUTH_LOGOUT_EVENT = "myat-kaung:auth-logout";
const REQUEST_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  status: number;
  code?: string;
  shortages?: unknown;

  constructor(message: string, status: number, extra?: { code?: string; shortages?: unknown }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = extra?.code;
    this.shortages = extra?.shortages;
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

function clearSession() {
  setToken(null);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
  }
}

/** Turn a Zod flatten object into one readable Myanmar line. */
export function formatApiErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const flat = error as {
      fieldErrors?: Record<string, string[] | undefined>;
      formErrors?: string[];
    };
    const parts: string[] = [];
    if (Array.isArray(flat.formErrors)) {
      for (const msg of flat.formErrors) {
        if (msg) parts.push(msg);
      }
    }
    if (flat.fieldErrors) {
      for (const [field, msgs] of Object.entries(flat.fieldErrors)) {
        if (!msgs?.length) continue;
        parts.push(`${field} — ${msgs.join("၊ ")}`);
      }
    }
    if (parts.length) return parts.join("။ ");
  }
  return "တောင်းဆိုမှု မအောင်ပါ";
}

export async function api<T>(
  path: string,
  init?: RequestInit & { json?: unknown; timeoutMs?: number },
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };
  if (init?.json !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? REQUEST_TIMEOUT_MS);
  if (init?.signal) {
    if (init.signal.aborted) controller.abort();
    else {
      init.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      signal: controller.signal,
      body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError("ဆာဗာ ပြန်မဖြေပါ", 0);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: { error?: unknown; code?: string; shortages?: unknown } | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as { error?: unknown; code?: string; shortages?: unknown };
    } catch {
      data = { error: text.slice(0, 200) };
    }
  }
  if (!res.ok) {
    if (res.status === 401) clearSession();
    throw new ApiError(formatApiErrorMessage(data?.error ?? data), res.status, {
      code: data?.code,
      shortages: data?.shortages,
    });
  }
  return data as T;
}
