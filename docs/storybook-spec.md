# Storybook component spec (measured)

Source: computed styles read from https://storybook.klayworks.ai (packages/ui, Storybook 10.3), 2026-11-28.
Use this to restyle prototype CSS so it matches production. Values are exact; use the CSS variables from `src/index.css` where one exists.

## Colours (hex = Storybook OKLCH converted)

| Role | Value | Variable |
|---|---|---|
| Ink / primary text | #080706 | `--color-text-primary`, `--color-system-ink` |
| Dark text (secondary, tab inactive, filter button text) | #535151 | `--color-text-secondary`, `--color-system-dark` |
| Gray text (table header, badge neutral, chip inactive, modal body) | #717171 | `--color-text-tertiary`, `--color-system-gray` |
| Sky (hint text, disabled text, placeholder) | #B2B2B2 | `--color-text-disabled`, `--color-system-sky` |
| Border (everything: inputs, cards, tables, secondary buttons) | #EDEDED | `--color-border-default`, `--color-surface-border` |
| Action blue (primary button, links, checkbox on) | #1A46C8 | `--color-action` |
| Action hover | #1338A8 | `--color-action-hover` |
| Action wash (info badge bg, chip active bg, switch off track) | #EBF0FD | `--color-action-wash` |
| Action subtle (chip active border) | #C8D8FA | `--color-action-subtle` |
| Ghost button bg | rgba(26,70,200,.10) | — |
| Brand (active tab, tab counter, brand badge text) | #B83D08 | `--color-brand` |
| Brand wash (brand badge bg) | #F7EDE5 | `--color-brand-wash` |
| Page bg | #FBF8F5 | `--color-surface-base` |
| Card / input / modal bg | #FFFFFF | `--color-surface-raised` |
| Sunken (table header row bg) | #F4F0EB | `--color-surface-sunken` |
| Search input bg | #FEFBF9 | `--color-surface-base-light` |
| Neutral badge bg | #F8F7F5 | `--color-surface-light` |
| Disabled chip bg / tab counter inactive bg | #EDEDED | `--color-border-default` |
| Overlay (modal + sheet backdrop) | rgba(26,24,20,.60) | — |
| Success text / surface | #166638 / #E8F5EE | `--color-success-*` |
| Warning text / surface | #7A4D00 / #FDF3E0 | `--color-warning-*` |
| Danger text / surface | #A02020 / #FBF0F0 | `--color-danger-*` |

## Shadows / radius

- `--shadow-1`: `0 1px 2px 0 #1c25360f, 0 2px 8px -1px #1c253614` (cards, popovers)
- `--shadow-2`: `0 2px 6px -1px #1c253612, 0 6px 20px 0 #1c25361a` (toast)
- `--shadow-3`: `0 4px 10px -1px #1c253614, 0 12px 36px -4px #1c25361f` (modal, sheet)
- Radius: 6px (inputs, selects, checkbox, xs button), 10px (buttons, banners, search input), 14px (table container, sheet, large button), 20px (modal, toast), 999px (badges, chips, tab counters, switch).

## Font

Instrument Sans everywhere (mono = Inconsolata for codes/amounts). Sizes used: 10 / 12 / 14 / 16 / 20px only.
Line-heights: 10→16px, 12→20px, 14→22px, 16→26px, 20→28px.
Weights: 400 body, 500 buttons/labels/badges/titles, 700 table headers + banner titles + tab counters.

## Button  (`[data-slot=button]`)

All: font 500, gap 4px, border 1px solid, `display:inline-flex; align-items:center`.

| Size | Height | Padding | Font | Radius |
|---|---|---|---|---|
| xs | 24px | 0 7px | 10px/16px | 6px |
| sm (**default in product list pages & toolbars**) | 34–35px | 7px 11px | 12px/20px | 10px |
| md (modals, forms) | 37px | 7px 15px | 14px/22px | 10px |
| lg | 51px | 12px 20px | 16px/26px | 14px |

Toolbar "Filter"-style button: 32px tall, padding 0 11px, 12px, text #535151, white bg, border #EDEDED, radius 10px.

| Variant | Text | Background | Border |
|---|---|---|---|
| primary | #FFFFFF | #1A46C8 (hover #1338A8) | transparent |
| secondary | #1A46C8 | #FFFFFF | #EDEDED |
| ghost | #1A46C8 | rgba(26,70,200,.10) | transparent |
| fill-white | #1A46C8 | #FFFFFF | transparent |
| destructive | #FBF0F0 | #A02020 | transparent |
| destructive-outline | #A02020 | #FFFFFF | #EDEDED |
| text-link / destructive-link | #1A46C8 / #A02020 | none | none, no padding, height 22px |
| AI | #B83D08 | `var(--linear-background-ai)` (orange→blue 20% gradient over white) | transparent |

