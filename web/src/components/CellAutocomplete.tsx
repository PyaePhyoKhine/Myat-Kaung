import { forwardRef, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ComboOption = { id: string; label: string };

type Props = {
  value: string;
  options: ComboOption[];
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  className?: string;
  title?: string;
  row?: number;
  col?: number;
  rowAttr?: string;
  colAttr?: string;
  onChange?: (value: string) => void;
  onSelect: (option: ComboOption) => void;
  onCreate?: (name: string) => void;
  onBlur?: (typed: string) => void;
  onGridKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  requireIntentToEnter?: boolean;
  openOnTypeOnly?: boolean;
};

const CREATE_ID = "__create__";

function matchesQuery(label: string, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return label.toLowerCase().includes(q);
}

const MENU_FONT_PX = 12;
const MENU_FONT_MIN_PX = 10;
const MENU_TEXT_PAD = 40;

function measureLabel(label: string, px: number) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return label.length * px;
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  ctx.font = `500 ${px}px ${family}`;
  return ctx.measureText(label).width;
}

function fitMenuFont(label: string, width: number) {
  const available = Math.max(width - MENU_TEXT_PAD, 48);
  let px = MENU_FONT_PX;
  while (px > MENU_FONT_MIN_PX && measureLabel(label, px) > available) px -= 0.5;
  return px;
}

