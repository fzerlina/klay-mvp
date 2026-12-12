// PO–Invoice Matching (prototype, 9 Dec 2026).
// Design: docs/research/po-invoice-matching §6.
//
//   • 2-way: the bill against its PO. No goods receipt in the MVP.
//   • One PO per bill. Each bill line pairs with ONE PO line, either saved on
//     the line (poLineId) or suggested from the description, price and account.
//   • Item lines (a catalogue item on the PO) are checked on qty and unit
//     price. Service / account lines are checked on amount — most Indonesian
//     SME POs are lump-sum services, where qty is noise.
//   • Everything is compared on DPP and cumulatively: what this bill asks for
//     plus what approved and awaiting-approval bills already took from the
//     line. Drafts don't reserve anything; they only warn each other.
//   • A difference passes when it is within the company tolerance — X% AND
//     Rp Y, only when the bill is HIGHER than the PO. Rp 100 or less always
//     passes (rounding). The default is 0% / Rp 0 (SME, 10 Dec 2026): any
//     difference holds the bill until someone authorised accepts it.
//   • Small extra costs that aren't on the PO (shipping, stamp duty) may sit
//     on the bill as their own line, but still need accepting ("Extra cost").
//     They don't count against the PO total.
//   • Goods that aren't on the PO ("Goods not on the PO") should be added to
//     the PO first, or the line is approved like a bill without a PO.
//   • PPN is compared as an amount (12% × 11/12 and 11% give the same PPN).

import { lineNet as poLineNet, lineTypeOf, linkedBills, poTotals } from "./purchaseOrders";

export const DEFAULT_MATCH_TOLERANCE = { pct: 0, amount: 0 };
export const ROUNDING = 100;

// Lines that normally aren't on the PO. Tax isn't a line on Klay bills (it's
// per line), so this is shipping and stamp duty.
const NOT_ON_PO_RX = /(ongkos kirim|ongkir|biaya kirim|shipping|freight|delivery fee|bea meterai|meterai|materai|stamp duty)/i;
const STOP = new Set(["dan", "untuk", "per", "the", "and", "for", "of", "batch", "dengan", "di", "ke"]);

// PPN as an effective rate on DPP, by the PO line's tax.
const PO_PPN_RATE = { ppn12dnl: 0.11, ppn11: 0.11, none: 0 };

const words = (s) => String(s || "")
  .toLowerCase()
  .replace(/—.*batch.*$/, "")          // seed descriptions end in "— batch 3/2025"
  .replace(/[^a-z0-9 ]+/g, " ")
  .split(/\s+/)
  .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));

