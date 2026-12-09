// One bill line against its PO line (PO–Invoice Matching, 9 Dec 2026):
// which PO line it goes with, what the PO says, and the verdict. Editable on
// Create Bill (onPair), read-only on Bill Detail.
import "../pages/purchase-orders.css";

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("id-ID");
const pct = (p) => `${(p * 100).toFixed(1).replace(".", ",").replace(",0", "")}%`;

export function MatchChip({ ml, accepted }) {
  if (!ml) return null;
  if (accepted && (ml.status === "price" || ml.status === "qty" || ml.status === "extra")) {
    return <span className="pom-chip accepted">Accepted</span>;
  }
  switch (ml.status) {
    case "matched": return <span className="pom-chip ok">Matches PO</span>;
    case "within": return <span className="pom-chip within" title="Above the PO, but within the company tolerance">Within tolerance · +{fmt(ml.over)}</span>;
    case "price": return <span className="pom-chip bad">Above PO · +{fmt(ml.over)}{ml.overPct ? ` (${pct(ml.overPct)})` : ""}</span>;
    case "qty": return <span className="pom-chip bad">Qty above PO</span>;
    case "extra": return <span className="pom-chip warn">Extra line</span>;
    case "notOnPo": return <span className="pom-chip muted">Not on PO</span>;
    default: return null;
  }
}

function poSays(ml) {
  if (ml.role === "balance") return `PO balance IDR ${fmt(ml.left)}`;
  if (ml.role === "notOnPo") return "Left out of the PO check (shipping, fees)";
  if (ml.role === "extra") return "Not on the PO";
  if (ml.mode === "item") {
    const left = ml.poQty - ml.prevQty;
    return `PO ${fmt(ml.poQty)} × IDR ${fmt(ml.poUnit)}${ml.prevQty ? ` · ${fmt(Math.max(0, left))} left` : ""}`;
  }
  return `PO IDR ${fmt(ml.poNet)}${ml.prevNet ? ` · IDR ${fmt(Math.max(0, ml.left))} left` : ""}`;
}

export default function PoMatchRow({ ml, po, onPair, accepted }) {
  const value = ml.role === "paired" ? ml.poLineId : ml.role === "notOnPo" ? "__not" : ml.role === "extra" ? "__extra" : "__balance";
  const lineLabel = (l) => `${l.desc} · ${fmt(l.qty)} ${l.unit || ""}`.trim();
  return (
    <div className="pom-row">
      <span className="pom-lbl">PO line</span>
      {onPair ? (
        <select className="pom-sel" value={value} onChange={(e) => onPair(e.target.value)} aria-label="PO line this bill line goes with">
          {value === "__balance" && <option value="__balance" disabled>Covers the PO balance</option>}
          {(po?.lines || []).map((l) => <option key={l.id} value={l.id}>{lineLabel(l)}</option>)}
          <option value="__not">Not on the PO — shipping, fees</option>
          <option value="__extra">Not on the PO — extra, to accept</option>
        </select>
      ) : (
        <span className="pom-val">{ml.poLine ? lineLabel(ml.poLine) : value === "__not" ? "Not on the PO" : value === "__extra" ? "Extra — not on the PO" : "PO balance"}</span>
      )}
      <MatchChip ml={ml} accepted={accepted} />
      <span className="pom-says">{poSays(ml)}</span>
      {onPair && ml.suggested && ml.role === "paired" && <span className="pom-sugg" title="Paired from the description and price — change it if it's wrong">suggested</span>}
      {(ml.draftsAlso || []).length > 0 && <span className="pom-draft">Also on draft {ml.draftsAlso.join(", ")}</span>}
    </div>
  );
}