export const CellAutocomplete = forwardRef<HTMLInputElement, Props>(function CellAutocomplete(
  {
    value,
    options,
    placeholder,
    disabled,
    readOnly = false,
    className,
    title,
    row,
    col,
    rowAttr = "data-pgrid-row",
    colAttr = "data-pgrid-col",
    onChange,
    onSelect,
    onCreate,
    onBlur,
    onGridKeyDown,
    requireIntentToEnter = false,
    openOnTypeOnly = false,
  },
  ref,
) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const focusedValue = useRef(value);
  const moved = useRef(false);
  const justChose = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [active, setActive] = useState(0);
  const [box, setBox] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    placement: "below" | "above";
    maxHeight: number;
  } | null>(null);

  useEffect(() => {
    if (document.activeElement === inputRef.current) return;
    setQuery(value);
  }, [value]);

  const matches = useMemo(() => {
    const found = options.filter((opt) => matchesQuery(opt.label, query)).slice(0, 30);
    const typed = query.trim();
    const exact = typed.length > 0 && options.some((opt) => opt.label.trim().toLowerCase() === typed.toLowerCase());
    if (!onCreate || !typed || exact) return found;
    return [...found, { id: CREATE_ID, label: `အသစ်ထည့်မည် — ${typed}` }];
  }, [onCreate, options, query]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const el = inputRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const base = Math.max(rect.width, 220) * 1.5;
      const longest = matches.reduce((best, opt) => {
        return measureLabel(opt.label, MENU_FONT_PX) > measureLabel(best, MENU_FONT_PX) ? opt.label : best;
      }, "");
      const needed = longest ? measureLabel(longest, MENU_FONT_PX) + MENU_TEXT_PAD : base;
      const maxWidth = Math.max(160, window.innerWidth - 16);
      const width = Math.min(Math.max(base, needed), maxWidth);
      let left = rect.left;
      if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - width);
      const preferred = Math.min(384, matches.length * 30 + 12);
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const placement = spaceBelow < preferred && spaceAbove > spaceBelow ? "above" : "below";
      const available = placement === "above" ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(120, Math.min(384, available));
      setBox(
        placement === "above"
          ? { placement, bottom: window.innerHeight - rect.top + 2, left, width, maxHeight }
          : { placement, top: rect.bottom + 2, left, width, maxHeight },
      );
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, query, matches.length]);

  function choose(opt: ComboOption) {
    justChose.current = true;
    if (opt.id === CREATE_ID) {
      const name = query.trim();
      setQuery(name);
      setOpen(false);
      onChange?.(name);
      onCreate?.(name);
      return;
    }
    setQuery(opt.label);
    setOpen(false);
    onChange?.(opt.label);
    onSelect(opt);
  }

  function searchIntent() {
    const typed = query.trim();
    const focused = focusedValue.current.trim();
    const searched = typed.length > 0 && typed.toLowerCase() !== focused.toLowerCase();
    return { typed, focused, searched };
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (readOnly) {
      onGridKeyDown?.(event);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      moved.current = true;
      setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)));
      return;
    }
    if (event.key === "ArrowUp") {
      if (open) {
        event.preventDefault();
        moved.current = true;
        setActive((i) => Math.max(i - 1, 0));
        return;
      }
    }
    if (event.key === "Tab" && open && matches[active]) {
      const { focused, searched } = searchIntent();
      const onlyChoice = !focused && matches.length === 1 && matches[active].id !== CREATE_ID;
      const typedCreate = requireIntentToEnter && matches[active].id === CREATE_ID && !moved.current;
      if (!typedCreate && (moved.current || searched || onlyChoice)) choose(matches[active]);
    }
    if (event.key === "Enter" && open && matches[active]) {
      const { searched } = searchIntent();
      const typedCreate = requireIntentToEnter && matches[active].id === CREATE_ID && !moved.current;
      if (!typedCreate && (!requireIntentToEnter || moved.current || searched)) {
        event.preventDefault();
        choose(matches[active]);
        return;
      }
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    onGridKeyDown?.(event);
  }

  const menu =
    open && box && !disabled && !readOnly
      ? createPortal(
          <ul
            id={listId}
            className="cell-combo__menu"
            role="listbox"
            style={{
              top: box.placement === "below" ? box.top : undefined,
              bottom: box.placement === "above" ? box.bottom : undefined,
              left: box.left,
              width: box.width,
              maxHeight: box.maxHeight,
            }}
          >
            {matches.length === 0 ? (
              <li className="cell-combo__empty">မတွေ့ပါ</li>
            ) : (
              matches.map((opt, index) => (
                <li key={opt.id} role="option" aria-selected={index === active}>
                  <button
                    type="button"
                    className={
                      "cell-combo__opt" +
                      (opt.id === CREATE_ID ? " cell-combo__opt--create" : "") +
                      (index === active ? " cell-combo__opt--active" : "")
                    }
                    style={{ fontSize: `${fitMenuFont(opt.label, box.width)}px` }}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => {
                      choose(opt);
                      inputRef.current?.focus();
                    }}
                  >
                    {opt.label}
                  </button>
                </li>
              ))
            )}
          </ul>,
          document.body,
        )
      : null;

  return (
    <>
      <input
        ref={(node) => {
          inputRef.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        {...(row != null && col != null ? { [rowAttr]: row, [colAttr]: col } : {})}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={query}
        disabled={disabled}
        readOnly={readOnly}
        placeholder={placeholder}
        className={className}
        title={title}
        autoComplete="off"
        onChange={(event) => {
          if (readOnly || disabled) {
            const node = event.currentTarget;
            const restore = value;
            node.value = restore;
            queueMicrotask(() => {
              if (node.value !== restore) node.value = restore;
            });
            return;
          }
          justChose.current = false;
          setQuery(event.target.value);
          setOpen(true);
          onChange?.(event.target.value);
        }}
        onFocus={() => {
          if (readOnly || disabled) return;
          focusedValue.current = value;
          moved.current = false;
          if (!openOnTypeOnly) setOpen(true);
        }}
        onBlur={() => {
          if (readOnly || disabled) return;
          const typed = query;
          setOpen(false);
          if (justChose.current) {
            justChose.current = false;
            return;
          }
          setQuery(onCreate ? typed.trim() : value);
          onBlur?.(typed);
        }}
        onKeyDown={onKeyDown}
      />
      {menu}
    </>
  );
});
