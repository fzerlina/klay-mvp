# PO–Invoice Matching — competitor benchmark

**Status:** Draft for review · **Date:** 9 Dec 2026 · **Linear:** P-TRA-25 PO–Invoice Matching (planned 17 Dec – 8 Jan in the 2 Dec timeline, 4 days incl. 1 SME day) · **Lives on:** the bill (Payables › Bills › Create / Detail) and the PO detail. No new page.

Benchmarked against:
- **Spend and AP platforms:** Ramp, Brex, Zip, BILL, Stampli, Tipalti, Procurify, Precoro, Coupa.
- **ERP and accounting tools:** NetSuite, Dynamics 365 Finance, Business Central, Sage Intacct, Odoo, SAP Business One, Xero, QuickBooks Online, Zoho Books, DualEntry.
- **Indonesian tools:** Accurate Online, Mekari Jurnal, Kledo, Zahir, HashMicro, Paper.id.

Everything comes from public help centres, docs, release notes, marketing pages and forums, read on 9 Dec 2026. Indonesian pages were read in Bahasa. See [§8 Caveats](#8-caveats-on-the-evidence) before quoting anything as fact. Companion to the [Purchase Order benchmark](../purchase-order/README.md), whose §6.10 left line-level matching and tolerance to this module.

**Brief (from the 23 Nov scoping):**
- Suggest a PO when a bill is uploaded.
- Line-level match.
- How to handle a mismatch.
- Partial billing against one PO.

The scoping rated this "hardest one conceptually: tolerances and exception handling need SME input".

---

## TL;DR

1. **Real tolerances are rare outside enterprise tools.**
   - Only Ramp, Precoro, Dynamics 365, NetSuite, Sage Intacct, Business Central, Tipalti and Coupa have numeric tolerances.
   - Odoo, Zoho and DualEntry flag a mismatch with no threshold. Xero and QBO only link and count quantities.
   - **No Indonesian tool documents a price tolerance.** They rely on a hard quantity block (Accurate: billed qty ≤ outstanding qty), manual edits and closing the remainder.
   - A simple, SME-sized tolerance would put Klay ahead of every local competitor.
2. **The tolerance shape that recurs is "% and Rp, whichever trips first".**
   - Ramp, D365 and Coupa check a percentage and an absolute amount, and either one can fail the line.
   - Ramp runs three separate checks: unit price, quantity, and bill total vs PO total.
   - Most check **only when the bill is over** the PO (D365 option, Precoro).
   - Zahir's Indonesian practice article suggests tiers: up to 0.5% and Rp 100k AP processes it, 0.5–2% purchasing manager, above 2% finance controller, no PO zero tolerance.
   - Klay already uses "% and Rp" for TB variance (30% + Rp 20M), so the pattern is familiar to users.
3. **A mismatch is held or flagged, almost never a hard block on saving.**
   - D365 lets the bill save with warnings, or needs an "approve posting with discrepancies" tick.
   - Sage Intacct puts it in an **Exception** state that only someone with "Override exceptions" can clear.
   - NetSuite routes it to a supervisor.
   - Precoro lets the PO owner **Accept invoice** (which updates the PO) or **Reject changes**.
   - **Ramp's blocking mode is its top complaint:** bills with shipping or tax not on the PO get stuck. Ramp's workaround is to stop blocking and send "Bill exceeds PO" to extra approvers.
4. **Line-level pairing is one bill line to one PO line, with service lines matched by amount.**
   - Ramp pairs each bill line with exactly one PO line.
   - DualEntry counts item lines by quantity and expense lines by amount. This fits Klay's PO lines (Item / Service · account).
   - Business Central (April 2026) and Stampli add AI pairing and "learn this mapping".
5. **Lines that aren't on the PO need an explicit escape hatch.**
   - Ramp: "Do not count towards PO".
   - Zoho: "Mark as non-PO item".
   - Precoro: tax, shipping and discount lines are left out of the check.
   - Odoo and BC: "Add to PO".
   - Indonesian bills almost always carry PPN, *ongkos kirim* and *meterai* lines that the PO lacks, so without an escape hatch nearly every bill would fail the match.
6. **Pending bills must reserve the PO balance, and voids must release it.**
   - BC hides a PO line from other drafts once one draft has taken it.
   - D365 counts pending invoices in its not-to-exceed check.
   - Precoro keeps the quantities on "Pending receipt" invoices reserved.
   - **The bugs people complain about are all about this:**
     - Procurify: two drafts claim the same item.
     - Odoo: PO shows "Fully billed" on a draft.
     - Xero: cancelling a bill doesn't reset the PO.
     - QBO: unlinking leaves the PO closed.
7. **Receiving is optional everywhere, and SMEs do 2-way matching.**
   - 3-way is an add-on (Ramp, BILL, Zoho BillPay, the NetSuite SuiteApp) or switched on per item (Odoo, D365).
   - In Indonesia, the receipt (*penerimaan barang*) drives stock costing in Accurate, not checking.
   - Kledo and Zahir say 3-way doesn't suit small purchases or low volumes.
8. **Price variance accounts are an inventory feature.**
   - The spend platforms leave variance to the ERP.
   - NetSuite, Odoo (Anglo-Saxon only), SAP B1 and Accurate (*akun selisih*) post variances only for **stock** items.
   - For expense and service lines, everyone posts the bill at the bill price.
9. **Indonesia adds two tax traps.**
   - **PPN: compare amounts, not rates.** A PO at "11%" and a bill at "12% × 11/12" give the same PPN but different fields, so the comparison must use PPN amounts.
   - **Down payments:** the final bill's PPN is on the DPP left after any down payment (*uang muka*), under Coretax rules.
   - A third item is an opportunity rather than a trap: **nobody cross-checks the bill against Coretax input-VAT data.**

---

## 1. Who uses it and what for

| Who | What they do | What they need |
|---|---|---|
| **AP staff** | Upload the vendor's invoice, check it against the PO, fix OCR mistakes | The PO found for them, a line-by-line PO vs bill view, "issues only" |
| **PO owner / purchasing** (often the same finance staff in an SME) | Explains or accepts a price change ("the vendor raised the price, I agreed by WhatsApp") | A one-click way to accept the difference or update the PO |
| **Finance Manager** | Approves bills; decides on variances above the tolerance | To see *why* a bill is flagged and the Rp at stake, without opening the PO |
| **Warehouse** (traders only) | Counts what arrived (*penerimaan barang*) | Out of scope for the MVP (2-way) |

Typical Indonesian failure modes, from the Zahir, Kledo, Mekari and HashMicro blogs:
- The invoice has no PO number.
- The vendor bills the full PO after a partial delivery (500 vs 480).
- The price differs from the PO, or a discount wasn't applied.
- Duplicate bills.
- Variances dumped into *biaya lain-lain* (other expenses).

## 2. Klay today

As of 9 Dec 2026, on `feat/purchase-order`.

- **PO record exists**, with lines of two kinds: Item, or Service · account. It has qty, unit, price, discount and PPN per line (`src/lib/purchaseOrders.js`).
- **Billing is tracked only on the header.**
  - `poBilling()` sums the DPP of the PO's **approved** bills against the PO's DPP.
  - It gives Not billed / Partly billed / Fully billed / Over-billed and a remaining amount.
  - A fully billed PO closes. Drafts don't count, and bills awaiting approval are shown separately but **don't reserve** the balance.
- **Bill form (rebuilt today to the production AP Figma):**
  - A PO picker lists the vendor's open POs with "IDR X left".
  - "Over the PO by IDR X" / "IDR X left to bill" help text.
  - "Read from the invoice, but no PO with this number is in Klay."
  - `?po=` fills the bill from a PO, and "Balance of PO…" fills one line for a part-billed PO.
  - The linked PO appears as a Document Preview tab.
- **Goods receipt:** the production design has an optional **Goods Receipt** reference field, and the bill detail shows a **GRN pill: Matched / Pending / Mismatch**.
  - The prototype sets `grn: "matched"` whenever a PO or GRN number is filled in, so it's **not a real check**.
- **"Bills without a PO"** lives in General Settings: Off / Warn / Required, with a DPP threshold and exempt vendors. Bill detail raises a "No PO" attention item (Blocking or Review) with override-with-reason.
- **Seeded AI anomalies** already describe what matching should produce:
  - "PO total Rp 462m doesn't match invoice total Rp 592m (22% variance)"
  - "GRN mismatch — 280 units received, 345 invoiced"

  `billConfidence.js` points them at the total, PO No. and qty fields.
- **Needs Your Attention** on the bill (production pattern) already has severities (Blocking / Review), Resolve + locate, and override reasons logged to the audit trail. Matching exceptions can be more items in this list.

## 3. Functionality benchmark

### 3.1 Linking a bill to a PO

| Pattern | Who |
|---|---|
| **OCR reads the PO number → exact match → auto-link** | Ramp, Business Central (e-documents), Procurify (inbox), Zoho (scan) |
| **Suggest likely POs** (same vendor, amount and dates close) | Ramp, Brex |
| **Picker of the vendor's open POs** | Ramp, BILL, QBO ("Add" in a side drawer), Odoo (auto-complete), BC fallback |
| **Pull from the PO on the bill** (*Ambil › Pesanan / Penerimaan*) | Accurate, SAP B1 (Copy From), Zahir |
| **"Create bill" on the PO** | Xero, DualEntry, Zoho, Jurnal (*Buat Penagihan*), Kledo (*Buat Tagihan*), Paper.id, NetSuite (Bill Purchase Orders) |

- **Vendor mismatch:** Ramp warns and offers "Update bill vendor".
- **Several POs on one bill:**
  - Allowed (same vendor, and usually same currency): Ramp (except Sage Intacct sync), NetSuite, D365, BC, SAP B1, Procurify, Tipalti, Zoho (thin).
  - Not allowed: DualEntry; its workaround is several bills with one reference, paid together.
  - Accurate's wording is plural but not explicit.
- **Link timing:** Ramp links only while the bill is being created, but allows unlink and re-link afterwards.

### 3.2 Match level and receipts

| Product | Level | Receipt |
|---|---|---|
| Ramp | Line (1 bill line ↔ 1 PO line); header fallback with one PO | 3-way add-on per spend program |
| Precoro | Line | Opt-in; invoice waits in *Pending receipt* and moves on automatically |
| D365 | Line + totals | Policy: none / 2-way / 3-way, per entity → vendor → item → PO line |
| NetSuite | Line (SuiteApp) | 3-way via SuiteApp; partial receipts not supported |
| Sage Intacct | Line, at each conversion step | Part of the document chain |
| Business Central | Line; one invoice line ↔ many PO lines (Apr 2026) | Warns "Exceeds quantity received" |
| Odoo | Line, by product | Per-product bill control: ordered vs received qty |
| Zoho Books | Line (BillPay add-on) | 2- or 3-way |
| DualEntry | Billed status only; items by qty, expenses by amount | Report only |
| Xero, QBO | Linking only | none |
| Accurate | Line (pulled from PO or receipt) | Optional; drives stock cost, not checking |
| Jurnal, Kledo | Converted from PO or delivery | Optional |

### 3.3 What gets compared

- **Unit price:** Ramp, D365, NetSuite (as amount), Intacct, BC (weighted), Stampli, Tipalti, Precoro.
- **Quantity:** Ramp, NetSuite, Intacct, BC, Precoro, Accurate (block only).
- **Line total, cumulative across bills** (not-to-exceed): D365, Ramp (bill vs PO total).
- **Invoice totals, tax, charges and discount:** D365 only, separately.
- **Discount, currency, new items:** Precoro treats each as a change that triggers matching.
- **Tax and shipping are usually excluded from the check:** Precoro by design; Ramp users ask for it.

### 3.4 Tolerances

| Product | Shape | Where set | Default |
|---|---|---|---|
| **Ramp** | Unit rate, qty, bill vs PO total; each % and/or amount, whichever is hit first | Company (PO Settings › Automation) | Off |
| **Precoro** | % or fixed amount; on net or gross item total; only when the total goes **up**; 0 = any change | Company + per-supplier override | — |
| **D365** | Unit price %; line total % and/or amount (either fails); totals %; charges % per code; over-only or both | 9-level item × vendor search, entity default | 0% |
| **NetSuite** | % for qty and amount; absolute difference for qty only | Item, vendor, subsidiary records; blank = off | — |
| **Sage Intacct** | Qty % and price %, over and under | Company only | — |
| **Business Central** | One "matching difference %" | Company | — |
| **Coupa / Tipalti** (thin) | % and/or amount, bill or line | Commodity / CoA | — |
| **Odoo, Zoho, DualEntry, Xero, QBO, all Indonesian tools** | none | — | — |

Indonesian practice (Zahir article, not a product feature):
- **Tiers:**
  - Up to 0.5% **and** up to Rp 100k: AP processes it.
  - 0.5–2%: purchasing manager.
  - Above 2%: finance controller.
- **Qty billed above the receipt:** pay only what was received.
- **No PO:** zero tolerance.
- **Recommendation:** always set both % and Rp.

### 3.5 What happens on a mismatch

| Product | Outcome | Who clears it |
|---|---|---|
| Ramp | Within tolerance: warning. Beyond: **blocking**, or route "Bill exceeds PO" to extra approvers (the forum workaround) | Fix the bill or the PO; no override-with-reason documented |
| Precoro | PO and invoice both go to **Matching**; reason banner, side-by-side, changes in yellow | PO initiator: **Accept invoice** (updates the PO) or **Reject changes** |
| D365 | Warning icons; invoice saves. Posting either allowed with warning or needs "Approve posting with matching discrepancies" | A user with that permission |
| Sage Intacct | **Exception** state; doesn't post | "Override exceptions" permission; not via API or CSV |
| NetSuite | Bill to Pending Approval → supervisor | Approver |
| BC | Warning labels: "Exceeds quantity received", "Exceeds remaining to invoice", "Price difference" | Nobody; warnings only |
| Odoo | "Should be paid: Exception" | Nobody; flag only |
| Zoho | "Violated Bills" view + banner; warning at payment | Nobody; flag only |
| Zip, Stampli, Tipalti (thin) | Hold + task routed to the right person; within tolerance skips approval; buyer approves exceptions by email | Requester, buyer or AP |
| Accurate | Qty over outstanding: **hard error**. Price: free to edit | — |
| Jurnal, Kledo | Nothing documented. Kledo: editing the bill doesn't update the PO; to change the PO you delete the bill first | — |

**UX worth copying:**
- Ramp: a summary strip with **"View issues only"**, then Bill / PO / **Difference** columns per line, and a full-page "Match line items" view.
- Precoro: a reason banner and **"Show only changes"**.
- BC: plain warning labels.

### 3.6 Partial billing, over-billing and reservation

- **Remaining to bill:**
  - Ramp shows it as money.
  - Procurify keeps "unbilled items" per PO line.
  - BILL and BC hide fully billed or received lines.
  - Accurate PO statuses: *Menunggu / Sebagian Diproses / Terproses* (waiting / partly processed / processed).
- **Over-billing:**
  - Allowed with an "overspent" flag: Ramp, NetSuite (default).
  - Warned: Brex, BC.
  - Blocked: DualEntry (expense lines), Accurate (qty), SAP B1 ("can only reduce drawn quantities").
- **Reservation:**
  - BC: a draft takes the PO line.
  - D365: counts pending invoices.
  - Precoro: pending invoices keep their qty.
  - **Procurify's known pain:** several drafts hold the same item, and users only find out at submit.
- **Release:**
  - Precoro: a credit note reduces the qty to receive.
  - SAP B1: cancelling reopens the base document.
  - Kledo: deleting the bill returns the PO to Approved.
  - **Bugs:** Xero (cancelled bill doesn't reset the PO), QBO (unlink leaves the PO closed), Odoo ("Fully billed" on a draft).
- **Closing the remainder:**
  - Accurate *Tutup* with a reason, plus auto-close N days after ship date.
  - Jurnal *Tutup Order*, except when the PO has a deposit.
  - SAP B1 by document or row.

### 3.7 Lines not on the PO

| Product | How |
|---|---|
| Ramp | "Do not count towards PO" → "Excluded from purchase order" |
| Zoho | "Mark as Non-PO Item" |
| Precoro | Tax, shipping and discount lines stay on the invoice only; "Adding new items without matching" setting |
| D365 | Charges per charge code with their own tolerance (a charge not on the PO shows 99,999,999,999.99%) |
| Odoo, BC | **"Add to PO"** / "Create Purchase Order Line"; BC also "Learn matching rule" |
| Accurate | *Biaya Lainnya* on the bill, optionally allocated into item cost; can be billed to another supplier (freight forwarder) |
| Jurnal | Shipping on the delivery, else on the bill |

### 3.8 Price variance accounting

- **None of the spend platforms post variance;** they leave it to the ERP.
- **NetSuite:** with Advanced Receiving, a separate "Post Vendor Bill Variances" run posts to Quantity, Price and FX variance accounts.
- **Sage Intacct:** an optional "Match tolerance GL account".
- **Odoo:** a price difference account, Anglo-Saxon and storable products only.
- **SAP B1:** posts to stock if enough is on hand, else to the Price Difference account.
- **Accurate:**
  - A receipt preference decides whether the bill updates stock value.
  - Differences go to *akun selisih pembelian belum tertagih* (default HPP).
  - Two bills at different prices on one receipt is an error.
- **For expense and service lines,** every product posts the bill at the bill price to the line's account.

### 3.9 Indonesian tax specifics

- **PPN amount, not rate.**
  - Since PMK 131/2024, non-luxury goods use 12% on DPP Nilai Lain 11/12 (tax invoice code 04).
  - A PO at 11% and a bill at 12% × 11/12 give the same PPN in different fields.
  - Compare DPP and the PPN amount, never the tax code.
  - DDTC and DJP read the duration of 11/12 differently, so the rule may still change.
- **Down payment (*uang muka*).**
  - A down payment and the final payment (*pelunasan*) each carry their own tax invoice. The final one is on the DPP left after down payments, and later down-payment invoices reference the first.
  - Accurate pre-ticks every open down payment on the bill. Jurnal turns any excess into a credit memo.
  - Out of scope until the PO MVP decides on down payments (PO benchmark §7 Q1).
- **Input VAT.**
  - Supplier tax invoices pre-populate the buyer's VAT return (Coretax), and can be credited up to three periods later.
  - **No product cross-checks bill ↔ PO ↔ Coretax.** A later opportunity for Klay's OCR + Faktur Pajak field.
- **PPh 23** is withheld on DPP at the bill, so it isn't part of the PO match.

## 4. Vendor notes (the ideas worth taking)

### Ramp: the most complete matching model
- Auto-link from OCR → suggestions → picker; line pairing; three separate checks with % and/or amount.
- "View issues only" and a Difference column.
- **Take:** the link order and the screen.
- **Avoid:** blocking without an override. Its own users route "Bill exceeds PO" to approvers instead.

### Precoro: the cleanest resolution
- Tolerance applies only when the total goes up, set company-wide with a per-supplier override.
- **Accept invoice** (updates the PO) / **Reject changes** by the PO owner.
- Tax, shipping and discount are left out of the check.
- Pending invoices keep their qty reserved.
- **Take:** the over-only rule, the accept/reject resolution, and leaving tax and shipping out.

### Dynamics 365: the reference for tolerance design
- % and amount on the cumulative line total, with either one failing the line.
- Over-only or both.
- Saves with warnings; posting needs approval of the discrepancy.
- **Take:** cumulative not-to-exceed, and either-fails.
- **Avoid:** the 9-level override search. SMEs need one company number, plus later a vendor override.

### Sage Intacct: the clearest state model
- An **Exception** state that doesn't post, cleared by a permission ("Override exceptions").
- **Take:** an exception as a state with a named permission, recorded in the audit trail.
- **Avoid:** validated documents skipping approval workflows.

### Business Central: the closest analogue for an OCR bill
- An e-document draft looks up the extracted PO number exactly, else offers all of the vendor's eligible lines.
- A PO line taken by one draft is hidden from other drafts.
- Plain warning labels.
- "Learn matching rule" for recurring unmatched lines.
- **Take:** draft reservation and the labels.

### Accurate Online: the Indonesian bar
- *Ambil* from PO, receipt, down payment or purchase cost.
- Hard block on qty over outstanding.
- *Biaya Lainnya*, which can be billed to another supplier.
- Variance to *akun selisih* for stock.
- **Weaknesses:** no price tolerance, and approval isn't tied to a mismatch.

### DualEntry: honest about scope
- Docs: "no automated three-way match, no match exception queue, and no tolerance threshold". The marketing page claims AI matching.
- Items by qty, expenses by amount; expense lines can't be over-billed.
- **Take:** the item vs expense split.

## 5. Patterns across the market

- **Converging:**
  - Auto-link from the PO number.
  - A vendor-filtered picker.
  - Partial billing from the remaining balance.
  - Receiving optional.
  - Mismatch → flag or hold rather than refuse to save.
  - Tax and shipping are awkward everywhere.
- **Diverging:**
  - Tolerance shape (none → one % → %+amount per check → D365's policy tree).
  - Who clears an exception (permission, approver, PO owner).
  - Whether pending bills reserve the balance.
  - Several POs per bill.
- **Gaps nobody fills well:**
  - **Tolerances an SME can set in one line** (% and Rp, over-only).
  - **Lines not on the PO handled by default.** PPN, shipping and stamp duty are expected, not exceptions.
  - **Showing the Rp at stake** on the exception, not just a %.
  - **Matching that respects 12% × 11/12** without false PPN flags.
  - **Coretax input-VAT cross-check** (later).

## 6. Proposed scope for Klay

Items marked **(Q)** have an open question in §7.

1. **Linking (on the bill), in order:**
   1. The OCR'd PO number exactly matches an open PO for the vendor → auto-link, with a note "Linked from the invoice".
   2. Otherwise **suggest** up to 3 of the vendor's open POs, ranked by remaining amount vs bill DPP and line-description overlap.
   3. Otherwise the existing picker.
   - A PO from another vendor warns and offers to switch the bill's vendor.
   - **One PO per bill** in the MVP; many bills per PO. *SME, 10 Dec: confirmed. Several POs on one bill is rare.*
2. **Line pairing** in Item Details, once a PO is linked:
   - Each bill line pairs with one PO line, auto-suggested by item, then description, then price. The user can change the pair.
   - Lines show **Bill / PO / Difference**, with an "Issues only" toggle when the bill has more than 5 lines.
   - **Item lines:** compared on qty and unit price.
   - **Service · account lines:** compared on amount only.
   - A paired line takes its account or item from the PO line.
3. **Lines not on the PO:**
   - PPN and PPh aren't bill lines, so they're never paired.
   - Shipping (*ongkos kirim*) and stamp duty (*meterai*) are an **"Extra cost"**: they can stay on the bill as their own line and don't count against the PO total, but **still need accepting** by someone who can approve POs. *(SME, 10 Dec. This replaces "excluded by default".)*
   - Any other unpaired line is **"Goods not on the PO"**: add it to the PO first (Update PO), or someone who can approve POs **approves the line like a bill without a PO**, with a reason. *(SME, 10 Dec.)*
   - "Add to PO" from the bill is later.
4. **Checks**, all on DPP:
   - **Qty:** billed qty can't exceed the PO line's remaining qty.
   - **Price / amount:** unit price (items) or amount (services) above the PO by more than the tolerance.
   - **Cumulative PO total:** this bill plus earlier bills plus bills awaiting approval vs the PO DPP, so a run of small overages can't add up unseen.
   - **PPN:** compared as an amount, flagged only if it differs by more than Rp 100 (rounding).
5. **Tolerance**, a company setting in General Settings › Purchase orders, next to "Bills without a PO":
   - One line: "Allow a price difference up to **X%** and **Rp Y**". Over-only. Both limits must hold.
   - Default **0% and Rp 0**: any difference holds the bill until someone authorised accepts it. *(SME, 10 Dec. Replaces the suggested 2% and Rp 500.000. Syahroni asked to confirm.)* A company can still set its own tolerance.
   - Qty tolerance is 0.
   - Billing less than the PO quantity is partial billing, not a difference. Answered 11 Dec (§7 Q10): short delivery is approved on the PO (close short, by purchasing, with a reason); a bill that differs from what was received is approved on the bill (on hold until checked against the GRN).
   - Differences of Rp 100 or less always pass.
   - Per-vendor override is later.
6. **Exceptions** become **Needs Your Attention** items on the bill:
   - "Price above PO", "Qty above PO", "Over the PO total", "Extra cost", "Goods not on the PO", "PPN differs".
   - Each shows the Rp at stake and locates the line.
   - **Severity:** above tolerance is **Blocking** for Submit; within tolerance is an info note ("2 lines within tolerance, Rp 180.000 above the PO").
   - **Resolve with:**
     - (a) fix the bill line (an OCR error);
     - (b) **Accept the difference** with a reason, by someone who can approve POs and isn't the bill's creator. **(Q)** Logged.
     - (c) **Update the PO** through the existing edit → re-approval when the total rises; the bill rechecks after.
     - (d) unlink.
   - The bill list's "N Blocking / Need Review" count includes these.
7. **Reservation and release:**
   - Bills **awaiting approval** reserve their qty and amount on the PO.
   - **Drafts don't reserve**, but a draft shows "Also on draft BILL-x" when it pairs a PO line another draft already uses. **(Q)**
   - Rejected, voided or deleted bills, and vendor credit notes, release.
   - The PO's billing state stays derived from approved bills only.
8. **On the PO detail:**
   - A **Billing** tab: per line Ordered / Billed / Awaiting / Remaining, plus the linked bills with their match state.
   - Close-the-remainder stays as built (Close with reason).
9. **Goods receipt:** 2-way only in the MVP.
   - Keep the Goods Receipt field as a reference number.
   - **Stop deriving the GRN pill from "has a PO number"**: hide it, or show "Not checked". **(Q)** The production design shows the pill.
10. **Accounting:**
    - The bill posts at the bill's price to the paired PO line's account or item.
    - No price-variance account in the MVP. It arrives with inventory costing (Accurate-style *akun selisih*).
11. **Out of the MVP:**
    - 3-way matching
    - several POs per bill
    - per-vendor tolerance
    - "Add to PO" / learn matching rule
    - down payment deduction. *SME, 10 Dec: when it comes, a down payment doesn't reduce what's left to bill on the PO. It's deducted from the bill total when the bill arrives.*
    - Coretax input-VAT cross-check
    - auto-close by age

## 7. Open questions (for Michael / SME)

**Answered by the SME (Fidya, 10 Dec 2026):** Q1 (default 0, no tolerance for now), Q3 (someone with approval authority), Q5 (rare), Q8 (shipping and stamp duty can be extra lines but need approval; goods not on the PO → revise the PO or treat as a bill without a PO), Q9 (stays out; DP is deducted from the bill total, not from the PO's qty). Still open: Q2, Q4, Q6, Q7. **11 Dec:** Q10 answered — all three cases happen, approved in different places (see Q10).

1. **Tolerance defaults.**
   - Proposal: 2% and Rp 500.000, over-only.
   - Zahir's tiers suggest 0.5% / Rp 100k for "AP can just process it".
   - Should the tolerance be one number, or tiered by who may accept (AP / manager / controller)?
2. **Qty over the PO:** ever acceptable? Proposal: never (Accurate and SAP B1 block it); the vendor issues a new PO or the PO is updated.
3. **Who may accept a difference:**
   - Anyone who can approve POs, except the bill's creator (Zahir's SoD rule)?
   - Or the PO's own approver(s)?
   - Or route through the Bills approval workflow as an extra step (Ramp's workaround, Intacct's permission)?
4. **Draft reservation:** warn only (proposal), or let the first draft take the line, as BC does?
5. **Several POs on one bill:** how often do SME vendors invoice several POs together? If common, it moves into the MVP.
6. **The GRN pill in the production design:** remove it until 3-way exists, or keep it as a manual "goods received" tick? Today it's derived from the PO number, which is misleading.
7. **PPN mismatch:** flag only an amount difference, or also a PO/bill tax-code difference (11% vs 12% × 11/12)?
8. **Excluded-by-default lines:** is PPN + PPh + shipping + stamp duty the right list? Should shipping count against the PO when the PO has a shipping line?
9. **Down payment (*uang muka*):** if the PO module adds down payments, matching must deduct them on the bill and match the down-payment tax invoice. Confirm it stays out for now.
10. **"Lower quantity is most common" (asked in Slack, 10 Dec):** does it mean partial billing (the rest comes on a later bill, no approval needed), short delivery (the rest never comes, so the PO closes short), or a bill that doesn't match what was received (needs goods receipt, 3-way)?
    - **Answer (Fidya, 11 Dec 2026):** (a) partial billing → no approval. (b) short delivery → the bill is fine (6 received, 6 billed); the approval is closing the PO short, usually by purchasing, with a reason. (c) bill ≠ received → the bill goes on hold, isn't paid until checked against the GRN, then someone approves it or the vendor revises the invoice. "b gets approved on the PO, c gets approved on the bill." Prototype: "Delivery overdue — close short?" on the PO; manual hold on the bill (no GRN record in the MVP).

## 8. Caveats on the evidence

- Everything comes from public docs and marketing, not hands-on use. Plans and add-ons gate many features:
  - Ramp 3-way, Zoho BillPay, the NetSuite SuiteApp, QBO Plus/Advanced.
- **Thin evidence** (marketing, third-party pages or search snippets only):
  - Zip, Stampli, Tipalti, Coupa, HashMicro, Paper.id's matching claim, Kledo's 3-way claim.
  - BILL Cashflow360 (help returned 403).
  - Accurate 5's qty error message (partner page returned 500).
  - SAP B1 price-difference posting.
  - Odoo's price difference account.
  - Some NetSuite community threads.
- **DualEntry contradicts itself:** its docs say no tolerance or exception queue, while its marketing claims "AI-powered 2- and 3-way matching". The docs were used.
- **Unconfirmed points:**
  - The Accurate partner blog contradicts Accurate's own help on whether a PO-based bill adds stock.
  - Whether Accurate allows several POs on one bill isn't stated explicitly.
- **"No tolerance" means none was found,** not proven absent. This matters most for the Indonesian tools.
- **The 12% × 11/12 duration is disputed** (DDTC vs DJP readings of PMK 131/2024). Status at the end of 2026 unconfirmed.
- **AI-directed text:** DualEntry's docs page tells AI readers to fetch its llms.txt index. It was ignored. No other page contained instructions aimed at AI.

## 9. Sources

All read 9 Dec 2026.

### 9.1 Spend and AP platforms
- Ramp: [Importing and matching POs on Bill Pay](https://support.ramp.com/hc/en-us/articles/14090470187795-Importing-and-Matching-Purchase-Orders-POs-on-Ramp-Bill-Pay) · [Overbilling protection](https://support.ramp.com/hc/en-us/articles/33229342734611-Overbilling-Protection) · [3-way match](https://support.ramp.com/hc/en-us/articles/30227975187731-3-Way-Match-with-Ramp-Procurement) · [Community: PO and bill matching](https://community.ramp.com/t/po-and-bill-matching/636) · [Blog: three-way match, AI](https://next.ramp.com/blog/three-way-match-ai-and-more-procurement-upgrades)
- Brex: [Managing purchase orders](https://www.brex.com/support/managing-purchase-orders) · [Invoice matching](https://www.brex.com/spend-trends/accounting/invoice-matching)
- Zip: [AI automation for P2P](https://zip.com/blog/introducing-ai-automation-p2p)
- BILL: [Automated three-way matching](https://bill.com/blog/announcing-automated-three-way-matching-with-bill) · [PO capabilities press release](https://www.bill.com/press-release/bill-extends-new-purchase-order-capabilities-for-smbs-and-accountants) · Cashflow360 "Working with purchase orders" (snippet only)
- Stampli: [AI line-level PO matching](https://www.stampli.com/ai-line-level-po-matching) · [NetSuite 3-way matching](https://www.stampli.com/blog/accounts-payable/netsuite-3-way-matching/)
- Tipalti: [PO matching](https://tipalti.com/ap-automation/po-matching/)
- Procurify: [10034617](https://success.procurify.com/en/articles/10034617) · [10054484](https://success.procurify.com/en/articles/10054484) · [9001734](https://success.procurify.com/en/articles/9001734) · [Legacy vs new AP](https://success.procurify.com/en/articles/14843986-legacy-ap-vs-all-new-ap-key-differences)
- Precoro: [Matching process](https://help.precoro.com/matching-process) · [Tolerance limits](https://help.precoro.com/tolerance-limits) · [3-way match](https://help.precoro.com/3-way-match-functionality)
- Coupa (third-party): [Sovos: set invoice tolerances](https://docs.sovos.com/en/indirect-tax/indirect-tax-products/tax-determination/coupa-connector-for-tax-determination/configuration/set-invoice-tolerances) · [Hyperbots glossary](https://www.hyperbots.com/glossary/coupa-invoice-tolerances)

### 9.2 ERP and accounting
- NetSuite: [N2371184](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2371184.html) · [4168980481](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4168980481.html) · [4096219721](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4096219721.html) · [4096471509](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4096471509.html) · [4212033610](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4212033610.html)
- Dynamics 365 Finance: [Invoice matching](https://learn.microsoft.com/en-us/dynamics365/finance/accounts-payable/accounts-payable-invoice-matching) · [Set up matching validation](https://learn.microsoft.com/en-us/dynamics365/finance/accounts-payable/tasks/set-up-accounts-payable-invoice-matching-validation) · [Three-way matching policies](https://learn.microsoft.com/en-us/dynamics365/finance/accounts-payable/three-way-matching-policies)
- Business Central: [Match invoice drafts to orders](https://learn.microsoft.com/en-us/dynamics365/business-central/match-purchase-invoice-drafts-to-orders) · [E-documents in purchase](https://learn.microsoft.com/en-us/dynamics365/business-central/finance-how-use-edocuments-purchase) · [Map e-documents with Copilot](https://learn.microsoft.com/en-us/dynamics365/business-central/map-edocuments-with-copilot) · [2026 wave 1: multiple order/receipt lines](https://learn.microsoft.com/en-us/dynamics365/release-plan/2026wave1/smb/dynamics365-business-central/match-purchase-invoices-multiple-order-receipt-lines)
- Sage Intacct: [Match tolerances overview](https://www.intacct.com/ia/docs/en_US/help_action/Purchasing/Using_Purchasing/Match_tolerances/match-tolerances-overview.htm) · [Set up](https://www.intacct.com/ia/docs/en_US/help_action/Purchasing/Using_Purchasing/Match_tolerances/set-up-match-tolerances.htm) · [Resolve exceptions](https://www.intacct.com/ia/docs/en_US/help_action/Purchasing/Using_Purchasing/Match_tolerances/resolve-match-tolerance-exceptions.htm)
- Odoo: [Control bills (19.0)](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/manage_deals/control_bills.html) · [Manage deals (18.0)](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/purchase/manage_deals/manage.html) · [Forum: PO matching and bill matching](https://www.odoo.com/forum/help-1/180accounting-what-is-purchase-order-matching-and-bill-matching-277064)
- SAP Business One: [help 9.1](https://help.sap.com/saphelp_sbo91/helpdata/en/44/fd944693202463e10000000a1553f7/content.htm) · [help 9.2](https://help.sap.com/saphelp_sbo92/helpdata/en/44/fc3ba3270541aae10000000a114a6b/content.htm) · [Solving issues in purchasing](https://learning.sap.com/courses/managing-logistics-in-sap-business-one/solving-issues-in-purchasing)
- Xero: [Idea: show partial amounts billed](https://productideas.xero.com/forums/967139-purchase-orders-bills-inventory/suggestions/44960812-purchase-orders-show-partial-amounts-billed) · [PO ideas forum](https://productideas.xero.com/forums/967139-purchase-orders-bills-inventory)
- QuickBooks Online: [Add POs to bills](https://quickbooks.intuit.com/learn-support/en-us/help-article/purchase-orders/add-purchase-orders-expenses-bills-checks-online/L9pRK49uC_US_en_US)
- Zoho Books: [PO to bill](https://www.zoho.com/books/help/purchase-order/po-bill.html) · [Bill reconciliation](https://www.zoho.com/us/books/help/billpay-addon/bill-reconciliation.html) · [PO matching](https://www.zoho.com/us/books/help/billpay-addon/po-matching.html)
- DualEntry: [Purchase orders (docs)](https://docs.dualentry.com/accountants/core-financials/accounts-payable/purchase-orders) · [PO software](https://www.dualentry.com/core-financials/purchase-order-software)
- Snippets only: Oracle community threads 4488620 and 4474245, Odoo forum threads on price difference and over-billing, SAP KBA 3651558, QuickBooks community threads.

### 9.3 Indonesia
- Accurate Online (help.accurate.id › accurate-online › fitur-aol):
  - pembelian/faktur-pembelian: membuat-faktur-pembelian-mendahului-terima-barang, membuat-faktur-pembelian-berasal-dari-pesanan, membuat-faktur-pembelian-berasal-dari-penerimaan-barang, faktur-pembelian-dipotong-dp, error-biaya-penerimaan-barang, alokasi-biaya-tambahan-ke-hpp
  - pengaturan/preferensi: cara-melengkapi-bagian-pembelian, cara-membuka-fitur-pembatasan, cara-mengaktifkan-pengaturan-persetujuan, tutup-otomatis-po
  - Partner pages: penjualanonline.id, tutorial.szetoaccurate.com, trainingaccurate.com (selisih penerimaan dan faktur), ultimasolusindo.com, mitraku.id (snippet)
- Mekari Jurnal (help-center.jurnal.id API, articles 17240069509273, 17245696649753, 17172627442585, 17239507892505, 4415062545433) · [Mekari: invoice matching](https://mekari.com/blog/invoice-matching/)
- Kledo: [Status PO](https://kledo.com/status-transaksi-pesanan-pembelian-purchase-order/) · [Membuat tagihan pembelian](https://kledo.com/detail-faq/cara-membuat-tagihan-pembelian/) · [Mengubah PO yang sudah ditagih](https://kledo.com/detail-faq/bagaimana-cara-mengubah-pesanan-pembelian-yang-sudah-diteruskan-ke-tagihan/) · [Sisa barang tidak dikirim](https://kledo.com/detail-faq/bagaimana-cara-mencatat-sisa-barang-yang-tidak-dikirim-oleh-supplier-jika-selisihnya-akan-diganti-dengan-uang/) · [Three-way matching](https://kledo.com/blog/three-way-matching/)
- Zahir: [Faktur pembelian (help)](https://help.zahironline.com/portal/id/kb/articles/cara-input-transaksi-faktur-pembelian-zahir-online-v2) · [Three-way matching](https://zahironline.com/three-way-matching/)
- HashMicro: [Invoice matching](https://hashmicro.com/id/blog/invoice-matching/) · [Sistem pembelian](https://hashmicro.com/id/sistem-pembelian)
- Paper.id: [Purchase order](https://paper.id/invoice-online/purchase-order) · support article 4406899762457 (API) · [Product update: document matching](https://paper.id/blog/produk-update-paperid/product-update-paper-id-berikan-kemudahan-dalam-pencocokan-konversi-dokumen/)
- Tax: [DJP: faktur pajak uang muka dan pelunasan](https://pajak.go.id/id/coretaxpedia/faktur-pajak-uang-muka-dan-pelunasan) · DJP PMK 131/2024 page (snippet)
