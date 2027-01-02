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

/* Used when the browser refuses storage: the sign-in then lasts until the page closes. */
let memoryToken: string | null = null;
let memoryOnly = false;

export function getToken(): string | null {
  if (memoryOnly) return memoryToken;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return memoryToken;
  }
}

export function setToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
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

/*
 * A POST that got no answer may still have been saved. Its key is kept, so sending
 * the same request again reuses it and the server does not save it twice.
 */
const PENDING_KEY = "myat_kaung_pending_posts";
const PENDING_TTL_MS = 60 * 60 * 1000;
const inFlight = new Map<string, string>();

type Pending = Record<string, { key: string; at: number }>;

function readPending(): Pending {
  try {
    const all = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "{}") as Pending;
    return Object.fromEntries(Object.entries(all).filter(([, v]) => Date.now() - v.at < PENDING_TTL_MS));
  } catch {
    return {};
  }
}

function writePending(all: Pending) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the request still goes out */
  }
}

function signatureOf(text: string): string {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = ((a * 33) ^ code) >>> 0;
    b = ((b * 31) ^ code) >>> 0;
  }
  return `${text.length}.${a}.${b}`;
}

/** crypto.randomUUID is missing on plain http (shop LAN), so build the key by hand. */
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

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
  const body = init?.json !== undefined ? JSON.stringify(init.json) : init?.body;

  // signature is set only for the request that owns the stored key.
  let signature: string | null = null;
  if (init?.method?.toUpperCase() === "POST" && !path.startsWith("/api/auth") && typeof body === "string") {
    const candidate = signatureOf(`${path}\n${body}`);
    // A twin sent while the first is still open shares its key, so only one of them is saved.
    let key = inFlight.get(candidate);
    if (!key) {
      const pending = readPending();
      key = pending[candidate]?.key ?? newKey();
      writePending({ ...pending, [candidate]: { key, at: Date.now() } });
      inFlight.set(candidate, key);
      signature = candidate;
    }
    headers["Idempotency-Key"] = key;
  }
  /** The server answered, so the next identical request is a new entry. */
  const settle = (status: number) => {
    if (!signature || status >= 500) return;
    const pending = readPending();
    delete pending[signature];
    writePending(pending);
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? REQUEST_TIMEOUT_MS);
  if (init?.signal) {
    if (init.signal.aborted) controller.abort();
    else {
      init.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
  }

  let res: Response;
  let text = "";
  try {
    res = await fetch(path, {
      ...init,
      headers,
      signal: controller.signal,
      body,
    });
    // The timer stays on until the body has arrived too.
    if (res.status !== 204) text = await res.text();
    settle(res.status);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError(
        signature
          ? "ဆာဗာ ပြန်မဖြေပါ။ စာရင်း ဝင်သွားနိုင်ပါသည်။ ဘာမှမပြင်ဘဲ ထပ်နှိပ်ပါက နှစ်ထပ်မဝင်ပါ။"
          : "ဆာဗာ ပြန်မဖြေပါ",
        0,
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    if (signature) inFlight.delete(signature);
  }

  if (res.status === 204) return undefined as T;
  let data: { error?: unknown; code?: string; shortages?: unknown } | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as { error?: unknown; code?: string; shortages?: unknown };
    } catch {
      data = { error: text.slice(0, 200) };
    }
  }
  if (!res.ok) {
    // A late answer to an older sign-in must not end the current one.
    if (res.status === 401 && getToken() === token) clearSession();
    throw new ApiError(formatApiErrorMessage(data?.error ?? data), res.status, {
      code: data?.code,
      shortages: data?.shortages,
    });
  }
  return data as T;
}
