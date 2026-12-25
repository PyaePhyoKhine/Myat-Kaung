import { useId, useRef, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";

export type SubTab = {
  id: string;
  label: string;
};

export type SubTabsProps = {
  tabs: readonly SubTab[];
  /** Used when `?tab=` is missing or not one of `tabs`. Defaults to the first tab. */
  defaultTab?: string;
  /** Query key. Defaults to `tab`. Other query params are left in place. */
  param?: string;
  className?: string;
};

function fallbackId(tabs: readonly SubTab[], defaultTab: string | undefined): string {
  if (defaultTab && tabs.some((tab) => tab.id === defaultTab)) return defaultTab;
  return tabs[0]?.id ?? "";
}

/** Active tab id. An absent or unknown `?tab=` value uses the default tab. */
export function useSubTab(tabs: readonly SubTab[], defaultTab?: string, param = "tab"): string {
  const [params] = useSearchParams();
  const fallback = fallbackId(tabs, defaultTab);
  const current = params.get(param);
  return tabs.some((tab) => tab.id === current) ? (current ?? fallback) : fallback;
}

export function SubTabs({ tabs, defaultTab, param = "tab", className }: SubTabsProps) {
  const [params, setParams] = useSearchParams();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const tabId = useId();
  const fallback = fallbackId(tabs, defaultTab);
  const current = params.get(param);
  const active = tabs.some((tab) => tab.id === current) ? (current ?? fallback) : fallback;

  if (tabs.length === 0) return null;

  function select(id: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (id === fallback) next.delete(param);
        else next.set(param, id);
        return next;
      },
      { replace: true },
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = tabs.findIndex((tab) => tab.id === active);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    const id = tabs[next]?.id;
    if (!id) return;
    select(id);
    buttons.current.get(id)?.focus();
  }

  return (
    <div className={["mk-tabs", className].filter(Boolean).join(" ")} role="tablist" aria-orientation="horizontal">
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              if (node) buttons.current.set(tab.id, node);
              else buttons.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            id={`${tabId}-${tab.id}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={selected ? "mk-tab is-active" : "mk-tab"}
            onClick={() => select(tab.id)}
            onKeyDown={onKeyDown}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
