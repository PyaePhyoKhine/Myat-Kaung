import { api } from "../../api";

export async function fetchPresentLineIds(endpoint: string, ids: string[]): Promise<Set<string>> {
  const keep = new Set<string>();
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    const present = await api<{ ids: string[] }>(
      `${endpoint}?ids=${encodeURIComponent(chunk.join(","))}`,
    );
    for (const id of present.ids) keep.add(id);
  }
  return keep;
}
