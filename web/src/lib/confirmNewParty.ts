const ACCEPT_WINDOW_MS = 10_000;

const partyLabel = {
  customers: "ဝယ်သူ/ဖောက်သည်",
  suppliers: "ဖြန့်ဖြူးရောင်းချသူ",
} as const;

const acceptedAt = new Map<string, number>();
let declinedKey: string | null = null;
let askingKey: string | null = null;

function partyKey(kind: "customers" | "suppliers", name: string) {
  return `${kind}:${name.trim().toLowerCase()}`;
}

export function forgetDeclinedParty(): void {
  declinedKey = null;
}

export function confirmNewParty(
  kind: "customers" | "suppliers",
  name: string,
  ask: (msg: string) => boolean = window.confirm,
): boolean {
  const key = partyKey(kind, name);
  const now = Date.now();
  const at = acceptedAt.get(key);
  if (at != null && now - at < ACCEPT_WINDOW_MS) return true;
  if (at != null) acceptedAt.delete(key);
  if (declinedKey === key) return false;
  // The confirm dialog blurs the cell, which resolves the same name again.
  if (askingKey === key) return false;

  const trimmed = name.trim();
  const message = `"${trimmed}" ကို ${partyLabel[kind]} စာရင်းထဲ မတွေ့ပါ။ အသစ်အဖြစ် ထည့်မလား?`;
  askingKey = key;
  let accepted = false;
  try {
    accepted = ask(message);
  } finally {
    askingKey = null;
  }
  if (accepted) {
    acceptedAt.set(key, Date.now());
    return true;
  }
  declinedKey = key;
  return false;
}
