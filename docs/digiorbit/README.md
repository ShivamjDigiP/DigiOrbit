# DigiOrbit: Platform Plan

*Planned 2026-11-27 by a Sr. Technical Architect, a Sr. Product Owner and a Sr. UI/UX Designer (working in parallel, reconciled into one plan). Every decision below was confirmed with Shivam.*

| Document | What's in it |
|---|---|
| **This file** | Vision, decisions, the one combined roadmap, the "where does what live" map, and open items |
| [01-product.md](01-product.md) | Personas, role templates (signals per role), the recognition system, privacy, configurability, what happens to each existing feature, success metrics |
| [02-architecture.md](02-architecture.md) | Audit of today's code, target modules, data model, connector framework, signals engine, AI on Bedrock, permissions, hosting, migration steps |
| [03-ux.md](03-ux.md) | UX audit, sitemap and navigation, wireframes, trust patterns, design system, onboarding, accessibility |

---

## 1. Why we are re-planning

The repo is really **two products tangled together**:

- **The personal ClickUp Assistant** at `/`. It has its own ClickUp-token login, a KV store and its own shell, `components/Shell.tsx`.
- **The CXO platform** at `/cxo`. It has its own login, SQLite and its own shell, `components/cxo/CxoShell.tsx`.

The two halves duplicate a lot:

- two sign-ins
- two "connections" systems (`lib/connections` and `lib/integrations`)
- two chat screens
- two repo pickers
- GitHub and ClickUp API clients written four times each

