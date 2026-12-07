// MetricCard — one number with a small chart, the card Michael asked for
// (27 Nov 2026): "a bunch of metrics with charts, easy on the eye, easy to
// understand, and the cards we can re-use in many other places."
//
// The card is a button (it opens whatever sits behind the number); the charts
// are figures inside it, so they use spans and SVG only — nothing interactive
// of their own. Hovering a mark shows its month and amount; the card's own
// drill-down is the table view.
//
// Charts:
//   TrendBars   — monthly columns from a zero baseline (losses hang below it)
//   TrendLine   — month-end balance as a 2px line with an end dot
//   SegmentBar  — one whole split into parts (e.g. receivables by age)
//   Bridge      — start, money in, money out, end (e.g. cash in 30 days)
//
// Breakdown (29 Nov 2026, user): a box can state how its number is made —
// `breakdown` rows under the value (e.g. Revenue − Returns & discounts), and
// a point can carry `parts` in the same shape, shown in its hover tip, so a
// month reads the same way as the box.
//   row: { op?: "+" | "−", label, value }   (value already formatted)
//
// Slim cards (Michael, 5 Dec 2026 — "overwhelmed looking at the cards"): a
// card can carry a `badge` at the right of its label (e.g. a count to look
// at) and one `note` line right under the number (the comparison, or the one
// status that matters). Pages that want a quiet card pass those and leave out
// breakdown / children; everything else is in the drill-down.
//
// One hue for magnitude: the months in the period are the action blue, the
// months before it the light step of the same blue.

import { useState } from "react";
import "./metric-card.css";

export default function MetricCard({ label, sub, badge, value, note, loss, hero, on, onClick, chart, children, footer, breakdown, className = "", ...rest }) {
  return (
    <button type="button" className={`mc-card${hero ? " hero" : ""}${on ? " on" : ""} ${className}`} onClick={onClick} {...rest}>
      <span className="mc-lbl"><span className="mc-lbl-txt">{label}</span>{sub && <em>{sub}</em>}{badge}</span>
      <span className={`mc-val${loss ? " loss" : ""}`}>{value}</span>
      {note && <span className="mc-note">{note}</span>}
      {breakdown?.length > 0 && <Parts rows={breakdown} className="mc-break" />}
      {chart && <span className="mc-chart">{chart}</span>}
      {children && <span className="mc-sub">{children}</span>}
      {footer}
    </button>
  );
}

// Shared scale: where zero sits and how tall a value is, as % of the plot.
function scale(values) {
  const max = Math.max(0, ...values), min = Math.min(0, ...values);
  const range = max - min || 1;
  return { zero: (-min / range) * 100, h: (v) => (Math.abs(v) / range) * 100, y: (v) => ((v - min) / range) * 100 };
}

function Parts({ rows, className }) {
  return (
    <span className={className}>
      {rows.map((r) => (
        <span key={r.label} className="mc-part">
          <span className="mc-part-lbl"><i>{r.op || ""}</i>{r.label}</span>
          <span className="mc-part-val">{r.value}</span>
        </span>
      ))}
    </span>
  );
}

function Tip({ at, children }) {
  // Keep the tip inside the card: anchor it left, centre or right by position.
  const side = at < 20 ? "l" : at > 80 ? "r" : "c";
  return <span className={`mc-tip ${side}`} style={{ left: `${at}%` }}>{children}</span>;
}

// points: [{ key, short, label, value, current }]
// onPick (optional): clicking a month calls onPick(point) instead of the
// card's own click — e.g. Klay Impact opens the drawer for that month.
// `picked` is the key of the month shown in the drawer, outlined.
// The chart slot while a trend has too little history to draw (a client that
// just went live): same height as a chart, a dashed baseline and one line
// saying when it starts.
export function ChartPending({ children }) {
  return <span className="mc-pending"><span className="mc-pending-txt">{children}</span></span>;
}

export function TrendBars({ points, format, ariaLabel, onPick, picked }) {
  const [hover, setHover] = useState(null);
  if (points.length < 2) return null;
  const s = scale(points.map((p) => p.value));
  const hp = hover != null ? points[hover] : null;
  return (
    <span className={`mc-fig${onPick ? " pick" : ""}`} role="img" aria-label={ariaLabel || points.map((p) => `${p.label}: ${format(p.value)}`).join(", ")} onMouseLeave={() => setHover(null)}>
      <span className="mc-plot">
        <span className="mc-base" style={{ bottom: `${s.zero}%` }} />
        {points.map((p, i) => {
          const h = Math.max(s.h(p.value), Math.abs(p.value) > 0.5 ? 1.5 : 0);
          const neg = p.value < 0;
          return (
            <span key={p.key} className="mc-col" onMouseEnter={() => setHover(i)} onClick={onPick ? (e) => { e.stopPropagation(); onPick(p); } : undefined}>
              <span className={`mc-bar${p.current ? " cur" : ""}${neg ? " neg" : ""}${hover === i ? " hov" : ""}${picked === p.key ? " sel" : ""}`}
                style={{ bottom: `${neg ? s.zero - h : s.zero}%`, height: `${h}%` }} />
            </span>
          );
        })}
        {hp && <Tip at={((hover + 0.5) / points.length) * 100}><b>{hp.label}</b> {format(hp.value)}{hp.parts && <Parts rows={hp.parts} className="mc-tip-parts" />}</Tip>}
      </span>
      <Axis points={points} />
    </span>
  );
}

