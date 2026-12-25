const CHANNEL = "myat-kaung-payments";
const STORAGE_KEY = "myat-kaung-payments";

type Listener = () => void;

const listeners = new Set<Listener>();
const recent = new Set<string>();
let inbound: BroadcastChannel | null = null;
let outbound: BroadcastChannel | null = null;
let storageListening = false;
let decided = false;
let useChannel = false;

function emit() {
  for (const cb of [...listeners]) cb();
}

function remember(token: string) {
  recent.add(token);
  if (recent.size <= 20) return;
  const oldest = recent.values().next().value;
  if (oldest) recent.delete(oldest);
}

function token() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function setup() {
  if (decided) return;
  decided = true;
  if (typeof BroadcastChannel === "function") {
    try {
      inbound = new BroadcastChannel(CHANNEL);
      outbound = new BroadcastChannel(CHANNEL);
      inbound.addEventListener("message", (event: MessageEvent) => {
        if (typeof event.data === "string" && recent.has(event.data)) return;
        emit();
      });
      useChannel = true;
      return;
    } catch {
      inbound = null;
      outbound = null;
    }
  }
  if (typeof window === "undefined" || storageListening) return;
  storageListening = true;
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    if (event.newValue && recent.has(event.newValue)) return;
    emit();
  });
}

/** Tell every open tab that a payment was saved or deleted. */
export function notifyPaymentsChanged(): void {
  setup();
  const sent = token();
  remember(sent);
  emit();
  if (useChannel && outbound) {
    try {
      outbound.postMessage(sent);
    } catch {
      /* channel already closed */
    }
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, sent);
  } catch {
    /* private mode or a full store */
  }
}

/** Subscribe to payment changes in this tab and in other tabs. */
export function onPaymentsChanged(cb: Listener): () => void {
  setup();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
