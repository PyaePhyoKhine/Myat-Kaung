import { api } from "../api";

export type EnsuredParty = { id: string; name: string };

const inflight = new Map<string, Promise<EnsuredParty>>();

export function ensureParty(kind: "suppliers" | "customers", name: string) {
  const trimmed = name.trim();
  const key = `${kind}:${trimmed.toLowerCase()}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = api<EnsuredParty>(`/api/${kind}/ensure`, {
    method: "POST",
    json: { name: trimmed },
  }).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, request);
  return request;
}
