# Command Center — UI/UX benchmark and proposal

22 Dec 2026 · status: P0 and P1 built on `feat/command-center-close` (see §4). Later the same day Company close was taken off the page and the page cut to Your tasks only (see §5). P2 and the open decisions are not built.

Command Center is the landing page. The direction agreed with Michael on 11 Dec still holds: one screen, an entity **Company close** view everyone sees, then the person's own **Your tasks**. This doc looks at why the page reads as "all over the place", what comparable products do, and what to change.

Two versions exist today:

| | localhost / `main` / this branch | `feat/command-center-close` (12 Dec, not merged) |
|---|---|---|
| Header | Greeting, task sentence, big "10 open tasks", "Klay this year" strip, April Close pill in the top bar | Greeting and "10 open tasks" only |
| Body | Tabs: Your Tasks / Insights | No tabs: Company close, then Your tasks |
| Insights | 5 KPI cards (AP overdue %, top vendors, AR days past due…) | Off "for now" |

The audit below is mostly about the 12 Dec version, since that's the agreed direction. Most points apply to both.

## 1. Audit — what makes it feel scattered

### Numbers that mean different things sit side by side
- **"10 open tasks"** counts task *types* (rows). Right below it, **Bills 76**, **Invoices 129** and **Journal Entry 45** count *items*. Company close says **24 tasks left**. These are four different units on one screen, and none of them is labelled.
- The severity strip (**2 blocking · 8 needs action · 0 advisory**) also counts rows, so "2 blocking" sits next to a close card that says "5 blocking".
- **Exceptions** shows as "2 blocking" in Company close and "36 Resolve exceptions" in Your tasks. Both are true, because one counts blocking flags and the other counts all flagged bills, but a reader sees a contradiction.

### The same thing shows up two or three times
- Close appears as the Company close section, again as a **Month-End Close → Clear close blockers (5)** group inside Your tasks, and (on localhost) as the **April Close · 5 blockers** pill in the top bar.
- Bills exceptions appear in both sections, with different numbers.

### Status and dates disagree
- Company close says **Blocked**; the /close page says **In progress** for the same period.
- The greeting says **22 Apr 2025** while the top bar says **Today: 23 April 2025**. This is a bug: `TODAY` is local midnight and `toISOString()` shifts it to the previous day in UTC+7 (`CommandCenterPage.jsx`, the eyebrow line).

### No hierarchy: everything has the same weight
- The greeting and the "10 open tasks" tally take the most prominent spot, but they answer nothing. The page never says up front "are we on track to close?" or "what should I do first?".
- Every section uses the same title size, hairline rules and spacing, so the page reads as one long list. Five module groups at full height push Invoices (Rp 27 B overdue) and Payments below the fold.
- Content is capped at about 920 px. At 1440 px a third of the screen is empty, while the list runs four screens tall.

### "Ranked by severity", but it isn't
- Tasks are grouped by **module in a fixed order** (Bills, Close, Invoices, Journal, Payments), so a blocking item in a later group sits below advisory-level work in Bills. There's no single "do this first".
- The severity strip looks like a filter but does nothing when clicked. "0 Advisory" takes a third of a row.

### "Your" tasks are really your role's queue
- Your tasks shows everything the role *can* act on: 45 draft journals, 112 overdue invoices, and "Fix returned bills — *Returned by FM*" shown to the FM. The /close page, meanwhile, has a **By assignee** list where Sari has **1** task. The word "your" promises a personal list that the page doesn't give.

### Row-level noise
- Each row has a label, a tag that repeats the label ("Resolve exceptions" + `review`, "Chase overdue invoices" + `overdue`, "Fix returned bills" + `returned`), a sub line, a full-precision monospace amount (`Rp 20.616.445.000`), and a CTA that does the same as clicking the row.
- Close category cells have empty sub lines ("left", "accounts") and labels that truncate ("Locked-per…", "Bank recon…") below 960 px.

### Nothing for the director
- With Insights off, a CFO or director landing here sees close progress and a work queue that isn't theirs. Cash and overdue AR/AP live in Director's Summary under Reports.

## 2. Benchmark

Two sweeps, 22 Dec 2026, from help-center docs where available. FloQast and Numeric help centers block fetching, so those claims come from search-indexed text. Sources are listed at the end.

