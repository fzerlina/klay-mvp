# Purchase Order — product discovery & competitor benchmark

**Status:** Draft for review · **Date:** 8 Dec 2026 · **Linear:** [P-TRA-24 Purchase Order](https://linear.app/klaytech/project/purchase-order-cdc477860d9d) (design lock Thu 17 Dec) · **Page:** Payables › Purchase orders (proposed `/purchase-orders`; not built yet).

Benchmarked against Ramp, Brex, Zip, NetSuite, Xero, QuickBooks Online, Zoho Books, Odoo, DualEntry, Rillet and Campfire (global), and Accurate Online, Mekari Jurnal, Kledo, Zahir, Paper.id, HashMicro and SAP Business One (Indonesia). Puzzle and Digits have no PO feature. Everything comes from public help centres, release notes, marketing pages and forums, read on 8 Dec 2026. Indonesian help pages were read in Bahasa. See [§8 Caveats](#8-caveats-on-the-evidence) before quoting anything as fact. Companion to the procure-to-pay flow sketch (Michael, Slack, 23 Nov).

**Brief (from Linear).** Create a PO from an approved Purchase Request, PO list and detail, PO approval, printable PO, a company setting "PO mandatory Y/N", and what blocks or warns on a bill when there is no PO. The mock PO document view already exists on the bill.

**Decisions already made (8 Dec):**
- **Where a PO comes from.** Purchase & Expense Request is built *after* PO in the revised order, so a PO is created directly from the PO list for now. A "From request" entry point is kept as a stub that Request fills in later.
- **Approval.** A PO has its own approval, using the same engine as payments (`src/lib/approvalPolicy.js`: amount bands, add-only rules, max 2 approvers). This answers Linear's open question ("does the PR approval cover the PO?").

---

## TL;DR

1. **Two schools of approval.**
   - Spend platforms (Ramp, Brex, Zip) approve the **request**, and the PO is born approved.
   - Accounting tools (Xero, Zoho, DualEntry, NetSuite, Odoo, Accurate, Jurnal, SAP B1) approve the **PO itself**.
   - Klay's decision (own PO approval) puts it in the second school, which is also what every Indonesian tool does. When Request ships, the open question becomes "does an approved request make its PO auto-approved?" (Ramp's answer: yes, unless the PO differs).
2. **"No PO, no pay" is rare. Only two products enforce it, and both hard-block.**
   - **Ramp:** a bill-submission policy, conditional on amount or entity, with an admin override that needs a reason and is logged.
   - **Accurate Online:** a *Pembatasan* (restriction) checkbox, "nomor PO wajib diisi pada faktur pembelian"; the bill can't be saved.
   - NetSuite treats a missing PO as a **match exception**, not a block. Nobody else has anything, and nobody offers a warn-only mode.
   - Klay can be the first with **Off / Warn / Required**, plus an amount threshold and vendor exemptions.
3. **Keep record status and billing progress apart.** DualEntry does this explicitly (Approved / Closed vs Unbilled / Partially billed / Billed), and Ramp nearly does. Xero and QBO merge them, and their forums are full of complaints: a PO shows "Billed" as soon as a draft bill exists, and partially billed POs still show the full total.
4. **The PO-to-bill link is a pull, partial by default.**
   - Every product lets you bill from the PO without a goods receipt; receiving is optional everywhere.
   - The bill pre-fills the **remaining** quantities and amounts, so one PO can have many bills.
   - Over-billing is either flagged (Ramp, Brex) or blocked (DualEntry).
   - Klay's bills arrive by upload and OCR, so the pull is "the OCR read a PO number, link it", with a vendor-filtered PO picker as the fallback (Ramp does exactly this).
5. **Editing an approved PO is where products are weakest.**
   - Ramp has formal change orders with conditional re-approval and locked fields.
   - NetSuite needs a recall then edit, and re-approval only happens if someone builds a workflow (users ask for "only if the total moves ±10%").
   - SAP B1 restarts approval if the edit still meets the conditions.
   - Xero, QBO, Zoho and Kledo just allow edits.
   - A light rule ("an edit that raises the total or changes the vendor goes back to approval") would beat most of the market.
6. **Short-closing a partially billed PO is a standard need.** It's a header Close with a reason (Ramp), a line close or cancel (QBO, Zoho, NetSuite, SAP), or "Tutup Pesanan", which closes only the remaining quantity (Accurate, Jurnal). Accurate also **auto-closes POs older than N days**.
7. **Indonesia adds four things the global tools don't have.**
   - **Uang muka (down payment) on the PO.** It is its own document, applied on the bill from a list of open DPs (Accurate, Jurnal, Zahir, SAP B1); Jurnal won't let you close a PO that has a deposit.
   - **PPN with DPP Nilai Lain (11/12)** shown but not added to the total, plus PPh 22/23 lines on the PO.
   - **A signature and company stamp area** (*tanda tangan & cap*) on the printed PO.
   - **Bahasa labels:** Pesanan Pembelian, Syarat Pembayaran, Tanggal Kirim.

---

## 1. Who uses it and what for

| Who | What they do with a PO | What they need |
|---|---|---|
| **Purchasing admin / requester** (often the finance staff in an SME) | Drafts the PO from a request or a phone or WhatsApp quote, sends it to the vendor | Fast form, vendor defaults (terms, address), a PDF to send |
| **Department head / Finance Manager** | Approves the PO before money is committed | To see *why* it needs them (amount band, first PO to this vendor), and what it commits against |
| **Director** (*Direksi*) | Approves or signs large POs | A signed or stamped document; only sees the big ones |
| **AP staff** | Matches the vendor's invoice to the PO; chases a missing PO | PO picker on the bill, remaining amount, clear "no PO" handling |
| **Vendor** | Receives the PO; invoices against it; quotes the PO number | PO number, lines, delivery date and address, payment terms, signature |

Typical Indonesian SME flow (Kantorku and Accurate blogs): the requesting department raises a request, the department head approves, finance checks the budget, the purchasing admin drafts the PO, and an authorised manager signs it.

## 2. Klay today

- **No PO record.** Bills carry a free-text `poNo` and a `grn` status (`matched` / `pending` / `mismatch`) in `src/data/seed/bills.js`. On `BillCreatePage`, PO No. is a plain text input, and filling it sets `grn: "matched"`.
- **A mock PO document already exists.** `SourcePO` in `BillDetailPage.jsx` renders an A4 PO with Supplier, Ship to, Terms, item lines, Subtotal (DPP) and PO Total. It is built from the *bill's own lines* (`bill.items`, `bill.dpp`), so it always "matches". The bill's PO # reference row opens it.
- **OCR already reads PO numbers,** and billConfidence flags them: "PO total doesn't match invoice total (22% variance)" is a seeded anomaly. Bills with `poNo: "—"` show the OCR-unreliable path.
- **The approval engine is payment-only.** `approvalPolicy.js` takes a payment (`amount`, `bankChangedDays`, `isFirstPayment`, `method`, `vendorRunTotal`). It is configured on `/approval` (Settings › Approval). Its design notes (derived requirement, add-only rules, cap of 2, "the requester never executes") carry straight over to POs.
- **Sidebar:** Payables = Bills, Payment, Vendors. The PO would sit first, as the start of the flow.
- **The Invoice PDF MVP (7 Dec) is a reusable pattern:** set up per template in Settings, fields on/off and renamed labels, fixed order, Download only, no signatures. A printable PO can use the same setup, but Indonesian POs *do* expect a signature and stamp area.

## 3. Functionality benchmark

### 3.1 Where a PO comes from

| Product | From approved request | Standalone | From a bill (retro-PO) | Other |
|---|---|---|---|---|
| Ramp | ✓ auto-created when the request is fully approved | ✓ "Issue" (alpha, approved on issue, no drafts) | ✓ "Issue purchase order" inside a bill | CSV import, blanket POs |
| Brex | ✓ approver picks "draft PO" | ✓ admin | — | lives under Vendors |
| Zip | ✓ only route | — | — | vendor portal |
| NetSuite | ✓ requisition → "Order Requisitions" (bulk) | ✓ | — | |
| Xero / QBO / Zoho | — (Zoho: in separate Procurement app) | ✓ | — | Xero: copy a past PO, templates |
| Odoo | — | ✓ RFQ → PO | — | |
| DualEntry | ✓ (marketing claim) | ✓ | — | |
| Accurate | ✓ Permintaan Barang | ✓ | — | |
| Jurnal | ✓ Permintaan (one request → many POs) | ✓ | — | from a Penawaran (quote) |
| Kledo / Zahir | from Penawaran (quote) | ✓ | — | Zahir: save as template |
| SAP B1 | ✓ | ✓ | — | |

### 3.2 PO form

Common to almost all: vendor, PO date, expected delivery date, ship-to/warehouse, payment terms, currency, lines (item or service, description, qty, unit, price, discount, tax), note to vendor (printed), internal memo, attachments, auto number (editable).

Worth noting:
- **Service/expense lines with an account,** not only items: DualEntry (Items tab + Expenses tab), Ramp (coding per line). Xero, QBO and Odoo are item-centric. Klay bills are mostly services (see the seed), so account lines are a must.
- **Tax on the PO:** Jurnal has a "Harga termasuk pajak" (prices include tax) toggle, PPN that shows the DPP Nilai Lain line without adding it to the total, and withholding (*pemotong*) taxes such as PPh 23. Accurate allows PPN, PPh 22, PPh 23 and fees on the PO.
- **Dimensions per line:** department and project per line (Zahir), tags (Jurnal), classifications (DualEntry).
- **Compound discount** "50+20" (Jurnal).
- **Budget check** on save: DualEntry (optional), HashMicro (hold or pass).

### 3.3 Approval

| Product | Who approves | Rules | Levels | Edit after approval |
|---|---|---|---|---|
| Ramp | the request / Program | conditional routing | workflow | **change order** with its own approval; currency, vendor and PO number locked; admin direct edit cancels pending change orders |
| Brex / Zip | the request | Zip: dynamic flows | — | Zip: "Request a Change" |
| NetSuite | PO | approver's **purchase limit**, walk up the hierarchy; SuiteFlow | hierarchy | recall then edit; re-approval only if a workflow is built |
| Xero | PO | role permission only | 1 | free edit; no Rejected status (back to draft) |
| QBO | not confirmed | — | — | free edit |
| Zoho | PO | up to 10 criteria (e.g. amount ≥ X), priority, auto-approve/reject | up to 10 | free edit |
| Odoo | PO | one threshold ("Order Approval") | 1 | "Lock Confirmed Orders" |
| DualEntry | PO | amount conditions (e.g. finance review above 1,500 USD) | workflow | rejection returns to requester with comments |
| Accurate | PO | **on/off per document type** only; central approval inbox, bulk approve, approval stamp | 1 | — |
| Jurnal (Plus/360) | PO (and PO payment separately) | amount, currency, creating user; 25 rules max | **up to 4**, all-of or any-of | not documented; rejection is final |
| SAP B1 | PO | originator, total, discount, qty, saved queries | stages, N of M | edit that still meets conditions **restarts approval** |
| Kledo | — | "approval" = **vendor accepts the PO**, not internal sign-off | — | editable until billed |

### 3.4 Status lifecycle

- **Record status (who's acted):** Draft → Waiting approval → Approved/Open → (Sent) → Closed / Cancelled. Rejected is either its own status (Jurnal's "Ditolak" tab, NetSuite) or a return to draft (Xero, DualEntry).
- **Billing progress (what's been invoiced):** Not billed → Partially billed → Fully billed. DualEntry tracks this as a separate field, Ramp nearly so (Open, Partially Billed, Fully Billed, Closed). NetSuite derives the header status from its lines and adds receipt states.
- **Accurate's statuses are about processing**, not approval: Menunggu Diproses (waiting), Sebagian Diproses (partly processed), Terproses (processed), Ditutup (closed).
- **Closing:**
  - **Auto-close:** when fully billed (Brex, QBO, SAP); N days after the end date (Ramp, default 90); by PO age (Accurate, which can be locked so users can't override it).
  - **Manual close:** Ramp requires a reason; Accurate and Jurnal close only the remaining quantity; Zoho's "Cancel Items" covers unbilled non-service lines.
  - **Reopen** is usually allowed; Zoho's cancel can't be undone.
  - **Cancel/void** is only possible if nothing is billed (SAP B1, Ramp's archive).

### 3.5 Printable PO and sending

- **Every product:** PDF download plus email to the vendor.
- **Per-entity branding:** number prefix, logo, default addresses and footer (Ramp); a "Manage PDF" option per PO to show or hide custom fields and rates.
- **Auto-email on approval:** Ramp. DualEntry adds an **exclusion list** for vendors who should never get one (utilities).
- **Template designers:** Accurate's *Desain Cetakan* (with e-Meterai and e-Sign elements), Jurnal (several templates, a signature and stamp image, a draft watermark), Zoho and Xero (branding themes).
- **WhatsApp:** Indonesian tools document it for sales invoices only, not POs.
- **Typical Indonesian PO labels:** Nomor PO (e.g. `PO/2024/MKT/001`), Tanggal, supplier name, address and NPWP, items, qty, price, Diskon, PPN, Tanggal Kirim and alamat pengiriman (delivery date and address), Syarat Pembayaran (payment terms), Catatan (notes), and a name, signature and stamp block.

### 3.6 "PO required" policy

| Product | Setting | What happens on a bill without a PO |
|---|---|---|
| **Ramp** | Bill Pay submission policy, "PO" as a required field; conditions on amount, entity or accounting field (mostly the Plus plan) | **Hard block** on submit ("Required by submission policy"); admin **Override with a reason**, logged; bills imported through integrations bypass it; plus **retro-PO from the bill** |
| **Accurate** | Preferensi › Pembatasan › "Mewajibkan pengisian nomor PO pada faktur pembelian" | **Hard block**: the bill can't be saved. Separate rule: a down-payment payment can't be saved without a PO |
| NetSuite | 3-way match bill approval workflow | **Exception** ("bill without PO") routed for approval |
| Everyone else | none | nothing |

### 3.7 PO to bill

- **Direction:**
  - On the PO: "Create bill" (Xero, DualEntry, Jurnal "Buat penagihan", Kledo "Buat Tagihan", Zoho "Convert to Bill").
  - On the bill: Accurate and Zahir "Ambil › Pesanan" (pull from order), QBO's side drawer, Odoo's auto-complete.
  - Ramp: **auto-match when the PO number is on the invoice**, otherwise a dropdown of the vendor's POs. This is the closest to Klay's upload-first AP.
- **Partial billing:** pre-fills the remaining quantities and amounts. Many bills per PO everywhere; Ramp also allows one bill against several POs.
- **Over-billing:** flagged (Ramp, Brex "exceeds PO balance"), or a hard error on expense lines (DualEntry).
- **Known bugs and complaints:** Xero marks a PO Billed on a draft bill and doesn't reset quantities when the bill is deleted; QBO leaves the PO closed after unlinking; Kledo's PO and bill drift apart after edits; Accurate had a bug that left PO status stuck after its bills were deleted.

### 3.8 Down payment (*uang muka*) on a PO

| Product | How |
|---|---|
| Accurate | From the PO ("Proses › Uang Muka") or from the Uang Muka Pembelian menu (pick the PO; defaults to the full PO value; enter the supplier's DP invoice no.). On the bill, "Ambil › Uang Muka" lists every open DP for the vendor, ticked by default; journal posts automatically |
| Jurnal | Field on the PO, or "Tambah Deposit" (many per PO): paid-from account, method, *Pajak Uang Muka* (tax on the DP). Reduces the bill; excess becomes a credit memo. **A PO with a deposit can't be closed** |
| Zahir | Uang Muka Pembelian menu; picked on the bill; can't be edited once used |
| SAP B1 | A/P Down Payment Request based on the PO (% or amount) → payment → drawn on the A/P invoice |
| Global tools | not a PO feature (handled as prepayments / vendor credits) |

Tax note: the DP needs its own tax invoice (*faktur pajak uang muka*), and PPN on the final bill is calculated on the DPP left after the DP.

## 4. Vendor notes (UX and the ideas worth taking)

### Ramp: the most complete PO model
- **Three entry points** (request, direct, from bill). The retro-PO from a bill is the only clean "after-the-fact PO" in the market.
- **Change orders** with conditional routing: approvers are added only when *what changed* warrants it. Currency is always locked, the vendor is locked once there is a contract or bill, and billed lines can't be deleted.
- **Close needs a reason; reopen is allowed;** fully billed POs auto-close N days after their end date.
- **The PO-required policy is a hard block with a logged admin override,** which keeps the policy honest without trapping the team on a real emergency.
- Take: retro-PO as a *controlled exception*, override-with-reason, change-order rules, close reason.

### DualEntry: the cleanest status model
- **Record status and billed status are separate fields.** Items and Expenses tabs on one form. Over-billing an expense line is blocked.
- POs don't post to the GL. Vendor exclusion list for auto-email.
- Take: the two-dimension status model; service/account lines as first-class.

### Accurate Online: the Indonesian bar
- The **Pembatasan** hard block, PO auto-close by age (lockable), and *Desain Cetakan* with e-Meterai.
- Down payment from the PO, with open DPs ticked by default on the bill.
- **Weakness:** approval is a per-document on/off switch with no amount bands. Klay's band engine is a clear step up for Accurate switchers.

### Mekari Jurnal: the closest approval analogue
- Up to 4 levels, amount, currency and creating-user rules, and an approvals tab right in the Pembelian list ("Membutuhkan persetujuan").
- Shows DPP Nilai Lain on the PO. Paraf/Stempel image on the printed PO (Jurnal notes it isn't a certified e-signature).
- **Weakness:** rejection is final, and there's no PO-required policy.

### Xero / QBO: what not to do
- Merged status ("Billed" on a draft bill), no partial-billed amounts on the list, manual "Mark as billed", QBO's PO hidden in reports rather than a real list. Neither has a PO-required setting.

### NetSuite / SAP B1: enterprise depth, worth one idea each
- NetSuite: **approver purchase limits** (walk up the hierarchy until the limit covers the total). Missing PO = **match exception**.
- SAP B1: **an edit that still meets the approval conditions restarts approval**. The draft number differs from the final number, which confuses users, so avoid it.

## 5. Patterns across the market

- **Converging:** both standalone and from-request creation; PDF plus email; partial billing from the remaining amount; manual close with reopen; optional goods receipt.
- **Diverging:** who approves (request vs PO), PO-required policy (two products), change orders (only Ramp does it well), service lines (strong in DualEntry and Ramp, weak elsewhere), down payments (Indonesian tools only).
- **Gaps nobody fills:**
  - A **warn-only** PO policy.
  - A PO-required policy with **vendor exemptions** (utilities, rent, taxes) — DualEntry has an exclusion list, but only for email.
  - **Showing why a PO needs N approvers** — Klay's approval engine already renders this for payments.

## 6. Proposed scope for Klay

The scope follows the Linear brief and the 8 Dec decisions. Items marked **(Q)** have an open question in §7.

1. **Navigation:** Payables › **Purchase orders** (first item, above Bills), module `ap`.
2. **PO list:**
   - Status tabs: All / Draft / Waiting approval / Open / Closed. Cancelled sits under All with a filter.
   - Columns: PO no., vendor, PO date, expected delivery, total, **billed (amount + progress bar)**, status, approval (who's next).
   - Filters: vendor, date, status, billed state.
3. **Two status dimensions:**
   - **Record status:** Draft → Waiting approval → Open (approved) → Closed / Cancelled. A rejection returns the PO to Draft with the approver's comment.
   - **Billing:** Not billed / Partly billed / Fully billed, derived from linked bills. A **draft** bill doesn't count; only approved bills do (fixes Xero's complaint).
4. **Create PO** (standalone):
   - "New PO" split button with "From request" shown disabled, with a hint that it arrives with Purchase Requests.
   - Header: vendor (pulls terms and address), PO date, expected delivery date, ship-to (company address or a location), payment terms, currency (IDR default **(Q)**), number `PO/YYYY/MM/0001`, prefix editable in Settings.
   - Lines: item **or account** (service), description, qty, unit, price, discount, tax (PPN with DPP Nilai Lain shown, not added; PPh 23 as withholding info), dimensions.
   - Note to vendor (printed), internal memo, attachments (the vendor's quote).
   - Actions: Save draft / Submit for approval.
5. **Approval:**
   - Reuse `approvalPolicy.js` with a **PO policy** alongside the payment policy on Settings › Approval: its own bands, default 0 below Rp 10 jt, 1 up to Rp 500 jt, 2 above. **(Q)**
   - PO add-rules: *first PO to this vendor*, *vendor created in the last 14 days*. **(Q)**
   - Same cap of 2. A zero band means the PO is approved on submit.
   - The creator never approves their own PO (SoD, as with payments).
   - The detail page shows the derivation sentence ("Base 1, +1 because it's the first PO to this vendor").
6. **Editing an approved PO:**
   - Edits to notes, delivery date or a **lower** total apply directly, with an audit entry.
   - Edits that **raise the total, change the vendor or add lines** send the PO back to Waiting approval and show the change for approval.
   - Currency and vendor are locked once a bill is linked; billed lines can't be removed.
7. **Close / cancel:**
   - **Close** an open PO with a reason ("vendor can't deliver the rest"); this short-closes the unbilled remainder, and Reopen is allowed.
   - **Cancel** only when nothing is billed.
   - Auto-close by age is deferred.
8. **Printable PO:**
   - Upgrade the existing `SourcePO` to render from the PO record.
   - Template setup in Settings, same pattern as Invoice Templates: fields on/off, renamed labels, Bahasa or English, logo.
   - Add a **Disetujui oleh / Tanda tangan & cap** block (approver names filled from the approval log).
   - Download PDF only in the MVP, matching the Invoice PDF MVP. Email later. **(Q)**
9. **PO mandatory setting** (Settings › Accounting preferences, or Approval **(Q)**):
   - **Off / Warn / Required**, an **amount threshold** ("only for bills from Rp X"), and **exempt vendors** (utilities, rent, government).
   - **Warn:** a "No PO" flag on the bill, which the bill's review checklist must acknowledge.
   - **Required:** the bill can be uploaded and drafted (OCR must keep working) but **can't be submitted for approval** without a linked PO. A Finance Manager can **override with a reason**, which is logged in the bill's audit trail and shown on the Command Center. **(Q)** on retro-PO.
10. **Link on the bill** (the minimum, before PO–Invoice Matching):
    - Replace the free-text PO No. with a **PO picker** filtered to the vendor's open POs.
    - Auto-link when the OCR'd PO number matches an open PO.
    - Show the PO's remaining amount and an over-PO warning.
    - Line-level matching and tolerance belong to the next module.
11. **Out of the MVP:** goods receipt (GRN), blanket POs, CSV import, auto-email to vendors, auto-close by age, budget check, down payment **(Q)**.

## 7. Open questions (for Michael / SME)

1. **Down payment on a PO (*uang muka*).** Every Indonesian tool has it, and in practice SME vendors often ask for 30–50% upfront. In or out of the PO MVP? If out, how does a team record a DP today: a manual JE against a prepayment account?
2. **When the PO is mandatory, where does the block bite?** Proposal: drafting stays allowed and submitting for approval is blocked. Alternatives are blocking the save (Accurate) or blocking payment release.
3. **Retro-PO.** May a Finance Manager create a PO from a bill that arrived without one (Ramp), or is the override-with-reason the only escape? Retro-POs keep the PO register complete but can become a rubber stamp.
4. **PO approval bands:** a separate table from payments, or shared? Proposal: separate. A PO commits spend and a payment releases cash; the same Rp 10 jt line may not suit both.
5. **When Request ships:** does an approved request make its PO auto-approved unless the PO differs (vendor, or total up by more than X%)?
6. **Who can create and approve POs:** a new `purchasing` module in Roles, or `ap` transact? The PO is often raised outside finance.
7. **Signature on the printed PO:** typed approver names from the approval log, or a blank wet-signature and stamp block? e-Meterai: not needed for a PO unless both parties sign it as an agreement (inferred from UU 10/2020; confirm with the SME).
8. **Foreign-currency POs** for importers: in the MVP?
9. **Numbering:** `PO/YYYY/MM/0001`, or per-department (`PO/2024/MKT/001`)?

## 8. Caveats on the evidence

- Everything comes from public docs and marketing, not hands-on use. Plans and tiers gate many of these features (Ramp Plus, Jurnal Plus/360, QBO Plus/Advanced).
- **Thin evidence:** Zip (search snippets and GitLab's internal guide), Rillet (no native PO; integrations only), Campfire (marketing only), Paper.id and HashMicro (marketing only), Kledo (help pages look old; its "approval" means vendor acceptance).
- Jurnal's help pages return 403 as HTML; they were read through the site's public API.
- NetSuite's re-approval behaviour and the Xero forum complaints come partly from search snippets of community threads.
- "No PO-required setting" means none was **found**, not proven absent.
- No PO-specific user reviews on G2 or Capterra; the UX complaints come from vendor forums and idea boards.
- Rillet's July 2026 release-notes page contained hidden text aimed at AI agents. It was ignored and doesn't affect any finding.

## 9. Sources

All read 8 Dec 2026.

### 9.1 Global
- Ramp: [Purchase orders in Ramp](https://support.ramp.com/hc/en-us/articles/33312797133203-Purchases-orders-in-Ramp) · [Change orders](https://support.ramp.com/change-orders) · [Issue POs directly](https://support.ramp.com/issue-purchase-orders-directly) · [Bill Pay submission policies](https://support.ramp.com/bill-pay-submission-policies) · [Customizing POs](https://support.ramp.com/hc/en-us/articles/48553924070291-Customizing-Purchase-Orders-POs) · [Community: running procurement](https://community.ramp.com/t/how-is-your-company-running-procurement/220)
- Brex: [Managing purchase orders](https://www.brex.com/support/managing-purchase-orders)
- Zip: [PO management](https://zip.com/capabilities/po-management) · [GitLab handbook Zip guide](https://handbook.gitlab.com/handbook/business-technology/enterprise-applications/guides/zip-guide/) · [AP automation](https://www.ziphq.com/products/ap-automation)
- NetSuite: [section_N2408514](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2408514.html) · [section_N2398841](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2398841.html) · [section_N1391689](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N1391689.html) · [3-way match exceptions](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/bridgehead_163170722170.html) · [Community: re-approval on edit](https://community.oracle.com/netsuite/english/discussion/4481319/how-to-reverse-an-approved-purchase-order-to-pending-approval-when-edited)
- Xero: [Purchase orders](https://www.xero.com/features-and-tools/accounting-software/purchase-orders/) · [Idea: mark billed only after draft](https://productideas.xero.com/forums/967139-purchase-orders-bills-inventory/suggestions/51537188-mark-purchase-orders-as-billed-only-after-draft-bi) · [Community thread](https://community.xero.com/business/discussion/43225895)
- QuickBooks Online: [Create and send POs](https://quickbooks.intuit.com/learn-support/en-us/help-article/purchase-orders/create-send-purchase-orders-quickbooks-online/L2mVpjOoq_US_en_US) · [Add POs to bills](https://quickbooks.intuit.com/learn-support/en-us/help-article/purchase-orders/add-purchase-orders-expenses-bills-checks-online/L9pRK49uC_US_en_US)
- Zoho Books: [Manage POs](https://www.zoho.com/books/help/purchase-order/manage-po.html) · [PO functions](https://www.zoho.com/en-fr/books/help/purchase-order/functions.html) · [Transaction approval](https://www.zoho.com/books/help/transaction-approval/enable-transaction-approval.html) · [Custom approval](https://www.zoho.com/en-fr/books/help/transaction-approval/custom-approval.html)
- Odoo: [RFQ](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/purchase/manage_deals/rfq.html) · [Manage deals](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/purchase/manage_deals/manage.html) · [Control bills](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/manage_deals/control_bills.html) · [Approvals (v13)](https://www.odoo.com/documentation/user/13.0/purchase/purchases/rfq/approvals.html)
- DualEntry: [Purchase orders (docs)](https://docs.dualentry.com/accountants/core-financials/accounts-payable/purchase-orders) · [PO software](https://www.dualentry.com/core-financials/purchase-order-software)
- Rillet: [ERP Research: procurement](https://erpresearch.com/erp/rillet/procurement) · [July 2026 updates](https://www.rillet.com/blog/july-2026-product-updates)
- Campfire: [Inventory](https://campfire.ai/inventory) · [Procurify integration](https://campfire.ai/integrations/procurify)

### 9.2 Indonesia
- Accurate Online (help.accurate.id › accurate-online › fitur-aol): pembelian/pesanan-pembelian (membuat-pesanan-pembelian, membuat-pesanan-pembelian-dengan-uang-muka, membatalkan-pesanan-pembelian); pembelian/faktur-pembelian (faktur-pembelian-dipotong-dp, membuat-faktur-pembelian-berasal-dari-pesanan); pembelian/uang-muka-pembelian/membuat-uang-muka-pembelian-didahului-pesanan; pengaturan/preferensi (tutup-otomatis-po, cara-mengaktifkan-pengaturan-persetujuan, cara-membuka-fitur-pembatasan, cara-melengkapi-bagian-pembelian); perusahaan/approval (mengenal-fitur-approval, cara-melakukan-persetujuan-secara-massal); persediaan/permintaan-barang/mencatat-permintaan-barang; pengaturan/desain-cetakan/menggunakan-e-meterai · [Release note 1013570](https://accurate.id/release-notes-aol/1013570/) · [Fitur pembelian](https://accurate.id/online/fitur/pembelian/) · [Pengertian purchase order](https://accurate.id/akuntansi/pengertian-purchase-order/)
- Mekari Jurnal (help-center.jurnal.id/hc/id/articles/): 16822555057689, 17071314272921, 4415062545433, 18184359390489, 17171385234073, 17239507892505, 17245093317401, 4464770026905, 16267013437209, 18179214243609, 4417183997977, 17172420434201, 17167360928537, 17245524160537, 50096042693785
- Kledo: [Membuat pesanan pembelian](https://kledo.com/cara-membuat-pesanan-pembelian-purchase-order/) · [Status PO](https://kledo.com/status-transaksi-pesanan-pembelian-purchase-order/) · [Mengubah PO](https://kledo.com/cara-mengubah-pesanan-pembelian-purchase-order/) · [Purchasing features](https://kledo.com/purchasing-features/) · [Template WA](https://kledo.com/fitur-template-wa/)
- Zahir (help.zahironline.com/portal/id/kb/articles/): cara-input-transaksi-pesanan-order-pembelian-zahir-online-v2, mencatat-transaksi-permintaan-order-pembelian, membuat-pengajuan-pembelian-di-zahir-online, faktur-pembelian-barang
- [Paper.id purchase order](https://www.paper.id/en/purchase-order.php) · [HashMicro sistem pembelian](https://hashmicro.com/id/sistem-pembelian/)
- SAP Business One: [Approval processes](https://learning.sap.com/courses/implementing-sap-business-one/implementing-the-approval-processes-in-sap-business-one) · [Solving issues in purchasing](https://learning.sap.com/courses/managing-logistics-in-sap-business-one/solving-issues-in-purchasing) · help.sap.com SAP Business One: Down Payment Request Process
- Practice: [Kantorku: purchase order](https://kantorku.id/blog/purchase-order/) · [DJP: bea meterai](https://pajak.go.id/id/bea-meterai)

### 9.3 Candidate screenshots (not downloaded)
- Ramp: PO list, direct issue, submission policy (the support pages above)
- Brex: managing purchase orders page
- Xero: purchase orders feature page
- Odoo: RFQ docs page
- DualEntry: PO docs page
- Jurnal: PO form (help-center.jurnal.id/hc/article_attachments/17070979615129), approval rule builder (…/55973232482329, …/486681)
- Accurate: PO form, tutup-otomatis-po and pembatasan pages
- HashMicro: approval, budget check and 3-way match images on the sistem-pembelian page
