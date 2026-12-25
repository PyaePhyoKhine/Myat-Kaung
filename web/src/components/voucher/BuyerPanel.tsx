import { useState } from "react";
import { CellAutocomplete } from "../CellAutocomplete";
import { Button, Dialog, InlineAlert, Panel } from "../ui";
import { buyerFieldLabel, buyerFieldOptions, type SessionBuyer } from "../../lib/sessionBuyer";

type Buyer = { id: string; name: string };

export function BuyerPanel({
  buyerId,
  saved,
  buyers,
  me,
  canEdit,
  error,
  onChange,
  onSave,
}: {
  buyerId: string | null;
  saved: Buyer | null;
  buyers: Buyer[];
  me: SessionBuyer | null;
  canEdit: boolean;
  error: string | null;
  onChange: (id: string | null) => void;
  onSave: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shownId = canEdit ? buyerId : (saved?.id ?? null);
  const name = buyerFieldLabel(shownId ?? "", buyers, canEdit ? me : null, saved) || "မသတ်မှတ်ရသေး";
  const dirty = canEdit && (buyerId ?? null) !== (saved?.id ?? null);

  function close() {
    onChange(snapshot);
    setOpen(false);
  }

  async function save() {
    setBusy(true);
    try {
      const ok = await onSave();
      if (ok) setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="ရောင်းပေးသူ/ဝယ်ပေးသူ"
      actions={
        canEdit ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSnapshot(buyerId);
              setOpen(true);
            }}
          >
            ပြောင်းမယ်
          </Button>
        ) : null
      }
    >
      <p className="mk-voucher-buyer">{name}</p>
      {dirty ? <p className="mk-sub">မသိမ်းရသေး</p> : null}
      <Dialog
        open={open}
        onClose={close}
        title="ရောင်းပေးသူ/ဝယ်ပေးသူ"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              မလုပ်တော့ပါ
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={busy}>
              {busy ? "သိမ်းနေသည်…" : "သိမ်းမယ်"}
            </Button>
          </>
        }
      >
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        <div className="mk-voucher-buyer__row">
          <div className="mk-voucher-buyer__combo">
            <CellAutocomplete
              value={buyerFieldLabel(buyerId ?? "", buyers, me, saved)}
              options={buyerFieldOptions(buyers, [me, saved])}
              placeholder="ရောင်းပေးသူ/ဝယ်ပေးသူ..."
              onChange={(text) => {
                if (!text.trim()) onChange(null);
              }}
              onSelect={(opt) => onChange(opt.id)}
            />
          </div>
          {me ? (
            <Button size="sm" variant="secondary" onClick={() => onChange(me.id)}>
              {me.name}
            </Button>
          ) : null}
        </div>
      </Dialog>
    </Panel>
  );
}