// points: [{ key, short, label, value, current }]; the last point is "now".
export function TrendLine({ points, format, ariaLabel }) {
  const [hover, setHover] = useState(null);
  if (points.length < 2) return null;
  const s = scale(points.map((p) => p.value));
  // Pad the line off the top and bottom so the dot never clips.
  const xy = points.map((p, i) => [(i / (points.length - 1)) * 100, 100 - (8 + s.y(p.value) * 0.84)]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
  const area = `${line} L100,100 L0,100 Z`;
  const at = hover != null ? hover : points.length - 1;
  const [dx, dy] = xy[at];
  return (
    <span className="mc-fig" role="img" aria-label={ariaLabel || points.map((p) => `${p.label}: ${format(p.value)}`).join(", ")} onMouseLeave={() => setHover(null)}>
      <span className="mc-plot line">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={area} className="mc-area" />
          <path d={line} className="mc-line" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="mc-dot" style={{ left: `${dx}%`, top: `${dy}%` }} />
        <span className="mc-hits">
          {points.map((p, i) => <span key={p.key} onMouseEnter={() => setHover(i)} />)}
        </span>
        {hover != null && <Tip at={dx}><b>{points[hover].label}</b> {format(points[hover].value)}{points[hover].parts && <Parts rows={points[hover].parts} className="mc-tip-parts" />}</Tip>}
      </span>
      <Axis points={points} />
    </span>
  );
}

// First and last month only — the tooltip carries the rest.
function Axis({ points }) {
  return (
    <span className="mc-axis" aria-hidden="true">
      <span>{points[0].short}</span>
      <span>{points[points.length - 1].short}</span>
    </span>
  );
}

// parts: [{ key, label, value, color }] — zero parts draw nothing.
// onPick / picked: as on TrendBars, per part.
export function SegmentBar({ parts, format, ariaLabel, onPick, picked }) {
  const [hover, setHover] = useState(null);
  const shown = parts.filter((p) => p.value > 0.5);
  const total = shown.reduce((t, p) => t + p.value, 0);
  if (!total) return <span className="mc-seg empty" aria-hidden="true" />;
  let acc = 0;
  const mids = shown.map((p) => { const m = ((acc + p.value / 2) / total) * 100; acc += p.value; return m; });
  const hp = hover != null ? shown[hover] : null;
  return (
    <span className={`mc-fig seg${onPick ? " pick" : ""}`} role="img" aria-label={ariaLabel || shown.map((p) => `${p.label}: ${format(p.value)}`).join(", ")} onMouseLeave={() => setHover(null)}>
      <span className="mc-seg">
        {shown.map((p, i) => (
          <span key={p.key} className={`${hover === i ? "hov" : ""}${picked === p.key ? " sel" : ""}`} style={{ flexGrow: p.value, background: p.color }} onMouseEnter={() => setHover(i)} onClick={onPick ? (e) => { e.stopPropagation(); onPick(p); } : undefined} />
        ))}
      </span>
      {hp && <Tip at={mids[hover]}><b>{hp.label}</b> {format(hp.value)} · {Math.round((hp.value / total) * 100)}%</Tip>}
    </span>
  );
}

// start + plus − minus = end, as four floating columns.
export function Bridge({ start, plus, minus, labels, format, ariaLabel }) {
  const [hover, setHover] = useState(null);
  const mid = start + plus, end = mid - minus;
  const s = scale([start, mid, end]);
  const cols = [
    { key: "start", lo: 0, hi: start, value: start, cls: "tot" },
    { key: "plus", lo: start, hi: mid, value: plus, cls: "in" },
    { key: "minus", lo: end, hi: mid, value: -minus, cls: "out" },
    { key: "end", lo: 0, hi: end, value: end, cls: "tot cur" },
  ];
  return (
    <span className="mc-fig" role="img" aria-label={ariaLabel || cols.map((c, i) => `${labels[i]}: ${format(c.value)}`).join(", ")} onMouseLeave={() => setHover(null)}>
      <span className="mc-plot bridge">
        <span className="mc-base" style={{ bottom: `${s.zero}%` }} />
        {cols.map((c, i) => {
          const a = Math.min(c.lo, c.hi), b = Math.max(c.lo, c.hi);
          const h = Math.max(s.y(b) - s.y(a), Math.abs(c.value) > 0.5 ? 1.5 : 0);
          return (
            <span key={c.key} className="mc-col" onMouseEnter={() => setHover(i)}>
              <span className={`mc-bar ${c.cls}${c.value < 0 && c.cls.startsWith("tot") ? " neg" : ""}${hover === i ? " hov" : ""}`} style={{ bottom: `${s.y(a)}%`, height: `${h}%` }} />
            </span>
          );
        })}
        {hover != null && <Tip at={((hover + 0.5) / 4) * 100}><b>{labels[hover]}</b> {format(cols[hover].value)}</Tip>}
      </span>
      <span className="mc-axis four" aria-hidden="true">{labels.map((l) => <span key={l}>{l}</span>)}</span>
    </span>
  );
}
