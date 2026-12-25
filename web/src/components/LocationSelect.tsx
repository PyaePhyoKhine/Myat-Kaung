import { useCallback, useEffect, useState } from "react";
import { api } from "../api";

export type InventoryLocation = {
  id: string;
  code: string;
  name: string;
  kind: "SHOP" | "WAREHOUSE";
  isDefault: boolean;
  active: boolean;
  sortOrder: number;
};

export function useInventoryLocations() {
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const rows = await api<InventoryLocation[]>("/api/inventory/locations");
    setLocations(rows.filter((row) => row.active));
  }, []);
  useEffect(() => {
    void reload().catch((e) => setError(e instanceof Error ? e.message : "ဂိုဒေါင် ဖတ်မရပါ"));
  }, [reload]);
  const defaultId = locations.find((row) => row.isDefault)?.id ?? locations[0]?.id ?? "";
  return { locations, defaultId, error, reload };
}

export function LocationSelect({
  value,
  locations,
  onChange,
  disabled,
  allowAll = false,
}: {
  value: string;
  locations: InventoryLocation[];
  onChange: (id: string) => void;
  disabled?: boolean;
  allowAll?: boolean;
}) {
  const selected = locations.find((loc) => loc.id === value) ?? null;
  const selectedName = selected?.name ?? (allowAll && value === "" ? "အားလုံး" : "");
  return (
    <span className="location-select">
      <select
        value={value}
        disabled={disabled}
        title={selectedName || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {allowAll ? <option value="">အားလုံး</option> : null}
        {locations.map((loc) => (
          <option key={loc.id} value={loc.id}>
            {loc.name}
          </option>
        ))}
      </select>
      {selected?.isDefault ? (
        <span className="location-select__default" title="ပုံမှန်ဂိုဒေါင်">
          Default
        </span>
      ) : null}
    </span>
  );
}