Note: primary actions are **action blue, not brand orange**. Brand orange is not a button colour.

## Badge (`[data-slot=badge]`) — pill, radius 999px, font 500, gap 4px

- xs (**used in tables / lists**): height 24px, padding 4px 8px, 10px/16px.
- md: height 30px, padding 4px 8px, 14px/22px.
- Tones (text / bg): success #166638/#E8F5EE · warning #7A4D00/#FDF3E0 · danger #A02020/#FBF0F0 · info #1A46C8/#EBF0FD · neutral #717171/#F8F7F5 · brand #B83D08/#F7EDE5. No border. Not uppercase.

## Chip (`[data-slot=chip]`, filter chips) — pill 999px, 12px/20px 500, height 35px, padding 7px, gap 8px, 1px border

- active: text #1A46C8, bg #EBF0FD, border #C8D8FA
- inactive: text #717171, bg #FFFFFF, border #EDEDED
- disabled: text #B2B2B2, bg #EDEDED, border transparent
- xs: height 23px, padding 3px 7px, 10px/16px

## Input / Select trigger / Textarea

- height 37px, padding 7px 11px, 14px/22px weight 400, text #080706, bg #FFFFFF, border 1px #EDEDED, **radius 6px**.
- Label: 14px/22px 500 #080706, 2px gap to control.
- Hint: 12px/20px #B2B2B2. Error hint: #A02020.
- Table search input: height 32px, padding 7px 11px, bg #FEFBF9, border #EDEDED, radius 10px, text 12px/20px, max-width 400px, search icon gap 8px.

## Checkbox / Switch

- Checkbox 20×20, radius 6px, border #EDEDED, bg white; checked bg + border #1A46C8 with white tick.
- Switch track 40×20, radius 999px, off bg #EBF0FD, **on bg #1A46C8**; thumb 16×16 white with shadow.

## Tabs (`[data-slot=tab]`, underline tabs)