function similarity(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

// Goods match on qty and unit price; services on amount (12 Dec 2026: from
// the line's type, not from whether it's a catalogue item).
export const poLineMode = (pl) => (lineTypeOf(pl) === "goods" ? "item" : "service");
const poLineUnit = (pl) => {
  const q = Number(pl.qty) || 0;
  return q ? poLineNet(pl) / q : poLineNet(pl);
};

// A bill line's DPP. Saved bills carry `subtotal`; the form passes `net`.
export function billLineNet(l) {
  if (l.net != null) return Number(l.net) || 0;
  if (l.subtotal != null) return Number(l.subtotal) || 0;
  return (Number(l.qty) || 0) * (Number(l.price) || 0) - (Number(l.discount) || 0);
}

export const isBalanceLine = (l) => /^balance of /i.test(String(l.desc || ""));

// Which PO line each bill line goes with.
// Returns [{ role: "paired" | "balance" | "notOnPo" | "extra", poLineId? , suggested }]
export function pairLines(billLines, po) {
  const poLines = po?.lines || [];
  const out = billLines.map(() => null);
  const taken = new Set();

  // 1. What the user chose.
  billLines.forEach((l, i) => {
    if (l.notOnPo) { out[i] = { role: "notOnPo", suggested: false }; return; }
    if (l.poLineId === "none") { out[i] = { role: "extra", suggested: false, chosen: true }; return; }
    if (l.poLineId && poLines.some((p) => p.id === l.poLineId)) {
      out[i] = { role: "paired", poLineId: l.poLineId, suggested: false };
      taken.add(l.poLineId);
    }
  });
  // 2. "Balance of PO/…" covers the whole PO, checked against the PO total.
  billLines.forEach((l, i) => {
    if (!out[i] && isBalanceLine(l)) out[i] = { role: "balance", suggested: true };
  });
  // 3. Suggest the rest: best description overlap first, nudged by an equal
  //    unit price or account.
  const cands = [];
  billLines.forEach((l, i) => {
    if (out[i]) return;
    for (const p of poLines) {
      if (taken.has(p.id)) continue;
      let s = similarity(l.desc, p.desc);
      const unit = (Number(l.qty) || 0) ? billLineNet(l) / Number(l.qty) : 0;
      if (unit && Math.abs(unit - poLineUnit(p)) < 1) s += 0.2;
      if (l.acct && p.account && l.acct === p.account) s += 0.1;
      if (s >= 0.45) cands.push({ i, id: p.id, s });
    }
  });
  cands.sort((a, b) => b.s - a.s);
  for (const c of cands) {
    if (out[c.i] || taken.has(c.id)) continue;
    out[c.i] = { role: "paired", poLineId: c.id, suggested: true };
    taken.add(c.id);
  }
  // 4. One line left on each side: pair them.
  const freeBill = out.map((o, i) => (o ? -1 : i)).filter((i) => i >= 0 && !NOT_ON_PO_RX.test(billLines[i].desc || ""));
  const freePo = poLines.filter((p) => !taken.has(p.id));
  if (freeBill.length === 1 && freePo.length === 1 && billLines.length === 1) {
    out[freeBill[0]] = { role: "paired", poLineId: freePo[0].id, suggested: true };
  }
  // 5. Whatever is left is either expected off-PO, or an extra line.
  return out.map((o, i) => o || (NOT_ON_PO_RX.test(billLines[i].desc || "") ? { role: "notOnPo", suggested: true } : { role: "extra", suggested: true }));
}

// What other bills already took from each PO line. Approved and awaiting
// approval count; drafts are listed so a draft can warn about another.
function usageByLine(po, bills, excludeId) {
  const used = {};      // poLineId → { net, qty }
  let total = 0;        // DPP counted against the PO
  const drafts = {};    // poLineId → [bill ids]
  for (const b of linkedBills(po, bills)) {
    if (b.id === excludeId) continue;
    const counts = b.approval === "approved" || b.approval === "review";
    const isDraft = b.approval === "draft";
    if (!counts && !isDraft) continue;
    const pairs = pairLines(b.items || [], po);
    (b.items || []).forEach((l, i) => {
      const p = pairs[i];
      if (p.role !== "paired" && p.role !== "balance") return;
      const net = billLineNet(l);
      if (counts) total += net;
      if (p.role !== "paired") return;
      if (counts) {
        const u = used[p.poLineId] || (used[p.poLineId] = { net: 0, qty: 0 });
        u.net += net;
        u.qty += Number(l.qty) || 0;
      } else if (isDraft) {
        (drafts[p.poLineId] || (drafts[p.poLineId] = [])).push(b.id);
      }
    });
  }
  // A line closed short (12 Dec 2026) has its closed part taken too: a bill
  // can't bill what purchasing said won't come.
  for (const pl of po.lines || []) {
    if (!pl.closed) continue;
    const u = used[pl.id] || (used[pl.id] = { net: 0, qty: 0 });
    u.net += Number(pl.closed.amount) || 0;
    u.qty += Number(pl.closed.qty) || 0;
    total += Number(pl.closed.amount) || 0;
  }
  return { used, total, drafts };
}

const fmt = (n) => Math.round(n).toLocaleString("id-ID");
const pctTxt = (p) => `${(p * 100).toFixed(1).replace(".", ",").replace(",0", "")}%`;

// Within tolerance: over by no more than X% of the base AND no more than Rp Y.
function judge(over, base, tol) {
  if (over <= ROUNDING) return "ok";
  const pct = base > 0 ? over / base : Infinity;
  return pct <= tol.pct && over <= tol.amount ? "within" : "over";
}

// The whole match for one bill.
//   billLines: [{ desc, qty, price, discount, net|subtotal, acct, ppn?, poLineId?, notOnPo? }]
// Returns { lines, issues, within, totals } — `issues` are what the bill's
// "Needs Your Attention" shows; `lines` drive the per-line PO row.
export function matchBill({ billId, billLines, po, bills, tolerance = DEFAULT_MATCH_TOLERANCE }) {
  if (!po) return null;
  const tol = tolerance || DEFAULT_MATCH_TOLERANCE;
  const pairs = pairLines(billLines, po);
  const { used, total: prevTotal, drafts } = usageByLine(po, bills, billId);
  const poById = Object.fromEntries((po.lines || []).map((p) => [p.id, p]));
  const poDpp = poTotals(po).dpp;

  const issues = [];
  const within = { count: 0, amount: 0 };
  let counted = 0;
  let ppnDiff = 0;

  const lines = billLines.map((l, i) => {
    const pair = pairs[i];
    const net = billLineNet(l);
    const qty = Number(l.qty) || 0;
    const base = { index: i, ...pair, billNet: net, billQty: qty };
    if (!net && !l.desc) return { ...base, status: "empty" };

    if (pair.role === "notOnPo") {
      if (net > ROUNDING) {
        issues.push({
          key: `cost:${i}`, kind: "cost", lineIndex: i, amount: net,
          label: "Extra cost — not on the PO",
          message: `“${l.desc || `Line ${i + 1}`}” (IDR ${fmt(net)}) isn't on ${po.poNo}. Small costs like shipping or stamp duty can stay on the bill, but need accepting.`,
        });
      }
      return { ...base, status: "cost" };
    }

    if (pair.role === "extra") {
      issues.push({
        key: `extra:${i}`, kind: "extra", lineIndex: i, amount: net,
        label: "Goods not on the PO",
        message: `“${l.desc || `Line ${i + 1}`}” (IDR ${fmt(net)}) isn't on ${po.poNo}.`,
      });
      return { ...base, status: "extra" };
    }

    if (pair.role === "balance") {
      counted += net;
      const left = Math.max(0, poDpp - prevTotal);
      const over = net - left;
      const v = judge(over, poDpp, tol);
      if (v === "within") { within.count++; within.amount += over; }
      if (v === "over") {
        issues.push({
          key: `total:${i}`, kind: "total", lineIndex: i, amount: over,
          label: "Over the PO total",
          message: `${po.poNo} has IDR ${fmt(left)} left to bill; this line asks IDR ${fmt(net)} — IDR ${fmt(over)} (${pctTxt(over / (poDpp || 1))}) above the PO.`,
        });
      }
      return { ...base, status: v === "over" ? "price" : v === "within" ? "within" : "matched", poNet: poDpp, left, over: Math.max(0, over) };
    }

    // Paired with one PO line.
    counted += net;
    const pl = poById[pair.poLineId];
    const mode = poLineMode(pl);
    const poNet = poLineNet(pl);
    const poQty = Number(pl.qty) || 0;
    const poUnit = poLineUnit(pl);
    const u = used[pl.id] || { net: 0, qty: 0 };
    const out = { ...base, poLine: pl, mode, poNet, poQty, poUnit, prevNet: u.net, prevQty: u.qty, draftsAlso: drafts[pl.id] || [] };

    // PPN: the bill's PPN on this line vs what the PO's tax gives on the same DPP.
    if (l.ppn != null) {
      const expected = Math.round(net * (PO_PPN_RATE[pl.taxKey || "none"] ?? 0));
      const d = (Number(l.ppn) || 0) - expected;
      if (Math.abs(d) > ROUNDING) ppnDiff += d;
    }

    let status = "matched";
    if (mode === "item") {
      const leftQty = poQty - u.qty;
      out.leftQty = leftQty;
      if (qty > leftQty) {
        status = "qty";
        issues.push({
          key: `qty:${i}`, kind: "qty", lineIndex: i, amount: Math.round((qty - Math.max(0, leftQty)) * poUnit),
          label: "Qty above the PO",
          message: `“${pl.desc}”: billing ${qty} ${pl.unit || ""} but only ${Math.max(0, leftQty)} of ${poQty} are left on ${po.poNo}.`,
        });
      }
      const unit = qty ? net / qty : 0;
      const over = (unit - poUnit) * qty;
      const v = judge(over, poUnit * qty, tol);
      out.over = Math.max(0, over);
      out.overPct = poUnit ? (unit - poUnit) / poUnit : 0;
      if (v === "within") { within.count++; within.amount += over; if (status === "matched") status = "within"; }
      if (v === "over") {
        status = status === "qty" ? "qty" : "price";
        issues.push({
          key: `price:${i}`, kind: "price", lineIndex: i, amount: Math.round(over),
          label: "Price above the PO",
          message: `“${pl.desc}”: IDR ${fmt(unit)} a unit vs IDR ${fmt(poUnit)} on ${po.poNo} — IDR ${fmt(over)} more on ${qty} ${pl.unit || "units"} (${pctTxt(out.overPct)}).`,
        });
      }
    } else {
      const left = poNet - u.net;
      const over = net - left;
      out.left = left;
      out.over = Math.max(0, over);
      out.overPct = poNet ? over / poNet : 0;
      const v = judge(over, poNet, tol);
      if (v === "within") { within.count++; within.amount += over; status = "within"; }
      if (v === "over") {
        status = "price";
        issues.push({
          key: `price:${i}`, kind: "price", lineIndex: i, amount: Math.round(over),
          label: "Amount above the PO",
          message: u.net > 0
            ? `“${pl.desc}”: IDR ${fmt(Math.max(0, left))} left of IDR ${fmt(poNet)} on ${po.poNo} (IDR ${fmt(u.net)} already billed); this line asks IDR ${fmt(net)} — IDR ${fmt(over)} above (${pctTxt(out.overPct)}).`
            : `“${pl.desc}”: IDR ${fmt(net)} vs IDR ${fmt(poNet)} on ${po.poNo} — IDR ${fmt(over)} above (${pctTxt(out.overPct)}).`,
        });
      }
    }
    return { ...out, status };
  });

  // A run of small overages that each pass can still add up past the PO.
  const overTotal = counted + prevTotal - poDpp;
  if (!issues.some((x) => x.kind === "price" || x.kind === "qty" || x.kind === "total") && judge(overTotal, poDpp, tol) === "over") {
    issues.push({
      key: "total:po", kind: "total", lineIndex: null, amount: overTotal,
      label: "Over the PO total",
      message: `With earlier bills, ${po.poNo} would be billed IDR ${fmt(counted + prevTotal)} against IDR ${fmt(poDpp)} ordered — IDR ${fmt(overTotal)} above.`,
    });
  }
  if (Math.abs(ppnDiff) > ROUNDING) {
    issues.push({
      key: "ppn", kind: "ppn", lineIndex: null, amount: ppnDiff,
      label: "PPN differs from the PO",
      message: `The bill's PPN is IDR ${fmt(Math.abs(ppnDiff))} ${ppnDiff > 0 ? "higher" : "lower"} than the PO's tax gives on the same DPP. Check the tax on the lines or the Faktur Pajak.`,
    });
  }

  // Billing a line that was closed short: say so plainly, whatever the check.
  for (const x of issues) {
    const pl = x.lineIndex != null ? lines[x.lineIndex]?.poLine : null;
    if (!pl?.closed || (x.kind !== "qty" && x.kind !== "price")) continue;
    x.label = "Line closed on the PO";
    x.message = `“${pl.desc}” was closed short on ${po.poNo} — “${pl.closed.reason}”. Reopen the line on the PO, or take it off this bill. ${x.message}`;
  }

  return {
    po, lines, issues, within,
    totals: { poDpp, prevTotal, counted, left: Math.max(0, poDpp - prevTotal) },
  };
}

// PO lines with what's ordered, billed, awaiting approval and left — the
// PO's Billing tab.
export function poLineBilling(po, bills) {
  const rows = Object.fromEntries((po.lines || []).map((p) => [p.id, { line: p, mode: poLineMode(p), ordered: poLineNet(p), orderedQty: Number(p.qty) || 0, billed: 0, billedQty: 0, awaiting: 0, awaitingQty: 0, bills: [] }]));
  let unassigned = 0;
  for (const b of linkedBills(po, bills)) {
    if (b.approval !== "approved" && b.approval !== "review") continue;
    const pairs = pairLines(b.items || [], po);
    (b.items || []).forEach((l, i) => {
      const p = pairs[i];
      const net = billLineNet(l);
      if (p.role === "balance") { unassigned += net; return; }
      if (p.role !== "paired") return;
      const r = rows[p.poLineId];
      if (b.approval === "approved") { r.billed += net; r.billedQty += Number(l.qty) || 0; }
      else { r.awaiting += net; r.awaitingQty += Number(l.qty) || 0; }
      if (!r.bills.includes(b.id)) r.bills.push(b.id);
    });
  }
  // What was closed short on a line (12 Dec 2026) is saved on the line.
  return {
    rows: Object.values(rows).map((r) => {
      const closed = Number(r.line.closed?.amount) || 0;
      const closedQty = Number(r.line.closed?.qty) || 0;
      return { ...r, closed, closedQty, left: r.ordered - r.billed - r.awaiting - closed, leftQty: r.orderedQty - r.billedQty - r.awaitingQty - closedQty };
    }),
    unassigned,
  };
}

// Up to three of the vendor's open POs worth suggesting for a bill that has
// none: how well the lines' descriptions fit, and how close the bill's DPP is
// to what's left on the PO.
export function suggestPos(billLines, openPos, remainingOf, dpp) {
  const filled = billLines.filter((l) => l.desc);
  return openPos
    .map((po) => {
      const fit = filled.length
        ? filled.reduce((s, l) => s + Math.max(0, ...(po.lines || []).map((p) => similarity(l.desc, p.desc))), 0) / filled.length
        : 0;
      const left = remainingOf(po);
      const near = dpp > 0 && left > 0 ? 1 - Math.min(1, Math.abs(left - dpp) / Math.max(left, dpp)) : 0;
      return { po, left, score: fit * 0.7 + near * 0.3, fit };
    })
    .filter((x) => x.left > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

// Match state for a saved bill, for lists and the PO's bill table.
export function billMatchState(bill, po, bills, tolerance) {
  if (!po) return null;
  const m = matchBill({ billId: bill.id, billLines: bill.items || [], po, bills, tolerance });
  const accepted = new Set((bill.matchAccepted || []).map((a) => a.key));
  const open = m.issues.filter((x) => !accepted.has(x.key));
  if (open.length) return { state: "exception", label: `${open.length} to accept`, m };
  if (m.issues.length) return { state: "accepted", label: "Accepted", m };
  if (m.within.count) return { state: "within", label: "Within tolerance", m };
  return { state: "matched", label: "Matched", m };
}
