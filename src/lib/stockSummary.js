// Director's Summary — the Stock box (SME, 1 Dec 2026). Pure: no React.
//
// For trading and manufacturing clients a lot of the money sits in stock,
// often more than in cash or receivables, and it is the usual answer to
// "we made a profit, so why is cash thin?". One box: the stock value now, how
// many days of sales it covers, and how long the stock has sat since it last
// moved out — so too much stock, and items that stopped moving, show.
// A client with no stocked items (services) doesn't get the box.
//
// Every figure comes from the Inventory Sub-Ledger's published read (one per
// item, from InventorySubledgerContext.read) — the module that owns every
// stock figure — so the box shows the number the Inventory page shows. The
// read is replayed up to the date, the same way the sub-ledger does it:
//
//   stock value      on hand × the cost the ledger carried, at the date
//   days of stock    stock value ÷ the cost of stock issued a day, averaged
//                    over the 90 days to the date (fewer when the books are
//                    younger, at least 30)
//   age              days since the item last went out (an issue); never
//                    issued → days since it first came in. Valued per item.
//
// In the product the stock accounts on the Balance Sheet tie to this total.

const DAY = 86400000;
const r2 = (v) => Math.round(v * 100) / 100 + 0;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const STOCK_AGE = [
  { key: "a0_30", label: "0–30 days", max: 30, color: "#2E7D44" },
  { key: "a31_60", label: "31–60 days", max: 60, color: "#C99A2E" },
  { key: "a61_90", label: "61–90 days", max: 90, color: "#B8770F" },
  { key: "a91_180", label: "91–180 days", max: 180, color: "#A32D2D" },
  { key: "a_gt180", label: "Over 180 days", max: Infinity, color: "#8C2420" },
];
export const SLOW_DAYS = 90; // not moved this long = slow-moving
export const DAYS_WINDOW = 90;
export const DAYS_CAP = 365;

const ageBucket = (days) => STOCK_AGE.find((b) => days <= b.max).key;

// One item at a date, from its read (movements newest-first, each with the
// running `balance` and the cost it was applied at). `since`: the go-live
// cut-off — movements before it are the migrated opening, so age counts from
// it at the latest.
function itemAsOf(item, read, asOf, since) {
  const rows = (read.movements || []).filter((m) => m.date <= asOf).slice().reverse(); // oldest first
  let qty = 0, value = 0, issued = [], lastOut = null, firstIn = null;
  for (const m of rows) {
    const moved = m.balance - qty; // after the sub-ledger's cap at zero
    qty = m.balance;
    if (moved > 0) { value += moved * m.unit_cost; if (!firstIn) firstIn = m.date; }
    else if (moved < 0) {
      const out = m.action === "adjust" && m.value != null ? Math.abs(m.value) : -moved * (m.applied_cost ?? m.unit_cost);
      value -= out;
      if (m.action === "sell") { lastOut = m.date; issued.push({ date: m.date, value: out }); }
    }
  }
  if (qty <= 0 || Math.abs(value) < 1) return { qty: Math.max(0, qty), value: 0, issued };
  let from = lastOut || firstIn;
  if (since && from < since) from = since;
  return { qty, value: Math.round(value), issued, lastOut, firstIn, from, age: daysBetween(from, asOf), unit: item.primary_unit || "" };
}

// `reads`: [{ item, read }] for every item. Returns null when no item is
// stocked (a service company): no box.
export function stockSummary(reads, asOf, { since = null } = {}) {
  const stocked = reads.filter((r) => r.read?.stocked);
  if (!stocked.length) return null;
  const known = stocked.filter((r) => r.read.state === "known");
  // Days of sales: stock issued in the window, valued at cost.
  const winFrom = (() => {
    const w = addDays(asOf, -(DAYS_WINDOW - 1));
    return since && since >= w ? addDays(since, 1) : w;
  })();
  const winDays = daysBetween(winFrom, asOf) + 1;

  const items = [];
  let issued = 0;
  for (const { item, read } of known) {
    const s = itemAsOf(item, read, asOf, since);
    issued += s.issued.filter((x) => x.date >= winFrom).reduce((a, x) => a + x.value, 0);
    if (s.value > 0) items.push({ id: item.id, name: item.name, sku: item.sku, ...s, bucket: ageBucket(s.age) });
  }
  const value = items.reduce((a, x) => a + x.value, 0);
  const buckets = Object.fromEntries(STOCK_AGE.map((b) => [b.key, 0]));
  for (const x of items) buckets[x.bucket] += x.value;
  const slow = items.filter((x) => x.age > SLOW_DAYS);
  const perDay = winDays >= 30 ? issued / winDays : null;
  return {
    value: r2(value), items: items.sort((a, b) => b.age - a.age || b.value - a.value), buckets,
    slow: { value: r2(slow.reduce((a, x) => a + x.value, 0)), count: slow.length },
    issued: r2(issued), winFrom, winDays, perDay,
    days: perDay ? value / perDay : null, // null: under 30 days of history
    unavailable: stocked.some((r) => r.read.state === "unavailable"),
  };
}

// Days of stock as words: capped, so a year of stock doesn't read as "6.214 days".
export const daysText = (d) => (d == null ? "—" : d >= DAYS_CAP ? `${DAYS_CAP}+ days` : `${Math.round(d).toLocaleString("id-ID")} days`);

