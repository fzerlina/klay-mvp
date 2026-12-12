# Purchase & Expense Request: product discovery & competitor benchmark

**Status:** Draft for review · **Date:** 12 Dec 2026 · **Linear:** [P-TRA-22 Purchase & Expense Request](https://linear.app/klaytech/project/purchase-and-expense-request-cfe76680afd6) (design lock Thu 14 Jan) and [P-TRA-26 Expense Journal](https://linear.app/klaytech/project/expense-journal-80faf121afac) (design lock Mon 18 Jan) · **Page:** proposed `/requests` (not built yet).

**Products benchmarked**
- **Spend platforms:** Ramp, Brex, Zip, Spendesk, Expensify, Pleo, Navan, Airbase.
- **Accounting and ERP:** NetSuite, Odoo, Xero, QuickBooks Online, Zoho (Books, Expense, Procurement), SAP Business One, Business Central, DualEntry.
- **Indonesia:** Mekari Jurnal, Mekari Expense, Mekari Talenta, Accurate Online, Zahir, Kledo / Gajihub, KantorKu, HashMicro, Paper.id.

Everything comes from public help centres, release notes, marketing pages, forums and tax articles, read on 12 Dec 2026. Indonesian pages were read in Bahasa. See [§9 Caveats](#9-caveats-on-the-evidence) before quoting anything as fact.

Companions:
- the procure-to-pay flow sketch (Michael, Slack, 23 Nov)
- the [Purchase Order benchmark](../purchase-order/README.md) and the [PO–Invoice Matching benchmark](../po-invoice-matching/README.md)

**Brief (from Linear).**
- **P-TRA-22:** request list, request form (purchase vs expense, attachments or a reason), and a request detail page with a status timeline.
- **P-TRA-26:** a journal created automatically from an approved expense, with the request attached; account mapping; a source-request panel on the journal entry; and the hand-off to Payment Request.

**What's already said (not yet decided):**
- **Michael's sketch (23 Nov):**
  - A requester raises a Purchase / Expense Request, which goes through the KLAY approval flow.
  - **Purchase** → draft and submit a PO (with its own approval) → match the PO to the invoice.
  - **Expense** → a journal is created automatically, with the request attached → Payment Request.
- **Michael (Slack, 11 Dec):** "this should be same flow like expense request correct? as in anybody can raise this request?"
- **Our reply (12 Dec):** one request form, anyone can raise it, and they pick Purchase or Expense. We left one question open: a purchase gets approved twice (once on the request, once on the PO).

---

## TL;DR

1. **No product uses one object for "buy this" and "reimburse me".**
   - Of the 25 products, every one that has both keeps purchase requests and expense claims (reimbursements) as separate records, with different forms, routing and statuses. That includes every Indonesian tool that has both (Mekari Expense, Talenta, KantorKu). Several have only one of the two (Zip, Expensify, Xero, QBO, Accurate).
   - The closest to our idea is **one front door with several outcomes**: Zip's single intake, Brex's request types, and Airbase's "Guided Procurement", which steers the employee to a card, PO or reimbursement.
   - **Implication:** keep Michael's "one button, anyone can raise it", but make Purchase and Expense **two record types** behind it. They share the list, the approval card and the detail layout; each has its own fields and statuses.
2. **Spend platforms treat the approved request as the PO approval.**
   - Ramp, Zip and Spendesk create the PO automatically and already approved. Changes after that go through a change order (Ramp, Zip).
   - Brex creates a *draft* PO that an admin issues.
   - No ERP documents whether a PO raised from an approved requisition is approved again; NetSuite's docs only say "it depends".
   - **Our double-approval question has a market answer:** skip PO approval when the PO stays within what the request approved.
3. **Requesters pick a category, not a GL account.**
   - Spendesk, Zip, NetSuite, Odoo, Xero, QBO, Zoho, SAP B1 (Expense Types), Business Central and Mekari all work this way: each category maps to one account, set up by finance.
   - Expensify is the exception: its categories *are* the imported chart of accounts.
   - Ramp's own advice is to show each employee only the few accounts relevant to their role.
4. **An expense becomes a payable to the employee, which clears when it's paid.**
   - The payable is a bill (Ramp, NetSuite, Odoo, Xero, QBO, Expensify), a liability journal (Brex, Pleo) or an employee account (Spendesk, Business Central).
   - The Jurnal blog's recommended entries are the same in Indonesian terms: *Dr beban, Cr utang reimbursement karyawan* (debit the expense, credit an employee-reimbursement payable) at approval, then *Dr utang, Cr kas* (debit the payable, credit cash) at transfer.
   - **Klay already does this:** 2-4600 Employee Reimbursements Payable is reconcilable, so a posted journal crediting it with a payee shows on the Payment list (`journalPayables.js`).
5. **There is always a finance check between the approver and the books.**
   - Spendesk has a Controller "Review"; NetSuite and Zoho have "accounting approval"; Odoo has a separate Post step that needs Accountant rights; QBO's reviewer saves the claim as a bill.
   - Approval by the manager doesn't post anything. This fits Klay's `gl.post` control: the automatic journal should be a draft that Finance checks and posts.
6. **"Send back for changes" sits alongside Reject almost everywhere.**
   - Ramp (Request changes), Zip (Request More Info), Mekari Expense (Request revision), Expensify, Navan, Pleo.
   - Rejection is usually final, or returns the request to Draft.
7. **Self-approval is always handled explicitly.**
   - **Blocked:** Ramp's separation-of-duties toggle, Spendesk's fallback to the Account Owner, Expensify's "Prevent self-approval", and Odoo, which blocks it in code.
   - **Allowed:** Business Central auto-approves your own request, and Xero's Standard role lets you approve your own.
   - Klay already skips the requester on POs; the same applies here.
8. **Approvers come from the reporting line; amount decides how far up it goes.**
   - Manager / manager's manager is the default in Ramp, Brex, NetSuite (limits on the employee record), Odoo, Expensify, Talenta and KantorKu.
   - The Jurnal SOP blog gives typical Indonesian bands:
     - ≤ Rp 300 rb: direct supervisor
     - Rp 300 rb – 2 jt: supervisor + Finance
     - above Rp 2 jt: supervisor + Head/Owner + Finance
   - **Klay's Approval Workflow has named approvers per amount band only, and users have no manager field.** This is the biggest structural gap (see §8, Q3).
9. **Cash advances (*kasbon*) are a gap globally but standard in Indonesia.**
   - None of the eight spend platforms has one; Ramp says so explicitly.
   - NetSuite's "Advance to Apply" is a known source of complaints.
   - Mekari Expense and Talenta both have advance → settlement → refund or top-up of the difference.
   - **Petty cash isn't a product feature anywhere.** Jurnal and Accurate cover it only in blog posts (the imprest method).
10. **Indonesian tax shapes the expense form.**
    - **PPN (VAT):** a receipt (*struk*) is a retail tax invoice without the buyer's identity, so its PPN is **not creditable**. Only a *faktur pajak* in the company's name is.
    - **PPh 21 (employee income tax):** reimbursement *at cost* is not income for the employee, but an allowance above cost is, and DJP has called a cash fuel reimbursement taxable under PPh 21.
    - **PPh 23 (withholding on services):** nobody covers an employee paying a service vendor. Withholding is the payer's job, so a service from a vendor that is liable for PPh 23 belongs on a bill, not an expense claim.

---

## 1. Who uses it and what for

| Who | What they do | What they need |
|---|---|---|
| **Requester:** any employee, including people who never open the accounting screens (sales, ops, warehouse) | Asks to buy something, or claims back what they paid | A short form on their phone, a photo of the receipt, and to see where their request is and when they'll be paid |
| **Approver:** direct supervisor, department head, Owner/Director above a threshold | Decides whether the spend is justified | The reason, the amount, the receipt or quote, and what else has been spent; approve, reject, or send back |
| **Purchasing staff** | Turns approved purchase requests into POs | A "to order" queue, PO lines filled in for them, and which vendor |
| **Finance / AP staff** | Checks the account, tax and receipt, posts the journal, pays | The category already mapped to an account, the receipt beside the journal, and payment through the existing Payment flow |
| **Finance Manager / CFO** | Sets categories, limits and approvers | One place to configure it, and no self-approval |

**Typical Indonesian SME flows** (KantorKu, Accurate, Zahir, Jurnal SOP blog):
- **Purchase:** staff raise a purchase request (*permintaan pembelian*). The department head (*kepala divisi*) approves, Finance checks the budget, and a Director approves above a threshold. Purchasing then picks the vendor and issues the PO.
- **Reimbursement:**
  1. The employee pays first, then submits the receipt within 7–14 days, with a monthly cut-off (for example the 25th).
  2. The supervisor approves within a day; Finance checks within 1–2 days.
  3. Payment goes out 2–5 days later, by transfer or with the salary.

## 2. Klay today

**Already built**
- **POs exist**, with their own approval, read from Settings → Approval Workflow → Purchase Orders.
  - The Create PO popup offers Upload PDF or Template.
  - The "From an approved request" route was removed on 12 Dec, to come back with requests (`PurchaseOrdersPage.jsx`).
  - `lib/purchaseOrders.js` still describes "From request" as a stub.
  - PO lines are Goods or Service and are closed per line.
- **The Approval Workflow hub** (`lib/approvalWorkflow.js`) has modules for bill, invoice, payment, journal, purchase_order, vendor and customer, each with named approvers per amount band, in order or any order. There is **no Requests module yet**.
- **The expense → payment path already exists.**
  - `journalPayables.js` lists any posted journal line that credits a *reconcilable* account and names a payee. The Payment list, release checks, Record payment and the bank file all treat it like a bill.
  - `2-4600 Employee Reimbursements Payable` is in `reconcilable_accounts`.
  - Two reimbursements are seeded: `JE-2025-0310` (Dr 6-1300 Travel & Entertainment / Cr 2-4600, payee an employee) and `JE-2025-0312`.
- **Employees are registered as vendors** (V090–V092). The seed comment calls this "interim until there is an Expense module (Slack, 2026-10-01)".
- **Petty cash is a payment method** (decision of 30 Oct), not its own module.
- **Roles** has a `purchasing` module, and Purchasing Staff can view and transact. The `OWNERSHIP` scope ("own records only") exists in the roles model. There's no role for an employee who can only raise requests.

**Missing**
- **No reporting line:** users have no manager or department field.
- **No expense categories:** bills and journals use accounts directly.
- **No budget module.**

## 3. Functionality benchmark

### 3.1 Shape of the request

| Product | Purchase request | Expense / reimbursement | One form for both? |
|---|---|---|---|
| Ramp | Spend Program intake (admin-built form + workflow) | Reimbursement: out-of-pocket, mileage, per diem | No |
| Brex | Request types (Travel, Procurement, General…); the approver picks the outcome: spend limit, card or PO | Wallet reimbursement | No (one *request* has several outcomes) |
| Zip | One intake for all procurement (purchase, NDA, vendor onboarding) | none | — |
| Spendesk | Purchase request / Procurement module | Expense claim, mileage, per diem | No |
| Expensify | none | Expense reports | — |
| NetSuite | Requisition (multi-vendor) **or** Purchase Request (one vendor = one PO) | Expense report | No |
| Odoo | Approvals app, "Create RFQ's" category | Expenses app (v19 dropped reports) | No |
| Xero / QBO | none (PO only) | Expense claims | — |
| Zoho | Procurement / Expense purchase request | Expense report, advance, trip | No |
| SAP B1 | Purchase Request document (requester is a user **or an employee**) | add-ons only | — |
| Mekari | Purchase Request (Mekari Expense, Enterprise plan) | Reimbursement, cash advance (Expense and Talenta) | No |
| Accurate | *Permintaan Barang* (goods request) under Inventory, items only, type Buy / Transfer | none | — |
| KantorKu | PR blog template | Reimbursement, separate kasbon (cash advance) | No |

### 3.2 Who can raise it, and the fields

- **Who can raise it:**
  - Everyone by default (Brex, Ramp, Spendesk Requester role, Odoo, Talenta).
  - Gated by licence or role in NetSuite (Employee Center), QBO (Advanced plan plus a "submit expense claims only" role) and Zip (a Coupa licence at GitLab).
  - Raising a request **for someone else** exists in Ramp (it becomes theirs, and approvals follow their reporting line), NetSuite (supervisors) and Zip. Spendesk forbids it for expense claims.
- **Purchase request fields seen:**
  - **Header:** requester, reason, needed-by date (NetSuite "Receive By", SAP B1 "Required Date", KantorKu *Tanggal Dibutuhkan*), department / cost centre / project, attachments (quote).
  - **Lines:** item or description, qty, **estimated** price.
  - **Optional:** suggested vendor (required before ordering in NetSuite), urgency (Mekari), budget code (KantorKu).
  - **Numbering:** KantorKu uses `PR/[Dept]/[Month]/[Year]/[No]`.
  - **Extracting lines from a quote:** Ramp, Spendesk and Zip use AI to read lines from an uploaded quote.
- **Expense fields seen:** date, merchant, amount, **category**, department / project (Odoo can split by %), receipt, memo/purpose, billable to a customer (NetSuite, Odoo, QBO), and **Paid by: employee / company** (Odoo, Xero).
  - Rate-based categories cover mileage and per diem (NetSuite, Odoo, Ramp, Spendesk).
  - Receipt OCR: Expensify SmartScan, Odoo, Xero Me, Brex, Mekari, Talenta (thermal and handwritten receipts).

### 3.3 Approval

| Product | Who approves | Rules | Send back | Self-approval |
|---|---|---|---|---|
| Ramp | manager, manager's manager, dept/location owner, named, groups | spend type, amount, role (more on Plus) | ✓ Request changes | blocked by an SoD toggle (owners only) |
| Brex | manager → admin by default | request type, requester attributes, amount; auto-approve below X | — | not found |
| Zip | queues + hierarchy, finance/IT/legal/security by answers | form answers, cost centre | ✓ Request More Info | not found |
| Spendesk | cost-centre owner, manager, named | spend type, cost centre, category, amount | ✓ | routed to the Account Owner |
| Expensify | "submits to", plus "approves to" above a limit; category/tag approvers | amount, auto-approve if compliant, random audit % | reject → Draft | "Prevent self-approval" setting |
| NetSuite | supervisor chain, **limits on the employee record** | walks up until a limit covers the total | accounting reject → employee edits | not found |
| Odoo | employee's expense manager, else their manager | — | through chatter | **blocked in code** |
| Zoho | profile approver, or custom multi-level | category, amount, **number of policy violations** | hold, forward, recall | a setting |
| Business Central | approver per user, purchase/request limits | amount | — | **auto-approves** your own |
| Mekari Expense | multi-level by amount and reporting line, delegation | all amounts or above a limit; policy violations get extra approval or auto-reject | ✓ Request revision | not found |
| Talenta | org-chart levels (*berjenjang*), "AI Approval" labels | category, position, division | — | not found |
| Jurnal | Enterprise+ only, an approvals tab | no bands documented | — | — |
| Accurate | on/off per document type, named users | none | — | — |

After approval:
- Ramp restarts approval if the vendor changes or the amount goes up.
- Mekari lets the requester edit only while the request is Awaiting approval or review.
- Brex reverses an approved reimbursement by having the employee repay it.

### 3.4 From an approved purchase request to a PO

| Product | How | Splitting / merging | PO approved again? | Request shows ordering progress |
|---|---|---|---|---|
| Ramp | **auto-created on final approval**, already approved | one request → one PO | **no** (change orders have their own approval) | via the PO's billing status |
| Zip | auto-generated, assigned to the requester | — | no; a change order needs the same approvals | — |
| Spendesk | auto-created; the Procurement module uses a "Purchase Outcome" task | many invoices per PO | no; controllers edit within limits | billing status on the PO |
| Brex | **draft** PO; an admin completes it and issues it | — | the admin issues it | — |
| NetSuite | Order Requisitions (bulk) or "Create PO" | **one → many POs** (by vendor); **many → one** (same item consolidated); partial quantities stay queued | "depends on the PO workflow" | **Pending Order → Partially Ordered → Fully Ordered → Closed**; request no. on the PO line and PO no. on the request line |
| SAP B1 | Copy To a PO, or from the PR report | **merges** requests with the same vendor | approval procedures if configured | Open / Closed; emails the requester when a PO is added |
| Odoo | "Create RFQ" button (Purchase users only) | — | open question on the forum | — |
| Zoho Procurement | Create → PO / RFQ, or bulk from requested items | — | not covered | Processed |
| Mekari Expense | Approved → **"Awaiting Purchase Quote"** → PO from the request or quote, without retyping | not found | not found | — |
| Accurate | **Excel import only** ("Proses dari Permintaan Barang", process from goods request) | — | — | — |

### 3.5 From an approved expense to the books

| Product | What it creates | Account credited | When it posts | Finance step before posting |
|---|---|---|---|---|
| Ramp | bill (plus bill payment if paid through Ramp) | A/P | dated at approval | expense review policies |
| Brex | journal (liability) **or** vendor bill (needs a vendor per employee) | liability | liability when created; cleared on payment export | — |
| Spendesk | expense entry | **employee account** (one default, or one per employee) | when reviewed, before payment | **Controller "Review"** |
| Expensify | vendor bill (recommended), check or journal | A/P | on export after approval | — |
| Pleo | expense entry, then a transfer entry on payment | contra "reimbursements" account | export | — |
| NetSuite | **bill**, automatically on accounting approval; unapproved totals sit in a non-posting account | A/P (approver picks if there are several) | on accounting approval | **accounting approval** |
| Odoo | bill to the employee's contact (employee-paid); payment (company-paid) | the contact's payable | separate **Post** (Accountant rights) | Post step |
| Xero | bill in AP (personal money); spend-money (company money) | A/P | on approval | — |
| QBO | reviewer saves it as a Bill or a Receipt | A/P or a liability | on review | **reviewer** |
| Zoho | expense in Books | — | on approval | — |
| Business Central | employee ledger entries | employee posting group | on posting | — |
| Mekari Expense → Jurnal | *Biaya* (expense) tagged "XPM - Reimbursement" | category mapping (account not visible) | **after disbursement** | — |
| Jurnal blog (practice) | journal | **utang reimbursement karyawan** (employee-reimbursement payable) | **at approval**, then Dr payable / Cr cash at transfer | — |

### 3.6 Paying the employee, petty cash, cash advances

- **Payout:**
  - Per claim (Spendesk direct, Navan) or batched (Brex daily or weekly; Ramp per employee on a schedule; Spendesk SEPA file; Odoo grouped per employee).
  - With the salary (Talenta, KantorKu, Odoo, NetSuite).
  - By transfer from the tool's own balance (Mekari Expense).
- **Petty cash (*kas kecil*):** no product has it as a feature. Jurnal's blog describes the imprest method:
  - **Funding the float:** Dr *Kas Kecil* / Cr Bank (debit petty cash, credit bank).
  - **Day to day:** spending is recorded on a petty-cash voucher, with no journal entry.
  - **Replenishment:** Dr each expense + *Selisih Kas* (cash over/short) / Cr Bank.
- **Cash advance (*kasbon*, *uang muka*):**
  - **None of the global spend platforms has one.**
  - **NetSuite** has "Advance to Apply" on the report. Users complain it can't track advances that are never used.
  - **Zoho** books advances to an "Employee Advance" asset account and applies them to a report.
  - **Mekari Expense:** Approved → Awaiting settlement → the employee submits actual spend → refunds the difference ("Cash advance is not used" is a toggle).
  - **Talenta:** a settlement with a variance column.

### 3.7 Policies

- **Receipt required above X:** Ramp, Expensify (per category too), Navan (always, at GitLab), Mekari ("required documents").
- **Limits per category, per transaction or per period:** Expensify, Mekari (weekly or monthly), Talenta (*plafon* by position, division or category, plus a cap on the number of requests).
- **Duplicate detection:** Expensify (same amount, currency and date → put on hold), Mekari "Fraud AI Checker", Xero (marketing only).
- **Out-of-policy:** highlighted but can still be submitted (NetSuite); auto-rejected or sent to extra approval (Mekari); routed by the number of violations (Zoho).
- **Deadlines:** Expensify flags expenses older than N days. The Jurnal SOP blog suggests 7–14 days with a monthly cut-off.

### 3.8 Status names

- **Purchase request:**
  - NetSuite: Pending Approval → Pending Order → Partially Ordered → Fully Ordered → Closed.
  - Zoho: Draft, Awaiting Approval, Approved, Rejected, On Hold, Processed, Cancelled, Recalled.
  - Ramp: Draft, Pending approval, Approved, Rejected, Archived.
  - Mekari: Awaiting review, Awaiting Purchase Quote.
- **Expense:**
  - Odoo v19: Draft, Submitted, Approved, Posted, In Payment, Paid, Refused.
  - Expensify: Draft, Outstanding, Approved, Paid, Done.
  - Mekari: Awaiting approval, Awaiting disbursement, Disbursed, Rejected.
  - Talenta: Pending, Approved, Rejected, Canceled.
- **Klay's PO wording to stay consistent with:** Draft, Waiting approval, Open, Not / Partially / Fully billed, Closed (reason required).

## 4. Vendor notes (UX and the ideas worth taking)

### Ramp: the request *is* the PO approval
- A Spend Program bundles the intake form and the approval workflow. Questions are conditional (a contract upload appears only for recurring spend).
- On final approval the PO is created **open and already approved**. Changes after that are change orders with their own policy.
- "Request changes" assigns the requester a task and pauses the approval, which is cleaner than Reject.
- Editing the vendor or raising the amount after someone has approved **restarts** the earlier approvals.
- **Separation of duties** is a toggle only business owners can change.
- Their own warning: request approval and invoice approval are separate workflows, and if only one is set up, invoices get stuck.
- **Take:** auto-approved PO within the request, restart on vendor or amount changes, send back as a task.

### Spendesk: categories and a controller review
- The requester picks an **expense category**, which can be limited per cost centre. Categories map to accounts through bookkeeping rules.
- Expense claims get **approver → Controller Review → Pay**. Export happens after review, not after payment.
- The claim credits an **employee account**.
- If routing would send a request to its own requester, it goes to the Account Owner instead.
- **Take:** category → account mapping, and a finance review that is separate from approval.

### NetSuite: the deepest request-to-PO model
- A requisition can span several vendors: it splits into several POs, and identical lines from several requisitions can merge into one PO.
- Request and PO numbers cross-reference at line level.
- Statuses read **ordering progress** (Pending Order / Partially / Fully Ordered).
- Approvers come from **limits on the employee record**: the request walks up the supervisor chain until someone's limit covers it.
- **Complaints:** a missing supervisor blocks payment; the advance balance is confusing.
- **Take:** ordering progress per line, one request → many POs; leave many → one for later.

### Odoo: a lesson in what not to do
- v19 removed expense **reports** because "most reports contained only a single expense". The forum objected strongly (no per-trip total, painful for heavy claimers).
- Xero's new Expenses is also one line per claim, with no bulk approval (55 votes on the idea board).
- Odoo **blocks self-approval in code** and makes Post a separate accountant step.
- **Take:** one request holds several lines, approvers can approve in bulk, and Post is separate from Approve.

### Mekari (Expense + Talenta + Jurnal): the Indonesian bar
- Purchase Request, Reimbursement, Cash Advance, Business Trip and Bills are **separate modules** in one app.
  - Purchase Request is Enterprise-only.
  - Integrating with Jurnal needs Mekari's own disbursement, and posts only **after payout**.
- **Request revision** alongside Reject.
- Rich policy engine: limits by category, role or location, required documents, and a "Fraud AI Checker" for duplicates.
- Talenta has *plafon* per position and division, org-chart approval levels, reimbursement paid **with payroll**, and kasbon with settlement.
- **Weakness:** three products, and the purchase side ends at a quote stage before the PO. Jurnal itself has no native purchase request.
- **Take:** request revision, *plafon* per category, kasbon as a later phase.

### Accurate: a goods request, not a purchase request
- *Permintaan Barang* lives under Inventory, is items only, and has types Buy or Transfer. Estimated prices are optional columns.
- The only documented way to turn a request into a PO is an **Excel import**.
- Accurate has no reimbursement object: operating costs are entered as cash/bank payments.
- **Take:** for Accurate switchers, a real request-to-PO button is already an upgrade.

## 5. Indonesian practice and tax

| Topic | What the sources say | What it means for the form |
|---|---|---|
| **PPN on a receipt** | A PKP retailer may issue a tax invoice without the buyer's identity (PMK 18/2021 art. 80(1), still in force under PMK 81/2024 / Coretax): a *struk*, *bon* or *kwitansi*. Its PPN is **not creditable** input tax. A reimbursement is outside PPN when the employee only paid on the company's behalf (*menalangi*) and the *faktur* is **in the company's name** (Klikpajak) | Expense lines are **gross** by default (PPN included in the cost). A "Faktur pajak in the company's name" option lets Finance split out creditable PPN |
| **PPh 21** | Reimbursing **actual** business-travel costs is not income; the part of a lump-sum allowance above actual cost **is** income (Kring Pajak via DDTC, Apr 2026; PMK 66/2023 FAQ). DJP: a **cash fuel reimbursement** is subject to PPh 21 (DDTC, Aug 2023). Meal reimbursement for field staff is exempt up to Rp 2 jt per month | Proof (a receipt) is what makes it "at cost". Categories that are really allowances (fuel, per diem) need a **PPh 21 flag** for payroll. No source gives one general rule |
| **PPh 23** | The payer withholds. A vendor's pass-through cost is exempt only with third-party proof (PMK 141/2015 via KantorKu). Nothing covers an employee paying a service vendor personally | A **service from a vendor that's liable for PPh 23 should be a bill**, not an expense claim. The form should steer the requester there |
| **Petty cash** | Imprest method; spending gets a voucher, and replenishment posts the expenses (Jurnal blog) | Klay: petty cash is a payment method (30 Oct). An expense "paid from petty cash" credits *Kas Kecil* instead of 2-4600 |
| **Kasbon** | Standard in Indonesian HR tools: request → approve → pay → settle with proof → refund or top up the difference | Not MVP; it needs an employee receivable (an advance account) and a settlement screen |
| **SOP norms** | Approval bands by amount, 7–14-day submission deadline, monthly cut-off, a readable receipt photo required, claims by chat or email not accepted (Jurnal SOP blog) | Configurable deadline and cut-off later; receipt required for an expense from day one |

## 6. Patterns across the market

**Converging**
- Purchase and expense are **separate objects**.
- Requesters pick **categories**, and each category maps to an account.
- **Send back** and **Reject** are separate actions.
- **Self-approval is explicit**, and blocked in most products.
- Expense → **payable to the employee** → cleared on payment.
- A **finance step** sits between approval and the ledger.
- **Receipt OCR.**
- Spend platforms skip PO re-approval.

**Diverging**
- **One front door vs separate menus:** Zip, Brex and Airbase use one front door; ERPs and Mekari use separate menus.
- **Who approves:** the reporting line (most products) vs named approvers (SAP B1, Accurate, Klay today).
- **When the books are hit:** at approval (Jurnal blog, Expensify, Xero), at finance review (Spendesk, NetSuite, Odoo) or at payout (Mekari integration, Ramp sync).
- **Payee model:** an employee record (NetSuite, Business Central), a contact linked to the employee (Odoo), a supplier (Xero, QBO, Brex bills, **Klay today**).
- **Payout route:** transfer vs payroll.

**Gaps nobody fills**
- **A PO created from an approved request that doesn't need re-approval while it stays within the request, but does when it exceeds it.** Ramp gets closest with "restart on vendor or amount change".
- **Expense claims aware of Indonesian tax**: whether the receipt's PPN is creditable, a PPh 21 flag per category, a steer to Bills when PPh 23 applies.
- **Petty cash and kasbon in the same ledger as the claim.** Mekari spreads them across three products.
- **Showing the requester why a request needs N approvers.** Klay's Approval Workflow already explains this for payments and POs.

## 7. Proposed scope for Klay

The scope follows P-TRA-22 and P-TRA-26. Items marked **(Q)** have an open question in §8.

1. **One front door, two record types.**
   - Sidebar **Requests**, visible to every role.
   - **New request** opens the same choice popup as Create PO / Create Invoice: **Purchase** ("Ask to buy something") or **Expense** ("Claim back something you paid").
   - Behind it, **Purchase Request** (`PR/YYYY/MM/0001`) and **Expense Request** (`EXP/YYYY/MM/0001`) are separate records with their own fields and statuses.
   - They share the list, the approval card, and the detail layout (the Bill/PO detail pattern: stepper, Needs Your Attention, Document Preview, Audit Trail).
   - This keeps Michael's "same flow, anyone can raise it" and matches the market.
2. **Who can raise one.**
   - Every user gets "raise request" whatever their role. The list shows **their own requests** by default, using the existing OWNERSHIP scope.
   - Approvers see requests waiting for them. Purchasing sees **To order**. Finance sees **All**.
   - Raising on behalf of someone else is out of the MVP.
3. **Purchase Request form:**
   - **Header:** reason (required), needed-by date, department (dimension), deliver-to location, suggested vendor (optional), attachments (quote).
   - **Lines:** item or description, **Goods / Service** (same as PO lines), qty, unit, **estimated** unit price.
   - Lines are filled from an uploaded quote by the same OCR as bills.
4. **Expense Request form:**
   - **Header:** purpose (required), department, **paid by**: me (reimburse me) / petty cash / company card, later **(Q)**.
   - **Lines:** date, merchant, **category**, amount (gross), receipt per line or one per request, "faktur pajak in the company's name" checkbox.
   - Several lines per request (one trip = one request), unlike Odoo v19 and Xero.
   - **Receipt required** on every line in the MVP.
   - **Duplicate warning:** same amount, date and merchant as another request → Need Review, not a block.
   - If the merchant is a vendor marked PPh 23, the form says "this should be a bill" and links to Bills.
5. **Expense categories** (new Settings page, Finance only).
   - Each category has a name, a **GL account**, a default tax (gross / creditable PPN), an optional PPh 21 flag, and a "receipt required above Rp X" value (default 0).
   - Seed: Transport, Fuel, Meals & entertainment, Travel & lodging, Office supplies, Communication, Other.
   - *Plafon* per category or position is later.
6. **Approval.**
   - A **Requests** card on the Approval Workflow hub, with two gates (**Purchase** and **Expense**), each with named approvers per amount band, in order or any order (the existing engine).
   - **Requester-relative approvers** ("the requester's supervisor") are not in the MVP **(Q)**.
   - The requester is always skipped.
   - **Actions:** Approve, **Send back** (comment required; returns to the requester, who edits and resubmits, and the approval restarts), Reject (reason required; final).
   - **Bulk approve** on the list.
   - The detail page says *why* these approvers ("above Rp 2 jt: 2 approvers").
7. **Purchase path.**
   - Approved requests land in **To order**.
   - The Create PO popup gets its third option back: **From an approved request**. Pick a request, pick its lines, and the PO form opens filled in, with the request linked.
   - One request can become **several POs** (split by vendor). Many requests → one PO is out of the MVP.
   - Request lines track ordered quantity or amount.
   - **Request status:** Approved → Partially ordered → Ordered, plus **Closed** with a reason (nothing left to order; mirrors PO close-short).
   - **PO approval:** a PO made from an approved request is **approved on submit** if the vendor matches the suggested one (or none was suggested) and its total ≤ the approved total. Otherwise it runs PO approval as usual **(Q)**.
   - The PO's detail shows "From PR/2027/01/0003"; the request shows its POs, and through them the bills.
8. **Expense path (P-TRA-26).**
   - On final approval Klay creates a **draft journal entry**, source = the request (shown in a source-request panel, with receipts attached):
     - Dr each line's category account (department dimension)
     - Cr **2-4600 Employee Reimbursements Payable**, payee = the employee (paid by me) or **Kas Kecil** (paid from petty cash)
   - Status **Waiting for Finance**. Finance checks the account, tax and receipt and **posts** (`gl.post`), or sends it back to the requester.
   - Once posted, it appears on the **Payment list** through the existing journal-payable path. Klay raises the payment request automatically, and the payment approval rule applies **(Q)**.
   - **Expense status:** Waiting approval → Approved → Posted → Paid (from the payment), plus Rejected and Cancelled.
9. **Visible everywhere it matters:**
   - Command Center **Your tasks** (to approve, to order, to post)
   - a notification to the requester on each step
   - the request ↔ PO ↔ bill ↔ payment chain on each record
10. **Out of the MVP:**
    - cash advances (*kasbon*) and settlement **(Q)**
    - mileage and per diem
    - *plafon* and policies per category
    - budget check
    - raising on behalf of someone else
    - many requests → one PO
    - paying with the salary
    - a mobile app (the form must still work on a phone browser)

## 8. Open questions (for Michael / SME)

1. **One form or two records?** The market keeps them separate everywhere. Proposal: one button and one list, but two record types with their own fields and statuses. Does that still match "same flow like expense request"?
2. **Double approval.** Proposal: a PO from an approved request is approved on submit if the vendor is the same and the total ≤ the approved amount, and goes through PO approval otherwise (Ramp, Zip and Spendesk skip it entirely).
3. **Who approves a request?** Indonesian SMEs approve by **supervisor / department head**, and the market does too. Klay's engine has named approvers per band and no reporting line. Options:
   - (a) named approvers per band only (works now, but sends every request to the same people)
   - (b) add **supervisor** to the user and a "Requester's supervisor" approver type
   - (c) approvers per **department** (dimension owner)
4. **When does the expense hit the books?** Proposal: a draft journal on approval, posted by Finance (Spendesk, NetSuite, Odoo). The alternatives are posting automatically on approval (Jurnal blog) or posting at payout (Mekari).
5. **A third approval on payment?** A posted expense goes through the payment approval rule. Skip it when the request is already approved and the amount is below Rp X?
6. **Employees as payees.** Keep employees as vendor records (as now; Xero, QBO and Brex do this) or add an **Employee** payee type with a bank account (NetSuite, Odoo, Business Central)? This also decides how a user is linked to "me" on the form.
7. **Paid by.** Are petty cash and company card in the MVP, or only "reimburse me"? With petty cash the journal credits *Kas Kecil* instead of the payable, and there's nothing to pay.
8. **Kasbon.** Out of the MVP? Every Indonesian HR tool has it, and SMEs use it a lot for trips. It needs an advance account and a settlement flow.
9. **Tax on claims.** Is "gross by default, with a 'faktur in the company's name' option to claim PPN" right? Which categories need the PPh 21 flag (fuel, allowances)?
10. **Budget.** Should the request show the department's remaining budget? There's no budget module, so the proposal is not in the MVP.

## 9. Caveats on the evidence

- **How it was read:** public docs and marketing only, no hands-on use. Plans gate many features: Ramp Plus, Brex Premium, Mekari Enterprise, Jurnal Enterprise+, QBO Advanced.
- **Pages that couldn't be read:**
  - Mekari Expense and Talenta help centres returned 403, so their facts come from search snippets.
  - Spendesk's approval-workflow page returned 401; Pleo's accounting page returned 403.
  - Airbase redirects to Paylocity and returned nothing.
  - Xero Central rendered empty; some NetSuite community threads timed out.
- **Thin evidence:**
  - Zip: from GitLab's own handbook, which reflects one company's setup.
  - Navan: from GitLab's handbook.
  - DualEntry, Airbase, HashMicro, Paper.id, Zahir: marketing only.
  - Kledo: third-party documents.
- **Shown only in images:** Jurnal's cash-advance worked example and the journal lines for the Mekari Expense → Jurnal integration were images, so which account Mekari credits is **unconfirmed**.
- **Inferred, not stated:**
  - "Talenta reimbursement reaches Jurnal as a payroll component" is an inference.
  - A Mekari blog note that unsettled advances "may be treated as taxable income" reads as non-Indonesian guidance.
- **Tax points conflict:** see §5. They are for SME validation, not tax advice.
- "Not found" means not found in what was read, not proven absent.
- **Text aimed at AI agents:** no page contained any. Zoho's "Open in ChatGPT / Claude" buttons and DualEntry's "Compare using AI" buttons were ignored. Ramp and Spendesk agent-skill pages appeared in search results and were not opened.

## 10. Sources

All read 12 Dec 2026.

### 10.1 Spend platforms
- Ramp: [Get started with Procurement](https://support.ramp.com/hc/en-us/articles/37424276359443-Get-started-with-Procurement) · [Submit procurement requests](https://support.ramp.com/hc/en-us/articles/23228176294931-How-to-submit-procurement-requests) · [Purchase orders](https://support.ramp.com/hc/en-us/articles/33312797133203-Purchases-orders-in-Ramp) · [Request changes](https://support.ramp.com/request-changes-to-procurement-requests) · [Reimbursements overview](https://support.ramp.com/hc/en-us/articles/1500001279341-Reimbursements-overview-for-Admins) · [Syncing reimbursements](https://support.ramp.com/syncing-reimbursements-to-accounting) · [Expense review policies](https://support.ramp.com/hc/en-us/articles/27132114712723-Setting-up-expense-review-policies-for-transactions-and-reimbursements) · [Submission policies](https://support.ramp.com/hc/en-us/articles/1500003723382-Submission-Policies)
- Brex: [Managing POs](https://www.brex.com/support/managing-purchase-orders) · [Request types](https://www.brex.com/support/spend-limit-templates) · [Expense reimbursements](https://www.brex.com/support/expense-reimbursements) · [Reimbursement sync](https://www.brex.com/support/reimbursements-accounting-integration) · reviews (snippets): [G2](https://g2.com/products/brex/reviews?page=5), [Capterra](https://capterra.com/p/182054/Brex/reviews/)
- Zip: [GitLab Zip guide](https://gitlab.com/gitlab-com/content-sites/handbook/-/raw/main/content/handbook/business-technology/enterprise-applications/guides/zip-guide/_index.md) · [Intake](https://zip.com/capabilities/intake) · [Workflow engine](https://zip.com/capabilities/workflow-engine) · [Budgets (snippet)](https://zip.com/products/budgets)
- Spendesk: [Purchase orders](https://helpcenter.spendesk.com/en/articles/5140208-purchase-orders-create-approve-and-manage-purchase-orders) · [Procurement requests](https://helpcenter.spendesk.com/en/articles/9730064-procurement-create-and-manage-procurement-requests) · [Reimburse and bookkeep](https://helpcenter.spendesk.com/en/articles/4119697-reimburse-and-bookkeep-an-expense-claim) · [Submit expense claim](https://helpcenter.spendesk.com/en/articles/4118932-submit-and-edit-an-expense-claim-desktop-version) · [Employee accounts](https://helpcenter.spendesk.com/en/articles/4152683-employee-accounts-set-up-and-edit) · [Expense categories (snippet)](https://helpcenter.spendesk.com/en/articles/5372917-expense-categories-and-setup) · [Approval workflows (snippet)](https://helpcenter.spendesk.com/en/articles/9910293-approval-workflows) · [Expense advances blog](https://www.spendesk.com/blog/expense-advance-employees/)
- Expensify: [Add approvals](https://help.expensify.com/articles/new-expensify/workspaces/Add-Approvals) · [Workspace rules](https://help.expensify.com/articles/new-expensify/workspaces/Set-up-rules) · [Report actions](https://help.expensify.com/articles/new-expensify/reports-and-expenses/Expense-and-Report-Actions) · [QBO config](https://help.expensify.com/articles/new-expensify/connections/quickbooks-online/Configure-Quickbooks-Online) · [Duplicate detection (snippet)](https://help.expensify.com/articles/new-expensify/reports-and-expenses/Duplicate-Detection)
- Pleo: [Settle reimbursements](https://pleohelp.freshdesk.com/en/support/solutions/articles/103000400279-settle-employee-reimbursements) · [Accounting integration (snippet)](https://help.pleo.io/en/support/solutions/articles/103000303986-reimbursements-with-your-accounting-integration) · [New in Pleo, Oct 2026](https://blog.pleo.io/en/new-in-pleo-october)
- Navan: [GitLab Navan Expense guide](https://gitlab.com/gitlab-com/content-sites/handbook/-/raw/main/content/handbook/business-technology/enterprise-applications/guides/navan-expense-guide/_index.md)
- Airbase (snippets): [Guided Procurement](https://www.paylocity.com/who-we-are/about-us/newsroom/press-releases/guided-procurement-announcement)

### 10.2 Accounting and ERP
- NetSuite: [article_162444983707](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_162444983707.html) · [section_3873972997](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3873972997.html) · [section_3873972591](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_3873972591.html) · [section_N2395573](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N2395573.html) · [section_N913502](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_N913502.html) · [bridgehead_N911351](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/bridgehead_N911351.html) · community threads (snippets): [4511407](https://community.oracle.com/netsuite/english/discussion/4511407/), [4242582](https://community.oracle.com/Netsuite/english/discussion/4242582/), [4477133](https://community.oracle.com/netsuite/english/discussion/4477133/)
- Odoo: [Approve expenses 18](https://www.odoo.com/documentation/18.0/applications/finance/expenses/approve_expenses.html) · [Post expenses](https://www.odoo.com/documentation/18.0/applications/finance/expenses/post_expenses.html) · [Reimburse](https://www.odoo.com/documentation/18.0/applications/finance/expenses/reimburse.html) · [Expense categories](https://www.odoo.com/documentation/18.0/applications/finance/expenses/expense_categories.html) · [Approve expenses 19](https://www.odoo.com/documentation/19.0/applications/finance/expenses/approve_expenses.html) · [Log expenses 19](https://www.odoo.com/documentation/19.0/applications/finance/expenses/log_expenses.html) · [Approvals](https://www.odoo.com/documentation/18.0/applications/hr/approvals.html) · [hr_expense_sheet.py](https://raw.githubusercontent.com/odoo/odoo/18.0/addons/hr_expense/models/hr_expense_sheet.py) · [Forum: RFQ from approval](https://www.odoo.com/forum/help-1/generate-a-rfq-from-a-approved-request-from-type-create-rfqs-approval-218710) · [Forum: no report button v19](https://www.odoo.com/hi_IN/forum/help-1/expenses-no-report-button-v19-291101)
- Xero: [Blog p=40516](https://blog.xero.com/?p=40516) · [New Xero Expenses features](https://blog.xero.com/us/product-updates/new-xero-expenses-features) · [Employee reimbursement](https://www.xero.com/us/accounting-software/employee-reimbursement-software/) · [Idea: bulk actions](https://productideas.xero.com/forums/967118-payroll-expenses/suggestions/50616770-expenses-introduce-bulk-actions-for-submission-a)
- QuickBooks Online: [Expense Claims hub](https://blog.insightfulaccountant.com/qbo-monday-minute-the-expense-claims-hub) · [How to reimburse an employee](https://quickbooks.intuit.com/learn-support/en-us/expense-accounts/how-to-reimburse-an-employee/00/186139)
- Zoho: [Expense purchase requests](https://www.zoho.com/expense/help/purchase-requests/overview/) · [Procurement PR preferences](https://www.zoho.com/procurement/help/purchase-requests/purchase-request-preferences/) · [Convert requested items](https://www.zoho.com/procurement/help/purchase-requests/convert-requested-items) · [Applying advances](https://www.zoho.com/expense/help/advances/applying-advance/) · [Books integration](https://www.zoho.com/us/books/help/integrations/expense-integration.html) · [Custom approval (snippet)](https://www.zoho.com/expense/help/custom-approval/)
- SAP Business One: [Purchase Request](https://help.sap.com/saphelp_sbo900/helpdata/en/14/a253c317644071ba0b32679a147874/content.htm) · [Purchase Request Report](https://help.sap.com/saphelp_sbo900/helpdata/en/36/16ee0570214f75bc1c67101edb9f41/content.htm) · [Vision33 blog](https://blog.vision33.com/3-things-you-probably-didnt-know-you-can-do-with-sap-business-one)
- Business Central: [Approval users](https://learn.microsoft.com/dynamics365/business-central/across-how-to-set-up-approval-users) · [Expense reports, 2026 wave 1](https://learn.microsoft.com/en-us/dynamics365/release-plan/2026wave1/smb/dynamics365-business-central/manage-employee-expenses-using-expense-reports)
- DualEntry: [Purchasing](https://dualentry.com/core-financials/purchasing)

### 10.3 Indonesia
- Mekari Jurnal: [Approval transaksi](https://www.jurnal.id/id/blog/kelola-keuangan-optimal-dengan-sistem-approval-transaksi/) · [Reimbursement dalam akuntansi](https://www.jurnal.id/id/blog/reimbursement-dalam-akuntansi/) · [SOP reimbursement](https://www.jurnal.id/id/blog/cara-membuat-sop-reimbursement-sederhana/) · [Sistem imprest kas kecil](https://www.jurnal.id/id/blog/sistem-imprest-kas-kecil/) · [Manajemen pengeluaran](https://www.jurnal.id/id/fitur/biaya-anggaran/manajemen-pengeluaran/) · [Cash advance](https://www.jurnal.id/id/blog/cash-advance/)
- Mekari Expense: [Purchase request](https://expense.mekari.com/en/feature/purchase-request) · [Reimbursement](https://expense.mekari.com/en/feature/reimbursement) · [Custom policy](https://expense.mekari.com/en/feature/custom-policy) · [Cash advance settlement](https://expense.mekari.com/en/blog/cash-advance-settlement) · [Jurnal integration](https://mekari.com/en/product/expense/jurnal-integration/) · [Travel and expense](https://expense.mekari.com/en/travel-and-expense) · help articles (403, snippets): help-center.expense.mekari.com/hc/en-us/articles/ 58013565576985, 58012490292889, 57808735985689, 57879777174809, 57688122248985, 57062934345113, 58179620861721, 58185494684953
- Mekari Talenta: [Sistem reimbursement](https://www.talenta.co/fitur/software-payroll/sistem-reimbursement/) · [Cash advance](https://www.talenta.co/fitur/expense-management/cash-advance/) · [Pengajuan reimbursement](https://www.talenta.co/blog/pengajuan-reimbursement-dengan-talenta/) · help articles (403, snippets): help-center.talenta.co/hc/en-us/articles/ 9360107409561, 20624280016921, 11156809296025, 12245991430681, 12032460971033, 12249712236953
- Accurate Online: [Fitur persetujuan](https://accurate.id/tips-tutorial/fitur-persetujuan-transaksi/) · [Fitur pembelian](https://accurate.id/online/fitur/pembelian/) · [Purchase requisition](https://accurate.id/akuntansi/purchase-requisition/) · help.accurate.id › accurate-online › fitur-aol: persediaan/permintaan-barang (mencatat-permintaan-barang, harga-estimasi), pembelian/pesanan-pembelian/impor-pembelian-barang, kas-bank/pembayaran/pembayaran-operasional
- Others: [Zahir](https://zahiraccounting.com/en-my/?p=31701) · [KantorKu reimburse](https://kantorku.id/fitur/aplikasi-reimburse-karyawan/) · [KantorKu purchase request](https://kantorku.id/blog/purchase-request-adalah) · [HashMicro purchase approval](https://www.hashmicro.com/id/blog/purchase-approval-workflow/) · [HashMicro on Kledo](https://www.hashmicro.com/id/blog/aplikasi-kledo/) · [Paper.id enterprise](https://www.paper.id/enterprise-solution.php)
- Tax: [Klikpajak: pajak reimbursement](https://klikpajak.id/blog/pajak-reimbursement/) · [DDTC: reimburse bensin & PPh 21](https://news.ddtc.co.id/berita/nasional/1796331/catat-reimburse-bensin-tak-kena-pajak-natura-tapi-jadi-objek-pph-21) · [DDTC: uang saku perjalanan dinas](https://news.ddtc.co.id/berita/nasional/1818919/uang-saku-perjalanan-dinas-kena-pph-kring-pajak-beri-penegasan) · [DDTC: definisi reimbursement](https://news.ddtc.co.id/menyelesaikan-ambiguitas-definisi-reimbursement-18299) · [DDTC: PKP pedagang eceran](https://news.ddtc.co.id/berita/nasional/24531/pkp-pedagang-eceran-boleh-membuat-faktur-pajak-tanpa-identitas-pembeli) · [Pajakku: faktur pedagang eceran](https://pajakku.com/artikel/implementasi-faktur-pajak-bagi-pedagang-eceran) · [DDTC: jasa reimburse & PPh 23](https://news.ddtc.co.id/berita/nasional/1795952/pembayaran-jasa-lain-secara-reimburse-tak-dipotong-pph-pasal-23) · [KantorKu: reimbursement PPh 23](https://kantorku.id/blog/reimbursement-pph-23)
- Reviews: [G2 Mekari Expense](https://www.g2.com/products/mekari-expense/reviews_and_filters) · [Gartner Mekari Expense](https://www.gartner.com/reviews/market/expense-management-software/vendor/mekari/product/mekari-expense)
