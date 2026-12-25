import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  /** Collapsible note. Keeps long explanations out of the page header. */
  help?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function PageHeader({ title, subtitle, help, actions, className }: PageHeaderProps) {
  const ref = useRef<HTMLElement>(null);
  const helpRef = useRef<HTMLDetailsElement>(null);
  const helpId = useId();

  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const apply = () => {
      parent.style.setProperty("--mk-page-header-h", `${el.offsetHeight}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => {
      observer.disconnect();
      parent.style.removeProperty("--mk-page-header-h");
    };
  }, []);

  useEffect(() => {
    const el = helpRef.current;
    if (!el) return;
    const onPointer = (event: PointerEvent) => {
      if (!el.open) return;
      if (event.target instanceof Node && el.contains(event.target)) return;
      el.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !el.open) return;
      event.preventDefault();
      el.open = false;
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [help]);

  return (
    <header ref={ref} className={cx("mk-page-header", className)}>
      <div className="mk-page-header__main">
        <div className="mk-page-header__title-row">
          <h1 className="mk-page-header__title">{title}</h1>
          {help != null ? (
            <details ref={helpRef} className="mk-help">
              <summary className="mk-help__btn" aria-label="ရှင်းပြချက်" aria-controls={helpId}>
                ⓘ
              </summary>
              <div id={helpId} className="mk-help__pop" role="region" aria-label="ရှင်းပြချက်">
                {help}
              </div>
            </details>
          ) : null}
        </div>
        {subtitle ? <p className="mk-page-header__sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="mk-page-header__actions">{actions}</div> : null}
    </header>
  );
}