Roles, tools and metrics are hard-coded TypeScript types, so adding a role (BA, BDE, HR) or a tool (Figma, Calendar) means changing code in many places. It is hard to tell where anything lives. A few screens also quietly break our own "no ranking" rule. All of this is detailed in [02-architecture.md §1](02-architecture.md#1-current-state-audit) and [03-ux.md §1](03-ux.md#1-uxui-audit-of-today).

## 2. Vision

**DigiOrbit is the one place where each person's work is gathered from the tools they already use, shown as plain facts with links. AI helps spot work that goes beyond the normal, and a human confirms it before anyone sees it.**

The core promise is **"No good work goes unnoticed."** If someone did something worth thanking, a person who can thank them sees it, with evidence, within a week.

Every employee also gets **My Work**: the old assistant (AI chat with approve-before-write, daily check-in, PR comments, ClickUp↔GitHub sync). It helps them *do* their work, not just be measured on it.

**What DigiOrbit is not:**
- Not surveillance: no keystrokes, screenshots, message text or meeting content.
- Not a ranking tool: no scores, ranks, bands or leaderboards.
- Not an HRMS or payroll system.
- Not a productivity meter: no lines of code, no "hours active".

## 3. Decision log

| # | Decision | Date |
|---|---|---|
| D1 | **Internal first, SaaS-ready.** Run for DigiProdigy now. Every record carries `org_id`, and roles, signals and integrations are configuration, not code. | 2026-11-27 |
| D2 | **Fold the personal assistant into DigiOrbit** as "My Work": one login, one shell, one integrations system. | 2026-11-27 |
| D3 | **Visibility.** An employee sees their own page exactly as their manager does. Their reporting chain, HR and leadership can see it too. | 2026-11-27 |
| D4 | **Recognition has four sources:** AI-spotted highlights (a human confirms first), peer kudos, self-logged wins with evidence, and manager nominations. | 2026-11-27 |
| D5 | **AI runs on AWS Bedrock** with low-cost models (Amazon Nova Micro/Lite, Claude Haiku), behind a provider switch. Free-tier AI providers are for development only, never for real employee data. | 2026-11-27 |
| D6 | **$0 infra for the internal phase.** SQLite stays. The data layer is built so the move to Postgres for SaaS is a config change. | 2026-11-27 |
| D7 | **Hosting is a small AWS EC2 server**, in the same account as Bedrock. See §6 for what "free" means on AWS today. | 2026-11-27 |
| D8 | **Next integrations:** Google Calendar and Meet, Slack, Figma, Microsoft Teams/Outlook. People can link **client-issued** email/calendar accounts, and those meetings are tagged to that client. | 2026-11-27 |
| D9 | **People lists are alphabetical** everywhere. This replaces "most active first" from October. You can sort by name, role or team, never by output. | 2026-11-27 |
| D10 | **Off-hours work.** A specific off-hours event, such as a Sunday production fix, can be suggested as a highlight. If the pattern repeats, the manager gets a private workload note, never a badge. | 2026-11-27 |
| D11 | **Dismissed AI suggestions are not shown to the employee.** They stay in the audit log for HR. Only confirmed highlights become visible. | 2026-11-27 |
| D12 | **The plan lives in the repo** (this folder). | 2026-11-27 |
| D13 | **DigiProdigy runs on Google Workspace**, so Google Calendar and Meet is the first new integration, and Microsoft Teams/Outlook is last (it exists mainly for clients and future customers on Microsoft). | 2026-11-27 |
| D14 | **Client calendars are added in steps, because we don't yet know what clients allow:** first a short employee survey, then ICS links or tagged mirror events (no client permission needed), then full client-account OAuth once Google approves the app. | 2026-11-27 |

**Rules carried over that must not be reversed:**
- No scores, ranks or better/worse comparisons, in the UI or from the AI.
- No lines of code.
- Real data only, with no seed data in the product.
- The AI only explains numbers it gets from tools. Invented numbers are rejected.
- Task counts match the source tool. Bulk-imported tasks are kept, labelled, and left out of speed and on-time numbers.
- A person's start date is their first interaction.

## 4. How the three roles' drafts were reconciled

| Topic | Disagreement | Resolution |
|---|---|---|
| Kudos counts | UX showed "Kudos received" as a KPI to managers. The Product Owner said managers see messages only. | Managers see **messages only**. A person sees their own count; nobody else does. |
| Manager Home KPI | UX proposed "Active this week 7/8". | Replaced with **"Recognised this month 6/8"**, which measures coverage, not activity. |
| Calendar titles | UX said client calendars collect titles. | **Titles are not stored by default.** A person can opt in. Client tagging uses attendee domains only. |
| Highlight reviewer | The Architect said direct manager. The Product Owner said Team Lead first. | The **Team Lead if the person has one, otherwise the direct manager**. Unreviewed after 7 days, it escalates a level. After 14 days, HR sees it in a "stale" list. It is never auto-published. |
| Off-hours | The Architect said off by default. The Product Owner said highlight the event. | Shivam chose **highlight + private workload note** (D10). |
| Mirror rule vs dismissed suggestions | The Product Owner said show dismissed suggestions. The Architect said hide them. | Shivam chose **hide them** (D11). |
| Capacity forecast | | The "Capacity, next 2 weeks" chart is **removed**. The open-work forecast stays on the person page, without the "typical pace for their level" fallback. |
| Roadmaps | There were three separate phase lists. | **One combined roadmap (§5).** The MVP is built on a new facts service that first reads today's tables. The big data-model rewrite then happens underneath without blocking value. |
| Integration order | Product Owner: Calendar → Teams → Figma → Slack. Architect: Calendar → Slack → Figma → Teams. | **Google Calendar/Meet → Slack (kudos + notifications) → Figma → Teams/Outlook.** Slack goes early because it is cheap and makes recognition social. DigiProdigy is on Google (D13), so this order stands. |
| AI budget | Product Owner: under $5. Architect: $5–15. | Target **≤ $15/month** with a hard cap of **$20** enforced in code, plus AWS Budgets email alerts. |

## 5. Combined roadmap

Estimates are rough and assume one developer working with Claude. Each stage ships something usable and is verified before the next one starts. The engineering steps behind each stage are in [02-architecture.md §10](02-architecture.md#10-migration-plan).

### Stage 0: Safety net and rule fixes (about 1–2 weeks)
- Development runs on the developer's laptop at $0 (see §6, "Development phase"). ✅ The EC2 server, Litestream backups to S3 and a temporary Cloudflare quick tunnel are already running (set up 2026-11-27). The restore drill from S3 passed the same day.
- ✅ (2026-11-27) Add **characterization tests** that snapshot today's person, overview and AI-tool numbers on a copy of the real DB. They become the baseline proving later steps change nothing by accident.
- ✅ (2026-11-27) Remove what breaks the rules. Also removed: My Work "impact points" and the green/amber on-time colour, people-vs-people AI charts and top-N lists, and `sharePercent`. Guarded by `tests/no-scoring.test.ts` and an AI-output check in `tests/cxo-tools.test.ts`:
  - The capacity leaderboard chart and the "most active come first" ordering and copy (`components/cxo/OverviewScreen.tsx`).
  - The avatar score ring, the "On track / Worth a conversation" band, the "rating" wording and the level-pace fallback (`components/cxo/PersonScreen.tsx`, `PersonTasks.tsx`).
  - The green/red ▲▼ deltas (the `Kpi.badge.good` prop).
  - The completion streak (`components/MeView.tsx`).
  - The `compare_people` AI tool (`lib/analytics/cxoTools.ts`) and `PRIORITY_WEIGHT`/`completedPoints` (`lib/analytics/metrics.ts`).
- ✅ Move `lib/analytics/seed.ts` to test fixtures (`tests/fixtures/seed.ts`).
- ✅ (2026-11-27) Stop syncs from hitting page caps silently: a run that hits a cap is marked "partial", and the UI says counts may be incomplete.

**Done when:**
- An automated test finds no score, rank, rating, "most active" or comparative wording in UI strings or AI fixtures.
- `npm run check` passes.
- The snapshots match.
- A restore from backup works.

### Stage 1: Foundation, one app (about 3–4 weeks)
> **Status 2026-11-30: Stage 1 is built, all local. 492/492 tests green, clean lint, production build passes, nothing committed.**
> ✅ Done: org model (access levels, reporting lines with loop protection, role templates as data for 8 roles, one visibility policy used by every route, two-org isolation), invites and member admin, org settings, audit log, Google sign-in limited to company domains, background jobs and scheduled syncs, a dedicated DATA_KEY for stored tokens, chats/approvals/push/settings moved from the KV layer into SQLite, new shell and design system (icon rail, header, KPI cards, admin pages), per-person GitHub signals.
> ✅ Finished the same day: **one sign-in** (the ClickUp-token login, its OAuth routes, `ca_session` and the KV session/profile are deleted; `withAuth` now runs the personal routes as the signed-in DigiOrbit account and reads that person's own ClickUp token from Configs); **My work** lives at `/me` (the old tabs); platform pages moved from `/cxo/*` to `/overview`, `/projects`, `/people`, `/repos`, `/ask`, `/integrations`, `/admin/*`, with redirects from the old addresses.
> Notes: personal tokens (ClickUp, GitHub, AI keys) and connection checks still use the small KV file store, sealed with the data key; that is fine locally and moves to SQLite with the Postgres work. Chats saved under the old ClickUp sign-in belong to the old ids and are not shown to the new accounts.
- **One sign-in.** Platform auth, plus Google sign-in limited to the company domain, plus invites. The ClickUp-token login is deleted, and ClickUp becomes a personal connection in My Work.
- **One store.** Everything moves from the KV layer (chats, approvals, audit, push subscriptions, settings) into SQLite.
- **One shell and one design system:**
  - A sidebar, top bar and mobile bottom nav.
  - A shared `components/ui/` library with tokens.
  - Routes move from `/cxo/*` to the root, with redirects.
  - The old tabs move under **My Work** (`/me`).
- **Org model:**
  - workspaces become **orgs**
  - persons are linked to logins
  - **reporting lines**
  - **role templates stored as data** (Developer, TL, Manager, BA, BDE, HR, Designer)
  - access levels (employee / manager / HR / leadership / admin)
  - a single `policy.ts` that decides who can see whom
- Background **jobs worker**: "Sync now" queues a job instead of running a 5-minute request. Scheduled syncs.
- Encryption keys are split from the session secret, and the `plain:` token fallback is removed. An **audit log** is kept in SQLite.

**Done when:**
- An employee signs in and their own person page has the same content their manager sees.
- A manager can open only people in their chain, while HR and leadership can open everyone. The permission matrix tests pass.
- A two-org isolation test passes.
- Approve-before-write still works, and chat history survived the move.
- The Data check still matches ClickUp, Jira and GitHub.

### Stage 2: MVP (about 4–6 weeks)
> **MVP:** all ~40 DigiProdigy employees can sign in, see their own work page built from ClickUp, Jira and GitHub (with links), use the My Work assistant, and log wins. Their managers see the same page and get AI-spotted highlights in a review queue. Once confirmed, a highlight appears on the person's page. It all runs on $0 infra, plus Bedrock at a few dollars a month.

- **Facts service** `signals.getPersonFacts(ctx, person, period)`. Every screen, digest and AI tool reads numbers from this one place, so a number is the same everywhere. It reads today's tables first.
- **Person page built from role templates:**
  - every number is clickable to its evidence
  - a "How counted" popover
  - a "synced N min ago" stamp
  - exclusions labelled in place
- **Role-aware Home** (employee / manager / leadership), **Team** screen, Projects and Clients.
- **Admin can edit role templates**: turn signals on or off and rename them.
- **AI on Bedrock:**
  - a provider interface
  - an `ai_runs` cost log and a monthly cap
  - a grounding check on every answer
  - versioned prompts
  - Ask AI scoped to what the viewer may see
- **AI highlights for developer patterns:** fixes outside usual hours, reviews in other teams' repos, review load above the person's *own* usual, unblocking someone. Includes the **review queue** (confirm / edit / dismiss with a reason / snooze).
- **Self-logged wins:** evidence is required, and the manager acknowledges them.
- **Digests:** a weekly "Your week" for employees and a Monday digest for managers (email).
- A "What we collect" page and a "Download my data" button.

**Done when:**
- Every active employee has a role and a manager, and the unmatched-accounts inbox is empty.
- For 5 sample people, the person-page counts equal the source tools (via the Data check).
- No AI highlight is visible to anyone without `confirmedBy`.
- Every AI draft passes the number check, or falls back to rule-built text.
- A win cannot be saved without evidence.
- Thin-data roles (BDE, HR) see a "Log your wins" prompt and are listed as "thin data", never left out.
- AI spend stays under the cap.

### Stage 3: Full recognition (about 3–4 weeks)
- **Peer kudos:**
  - default visibility is the whole org; the sender can choose team or private
  - 5 per week, at most 2 to the same person
  - no self-kudos
  - value tags
- **Team feed.**
- **Nomination cycles** (monthly Spotlight and quarterly Orbit Award), with a blind-first shortlist panel and outcomes. Every nominee gets a "Nominated by" entry, whatever the outcome.
- **HR views:**
  - recognition **coverage** (who has had nothing recognised in 30/60/90 days, and why)
  - the stale review queue
  - reviewer spread
- Highlight patterns for TL, Designer (task-based until Figma is connected) and BA.
- An **appraisal export**: a person's confirmed highlights, wins, kudos and nominations for a date range.

**Done when:**
- The kudos limits are enforced server-side.
- HR can run a full nomination cycle without developer help.
- The coverage view lists every active person.

### Engineering track, alongside Stages 2 and 3: the activity model
- Add the new event tables (`work_items`, `work_item_people`, `work_events`) and the new `connections`/`identities` (many accounts per person, client-tagged).
- The connectors **write to both the old and the new tables**.
- A nightly **parity job** compares the old and new counts. It must show zero differences for 2 weeks before reads switch over and the old tables are dropped.
- The bulk-import flag is decided once, at ingestion, so past numbers never shift.
- **This track must finish before Stage 4**, because every new tool writes into the event model.

### Stage 4: More integrations (about 6–8 weeks)
> **Status 2026-11-30: built without external keys, 861 tests green.** Calendar (secret-iCal import, SSRF-safe, recurrence, tagged client meetings, no titles/names/e-mails stored by default), a connector framework (registry, health, OAuth helper, unlink purges data) and env-gated adapters for Google Calendar, Outlook/Teams, Slack (/kudos and reactions through the kudos limits, signed requests) and Figma, plus the /connections wizard and /admin/connectors. The adapters were written from provider docs and tested with fixtures only: each needs its OAuth app registered and its env keys set (GOOGLE_CAL_*, SLACK_*, FIGMA_*, MS_*), then a live check. Not done: Google verification for client accounts, per-person usual hours, a screen for the internal-domain setting.
1. **Google Calendar and Meet:**
   - **DigiProdigy calendars** use an **Internal** OAuth app registered in DigiProdigy's Google Workspace. Only company accounts can use it, so it needs **no Google verification**. Each person connects their own calendar.
   - **Client calendars** follow D14, in three steps:
     1. A short survey of employees who hold client accounts (client, Google or Microsoft, whether the "secret iCal address" setting is visible).
     2. **ICS link** where the client allows it. Where it doesn't, a **tagged mirror event** in the person's DigiProdigy calendar (for example `[Acme] Sprint review`, or a client colour they pick in DigiOrbit).
     3. **Full OAuth on the client account** through a separate **External** app. Submit it for Google's review during Stage 3 so it is approved by Stage 4.
   - Meetings are tagged to a client by attendee domain, ICS source or mirror tag.
2. **Slack:**
   - `/kudos` and emoji-reaction kudos, plus highlights and digests posted to channels
   - activity counts stay **off by default**, and when on they are metadata only
3. **Figma:** versions saved, comments resolved, handoffs.
4. **Microsoft Teams / Outlook calendar**, using the same model as Google.
5. The **role template editor** with a live preview, and the connect wizard and health cards.
6. Highlight patterns for BDE (client meetings, cross-time-zone calls) and HR (interviews).

**Done when:**
- A meeting on a client calendar shows on the person page and on that client's project.
- No message text, attendee name, or meeting title (unless opted in) is stored. This is checked by a schema test.
- Unlinking stops collection within one sync.
- Each connector has a Data check.

### Stage 5: SaaS readiness (when internal adoption is proven)
- Org self-signup and an onboarding wizard (connect tools, import roster, pick templates).
- Per-org AI cap and credentials.
- SSO, an admin audit log screen, and a workspace switcher.
- Switch to Postgres, with Row-Level Security as a second isolation layer. CI tests against Postgres from Stage 1 onwards, so this is a config change.
- Billing, DPA, data residency, and a full WCAG audit.

**Done when:**
- A new test org reaches a working person page in under 30 minutes, with no code or DB access.
- Every cross-org read attempt fails.

## 6. Hosting on AWS: what "free" really means

- **Update 2026-11-27:** the server was launched early after all: `t4g.small`, Ubuntu 26.04 arm64, about $14/month from credits. Services: `digiorbit`, `litestream` and `digiorbit-tunnel`, which uses a quick-tunnel URL that changes on restart (no domain yet). To update it: `git pull && npm ci && npm run build && sudo systemctl restart digiorbit`. Stop the instance on idle days to save credits.
- **Development phase: keep spend near $0 (decided 2026-11-27).** Until the Stage 2 pilot, everything runs locally: `next dev` on the laptop, with SQLite in a local file. No EC2 server yet, because it would cost about $15–19/month while nobody else uses it. Already created and costing $0 while idle: the S3 bucket `digiorbit-backups-dp2026` (empty), the IAM policy and role, and the budget alerts. AI calls during development are pay-per-use and tested only when needed, at cents per day. **When to launch the server:** when other people need to use DigiOrbit (the Stage 2 pilot), or when webhooks need a public address. Even then, a `t4g.micro` can run a pre-built app, and an auto-assigned public IP is not charged while the instance is stopped.
- **The server.** One small EC2 instance (`t4g.small` ARM, 2 GB RAM, 20 GB disk), with its region chosen in the AWS console. Mumbai `ap-south-1` keeps data in India, if the Bedrock models we pick are offered there. Next.js runs as a service on it. SQLite lives on its disk, and the background worker runs in the same process.
- **Cost.** AWS changed its free tier in July 2025. **New accounts get starting credits for a limited period (about 6 months)** instead of the old "12 months free". Accounts created before then keep the old 12-month offer. While the credits last, the server and Bedrock cost $0 out of pocket. **After that, a `t4g.small` is roughly $12/month** (a `t4g.micro` is about $6, but 1 GB is tight for building Next.js). **Our account is on the Free plan, and its credits end on 23 April 2027.** Reminder: in **March 2027**, decide whether to upgrade to the paid plan (about $12/month for the server, plus AI) or move to a free host.
- **AI provider is decided in Stage 2.** We will do a one-day test comparing Amazon Bedrock with **Claude Platform on AWS** (run by Anthropic on AWS, with full Claude API features, and billed through AWS Marketplace). The deciding questions are which one the AWS credits cover, and which costs less per month. The provider switch makes this a small change. If staying at $0 long term becomes important, the same setup can move to an Oracle Cloud free VM or an office machine without code changes.
- **HTTPS and webhooks.** A free Cloudflare Tunnel, so no ports are opened on the server.
- **Backups.** Litestream streams every change to an S3 bucket (5 GB free), plus a nightly snapshot kept for 30 days.
- **Safety first.**
  - Turn on MFA for the root account.
  - Set an AWS Budgets email alert at $1 and at $15.
  - The IAM user DigiOrbit uses may only call the chosen Bedrock models.
  - Keys stay in the server environment, never in the DB.
  - Each AWS step will be explained in plain words before we do it.

## 7. Where does what live (after the restructure)

| I want to change… | Look in |
|---|---|
| A screen | `app/(app)/<area>/` (for example `app/(app)/people/[id]`) |
| A shared UI piece (card, table, chart, icon) | `components/ui/` |
| Who can see whom | `modules/identity/policy.ts`, and nowhere else |
| A number shown anywhere | `modules/signals/` (one definition per signal, used by screens, digests and AI) |
| How a tool is synced (ClickUp, GitHub, Calendar…) | `modules/connectors/<tool>/` |
| Event storage, account linking, bulk-import rules, the Data check | `modules/activity/` |
| Highlights, kudos, wins, nominations | `modules/recognition/` |
| AI models, prompts, cost caps, grounding checks | `modules/ai/` |
| My Work assistant (chat, approvals, check-in, PR comments, task sync) | `modules/assistant/` |
| Emails, push, digests, Slack posts | `modules/notifications/` |
| Background jobs and schedules | `modules/jobs/` |
| DB, encryption, config | `modules/core/` |

Each module follows the same pattern:
- `index.ts` holds its public functions, and is the only thing other modules import.
- `repo.ts` holds its SQL.
- `schema.ts` holds its zod schemas.
- Its tests sit next to the code.

A lint rule enforces this, so the structure cannot drift back into a tangle.

## 8. Defaults we will use unless you say otherwise

| Topic | Default |
|---|---|
| Kudos visibility | The whole org. The sender can choose team or private (recipient + their manager). |
| Recognition feed | Org-wide for kudos and confirmed highlights. A person can hide any item from the feed; it stays on their page. |
| Self-logged wins | Visible straight away to the person and their reporting chain. They go to the feed only after a manager acknowledges them. |
| Nominations | Recognition only. Any rewards are handled outside DigiOrbit, so it never becomes a pay input. |
| "Who viewed my page" | Visible to the person (names, by month). |
| Meeting titles | Not stored. Each person can opt in. |
| Multiple roles | One primary role plus up to two secondary roles. Their signals are combined. |
| Pulse 3D orb | Kept as the My Work › My projects hero and the Ask AI empty state. Off for reduced motion, plus a "Lite visuals" switch. |
| Theme | Auto / Light / Dark switching turned on, with Auto following the OS. Light-theme colours are fixed to pass contrast checks. |
| Mobile | Home, My Work, Recognition, Ask AI and the review queue are fully designed for phones. Admin screens are desktop-first. |
| Reporting lines | HR enters them in DigiOrbit (or imports a CSV). |
| Slack/Teams activity counts | Off. Slack is used for kudos and notifications. |
| AI cap | $20/month hard cap, with AWS alerts at $1 and $15. |

## 9. Open items (not blocking Stages 0–2)

1. ~~Google or Microsoft?~~ **Google** (D13).
2. **Client calendars: what do clients allow?** We don't know yet, so the plan doesn't depend on it (D14). The Stage 3 survey will answer it. Until Google approves the External app, it works for at most 100 named test users, and their sign-ins expire after about 7 days, so we don't rely on it before then.
3. **Scope of client accounts.** Meetings only (the default), or also client-hosted Jira, GitHub or Slack?
4. **Employee notice and consent.** Calendar and Slack metadata collection should be covered by an internal policy. Who signs it off: HR or legal?
5. **Bedrock region.** Mumbai, if our chosen models are available there, otherwise a cross-region profile. Do any clients require data to stay in India?
