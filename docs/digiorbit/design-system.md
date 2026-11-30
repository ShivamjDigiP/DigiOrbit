# DigiOrbit: Design system

*Owner: UI/UX designer. Build target for the frontend team in Stage 1. This expands [03-ux.md §6](03-ux.md#6-design-system-upgrade) into a spec you can build without guessing. If the two disagree, this file wins for visuals; 03-ux wins for information architecture and flows.*

Tokens live in [`app/design-tokens.css`](../../app/design-tokens.css). Nothing imports it yet. Step 1 of the migration (§2.9) wires it in.

**The reference** is the Team overview theme the user picked:
- a near-black page with thin-bordered cards, 16px corners and subtle glass
- violet as the brand colour, with teal, amber and coral for data
- a floating icon rail on the left and a slim header
- one data-notes banner, then KPI cards with sparklines or rings, then "What is going on" tiles and the "Worth a look" list

Everything below recreates that look.

---

## 0. Contents
1. Principles and product rules
2. Tokens
3. Shell: rail, header, content, mobile
4. Component inventory (`components/ui/`)
5. Page layouts: team pages and the person page
6. Admin pages (wireframes)
7. Copy and number formatting
8. Accessibility
9. PR checklist
10. Icons

---

## 1. Principles and product rules

These rules are part of the design, so the components enforce them where they can.

| Rule | What it means in the UI | Enforced by |
|---|---|---|
| **People are never scored, ranked, rated or compared side by side** | No leaderboards, podiums, "top N", medals, or rank numbers next to names. | `Table` with `rowsArePeople` (§4.13), review |
| **People lists are A to Z** | Every list of people (tables, "Worth a look", pickers, avatars in a stack) is sorted by display name with `localeCompare(…, { sensitivity: "base" })`. | `sortPeople()` helper in `components/ui/people.ts` |
| **No share-of-X between people** | Never "Priya did 32% of the team's tasks". A split bar inside *one* person or *one* project (frontend vs backend) is fine. | review |
| **No bars relative to the busiest person** | Per-row sparklines and bars are scaled to that row's **own** maximum, never to the column maximum. No in-cell bars in people tables. | `Sparkline` scales to its own values; `Table` bans bar cells when `rowsArePeople` |
| **Deltas are neutral** | "12 more than the period before", in `--text-muted`. No arrows, no green or red, no ▲▼. | `Delta` component (§4.4) is the only way to show a change |
| **Lines of code are never shown** | No LOC, additions or deletions anywhere, including tooltips. | review, `tests/no-scoring.test.ts` |
| **AI never invents numbers** | AI text shows only numbers that come from the data, with evidence chips. | 03-ux §5 |
| **Real data only** | No demo, placeholder or sample numbers in the product. Skeletons are grey shapes, never fake values. | `Skeleton` has no text slot |
| **The mirror rule** | A person's own page is exactly what their manager sees, with a "This is what your manager sees" note. | one `PersonPage` component for both routes |
| **Colour never judges** | A KPI colour names the metric (§2.1.4) and is the same on every page. Amber marks something worth a conversation. Coral marks errors in *systems*, never in people. | metric colour map |

Two more working rules:
- **Order of a page:** header, then banner, then KPI row, then summaries and charts, then lists and tables.
- **Every number is traceable.** A KPI has a "How counted" popover. Later it also opens the Evidence drawer (03-ux §5).

---

## 2. Tokens

All tokens are CSS custom properties on `:root`.
- **Dark** is the default and the main design.
- **Light** applies under `:root[data-theme="light"]`.
- The existing `useTheme` resolves "auto" to one of the two and sets `data-theme` on `<html>`.
- Both themes are fully defined and AA-checked. Dark ships first; the theme switch can stay off until Stage 1 QA has checked light.

### 2.1 Colour

#### 2.1.1 Surfaces and lines
| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#08090d` | `#f4f5f9` | Page background. It carries two faint radial glows (`--page-glow-1/2`). |
| `--surface-1` | `#101218` | `#ffffff` | Solid card. Tables and long text always sit on this. |
| `--surface-2` | `#161922` | `#f0f1f6` | Tiles inside a card, inputs, table header row. |
| `--surface-3` | `#1c1f2a` | `#ffffff` | Popovers, menus, drawers. Solid, never glass. |
| `--surface-glass` | `rgb(22 25 34 / .72)` | `rgb(255 255 255 / .82)` | Rail, header, KPI cards, banner. Always used with `backdrop-filter: var(--blur-glass)`. |
| `--surface-hover` / `--surface-pressed` | white 4% / 7% | ink 4% / 7% | Row and button hover and press. |
| `--scrim` | `rgb(3 4 8 / .72)` | `rgb(20 22 40 / .4)` | Behind drawers and modals. |
| `--border` | white 8% | ink 10% | Card outlines and dividers (decorative). |
| `--border-strong` | white 14% | ink 16% | Rail, header, popovers. |
| `--border-control` | white 36% | ink 50% | Inputs, selects and ghost buttons. Meets 3:1 against the surface (WCAG 1.4.11). |

**Glass is used only on chrome and hero cards** (rail, header, banner, KPI cards), where text is short and large. Section cards with lists or tables use `--surface-1`.

#### 2.1.2 Text
| Token | Dark | Light | Contrast on surface-1 (dark / light) | Use |
|---|---|---|---|---|
| `--text` | `#eceef6` | `#141628` | 16.2 / 17.9 | Body, values, names |
| `--text-muted` | `#a1a7bb` | `#525870` | 7.8 / 7.0 | Labels, sub-text, table secondary |
| `--text-subtle` | `#6e7489` | `#7a8098` | 4.0 / 3.9 | **Only** placeholders, text of 18px or more, and decoration. Never for information at 12–14px. |
| `--text-on-accent` | `#0c0a1f` | `#ffffff` | 5.9 / 6.3 (on `--accent-fill`) | Text on primary buttons |

#### 2.1.3 Accent (violet)
| Token | Dark | Light | Use |
|---|---|---|---|
| `--accent` | `#9384ff` | `#5a46dc` | Links, focus rings, selected states, AI. 6.2:1 / 6.3:1 on surface-1. |
| `--accent-fill` | `#8b7bff` | `#5a46dc` | Solid primary button background. |
| `--accent-tint` | violet 16% | violet 10% | Active rail square, selected chip, active tab. |
| `--accent-tint-strong` | violet 26% | violet 18% | Hover on an active item. |
| `--accent-glow` | ring + 18px glow | softer | The AI sparkle in the rail, and the Ask AI button. Never on data. |

Violet is the **only interactive colour**. The data colours below are never used for buttons or links.

#### 2.1.4 Data colours
| Token | Dark | Light | Text-safe ink (light) | Role |
|---|---|---|---|---|
| `--viz-1` = `--accent-fill` | `#8b7bff` | `#5a46dc` | `--ink-violet #4c39c4` | series 1 |
| `--viz-2` = `--teal` | `#3ddbb5` | `#087058` | `--ink-teal #075f4b` | series 2 |
| `--viz-3` = `--sky` | `#74b9ff` | `#2563a8` | `--ink-sky #1f5694` | series 3 (replaces the hard-coded `#6fb7ff`) |
| `--viz-4` = `--amber` | `#ffb547` | `#995700` | `--ink-amber #844a00` | series 4, and **attention** |
| `--viz-5` = `--pink` | `#f293d2` | `#a8327f` | `--ink-pink #8f2a6c` | series 5 (replaces `#c58bff`) |
| `--viz-6` = `--slate` | `#9aa3c2` | `#4f5878` | n/a | series 6, "other" |
| `--coral` | `#ff7a8c` | `#bb2d48` | `--ink-coral #a3243e` | **errors only** (failed sync, form errors). Not a series colour. |
| `--viz-track` | white 8% | ink 8% | n/a | Empty part of rings and bar tracks |

In dark, every `--ink-*` equals its data colour. In light, pill text uses `--ink-*` because the pill sits on a tinted fill. All inks pass 4.5:1 on a 12% tint over `--surface-2`.

**Status aliases** (systems and data quality only): `--attention` (amber), `--critical` (coral), `--info` (sky) and `--ok` (teal, for "Connected" and "Synced").

**Metric colours** are fixed, so a number has the same colour everywhere. Export them from `components/ui/metricColor.ts`:

| Metric | Token |
|---|---|
| Tasks finished / completed | `--teal` |
| Finished on time (rate) | `--accent` |
| Open now / assigned | `--sky` |
| Commits | `--accent` |
| PRs merged | `--teal` |
| PRs open now | `--sky` |
| Reviews given | `--pink` |
| Meetings, stories and other template signals | `--slate`, unless the template sets one |
| Anything "overdue" or "past due" | not a big number: it appears as an **amber pill** |

Amber and coral are never used as a KPI value colour. This drops today's coral "Open now" when something is overdue, and the amber "PRs open".

**Pill fill:** `color-mix(in srgb, var(--amber) var(--pill-tint), transparent)`. `--pill-tint` is 14% in dark and 12% in light.

#### 2.1.5 Contrast evidence
Ratios were computed with the WCAG 2.x formula.

| Pair | Dark | Light |
|---|---|---|
| `--text-muted` on `--surface-2` | 7.3 | 6.2 |
| `--accent` on `--surface-2` | 5.8 | 5.6 |
| amber ink on amber pill over surface-1 | 8.1 | 5.3 (over surface-2) |
| coral ink on coral pill | 6.1 | 5.3 |
| teal ink on teal pill | 8.2 | 5.6 |
| `--border-control` on `--surface-2` / white | 3.3 | 3.4 |
| focus ring `--accent` on `--bg` | 6.6 | 5.8 |

Check new pairs against these numbers before adding them.

### 2.2 Typography
**Font:** Geist (already loaded in `app/layout.tsx`). Use `--font-body` and `--font-code`. Every number uses `font-variant-numeric: tabular-nums`.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `--fs-label` | 12px / 16px, uppercase, tracking `0.06em` | 500 | KPI labels, section titles, table headers |
| `--fs-small` | 13px / 18px | 400 | Sub-text, secondary line in a row, pills (pill: 12px/500) |
| `--fs-body` | 14px / 21px | 400 | Default |
| `--fs-lead` | 16px / 24px | 500 | Card titles in admin, drawer titles. All inputs on phones (stops iOS zoom). |
| `--fs-title` | 20px / 24px, tracking `-0.01em` | 500 | Page title in the header |
| `--fs-stat` | 24px / 28px | 300 | Numbers in "What is going on" tiles |
| `--fs-kpi` | 32px / 36px (28px under 640px) | 300 | KPI values |

- **The smallest text is 12px.** The 10–11px labels used today go.
- **Never use bold for emphasis in running text.** Use `--text` against `--text-muted` instead.

### 2.3 Spacing
The scale is on a 4pt grid: `--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-12` 48, `-16` 64.

| Layout token | Value |
|---|---|
| `--card-pad` | 20px (`--card-pad-sm` 16px under 640px) |
| `--grid-gap` | 16px between cards in a row |
| `--section-gap` | 24px between rows of cards |
| `--gutter` / `--gutter-lg` | 16px under 768px / 32px from 768px |
| Inside a card | 16px between the title row and content; 12px between list rows |

With Tailwind, use the default spacing utilities (`gap-4`, `p-5`, `mt-6`), which match the scale. Don't use `gap-3.5`, `mb-5` and similar off-scale steps between sections.

### 2.4 Radius
| Token | Value | Use |
|---|---|---|
| `--radius-xs` | 6px | Tiny tags, inline focus outline |
| `--radius-sm` | 8px | Chips inside cards, table row hover |
| `--radius-md` | 12px | Inputs, square buttons, tiles, the rail's active square, popover items |
| `--radius-lg` | **16px** | Cards, KPI cards, banner, popovers (the reference look) |
| `--radius-xl` | 24px | Drawers, bottom sheets, modals |
| `--radius-full` | pill | Pills, avatars, pill buttons, the rail, the bottom nav, the search field |

The `.glass` class in `globals.css` changes from 20px to `var(--radius-lg)`.

### 2.5 Elevation and glass
| Level | Token | Used by |
|---|---|---|
| 0 | `--shadow-0` | Tiles inside cards, table rows |
| 1 | `--shadow-1` | Cards (border + soft shadow) |
| 2 | `--shadow-2` | Rail, popovers, menus, header when scrolled |
| 3 | `--shadow-3` + `--scrim` | Drawers, modals, bottom sheets |

- **Glass recipe:** `background: var(--surface-glass); backdrop-filter: var(--blur-glass); border: 1px solid var(--border-strong);`
- **Fallback:** if `backdrop-filter` is unsupported, or the user turns on "Lite visuals", use `--surface-1`.
- **The pointer spotlight** (`.glass::after`) stays on KPI cards only.

### 2.6 Motion
| Token | Value | Use |
|---|---|---|
| `--dur-fast` | 120ms | Hover, press, colour changes |
| `--dur-base` | 200ms | Popover and tooltip enter, tab change |
| `--dur-slow` | 320ms | Drawer and sheet slide |
| `--ease-out` | `cubic-bezier(.22,1,.36,1)` | All of the above |

- Wrap the app in `<MotionConfig reducedMotion="user">`.
- Numbers **don't count up** from 0 on a period change. If `CountUp` stays, it animates once, on first view, from the previous value.
- Sparklines draw once (300ms) and don't re-animate on refetch.
- The Sync icon spins only while syncing, and not at all under reduced motion, where the label alone says "Syncing…".

### 2.7 Layout tokens
| Token | Value |
|---|---|
| `--header-h` | 64px |
| `--rail-w` | 64px |
| `--rail-item` | 44px hit target (the icon square is 40px) |
| `--rail-inset` | 16px |
| `--content-max` | 1360px |
| `--bottom-nav-h` | 64px (plus `env(safe-area-inset-bottom)`) |

**Breakpoints** (Tailwind defaults; CSS variables cannot be used in media queries):

| Name | Width |
|---|---|
| `sm` | 640 |
| `md` | 768 |
| `lg` | 1024 |
| `xl` | 1280 |
| `2xl` | 1536 |

**Layers:**

| Token | Value |
|---|---|
| `--z-sticky` | 20 |
| `--z-rail` | 30 |
| `--z-header` | 40 |
| `--z-popover` | 50 |
| `--z-drawer` | 60 |
| `--z-toast` | 70 |

### 2.8 Tailwind utilities
`design-tokens.css` declares an `@theme inline` block, so these utilities exist once the file is imported. This was checked by compiling with the repo's Tailwind 4.

| Utility | Token |
|---|---|
| `bg-bg` | `--bg` |
| `bg-surface-1` / `bg-surface-2` / `bg-surface-3` / `bg-surface-glass` | `--surface-1` / `--surface-2` / `--surface-3` / `--surface-glass` |
| `text-fg` / `text-fg-muted` / `text-fg-subtle` | `--text` / `--text-muted` / `--text-subtle` |
| `border-line` / `border-line-strong` / `border-line-control` | `--border` / `--border-strong` / `--border-control` |
| `text-accent`, `bg-accent-fill`, `bg-accent-tint` | accent tokens |
| `text-teal`, `text-amber`, `text-coral`, `text-sky`, `text-pink`, `text-slate` (and `bg-` / `border-`) | data colours |
| `rounded-chip` / `rounded-control` / `rounded-card` / `rounded-sheet` | 8 / 12 / 16 / 24px |
| `shadow-card` / `shadow-pop` / `shadow-modal` | `--shadow-1` / `-2` / `-3` |
| `text-label` / `text-small` / `text-body` / `text-lead` / `text-title` / `text-stat` / `text-kpi` | the type scale |

Prefer these to `text-[var(--muted)]`-style arbitrary values in new code.

### 2.9 Migration from `globals.css`
1. In `app/globals.css`, add `@import "./design-tokens.css";` directly after `@import "tailwindcss";`.
2. Delete the `:root { … }` and `:root[data-theme="light"] { … }` blocks from `globals.css`. The **legacy aliases** at the bottom of `design-tokens.css` (`--fg`, `--muted`, `--violet`, `--glass`, `--glass-border`, `--tint`, `--overlay`, `--g1`, `--g2`, `--shadow`) keep today's components working.
   - **Expect a visual change:** the background moves from navy `#060a18` to near-black `#08090d`. The page glows get fainter, and violet, teal and coral get a little brighter.
3. Replace the hard-coded `#060a18` in `globals.css` (the `html, body { background-color }` rule) with `var(--bg)`. The splash or manifest `theme_color` and `public/sw.js` may also hold the old colour; update them in the same PR.
4. Change `.glass` to radius `var(--radius-lg)`, and give it a `.glass-solid` sibling (surface-1) for section cards.
5. Remove the legacy aliases at the end of Stage 1, once every screen uses `components/ui/`.

---

## 3. Shell

### 3.1 Desktop (≥1024px)
```
 16px
 ┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
 │ [◎] DigiOrbit  ⌄ │ Team overview                    [Everyone ⌄] [All ⌄] [▣ Pick dates] [↻ Sync now] [⌕ Search…  ⌘K] (SJ) │  64px header (glass)
 │     DigiProdigy  │ What the team has been doing. A to Z.                                                    │
 └──────────────────────────────────────────────────────────────────────────────────────────────────────┘
  ╭────╮  ┌────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ◉  │  │ ⚠ 261 tasks from bulk data import excluded from delivery numbers · 8 unmatched GitHub accounts remaining   [Match people →] ✕ │
  │ ▦  │  └────────────────────────────────────────────────────────────────────────────────────────────┘
  │ ⑂  │  ┌ KPI ───────┐ ┌ KPI ───────┐ ┌ KPI ───────┐ ┌ KPI ───────┐ ┌ KPI ───────┐ ┌ KPI ───────┐
  │ ☺  │  │TASKS FINISHED│ │ON TIME     │ │OPEN NOW    │ │COMMITS     │ │PRS MERGED  │ │PRS OPEN    │
  │ ✦  │  │ 1,204  ⌒⌒╱ │ │ 82%   ◔    │ │ 96   ⌒╱⌒  │ │ 3,410 ╱⌒  │ │ 412  ⌒⌒╱  │ │ 18         │
  │ ⚙  │  │ 214 more…  │ │ with a due │ │(15 overdue)│ │ 40 merge… │ │ 31 people  │ │ waiting…   │
  │────│  └────────────┘ └────────────┘ └────────────┘ └────────────┘ └────────────┘ └────────────┘
  │ ⛭  │  ┌ WHAT IS GOING ON ─────────────────────┐ ┌ WORTH A LOOK ───────────────────────────────┐
  ╰────╯  │ ┌ tile ┐ ┌ tile ┐                     │ │ (AR) Asha Rao  (4 open tasks past due)  …   │
  rail    │ └──────┘ └──────┘ …                   │ │ (DK) Deepa K   (2 PRs open over 5 days) …   │
  64px    └───────────────────────────────────────┘ └─────────────────────────────────────────────┘
  floating   charts row …   tables row …
```
- **Content column:** it starts at `--rail-inset + --rail-w + 24px` = **104px** from the left edge. It is centred in the remaining space, up to `--content-max` (1360px), with 32px right padding.
- **Order:** the header spans the full width, and the rail floats below it, aligned with the logo tile.

### 3.2 Icon rail (`components/ui/AppRail.tsx`)
**Shape and position**
- A vertical pill: `width: var(--rail-w)`, `border-radius: var(--radius-full)`, glass recipe, `--shadow-2`, `padding: 12px 0`.
- `position: fixed; left: var(--rail-inset); top: calc(var(--header-h) + 16px);`
- Its height fits the content. It never stretches to the bottom.

**Items** (in this order):

| # | Label | Icon | Route today (03-ux moves these to root) | Visible to |
|---|---|---|---|---|
| 1 | Overview | `overview` | `/cxo` | everyone (an employee sees their own summary) |
| 2 | Projects | `projects` | `/cxo/projects` | everyone |
| 3 | Repositories | `repos` | `/cxo/repos` | everyone |
| 4 | People | `people` | `/cxo/people` | everyone (the list is filtered by policy) |
| 5 | Ask AI | `sparkle` | `/cxo/chat` | everyone |
| 6 | Integrations | `integrations` | `/cxo/integrations` | everyone (non-admins see "My accounts") |
| divider | | | | 1px `--border`, 24px wide, 8px vertical margin |
| 7 | Admin | `admin` | `/admin` | `canManageOrg(ctx)` from `modules/identity/access.ts`. HR also gets it with only Members (read) and Audit log. |

**Item states**
- **Each item:** a 44×44 hit area holding a 40×40 square with `--radius-md` and an icon at 20px with a 1.7 stroke.
- **Idle:** icon `--text-muted`.
- **Hover:** `--surface-hover` square, icon `--text`.
- **Active:** `--accent-tint` square, icon `--accent`, plus `aria-current="page"`. There is no edge bar.
- **Ask AI:** the sparkle icon is always `--accent`. When idle it has a soft glow (`filter: drop-shadow(0 0 6px rgb(139 123 255 / .55))`). When active it uses `--accent-tint` plus `--accent-glow` on the square.
- **Labels:** icons only, so each item has `aria-label` and a **Tooltip** to the right (§4.15). The tooltip shows on hover after 300ms and immediately on keyboard focus.
- **Badges:** a count only for actionable queues (for example "3" to review on Admin, or failed syncs on Integrations). It is a 16px coral or violet dot with a number, never a count of anyone's output.

**Keyboard and semantics**
- The rail is a `<nav aria-label="Main">` with a `<ul>`.
- Tab moves through the items. The arrow keys (Up and Down) also move focus inside the rail; this roving behaviour is optional.

### 3.3 Header (`components/ui/AppHeader.tsx`)
- **Box:** a 64px bar, `position: sticky; top: 0; z-index: var(--z-header)`.
  - It has a glass background and a bottom border of `--border`. It gets `--shadow-2` once the page scrolls more than 4px.
  - Horizontal padding is 16px. Contents are vertically centred.

**Left group**
1. **Logo tile:** a 36×36 square with `--radius-md`, `--surface-2` and a `--border` outline, holding the static orb mark at 22px. Its left edge sits 16px from the viewport, so it lines up with the rail.
2. **Name block:** "DigiOrbit" (14px/500, `--text`) over the org name "DigiProdigy" (12px, `--text-muted`), both from `BRAND.name` and `me.workspace.name`.
3. **Chevron button:** a `chevron-down` icon (16px) in a 28px square button with `aria-label="Organisation menu"`. It opens a `Menu`:
   - the org name (read-only)
   - "Org settings" (admins)
   - "Integrations"
   - Stage 5: the org switcher
4. **Divider:** a vertical 1px `--border` line, 28px tall, with 16px margin on each side.
5. **Page title block:** the title (20px/500, truncate) over one line of subtitle (13px `--text-muted`, truncate, `title` attribute holds the full text). Each page passes these through `usePageHeader({ title, subtitle, filters, actions })`, a context that the page sets.

**Right group** (8px gap, in this order; each one appears only if the page supplies it)
1. **Role filter:** a `Select` with "Everyone" plus each `ROLE_LABEL` in the plural. Team pages only.
2. **Period select:** a `Select` with "All" (default), "Last 30 days", and "Custom" (shown, and selected, only after dates are picked). Pages with a period only.
3. **"Pick dates":** a `DateRangeButton` with a `calendar` icon. It opens the range popover. Once a range is set, its label becomes the range ("3 Nov – 27 Nov").
4. **"Sync now":** a ghost `Button` with a `refresh` icon. Shown when the user may run a sync (the API decides; hide the button if `/api/cxo/sync` would refuse). While syncing, the label is "Syncing…".
5. **Search field:** a `SearchField`, 220px at `xl`, collapsed to a 40px icon button below `xl`. It shows a `Kbd` hint ("Ctrl K", or the command icon + K on Mac) and opens the command palette.
6. **Avatar:** an `Avatar` at 32px inside a 40px button with `aria-label="Account menu"`. Its menu holds:
   - name and email
   - access level and job role, as two separate badges
   - My page
   - My accounts
   - Theme: Auto / Dark / Light
   - Lite visuals
   - Sign out

**Below 1024px**
- The filters (role, period, dates) collapse into one "Filters" chip with a count of active filters, which opens a bottom sheet. Sync moves into the avatar menu.

**Period state**
- The period lives in the URL (`?from=&to=`, or `?days=30`, or nothing for All), so it carries across Overview, People, Person and Projects (03-ux §3).

### 3.4 Content area
- **The banner** (§4.6) is the first child of the content area, 16px below the header.
- **Page sections** follow in rows separated by `--section-gap` (24px). Cards in a row are separated by `--grid-gap` (16px).
- **The freshness stamp** goes at the bottom of every data page: "Synced 12 min ago · Manage sources in Integrations", 13px `--text-muted`. It also appears in the header subtitle when a source is stale.

### 3.5 Mobile (<768px)
```
┌───────────────────────────────┐
│ [◎] Team overview     ⌕  (SJ) │  56px header: logo tile, title, search icon, avatar
│ [Filters · 1]                  │  filters chip row (scrolls with the page)
│ ┌ ⚠ 261 tasks excluded …  ✕ ┐ │  banner: text wraps to 3 lines max, action below
│ └ [Match people →]          ┘ │
│ ┌ KPI ─────┐ ┌ KPI ─────┐     │  KPI grid 2-up, spark/ring under the value
│ └──────────┘ └──────────┘     │
│ What is going on (tiles 2-up)  │
│ Worth a look (list)            │
│ People (cards, not table)      │
│╭─────────────────────────────╮│
││  ◉     ▦     ☺     ✦     ≡  ││  floating bottom nav
│╰─────────────────────────────╯│
└───────────────────────────────┘
```
**Bottom nav**
- The rail becomes a bottom nav: `position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom))`.
- It is 64px tall with `--radius-full`, glass and `--shadow-2`.
- **Five items:** Overview, Projects, People, Ask AI, More. "More" opens a sheet with Repositories, Integrations, Admin, the theme setting and Sign out.
- **Each item:** an icon (22px) over a 11px label. This is the one place an 11px label is allowed, because the icon carries the meaning. Active items use the `--accent` colour and an `--accent-tint` pill behind the icon.

**Rest of the page on phones**
- Page content gets `padding-bottom: calc(var(--bottom-nav-h) + 24px + env(safe-area-inset-bottom))`.
- **Header:** the name block, chevron and subtitle are hidden. The subtitle moves to the first line of content.
- **Tables** turn into stacked cards under 640px (§4.13).
- **Popovers** become bottom sheets under 640px: the date range, How counted, and menus.

Between 768 and 1023px, the desktop rail stays and the header filters collapse into the Filters chip.

---

## 4. Component inventory: `components/ui/`

**Conventions**
- One file per component, with named exports and an `index.ts` barrel.
- Everything takes `className?: string` to extend layout, never to restyle colours.
- Colours come from tokens only. No hex values in `components/ui/`, except `Avatar`'s hash palette, which also uses tokens.
- Icons come from `components/ui/Icon.tsx` (moved from `components/cxo/icons.tsx` and extended; see §10). No text glyphs (✓ ✕ × ↗ → › ✦ ⌘ ▲ ▼) in JSX.
- Client components are marked `"use client"` only when they hold state.

### 4.1 Button
```ts
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "link"; // default "secondary"
  size?: "sm" | "md";            // sm 32px tall, md 40px (44px on touch, pointer: coarse)
  icon?: IconName;               // leading icon, 16px
  iconRight?: IconName;          // e.g. "arrow-right" on "Match people"
  loading?: boolean;             // shows spinner icon, sets aria-busy, keeps width
  href?: string;                 // renders next/link with the same look
};
export function Button(p: ButtonProps): JSX.Element;
export function IconButton(p: Omit<ButtonProps, "icon" | "iconRight"> & { icon: IconName; label: string }): JSX.Element; // label → aria-label + Tooltip
```
| Variant | Look |
|---|---|
| primary | `--accent-fill` background, `--text-on-accent` text, 500. Hover: 8% lighter (`color-mix` with white). Pill radius. |
| secondary | `--surface-2` background, `--border-control` 1px border, `--text`. Hover: `--surface-hover` over it. Pill radius. |
| ghost | Transparent, `--border` 1px, `--text-muted` text that turns `--text` on hover. Used for header actions (Sync now, Pick dates). |
| danger | Transparent, `--coral` border and text, coral 12% fill on hover. Only for destructive admin actions, always followed by a `ConfirmDialog`. |
| link | Text in `--accent`, underlined on hover, no padding. |

Padding is 0 12px (sm) or 0 16px (md). Gap between icon and label: 8px. Disabled: opacity .5, `cursor: not-allowed`. Focus: `box-shadow: var(--focus-ring)`.

**The rainbow gradient primary button** (`linear-gradient(90deg,#7df0d0,#a99bff,#ffd98a)`) is retired, along with `Btn.primaryStyle`.

### 4.2 Card
```ts
type CardProps = {
  as?: "section" | "div" | "article";   // default "section"
  surface?: "solid" | "glass";           // default "solid"; glass only for hero/KPI
  title?: string;                        // uppercase label style, renders <h2>
  hint?: React.ReactNode;                // right of title, muted 13px (e.g. "last 12 weeks")
  actions?: React.ReactNode;             // right side, after hint
  padding?: "md" | "none";               // none for edge-to-edge tables
  children: React.ReactNode;
};
```
- **Box:** radius `--radius-lg`, 1px `--border`, `--shadow-1`, padding `--card-pad`.
- **Title row:** the title (12px/500 uppercase muted) on the left, then hint and actions on the right. 16px below it.
- Replaces both `Section` components.

### 4.3 Kpi
```ts
type KpiProps = {
  label: string;                         // "Tasks finished"; rendered uppercase via CSS, not in the string
  value: number | null;                  // null → "–" and sub says why ("No due dates in this period")
  format?: "count" | "percent" | "hours" | "days"; // count uses fmt(): 1,204 / 12.4k
  metric: MetricKey;                     // picks the value colour from metricColor.ts
  visual?: { kind: "spark"; values: number[] } | { kind: "ring"; ratio: number } | null;
  pill?: { text: string; tone: PillTone; icon?: IconName };   // e.g. { text: "15 overdue", tone: "attention" }
  sub?: React.ReactNode;                 // muted line when there is no pill (or under it)
  delta?: { now: number; before: number; unit: string };      // rendered by <Delta>, neutral
  howCounted?: HowCountedText;           // shows the info IconButton next to the label
  href?: string;                         // whole card becomes a link (Evidence drawer later)
  period: string;                        // "everything on record" | "3 Nov – 27 Nov"; used in aria-label
};
```
**Layout** (glass card, radius 16px, padding 20px, min-height 128px)
```
┌──────────────────────────────────────┐
│ TASKS FINISHED (i)                   │  label 12px/500 uppercase --text-muted, info button 20px
│                                      │
│ 1,204                    ╱╲_╱‾╲_╱•   │  value 32px/300 metric colour, tabular │ visual 72×32 (spark) or 44×44 (ring), vertically centred on the value
│ (15 overdue)                         │  pill (8px below value) OR sub-text 13px muted
└──────────────────────────────────────┘
```
- **Sparkline:** 72×32, stroke 1.75px in the metric colour, with a 2.5px dot on the last point.
  - It is scaled to its own min and max, never to other cards or people.
  - With fewer than two points, or all zeros, it renders nothing. It never shows the text "no data" inside a KPI.
- **Ring:** 44px diameter with a 4px stroke. The track uses `--viz-track` and the arc uses the metric colour. It starts at 12 o'clock and goes clockwise.
  - The percentage is the KPI value, so the ring holds no text.
  - Use it **only for rates** of one person, team or project (on time, for example), never as a share between people.
- **Value:** `null` shows "–" in `--text-muted`.
- **Screen readers:** the value element gets `aria-label="{label}: {value formatted} {unit}, {period}"`. The visual is `aria-hidden` because the number already says it.
- **Grid:**

  | Width | Columns |
  |---|---|
  | under 768px | 2 |
  | 768–1279px | 3 |
  | 1280px and up | 6 |

  This applies on Team overview, which has 6 KPIs. The Person page uses 4–6 from the template, in the same grid. **Note:** 03-ux §8 caps rows at 4 KPIs. The reference shows a full row, so this spec allows 6 at ≥1280px. Reconcile with the UX owner.

### 4.4 Delta (inside Kpi or alone)
```ts
function Delta(p: { now: number; before: number; unit: string /* "tasks" */ }): JSX.Element;
```
It renders a 13px `--text-muted` line:

| Case | Text |
|---|---|
| now > before | "214 more tasks than the period before" |
| now < before | "12 fewer tasks than the period before" |
| equal | "Same as the period before" |
| period = All | nothing |

There is no icon, no sign colour and no arrow.

### 4.5 Pill
```ts
type PillTone = "neutral" | "accent" | "attention" | "critical" | "info" | "ok";
type PillProps = { tone?: PillTone; icon?: IconName; size?: "sm" | "md"; children: React.ReactNode };
```
- **Box:** sm is 20px tall with 0 8px padding; md is 24px tall with 0 10px. Text is 12px/500, radius full.
- **Fill:** the tone colour at `--pill-tint`. Text is the matching `--ink-*`. There is no border.
- **neutral:** `--surface-2` fill with `--text-muted` text.
- **Tones:**

  | Tone | Use |
  |---|---|
  | attention | amber: "15 overdue", "4 open tasks past due" |
  | critical | coral: "Sync failed" |
  | ok | teal: "Connected" |
  | info | sky: "Partial" |
  | accent | violet: "AI", "You" |

- **Rule:** attention and critical never label a *person* as a whole. They label a fact ("4 open tasks past due"), never a state like "At risk" or "Behind".

### 4.6 Banner (data notes)
```ts
type BannerItem = { key: string; text: React.ReactNode; tone: "info" | "attention" | "critical" };
type BannerProps = {
  items: BannerItem[];                   // joined with " · " in one line
  action?: { label: string; href?: string; onClick?: () => void }; // one button, the most useful fix
  dismissKey: string;                    // sessionStorage key; include a hash of item keys so new notes reappear
  onDismiss?: () => void;
};
```
- **One banner per page, combining every data note.** Today's 4 separate boxes (partial sync, bulk import, unmatched accounts, failed sync) become one.
- **Tone** is the most severe item's tone: critical, then attention, then info.
- **Box:** glass, radius 16px, padding 12px 16px, with a 1px border in the tone colour at 35%.
- **Layout:** a `warning` icon (20px, tone colour; `info` icon for info tone), then the text (14px `--text`, with segments separated by " · " in `--text-muted`), then the action (`Button variant="secondary" size="sm" iconRight="arrow-right"`), then the close `IconButton icon="close" label="Hide these notes"`.
- **Copy example:** "**261 tasks** from bulk data import excluded from delivery numbers · **8 unmatched GitHub accounts** remaining" with the action "Match people".
- **Semantics:** `role="status"`, not `alert`, because it isn't urgent. Critical sync failures that the user can act on keep a separate `ErrorBox` with `role="alert"` above the banner.
- **Dismissal** lasts for the browser session (wrap `sessionStorage` in try/catch). If the item keys change, the banner comes back.
- **Mobile:** the text wraps to at most 3 lines with a "Show all" toggle, and the action moves under the text.

### 4.7 Avatar
```ts
type AvatarProps = { name: string; id?: string; src?: string | null; size?: 24 | 32 | 40 | 56; decorative?: boolean };
```
- **Shape:** a circle. With `src`, it shows the image (`alt=""` when `decorative`, otherwise the name).
- **Without an image:** initials (`initials()` from today's `ui.tsx`) in 500 weight at 0.4 × the size.
  - **Colour:** the tint is picked by a stable hash of `id ?? name` across `--viz-1…6`. Background is the colour at 22%, text is the matching ink. The colour means nothing about the person.
- **Retired:** the teal-violet gradient avatar and the conic ring around it on the Person page.
- **AvatarStack:** at most 4, sorted A to Z, with "+N" for the rest.

### 4.8 Select
```ts
type SelectProps<T extends string> = {
  label: string;                          // visually hidden unless showLabel; always the accessible name
  value: T; options: { value: T; label: string }[];
  onChange: (v: T) => void; showLabel?: boolean; size?: "sm" | "md";
};
```
- **Today:** a styled native `<select>` (keyboard and screen-reader friendly).
  - Pill or `--radius-md` box, 36px tall (40px on touch), 1px `--border-control`, `--surface-2` background, `chevron-down` icon on the right at 16px, padding 0 32px 0 12px.
  - Use `appearance: none`. Colour `<option>`s with `background: var(--surface-3); color: var(--text)`, never `bg-slate-900`.
- **Later** (`Listbox`): a custom popover listbox (`role="listbox"`) for selects that need icons.

### 4.9 DateRangeButton
```ts
type Period = { from: number; to: number } | null;   // same type as components/cxo/PeriodPicker.tsx
type DateRangeButtonProps = { value: Period; onChange: (p: Period) => void; max?: number /* today */ };
```
- **The button:** ghost `Button` with the `calendar` icon. It reads "Pick dates", or the range ("3 Nov – 27 Nov 2026"), and has `aria-haspopup="dialog"` and `aria-expanded`.
- **The popover:**
  - A `--surface-3` box, radius 16px, `--shadow-2`, width 296px, padding 16px.
  - Two native `type="date"` fields labelled "From" and "To", with validation text in coral and `role="alert"`.
  - Buttons: primary "Show this period" and ghost "Cancel".
  - Esc closes it and focus returns to the button.
- **The period select** shows "Custom" while a range is active. Choosing "All" clears the range.
- **Under 640px** it becomes a bottom sheet.
- The logic is reused from `PeriodPicker.tsx` (`startOfDay`, `endOfDay`, `periodQuery`).

### 4.10 SearchField
```ts
type SearchFieldProps = { placeholder?: string /* "Search…" */; onOpenPalette: () => void; compact?: boolean };
```
- **Look:** a pill 36px tall and 220px wide, with `--surface-2`, a 1px `--border`, a `search` icon at 16px, placeholder text in `--text-subtle`, and a `Kbd` hint on the right.
- It acts as a button: clicking it, or pressing Ctrl/Cmd+K anywhere, opens the command palette.
- **Compact** is a 40px circle `IconButton` with `label="Search"`.
- **`Kbd`:** 20px tall, `--radius-xs`, 1px `--border`, 12px `--text-muted`. On Mac it shows the `command` icon + "K". Detect Mac with `navigator.userAgentData?.platform ?? navigator.platform`, after mount, to avoid hydration mismatch.

### 4.11 Tabs, SegmentedControl, FilterChips
```ts
function Tabs(p: { label: string; tabs: { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void }): JSX.Element;
function SegmentedControl<T extends string>(p: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }): JSX.Element;
function FilterChips<T extends string>(p: { label: string; options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void }): JSX.Element;
```
- **Tabs:** `role="tablist"` and `role="tab"` with `aria-selected`. Arrow keys move between tabs and Home/End jump.
  - The active tab has a 2px `--accent` underline and `--text`. Idle tabs are `--text-muted`.
  - 14px/500, 40px tall. The `count` shows as a neutral Pill.
  - On the Person page the tab bar is sticky under the header (`top: var(--header-h)`).
- **SegmentedControl:** a `--surface-2` track with radius full. The selected segment is `--surface-3` with `--shadow-1`. It is a `role="radiogroup"`. Use it for 2–4 options, like Tasks | Code on mobile.
- **FilterChips:** buttons with `aria-pressed`, pill-shaped, 32px tall.
  - Pressed: `--accent-tint` fill, `--accent` text and 1px border at 40%.
  - Idle: 1px `--border` and `--text-muted`.
  - Replaces `.chip`.

### 4.12 Tooltip and HowCounted
```ts
function Tooltip(p: { content: string; side?: "right" | "top" | "bottom"; children: React.ReactElement }): JSX.Element;
type HowCountedText = { counts: string; leavesOut: string; source: string };
function HowCounted(p: { metric: string; text: HowCountedText }): JSX.Element;
```
- **Tooltip:**
  - Short labels only, no interactive content. It appears after a 300ms hover, immediately on focus, and hides on Esc or blur.
  - Box: `--surface-3`, 1px `--border-strong`, radius 8px, 12px text, padding 6px 8px, `--shadow-2`.
  - Linked with `role="tooltip"` and `aria-describedby`.
- **HowCounted:**
  - An `IconButton icon="info" size="sm" label="How {metric} is counted"`. It opens a **non-modal popover** on click, tap or Enter (not hover), with `role="dialog"` and `aria-label`.
  - Box: 280px wide, radius 16px, `--surface-3`, padding 16px.
  - It holds three labelled lines: **What it counts**, **What it leaves out**, **Where it comes from**.
  - Esc or an outside click closes it, and focus returns to the button.
  - The text comes from the signal definition (`modules/people/templates.ts` `SIGNALS`), so it is written in one place.
  - Replaces native `title` hints.

### 4.13 Table
```ts
type Column<R> = {
  key: string; header: string; align?: "left" | "right";
  cell: (row: R) => React.ReactNode;
  sortValue?: (row: R) => string | number;   // omit = not sortable
  numeric?: boolean;                          // tabular-nums, right aligned
  hideBelow?: "sm" | "md" | "lg";             // drop secondary columns on narrow screens
  mobile?: "title" | "subtitle" | "meta" | "hidden"; // role in the stacked card layout
};
type TableProps<R> = {
  caption: string;                            // visually hidden, names the table for screen readers
  columns: Column<R>[]; rows: R[]; rowKey: (r: R) => string;
  rowsArePeople?: boolean;                    // turns on the people rules below
  defaultSort?: { key: string; dir: "asc" | "desc" };
  rowHref?: (r: R) => string;                 // whole row clickable (the name cell holds the real <a>)
  empty?: React.ReactNode;                    // an <EmptyState>
  loading?: boolean;                          // renders <Skeleton variant="table">
};
```
- **Look:** inside a solid Card with `padding="none"`.
  - **Header row:** `--surface-2`, 12px/500 uppercase `--text-muted` labels, 40px tall.
  - **Rows:** at least 52px tall with a 1px `--border` top, and `--surface-hover` on hover.
  - **Cells:** padding 12px 16px.
  - The header is sticky inside a scrolling card.
- **Sorting:** a sortable header is a `<button>` with a `chevron-up` or `chevron-down` icon, and `aria-sort` on the `<th>`.
- **When `rowsArePeople` is true:**
  - The default sort is the name, A to Z. It throws in development if `defaultSort` names any other column.
  - **Numeric columns can't be sorted.** `sortValue` is ignored on `numeric` columns, so nobody can sort people by output. Text columns (name, role, manager) can be sorted.
  - No bar or progress cells. Per-row `Sparkline`s are allowed and scale to the row's own values.
  - No row numbers, no "#" column, no medals.
- **Under 640px**, each row becomes a stacked card (radius 12px, `--surface-2`, padding 12px):
  - `title` (with avatar) on the first line
  - `subtitle` under it, muted
  - `meta` columns as a 2-column `<dl>` of label and value
  - `hidden` columns dropped
- **Replaces** the 8+ hand-written tables.

### 4.14 EmptyState, ErrorBox, Skeleton
```ts
type EmptyStateProps = {
  variant: "not-connected" | "not-linked" | "nothing-in-period" | "no-matches" | "no-access";
  title?: string; body?: React.ReactNode;       // defaults per variant below
  action?: { label: string; href?: string; onClick?: () => void };
};
function ErrorBox(p: { message: string; onRetry?: () => void }): JSX.Element;
function Skeleton(p: { variant: "kpi" | "card" | "table" | "list" | "text"; rows?: number }): JSX.Element;
```
**EmptyState** (centred in a solid card, 48px padding, a 40px source or line icon in `--text-subtle`, title 16px/500, body 14px muted, max width 420px)

| Variant | Default title | Default action |
|---|---|---|
| not-connected | "Connect a tool to see this" | "Go to Integrations" (admins) / "Ask your admin to connect …" (others, no button) |
| not-linked | "Link your GitHub account" | "Link account" |
| nothing-in-period | "Nothing from connected tools in this period" | "Show all" (sets period to All) |
| no-matches | "No results for these filters" | "Clear filters" |
| no-access | "This page is only for people who manage …" | none |

The copy never says "no activity" about a person (03-ux §7). The orb is no longer used in empty states.

**ErrorBox**
- A solid card with a 1px `--coral` border at 60%, a coral 10% fill, a `warning` icon in coral, 14px `--text` and `role="alert"`.
- "Try again" is a `Button variant="link"`.
- Error text says what failed and what to do, never a stack trace.

**Skeleton**
- `--surface-2` blocks with radius matching the real component, pulsing opacity between .5 and 1 over 1.4s (static under reduced motion).
- Shapes per variant:

  | Variant | Shape |
  |---|---|
  | kpi | a 12px label bar plus a 32px value bar |
  | table | a header plus `rows` × 52px rows |
  | list | an avatar circle plus two lines |

- Skeletons **never** contain numbers or names.

### 4.15 Also needed (smaller pieces)
| Component | Spec |
|---|---|
| `Menu` | A popover list, `role="menu"`, items `role="menuitem"`, arrow keys, Esc. Box: `--surface-3`, radius 12px, items 36px tall with radius 8px. |
| `Drawer` / `Sheet` | Right drawer 480px on desktop; bottom sheet under 640px with radius-xl top corners. Uses `--scrim`, traps focus, closes on Esc, and returns focus on close. |
| `ConfirmDialog` | Replaces `window.confirm`. Title, one sentence on the consequence, then Cancel (secondary) and the action (danger or primary). Focus starts on Cancel. |
| `Toast` | Bottom-right (above the bottom nav on mobile), `role="status"`, auto-hides after 5s, pauses on hover. Used for "Sync finished" and "Invite sent". |
| `Notes` | The plain-facts list (today's `Notes`): an 8px dot, amber for attention or `--text-subtle` for info, then 14px text. |
| `Tile` | A "What is going on" tile (§5.1): a `--surface-2` box, radius 12px, padding 16px. Label 12px uppercase muted, value 24px/300 `--text`, sub-text 13px muted. Optional `href`. |
| `PersonRow` | A "Worth a look" row (§5.1). |
| `SplitBar`, `Sparkline`, `ColumnChart`, `Heatmap`, `Donut` | Move to `components/ui/charts/`. Colours come from `--viz-*` only. Each chart has an `aria-label` summary sentence and a "View as table" toggle. `SplitBar` legend percentages are allowed only within one person or project. |
| `Kbd`, `Divider`, `VisuallyHidden`, `SkipLink` | Small helpers. |

---

## 5. Page layouts

### 5.1 Team overview (`/cxo`, a manager or leadership view)
Header:
- **title** "Team overview"
- **subtitle** "What the team has been doing. People are listed A to Z."
- **filters:** role, period and dates
- **actions:** Sync now

```
[Banner: combined data notes]
[KPI ×6] Tasks finished (teal, spark, Delta) · Finished on time (violet, ring) · Open now (sky, spark, pill "15 overdue")
         Commits (violet, spark, sub "40 only merge branches") · PRs merged (teal, spark, sub "31 people") · PRs open now (sky, sub "waiting to be merged")
┌ WHAT IS GOING ON · right now ───────┐ ┌ WORTH A LOOK · 6 ────────────────────────────┐
│ ┌Active this week┐ ┌With overdue    ┐│ │ (AR) Asha Rao   [4 open tasks past due]       │
│ │ 31             │ │ 6              ││ │      Oldest is 9 days past its due date.      │
│ │ of 40 people…  │ │ have open tasks││ │ (DK) Deepa K.   [2 PRs open over 5 days]      │
│ └────────────────┘ └────────────────┘│ │      Both wait for review.                    │
│ ┌With open PRs   ┐ ┌Not matched     ┐│ │ …  (A to Z, max 8)          [Show all (11)]   │
│ │ 9              │ │ 8 accounts     ││ └───────────────────────────────────────────────┘
│ └────────────────┘ └────────────────┘│
└──────────────────────────────────────┘
┌ TASKS FINISHED PER WEEK · 12 weeks ─┐ ┌ COMMITS PER WEEK · 12 weeks ────────────────┐   (team totals only)
└──────────────────────────────────────┘ └─────────────────────────────────────────────┘
┌ PEOPLE · 40 ──────────────────────────────────────────────────────────────────────────┐
│ Name ▲ (A–Z) │ What is going on        │ Finished │ On time │ Commits │ PRs │ 12 weeks  │
│ (AR) Asha Rao│ 4 open tasks past due   │    38    │  82%    │   120   │ 14  │ ╱╲_╱‾     │
│ Developer · Senior                                                                     │
└────────────────────────────────────────────────────────────────────────────────────────┘
Synced 12 min ago · Manage sources in Integrations
```
**Layout**
- The two summary cards are 2 columns from 1024px, and stacked below.
- Tiles are 2×2 (a 2-column grid with a 12px gap).

**"Worth a look" rows** (`PersonRow`)
- A 32px avatar, then the name (14px/500, links to the person), then an attention Pill with the fact, then on the next line the plain detail (13px muted, indented to the name).
- Rows are sorted **A to Z by name**, never by severity or count.
- One row per person: if a person has two facts, show two pills on that row.

**The People table**
- `rowsArePeople`. It drops today's coloured ▲/▼ per person and the "most active first" order.
- The "12 weeks" sparkline is scaled per row.

### 5.2 People list (`/cxo/people`)
Header:
- **title** "People"
- **subtitle** "{n} people you can see, A to Z."
- **filters:** role and period

Body:
- **No KPI row.** People counts aren't actionable here.
- A `FilterChips` row: Everyone · My team (managers) · Not linked to GitHub.
- A `Table rowsArePeople` with the columns Name (avatar, name, job role · level) · Manager · What is going on · Finished · Open now · PRs merged · 12 weeks. Admins also see a **Linked accounts** column, with source icons and "Match" as a link Button.
- **Account matching** (unmatched GitHub accounts) is a separate Card below the table: source account, then a suggested person, then [Yes] or [Someone else].

### 5.3 Person page (`/cxo/people/[id]`, and the same component at `/me`)
Header:
- **title:** the person's name
- **subtitle:** "{Job role} · {Level} · reports to {Manager} · synced 12 min ago"
- **filters:** period and dates
- **actions:** a ⋯ Menu (Copy link; Admin: Change manager, Change role template)

```
[Mirror note, own page only: info Banner "This is what your manager sees." — not dismissible, tone info, no action]
[Banner: data notes for this person, e.g. "12 tasks from bulk import left out of pace and on time"]
┌──────────────────────────────────────────────────────────────────────────────┐
│ (56px avatar)  Priya Shah                                                    │  identity strip (solid card, compact):
│                Developer · Senior · Platform squad · since Mar 2024          │  NO ring, NO band, NO score
│                [GitHub ✓] [ClickUp ✓] [Jira –]   ← source link status pills  │
└──────────────────────────────────────────────────────────────────────────────┘
[KPI row from the role template, 4–6 cards, same grid as 5.1]
  Developer: Tasks assigned (sky) · Finished (teal, Delta) · Open now (sky, pill "2 overdue") · Finished on time (violet, ring) · Commits (violet) · PRs merged (teal, sub "3 open now")
┌ WHAT IS GOING ON ─────────────────── [Explain] ┐ ┌ ACTIVITY · last 12 weeks ─────┐
│ Notes (plain facts, amber dots for attention)    │ │ Heatmap (own scale)           │
│ AI summary (when written): headline + 3 columns  │ │                               │
│ "Written by AI · every figure checked" footnote  │ │                               │
└──────────────────────────────────────────────────┘ └───────────────────────────────┘
┌ OPEN WORK AND FORECAST ───────┐ ┌ FRONTEND AND BACKEND · commits by layer ────────┐
└───────────────────────────────┘ └─────────────────────────────────────────────────┘  (SplitBar within this person only)
[Sticky Tabs: Tasks | Code | Projects | Recognition]  ← only the sections in the template (SECTIONS)
  Tab content: Table (not people rows: numeric sort allowed), source links, "Excluded · bulk import" neutral pills inline
```
- **Mirror rule:** `/me` renders this exact component with `personId = ctx.personId`. The only differences are the mirror note and an "Add context" reply on notes (Stage 2). The KPI set, notes and charts are identical.
- **Template-driven:** the KPI cards and tabs come from the person's role template (`signals`, `sections`). Thin-data roles (BDE, HR) with no connected signals show the `not-connected` EmptyState in place of the KPI row, worded "What DigiOrbit can see for your role: …".
- **Mobile:** the tabs become a `SegmentedControl` (up to 4) or a Select. KPIs go 2-up, the summary cards stack, and tables become cards.

### 5.4 Projects (`/cxo/projects`, `/cxo/projects/[id]`)
- **List:**
  - Header "Projects" with the subtitle "{n} projects · A to Z"; filters: period.
  - KPI row (project totals, never per person): Projects active · Tasks finished · Open now (with overdue pill) · PRs merged.
  - A Table (not people rows) of project, client, repos, tasks finished, open, last activity, and a 12-week sparkline.
- **Detail:**
  - The same KPI row for one project, then the project's "Frontend and backend" SplitBar and weekly chart.
  - A **People on this project** card, as an A–Z `AvatarStack` plus a list of names linking to the people. **No per-person counts on a project page**, because that would compare people side by side.
  - Then a tasks/PRs table.

### 5.5 Repositories, Ask AI, Integrations
- **Repositories:** a Table of repo, project, last commit, open PRs and default branch, plus "Add repository" (primary) for admins. No per-person contribution columns.
- **Ask AI:** full-height content area with no page padding (as today). The header keeps the title "Ask AI", and its right slot holds the scope SegmentedControl (Me / My team / Org, filtered by access). Answers carry evidence chips (03-ux §4.7).
- **Integrations:**
  - KPI row: Connected · Healthy · Needs attention · Accounts unmatched.
  - Tool cards in a 3-column grid. Each card holds the source icon, name, a status Pill (ok / attention / critical), "Synced 5 min ago", and actions.
  - Then the Data check card. Non-admins see "My accounts" in this place.

---

## 6. Admin pages (desktop-first; usable down to 768px; under 640px tables become cards)

All admin pages:
- live under `/admin/*` with a left **sub-nav** inside the content area: a 200px column with `Tabs` in vertical mode, `role="tablist"`, `aria-orientation="vertical"`
- have a header title of "Admin" and a subtitle naming the section
- write to the audit log on every change, and say so ("Changes are recorded in the audit log.") in the footer
- run destructive actions through a `ConfirmDialog`

### 6.1 Members & invites (`/admin/members`)
```
┌ Admin ─────────────────────────────────────────────────────────────────────────────────────────────┐
│ Members and invites · who can sign in and what they can see                     [+ Invite people] │
├──────────────┬─────────────────────────────────────────────────────────────────────────────────────┤
│ ▸ Members    │ [KPI] Members 38 │ Pending invites 4 │ Not linked to a person 2 │ Join domains 1     │
│   Roles      │ ┌ Banner (info): "2 members are not linked to a person, so their own page is empty." [Link them →] ┐
│   Audit log  │ ┌ MEMBERS · 38 ─────────────── [Search name or email ] [Access: All ⌄] ─────────────┐ │
│   Org        │ │ Name (A–Z) ▲      │ Email              │ Access      │ Job role  │ Manager  │ ⋯ │ │
│   settings   │ │ (AR) Asha Rao     │ asha@digi…         │ [Employee ⌄]│ Developer │ Ravi M.  │ ⋯ │ │
│              │ │ (RM) Ravi Menon   │ ravi@digi…         │ [Manager ⌄] │ Team Lead │ Shivam J │ ⋯ │ │
│              │ │ (SJ) Shivam J     │ shivam@digi…  You  │ Admin       │ Manager   │ –        │   │ │
│              │ └────────────────────────────────────────────────────────────────────────────────┘ │
│              │ ┌ PENDING INVITES · 4 ─────────────────────────────────────────────────────────────┐ │
│              │ │ Email                │ Access   │ Invited by │ Expires        │ [Resend] [Revoke] │ │
│              │ └────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────┴─────────────────────────────────────────────────────────────────────────────────────┘
```
- **Access** is a Select per row (Employee, Manager, HR, Leadership, Admin, from `ACCESS_LABEL`). Changing it opens a ConfirmDialog: "Ravi will be able to see every person's page. Continue?"
  - You can't change your own access.
  - The last Admin can't be demoted. The dialog explains why and offers no action button.
- **Job role** and **Access** always appear as two separate columns, because they are different things (03-ux §2).
- **The row ⋯ menu:** Change manager (person picker, A–Z, with a loop check message from `setManager`), Link to person, Remove from org (danger + confirm).
- **Invite drawer:**
  - an emails textarea (comma or newline separated), with chips that validate as you type
  - access level (default Employee)
  - job role template
  - manager (optional)
  - a preview line: "4 invites · they can see their own page"
  - Send (primary)
  - Invites expire in 7 days.

### 6.2 Roles (`/admin/roles`)
```
┌ Roles · what each job role shows, and what each access level can open ──────────────────────────────┐
│ [Tabs: Role templates | Access levels]                                                              │
│ ┌ ROLE TEMPLATES ─────────────────────────┐ ┌ DEVELOPER ─────────────────────── [Preview as… ⌄] ┐ │
│ │ Business Analyst        6 people    ›   │ │ Label  [Developer            ]                     │ │
│ │ Business Development    3 people    ›   │ │ Description [Builds and ships product code.  ]     │ │
│ │ Developer (selected)   18 people    ›   │ │ SIGNALS (up to 6 in the KPI row)                   │ │
│ │ HR                      2 people    ›   │ │ ☑ Tasks finished     ClickUp · Jira  [Connected]   │ │
│ │ Manager                 4 people    ›   │ │ ☑ PRs merged         GitHub          [Connected]   │ │
│ │ Team Lead               5 people    ›   │ │ ☑ Reviews given      GitHub          [Connected]   │ │
│ │ UI/UX Designer          2 people    ›   │ │ ☐ Client meetings    Google Cal      [Not connected]│ │
│ │ (A to Z)                                │ │ SECTIONS ON THE PERSON PAGE                        │ │
│ └─────────────────────────────────────────┘ │ ☑ Summary ☑ Tasks ☑ Code ☑ Projects ☑ Activity ☐ Recognition │
│                                             │                        [Cancel] [Save changes]     │ │
│                                             └────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- **"People" counts** say how many use a template. This is a setup count, not output.
- **Signals and sections** are checkboxes (real `<input type="checkbox">`, 20px, `--accent` when checked). Labels and connection status come from `SIGNALS`. A signal whose source isn't connected can still be ticked, and shows an info Pill "Not connected".
- **The Access levels tab** is a read-only matrix (rows: Employee, Manager, HR, Leadership, Admin; columns: Own page, Reporting chain, Everyone, Org settings), with check and dash icons and a one-line explanation per row from `access.ts`.

### 6.3 Audit log (`/admin/audit`)
```
┌ Audit log · every admin change, approval and link change ──────────────────────────────────────────┐
│ Filters: [Who: Anyone ⌄] [Action: All ⌄] [All ⌄][▣ Pick dates]  [Search subject…]   [Export CSV]   │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────────┐   │
│ │ When ▼ (newest)     │ Who            │ Action                 │ Subject            │          │   │
│ │ 27 Nov, 14:02       │ (SJ) Shivam J  │ Changed access         │ Ravi Menon         │ [Details]│   │
│ │ 27 Nov, 13:40       │ (SJ) Shivam J  │ Invited                │ deepa@digi…        │ [Details]│   │
│ │ 26 Nov, 18:11       │ System         │ Sync finished          │ GitHub             │ [Details]│   │
│ └──────────────────────────────────────────────────────────────────────────────────────────────┘   │
│ Details (expands under the row): Before → After as a two-column key/value list, e.g.               │
│   access   Employee → Manager                                                                       │
│ [Load more]                                                                                         │
└─────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- Sorted by time, newest first. This is an event log, not a people list, so time order is right.
- Action names are written as plain past-tense verbs. Map `action` keys in one place (`components/admin/auditLabels.ts`).
- Details shows the before and after values. Raw JSON appears only behind "Show raw".
- It uses keyset pagination with "Load more" (no page numbers).

### 6.4 Org settings (`/admin/org`)
```
┌ Org settings ───────────────────────────────────────────────────────────────────────────────────────┐
│ ┌ ORGANISATION ─────────────────────────────────────────────────────────────────────────────────┐  │
│ │ Name            [DigiProdigy                         ]                                         │  │
│ │ Time zone       [Asia/Kolkata ⌄]   used for "today", week starts and due dates                 │  │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘  │
│ ┌ WHO CAN JOIN ─────────────────────────────────────────────────────────────────────────────────┐  │
│ │ Join domains    [digiprodigy.com ✕] [+ add domain]                                             │  │
│ │ People with these email domains can sign in and join as Employee. Others need an invite.       │  │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘  │
│ ┌ DATA RULES ───────────────────────────────────────────────────────────────────────────────────┐  │
│ │ ☑ Leave out tasks created or closed in bulk (data imports)                       How counted (i) │  │
│ │ ☐ Count merge commits                                                                          │  │
│ │ Default period  (•) All  ( ) Last 30 days                                                      │  │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘  │
│                                                                    [Discard] [Save changes]         │
└─────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- The Save bar is sticky at the bottom of the content area once anything changes. Leaving with unsaved changes asks for confirmation.
- Domains are validated as hostnames. Adding a public mail domain (gmail.com and similar) shows a coral inline error: "Anyone with a Gmail address could join. Use invites instead."
- "Data rules" reuses the existing integration settings where they already exist. This page only gathers them in one place; the backend owner decides where each one is stored.

---

## 7. Copy and number formatting

| Item | Rule | Example |
|---|---|---|
| Counts | `toLocaleString()` below 10,000; `12.4k` from 10,000 (today's `fmt`) | 1,204 · 12.4k |
| Percent | Whole numbers; "–" when there is nothing to divide | 82% |
| Missing | "–" (en dash), never 0 | – |
| Dates | `day month` this year, plus year otherwise; ranges with an en dash | 3 Nov – 27 Nov 2026 |
| Time ago | "just now", "12 min ago", "3 h ago", "yesterday", then the date | Synced 12 min ago |
| Deltas | `<Delta>` wording only (§4.4) | 214 more tasks than the period before |
| Words to avoid | rating, score, performance, rank, top, best, worst, low performer, at risk, behind | |
| Words to use | counted, finished, merged, open, past due, left out, worth a look | |
| Sentence case | Everywhere except uppercase labels, which are done with CSS | "Sync now", not "Sync Now" |

---

## 8. Accessibility (WCAG 2.2 AA)

- **Contrast:** use only the pairs in §2.1.5. Text on glass is measured against the darkest and lightest backdrop it can sit on. Glass carries only short, large text.
- **Focus:**
  - Every interactive element shows `box-shadow: var(--focus-ring)` (2px bg gap + 2px accent) on `:focus-visible`. Never `outline: none` without it.
  - Rail and bottom-nav items show the ring around the 40px square.
- **Keyboard:**
  - A **skip link** ("Skip to content") is the first focusable element, visible on focus, and targets `<main id="content" tabindex="-1">`.
  - Tab order runs: logo/org menu, page filters and actions, search, avatar, rail, then content.
  - Ctrl/Cmd+K opens the palette, and "/" focuses the chat input on Ask AI.
  - Esc closes any popover, menu, drawer or sheet, and focus returns to its trigger. Drawers and modals trap focus.
  - Tabs and SegmentedControl follow the ARIA arrow-key patterns.
- **Semantics:**
  - `<header>` for the app header, `<nav aria-label="Main">` for the rail and bottom nav, `<main>`, one `<h1>` (the page title) per page, `<h2>` for card titles.
  - `aria-current="page"` on the active nav item.
  - Tables have `<caption>` (visually hidden), `<th scope="col">` and `aria-sort`.
  - Live regions: `role="status"` for the banner, sync result and toasts; `role="alert"` only for ErrorBox and form errors. AI answers stream into `aria-live="polite"`.
- **Names:**
  - Icon-only buttons have `aria-label`, and the matching Tooltip repeats it.
  - Decorative icons are `aria-hidden` and `focusable="false"`.
  - Avatars beside a visible name are decorative.
- **KPIs and charts:**
  - The KPI value announces label, value and period.
  - Every chart has a one-sentence `aria-label` summary plus "View as table".
  - Colour is never the only signal: pills carry words, and legends carry values.
- **Touch:** targets are at least 44×44 on `pointer: coarse`, including chips, table row actions and the close X on the banner.
- **Motion:** `prefers-reduced-motion` turns off spin, count-up, sparkline draw and drawer slide (it becomes a fade). No infinite animation outside the Pulse view.
- **Zoom and reflow:** the layout works at 320px width and 200% zoom with no horizontal page scroll. Only a table card may scroll sideways, and only above 640px.
- **Forms:**
  - Every field has a visible label (the header selects use visually hidden labels plus `aria-label`).
  - Errors sit under the field with `aria-describedby`.
  - Inputs are 16px on phones.

---

## 9. PR checklist (paste into UI PRs)

- [ ] Colours, radius, spacing and shadows come from tokens. No new hex values.
- [ ] Every people list is A to Z, and numeric columns on people tables can't be sorted.
- [ ] No ranks, top-N, medals, "% of team", or bars scaled to the busiest person.
- [ ] Deltas use `<Delta>`: neutral text, no arrows, no colour.
- [ ] No lines of code, and no fake or sample numbers (skeletons only).
- [ ] The KPI colour matches `metricColor.ts`. Amber appears only on attention pills, and coral only on errors.
- [ ] Every number has How counted, or links to its evidence.
- [ ] Empty states name the cause (§4.14).
- [ ] Focus ring visible, keyboard path works, Esc closes, icon buttons labelled.
- [ ] Screenshots at 375, 768 and 1440 wide, in dark (and light once the theme switch is on).

---

## 10. Icons

`components/ui/Icon.tsx` holds the line icons on a 24px grid with a 1.7 stroke and `currentColor`. It keeps every icon in `components/cxo/icons.tsx` and adds the following:

| Name | Use |
|---|---|
| `sparkle` | Ask AI (rename of `ask`) |
| `admin` | Admin rail item (a gear) |
| `search` | SearchField |
| `calendar` | DateRangeButton (move the inline SVG out of `PeriodPicker.tsx`) |
| `refresh` | Sync now |
| `chevron-down` / `chevron-up` / `chevron-right` | Selects, sort, menus, breadcrumbs |
| `close` | Banner, drawers, chips |
| `warning` | Banner, ErrorBox |
| `info` | How counted, info banner |
| `arrow-right` | "Match people" and other forward actions |
| `external` | Source links (replaces ↗) |
| `check` / `dash` | Access matrix, connected state |
| `more` | ⋯ row and page menus |
| `command` | Kbd on Mac |
| `logout`, `sun`, `moon` | Account menu |
| `github`, `clickup`, `jira` | Source marks drawn as simple line glyphs, not brand logos |
| `bell` | Notifications (Stage 3) |

All icons are `aria-hidden`. The control around an icon carries the name.
