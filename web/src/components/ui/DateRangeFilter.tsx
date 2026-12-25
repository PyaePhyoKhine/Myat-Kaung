import { monthStartYangon, todayYangon } from "../../lib/format";

const PRESETS = [
  { id: "today", label: "ဒီနေ့" },
  { id: "yesterday", label: "မနေ့" },
  { id: "week", label: "ဒီအပတ်" },
  { id: "month", label: "ဒီလ" },
  { id: "lastMonth", label: "ပြီးခဲ့တဲ့လ" },
  { id: "year", label: "ဒီနှစ်" },
] as const;

type PresetId = (typeof PRESETS)[number]["id"];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function addCalendarDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + days));
  const month = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utc.getUTCDate()).padStart(2, "0");
  return `${utc.getUTCFullYear()}-${month}-${day}`;
}

function yangonWeekday(now: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Yangon", weekday: "short" }).format(now);
  return WEEKDAYS.indexOf(name);
}

export function yearToDateRange(now: Date = new Date()): { from: string; to: string } {
  const today = todayYangon(now);
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}

function presetRange(id: PresetId, now: Date = new Date()): { from: string; to: string } {
  const today = todayYangon(now);
  if (id === "today") return { from: today, to: today };
  if (id === "yesterday") {
    const day = addCalendarDays(today, -1);
    return { from: day, to: day };
  }
  if (id === "week") {
    const index = yangonWeekday(now);
    const sinceMonday = index < 0 ? 0 : (index + 6) % 7;
    return { from: addCalendarDays(today, -sinceMonday), to: today };
  }
  if (id === "month") return { from: monthStartYangon(now), to: today };
  if (id === "year") return yearToDateRange(now);
  const end = addCalendarDays(monthStartYangon(now), -1);
  return { from: `${end.slice(0, 8)}01`, to: end };
}

function matchedPreset(next: { from: string; to: string }, now: Date = new Date()): PresetId | null {
  for (const preset of PRESETS) {
    const range = presetRange(preset.id, now);
    if (range.from === next.from && range.to === next.to) return preset.id;
  }
  return null;
}

export function DateRangeFilter({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
}) {
  const preset = matchedPreset({ from, to });
  return (
    <>
      <label className="mk-field mk-field--date">
        <span>မှ</span>
        <input
          type="date"
          value={from}
          onChange={(event) => onChange({ from: event.target.value, to })}
        />
      </label>
      <label className="mk-field mk-field--date">
        <span>ထိ</span>
        <input
          type="date"
          value={to}
          onChange={(event) => onChange({ from, to: event.target.value })}
        />
      </label>
      <div className="mk-chips" role="group" aria-label="ရက်အပိုင်းအခြား">
        {PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={preset === item.id ? "mk-chip is-on" : "mk-chip"}
            aria-pressed={preset === item.id}
            onClick={() => onChange(presetRange(item.id))}
          >
            {item.label}
          </button>
        ))}
      </div>
    </>
  );
}