- Row gap 16px, height 32px. (Storybook's default measures 16px/24px, 36px tall; the prototype uses the smaller 14px/22px size — changed 2026-11-28 on user feedback that 16px looked too big. Re-check against `ui-tabs--sizes` when Storybook is reachable.)
- Tab: 14px/22px weight 400, padding 2px 4px 0, border-bottom 2px. Active: text + underline #B83D08. Inactive: text #535151, underline transparent.
- Counter pill: 10px/16px weight 700, height 18px, min-width 18px, padding 0 2px, radius 999px. Active: bg #B83D08 text #FDF3E0. Inactive: bg #EDEDED text #717171.

## Table (`[data-slot=table]`)

- Container: border 1px #EDEDED, radius 14px, overflow hidden, white bg.
- Header row: bg #F4F0EB. Header cell: padding 8px, height 36px, text 10px/16px weight 700 uppercase #717171.
- Body cell: padding 8px (list pages: 4px 8px, row ~56px with two-line content), 12px/20px #080706. Row bg white, row border-bottom 1px #EDEDED.
- Footer: padding 8px, 12–14px text.
- Pagination: small secondary buttons (Previous / Next) 12px, 35px.

## Modal (`role=dialog`)

- Panel: white, radius 20px, `--shadow-3`, width 360 (sm) / 480 (md) / 640 (lg). Body padding 24px.
- Title: 20px/28px weight 500 #080706. Body text: 14px/22px #717171.
- Footer: bg #FBF8F5, border-top 1px #EDEDED, padding 19px 24px 20px, gap 12px, buttons right-aligned, md buttons (secondary then primary).
- Overlay: rgba(26,24,20,.60).

## Sheet (right drawer)

- Panel: white, radius 14px, inset 8px from viewport edges (max-width calc(100% - 16px)), `--shadow-3`, width 360+ .
- Header: brand gradient artwork (`--brand-gradient` = `src/assets/brand/klay-gradient-bg-1920x1080.jpg`, Slate Blue → Terra with grain, `center 55% / cover`, same image as the top bar; updated 2026-11-29 from the old `linear-gradient(90deg,#5B1C01 0%,#A03206 100%)`), padding 8px 20px, min-height 64px; title 16px/26px 500 **white**, subtitle white 12px at ~80%.
- Footer: bg #FBF8F5, border-top 1px #EDEDED, padding 12px 20px, gap 12px.
- Overlay: rgba(26,24,20,.60).

## Toast

- White, border 1px #EDEDED, radius 20px, padding 15px, gap 16px, width 400px, `--shadow-2`. Title 16px/26px 500 #080706, body 14px/22px #717171. Coloured status icon on the left.

## Banner (inline alert)

- Radius 10px, padding 12px, gap 8px, bg = tone surface, text = tone text, no border.
- Title 14px/22px weight 700; description 12px/20px.

## App shell (Shell/App Shell) — applied 2026-11-28 (`src/layout/shell.css`, `GlobalHeader.jsx`, `Sidebar.jsx`)

Prototype-only controls live in the header: April Close period pill (Storybook "period pill" variant), Ask Klay, notifications, and the demo persona switcher in the user-menu slot.

- Top header: full width, 56px tall, padding 0 20px, brand gradient with grain; white KLAY logo + a "Today: <date>" pill (white text, translucent white bg, radius 10px).
- Below it, the app body is a card with radius 14px 14px 0 0, bg #FBF8F5.
- Sidebar: 204px wide, bg #F4F0EB (sunken), padding 20px 12px 20px 20px, gap 16px. Entity switcher at top (entity logo + name 12px 500).
- Group label: 10px/16px 700 uppercase #B2B2B2, padding 0 8px.
- Nav item: height 28px, padding 4px 8px, radius 10px, gap 8px, label 12px/20px 400 #535151. Active: bg #F4E6DB (brand subtle), text #B83D08 weight 500.

## Page header (product, `[data-slot=page-title]`)

- Page title: **Instrument Sans 24px/32px weight 500**, #080706, no letter-spacing tricks. (Not Playfair — the serif is for the logo/marketing only.)
- Subtitle under it: 12px/20px #717171, 4px gap.
- Primary CTA top-right as **sm primary button** (12px, 35px, action blue). Secondary actions as sm secondary.
- Section headings inside a page: 16px/26px weight 500.

## Brand layer (KLAY—Brand Assets, Google Drive, applied 2026-11-28)

Decided with the PM: brand palette on **brand surfaces only**; product components keep the Storybook colours above.

- **Palette tokens** (`src/index.css`): Terra `--color-terra` #A35139 · Slate Blue `--color-slate-blue` #182D52 · Kaolin `--color-kaolin` #F8F3E8 · Celadon `--color-celadon` #B5DECB · `--color-terra-wash` #F3E5DF.
- **Fonts:** Geist (brand FONTS folder) via Google Fonts is `--font-sans` for all UI text. **Faculty Glyphic** (the flared display face in the brand palette artwork, identified with the PM) is `--font-heading`, weight 400 only, used for page titles, the Command Center greeting, modal/drawer titles, empty-state titles and the ⌘J launcher greeting. Mono stays Inconsolata (no brand mono supplied). Playfair kept only for bank/avatar letter marks.
- **Logo:** official horizontal Kaolin logo, inline SVG in `GlobalHeader.jsx`, 24px tall.
- **Top bar:** brand gradient artwork `src/assets/brand/klay-gradient-bg-1920x1080.jpg` (Slate Blue → Terra, grain), full width, shifted so the 56px bar shows the blue-to-terra band. Header text/pills in Kaolin.
- **Shell accents:** sidebar active item = Terra text on Terra wash; avatar = Terra on Kaolin.
- **Klay AI accent = Celadon:** tokens `--klay-ai` (#B5DECB), `--klay-ai-wash` (#E9F5EF), `--klay-ai-wash-hover`, `--klay-ai-ink` (Slate Blue). `--linear-background-ai` now resolves to the Celadon wash. Applied to Ask Klay icon, ⌘J launcher, AI search icon/hint, parsed AI chips, AI summary eyebrow, AI subtitle strip, Klay bar, AI chat drawer avatars/send, AI-filled chips and banners, `.btn-ai`, `.btn-klayai`, `.badge-ai`. `--ai-surface` is NOT AI-only (used as info blue) and was left unchanged.
- **CTAs = Slate Blue (decided 2026-11-29, option B).** The action token family now maps to the brand: `--color-action` #182D52, `-hover` #0F1F3C, `-mid` #4A5B7A, `-subtle` #C5CCD9, `-wash` #E8EBF1, ghost bg rgba(24,45,82,.10), focus rings rgba(24,45,82,…). `--ai-surface`/`--ai-border` (used as info/selected tints) follow the wash/subtle values. Text links are underlined (see "TEXT LINKS" block at the end of `src/index.css`); table document numbers and figures are exempt. Klay AI buttons stay Celadon. This diverges from production Storybook (#1A46C8) — confirm with design/engineering; in production it's the same single token.