### 2a. Close progress — FloQast, NetSuite, DualEntry, Numeric, BlackLine, Rillet, Cadency, Campfire

| Pattern | Who | What it looks like |
|---|---|---|
| **One completion %** as the headline | FloQast, NetSuite Intelligent Close Manager, DualEntry, Numeric | FloQast: a bar per entity, "% of sign-offs completed to date". NetSuite: "Task completion %" KPI plus a % per area (AR, AP, Accounting). |
| **One status for the whole close** | FloQast (On Track / Late / Fully closed), DualEntry (Ready to Close) | Late = an open item is past its own due date, not only the final target. |
| **Pace, not only %** | FloQast pace line, Numeric "Day X of Y", ahead/behind run rate | A planned-vs-actual line per close day tells you whether you're *behind*, which a % alone doesn't. |
| **Breakdown by category and by person** | FloQast (sort by Folder / Team Member), Numeric, NetSuite area tabs | A sortable table or tabs, not a strip of numbers. |
| **Separate "mine" from "the team"** | FloQast Your Open Items / To Do List vs Analytics; BlackLine My Work vs Close Operations | Two distinct surfaces. "Mine" is grouped **Late → Today → Upcoming**. |
| **Blockers ranked by money** | NetSuite (Estimated impact column, lock icon when a prerequisite isn't done) | |
| **Prior period** | FloQast Trends / Retrospective, Numeric home vs last month | "Closed in N days last month". |

### 2b. Home / task hub — Ramp, Brex, QuickBooks Online, Xero, NetSuite, Sage Intacct, Business Central, Mercury, Jurnal, Accurate

| Pattern | Who | What it looks like |
|---|---|---|
| **One ranked feed, not one list per module** | Ramp (Homepage replaced the Inbox), Brex (task overview "ranked by priority based on urgency"), QuickBooks (Needs Attention replaced the Business Feed and Task Manager), Xero (Tasks widget) | Module is a filter or tag, not the section structure. |
| **Short on the home, full list one click away** | QuickBooks: count + **top 4** + View all; NetSuite mobile: first 3 | |
| **Personal vs company split** | Brex (personal vs company tasks), Ramp (All / My Expenses toggle) | |
| **Hide empty rows** | NetSuite hides zero-count reminders by default | Kills "0 Advisory". |
| **Colour from thresholds, not fixed severity** | Business Central cues (2 thresholds, 3 styles, colour as a bar on the tile), NetSuite reminder and KPI rules | No product uses a blocking / action / advisory strip. Urgency comes from due dates and overdue buckets. |
| **Order: headline → actions → a few KPIs** | Business Central (Headlines → Cues → Insights), Ramp (Banners → Task feed → Spend insights + right sidebar), Intacct (performance cards on top) | KPIs are few plain numbers with a comparison, plus 1–2 cash charts (Xero, Mercury). |
| **"Done for you" next to "Needs attention"** | QuickBooks | A stream of what automation completed, with a timestamp. Fits KLAY's auto-journals and Klay Impact. |
| **Role decides the default; user can hide/reorder** | Business Central profiles, NetSuite published dashboards, Intacct role templates, QuickBooks / Xero widgets | Personalisation is later-phase for us. |
| **Freshness stamp** | NetSuite reminders show the last refresh | |

Indonesian products (Jurnal, Accurate) publish only marketing pages: KPI widgets for cash, AR, AP and P&L, and nothing on tasks. They're no help for the task side.

### 2c. What this means for KLAY
1. Lead with **one close answer**: a %, a status that matches /close, and whether we're on pace.
2. Make Your tasks **one ranked list** with module as a tag or filter, short on the home with View all.
3. **Split mine from my role's queue**, as Brex and FloQast do.
4. **Hide zeros**, drop the severity strip, and let urgency come from due dates and overdue.
5. A **small right rail** of 3 plain numbers is the norm for finance homes, and it's where a slim Insights could come back.

## 3. Proposal

### Layout

The %, pace, owners and rail figures are illustrative. Task counts and amounts are today's seed.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Good morning, Sari · Finance Manager              As of 23 Apr · 09:12   │
├──────────────────────────────────────────────────────────────────────────┤
│ COMPANY CLOSE · April 2025   [Behind]   Target 5 May · 8 business days   │
│ ████████████████░░░░░░░░░░░░░░  58% done   ▲ pace: 70% by today          │
│ ┌ 5 blockers hold the close: 3 bills to post, 2 exceptions   Resolve → ┐ │
│ Bills to post        ███████░░░  3 left · 3 blocking   AW               │
│ Exceptions           ████████░░  2 left · 2 blocking   BS               │
│ Accruals             █████░░░░░  4 left                HW               │
│ Bank reconciliation  ░░░░░░░░░░  14 of 14 accounts     AW               │
│ Locked-period        █████████░  1 left                SD (you)         │
│ Subledger vs GL      ██████████  Clear ✓                                 │
│                                            See the close board →         │
├───────────────────────────────────────────────┬──────────────────────────┤
│ YOUR TASKS   [Assigned to me 1] [My queue 10] │ AT A GLANCE              │
│ [All] [Blocking 2] [Needs action 8]           │ Cash today     Rp 41,2 M │
│ ● Fix returned bills   Bills    2  Rp 2,2 M › │ AP due 7 days  Rp 8,4 M  │
│ ● Resolve exceptions   Bills   36  Rp 20,6 M› │ AR overdue     Rp 27,3 M │
│ ● Chase overdue        Invoices 112 Rp 27,3 M›│  Director's Summary →    │
│ ● Awaiting approval    Bills   13  Rp 2,6 M › │──────────────────────────│
│ ● Payments to approve  Payments 9  Rp 1,7 M › │ DONE BY KLAY THIS WEEK   │
│ ● Post draft journals  Journal 45  Rp 1,8 M › │ 18 journals auto-posted  │
│   Show all 10 →                               │ ≈ 6 hrs saved · Impact → │
└───────────────────────────────────────────────┴──────────────────────────┘
```

### Changes, by priority

**P0: consistency fixes (no design decisions needed)**
1. Fix the date bug: format `TODAY` locally, not via `toISOString()`.
2. **One close status** shared by Command Center and /close, from one function in `apClose.js`. Today one says Blocked and the other In progress.
3. **Remove the "Month-End Close → Clear close blockers" group** from Your tasks. Company close already covers it.
4. **Label every count with its unit.** The header and tabs count tasks; rows count items. "Exceptions: 2 blocking" in close vs "36 bills flagged" in tasks gets explicit wording.
5. **Compact amounts** (Rp 20,6 M, as on Director's Summary). Drop tags that repeat the label (`returned`, `review`, `overdue`). The row is the link, so the CTA text goes.
6. Hide zero counts ("0 Advisory").

**P1: the layout above**
1. **Company close becomes the hero.** It gets a % bar counted as items done / total (`computeGates` already has `rows` and `openCount`) and the shared status. A **blockers callout** names what holds the close. Categories become **rows** with a mini bar, "N left · N blocking" and the owner (`picName` exists), with blocking rows first.
2. **Your tasks becomes one ranked list**: blocking first, then by amount. Module is a tag, not a section. It shows the top 6 with "Show all", and filter chips replace the severity strip.
3. **Assigned to me / My queue.** Assigned to me is what /close's "By assignee" already counts (Sari: 1). My queue is today's role-scoped list.
4. **Wider page.** Two columns from about 1280 px; one column below.
5. **Greeting shrinks to one line** with an "As of" freshness stamp. The big "10 open tasks" tally goes, because the tasks header carries the count.

**P2: later**
1. **At a glance rail**: 3 MetricCards (cash today, AP due in 7 days, AR overdue), reusing the Director's Summary card, plus **Done by Klay** (QuickBooks' "Done For You", fed by Klay Impact). This is Insights back in a slim, non-tab form.
2. **Pace marker** on the close bar (FloQast's pace line, simplified to "where we should be today"), and "last month closed in N days".
3. Category rows link into /close filtered to that category. This waits on drill-down scope, as decided 12 Dec.
4. Business Central–style thresholds so tiles turn amber/red from company settings, not fixed severity.

### Decisions needed
1. **Bring back a slim "At a glance" rail** (Insights was taken off "for now" on 12 Dec)? Without it the director persona has nothing on cash.
2. **Split Assigned to me / My queue**, or keep the role queue only and rename it "Your queue"?
3. **Let close categories link** into /close now (the board already has an All tasks view)? On 12 Dec only the section linked.
4. **Merge `feat/command-center-close` first.** It isn't in `main` or the current branch, which is why localhost still shows the Insights tab.

## 4. What was built (22 Dec 2026)

On `feat/command-center-close`, all P0 items and P1 items 1–5. Where the build differs from the proposal:

- **No "% done" bar.** Every close record in the seed is open; none is marked done, so a done / total ratio would read 0%. The bar has one segment per check instead (red = blocking, orange = open, green = clear), under "1 of 6 checks clear". A real % needs the close board to keep finished items.
- **No "X of Y bills posted" line on Bills to post.** The period's posting ratio (77 of 105) counts a different set of bills from the gate's 3 open records. Shown side by side, they contradicted each other.
- **Status** is `closeStatus()` in `apClose.js`: Ready to close / Late / In progress, used by both pages. "Blocked" is gone; the blockers callout says what blocks.
- **Your tasks** opens on **My queue**. **Assigned to me** lists the close records with the user's name on them (the same data as the close board's "By assignee"). Bills, invoices and journals have no assignee yet, so they can't appear there.
- **Owners** on each check row are the record assignees, not the gate PICs in `GATES_CONFIG`. The two seeds name different people, and the assignees are what the close board counts.
- Category rows still don't link (12 Dec decision). The side rail and pace marker are P2 and not built.

## 5. Your tasks only (22 Dec 2026, later)

The user asked to remove the Company close section "for now" and keep only Your tasks, then to tidy the UI.

- **Company close is off Command Center.** The component is in commit `c1cd7df` if it comes back. The shared `closeStatus()` stays on /close.
- **"Clear close blockers" is back in My queue** (5 blockers, Month-End Close). It came out only because Company close showed the same thing. Without it, close blockers wouldn't appear on the home page at all.
- **One toolbar:** the My queue / Assigned to me tabs on the left, the urgency chips on the right, with one rule under both. The "Your tasks" heading and the help sentence are gone. The heading is kept for screen readers, and the help text moved to the tabs' tooltips.
- **Width capped at 1040 px** so each amount sits near its label. **"Show N more"** is now the list's footer row, inside the card.
- Header: greeting, then role · date on the line below.

## 6. Close progress back, simpler (22 Dec 2026, later still)

- **Header** is just the greeting. Role and date are gone.
- **Filter chips sit inside the My queue tab's panel,** under the tab row and above the list. They're no longer in the tab bar.
- **Close progress is back as one card above Your tasks,** easy to read top to bottom:
  1. "April 2025 close", the status pill (shared `closeStatus()`), "Target 5 May 2025 · 12 days left", and "Open close →".
  2. One plain progress bar: "1 of 6 checks done".
  3. What's left in plain words, three per row, blocking first, done last and muted: "3 bills to post · Blocks close", "2 exceptions to resolve · Blocks close", "1 bill in a locked period", "4 accruals to review", "14 bank accounts to reconcile", "✓ Subledger ties to the GL".
- No owners, no per-check counts in their own column, and no callout box: the list says it all.
- **"Clear close blockers" is out of My queue again,** because the card shows the blockers. `closeTasks` stays exported in `homeTasks.js` in case the card goes.

## Sources

Close: help.floqast.com articles 360002040092 (Workflow Progress, All Entities), 46447257205787 (To Do List), 360004982052 (Hard Due Dates) · docs.oracle.com NetSuite article_3203353024 and article_3205250261 (Intelligent Close Manager), section_N1455781 (Period Close Checklist) · docs.dualentry.com close-management/month-end-close-checklist · numeric.io/product/close, numeric.io/mcp-use-cases/close-pulse · blackline.com/task-management · docs.rillet.com close checklist intro.

Home: support.ramp.com/introduction-to-homepage · brex.com/support/home-page, brex.com/product-announcements/new-task-overview-page · QuickBooks help L0ryPsyjD_US_en_US (customise home), L2DTB3sTA_GB_en_GB (Needs Attention) · blog.xero.com/product-updates/new-xero-homepage · docs.oracle.com NetSuite section_N581945, N596767, N605338, N633690 · intacct.com dashboard-basics · learn.microsoft.com Business Central role centers, cue colour indicators, headlines · jurnal.id dasbor-performa-bisnis · accurate.id/online.
