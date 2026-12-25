import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";

export type RibbonActionVariant = "primary" | "secondary" | "danger" | "ghost";

export type RibbonAction = {
  id: string;
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  variant?: RibbonActionVariant;
};

type RibbonContextValue = {
  sync: (actions: RibbonAction[], signature: string, token: symbol) => void;
  release: (token: symbol) => void;
  tick: number;
  actionsRef: MutableRefObject<RibbonAction[]>;
};

const RibbonContext = createContext<RibbonContextValue | null>(null);

function ribbonSignature(actions: RibbonAction[]) {
  return actions
    .map((action) =>
      [action.id, action.label, action.disabled ? "1" : "0", action.variant ?? "", action.title ?? ""].join("\u0001"),
    )
    .join("\u0002");
}

export function RibbonProvider({ children }: { children: ReactNode }) {
  const actionsRef = useRef<RibbonAction[]>([]);
  const signatureRef = useRef("");
  const ownerRef = useRef<symbol | null>(null);
  const [tick, setTick] = useState(0);

  const sync = useCallback((actions: RibbonAction[], signature: string, token: symbol) => {
    ownerRef.current = token;
    actionsRef.current = actions;
    if (signatureRef.current === signature) return;
    signatureRef.current = signature;
    setTick((value) => value + 1);
  }, []);

  const release = useCallback((token: symbol) => {
    if (ownerRef.current !== token) return;
    ownerRef.current = null;
    actionsRef.current = [];
    if (signatureRef.current === "") return;
    signatureRef.current = "";
    setTick((value) => value + 1);
  }, []);

  const value = useMemo(
    () => ({ sync, release, tick, actionsRef }),
    [sync, release, tick, actionsRef],
  );

  return <RibbonContext.Provider value={value}>{children}</RibbonContext.Provider>;
}

/** Register the current page's ribbon actions. Safe to pass a fresh array each render. */
export function useRibbonActions(actions: RibbonAction[]) {
  const ctx = useContext(RibbonContext);
  const signature = ribbonSignature(actions);
  const token = useRef(Symbol());

  useLayoutEffect(() => {
    ctx?.sync(actions, signature, token.current);
  }, [ctx, actions, signature]);

  useEffect(() => {
    const current = token.current;
    return () => ctx?.release(current);
  }, [ctx]);
}

export function useRibbonSlot() {
  const ctx = useContext(RibbonContext);
  if (!ctx) throw new Error("useRibbonSlot outside RibbonProvider");
  return { actions: ctx.actionsRef.current, actionsRef: ctx.actionsRef };
}
