# DigiOrbit: Technical Architecture

*This is the Sr. Technical Architect's section, reconciled with the product and UX sections. Decision numbers (D1, D2 …) refer to [README.md §3](README.md#3-decision-log). Paths are relative to the repo root.*

---

## 1. Current-state audit

**A. Two sign-in systems in one process.**
- `proxy.ts` gates two cookies:
  - `ca_session` is the personal assistant's ClickUp-token login (`lib/auth/*`). Sessions live in KV and hold the encrypted ClickUp token (`lib/auth/session.ts`). The whole gate is skipped when `AUTH_SECRET` is unset (`lib/auth/config.ts`).
  - `px_session` is the platform login (`lib/platform/auth.ts`: scrypt, optional Google, sessions in SQLite).
- Each login has its own AsyncLocalStorage context (`lib/auth/context.ts`, `lib/platform/context.ts`).
- They are cross-wired. `lib/platform/guard.ts` imports `checkOrigin` from `lib/auth/guard.ts`, and `lib/integrations/store.ts` uses `lib/auth/crypto` and `authEnabled()`.

**B. Secrets.**
- `lib/integrations/store.ts` saves tokens as `plain:<token>` when `AUTH_SECRET` is unset.
- The same `AUTH_SECRET` is both the session secret and the data-encryption key.
- There is no key rotation.

**C. Two storage systems.**
- SQLite (`lib/db`) holds platform data.
- A KV layer (`lib/kv.ts`) holds chats, approvals, the audit log, push subscriptions, settings, rate limits and personal secrets. It is JSON files under `data/u/...`, Upstash Redis, or an in-memory fallback that silently forgets.
- KV keys are namespaced by ClickUp user id, not by org or person.

**D. Two "connections" systems.**
- `lib/connections/*` holds per-user keys and CLI checks.
- `lib/integrations/*` holds encrypted workspace integrations.
- API clients are duplicated: GitHub in 4 files, ClickUp in 4.
- The UI is duplicated too: two shells, two `RepoPicker.tsx` files, two chat screens.

**E. Blocks multi-tenancy and configurability.**
- Every sign-up creates a new workspace with that person as `owner` (`lib/platform/auth.ts`). There is no invite or "join my org" flow.
- Roles are hard-coded unions:
  - platform `Role = owner|cxo|manager|developer` in `lib/platform/context.ts`
  - person `Role = developer|designer|client_success|manager` in `lib/analytics/types.ts`, the zod schema in `app/api/cxo/people/[id]/route.ts`, and migration 7
- Tools are hard-coded too: `Provider = clickup|github|jira` and `ROSTER` in `lib/integrations/identity.ts`.
- There is no visibility model. Any `manager` sees everyone, and there are no reporting lines.

**F. Schema gaps** (`lib/db/migrations.ts`).
- Activity is split across three source-specific tables (`tasks`, `commits`, `pull_requests`), so every new tool needs new tables, loaders and metrics.
- Tasks store one row per assignee, and `tasks.project` is free text.
- `identities` has no connection id, account kind or client tag, so a client calendar account can't be modelled.
- The "imported" flag is computed at read time (`lib/analytics/clean.ts`), so new data can shift past numbers.
- `removeIntegration` deletes people with a fragile heuristic.
- `ai_insights` stores no model, prompt version or cost.
- There is no SQL audit table.

**G. Layering.**
- Routes run SQL directly (for example `app/api/cxo/people/[id]/route.ts`).
- `loadDataset()` (`lib/analytics/load.ts`) loads the org's whole history into memory on every view and every AI tool call.
- Analytics, AI prompts and route logic are mixed together.

**H. Sync runtime.**
- Sync runs inside the HTTP request (`app/api/cxo/sync/route.ts`, `maxDuration = 300`).
- There is no queue, no schedule and no per-stream cursor, and the rate limiter is per process.
- Hard page caps (`MAX_PAGES = 30` in `lib/integrations/clickup.ts`, about 3,000 tasks, plus GitHub caps) can silently truncate data. That breaks "counts match the source".

**I. Hosting mismatch.** KV assumes serverless (Redis, the `VERCEL` check), but the DB is a local SQLite file, which serverless doesn't keep.

**J. AI layer.**
- `lib/llm/index.ts` is tied to Gemini's message type and to ClickUp's `Tool` type.
- There is no cost tracking; the only limit is a daily count in KV.
- The current providers are free tiers, whose terms may allow training on our data.

**K. Rule conflicts.**
- The `compare_people` chat tool (`lib/analytics/cxoTools.ts:109`) and its prompt.
- `PRIORITY_WEIGHT` and `completedPoints` (`lib/analytics/metrics.ts`) are a score in all but name.
- The forecast and capacity code (`lib/analytics/capability.ts`) can read as a performance prediction.
- `lib/analytics/seed.ts` holds fake people.

**Worth keeping:**
- The normalized adapter idea (`lib/integrations/types.ts`) and idempotent upserts.
- The data audit that recounts from the source by a second route (`lib/integrations/audit.ts`).
- The grounded-number check with a rule fallback (`lib/analytics/insights.ts`).
- The approve-before-write gate (`lib/approval/gate.ts`).
- Hashed session tokens, the CSRF origin check, AES-GCM, and append-only migrations.
- The careful merge/promotion and bulk-import logic.

---

## 2. Target architecture

One Next.js app and one Node process, organised as **domain modules** with strict layers:

```
UI (app/, components/)  →  API route (thin: zod parse, call ONE service, shape response)
                        →  Service (business rules + permission checks; takes ctx)
                        →  Repository (SQL only; takes OrgScope)  →  DB
Jobs and AI tools call the SAME services as routes. Nothing calls a repository from outside its module.
```

```
app/
  (auth)/login, invite/[token]
  (app)/me/…                 ← My Work: my page, assistant, my projects (Pulse), PRs, my accounts
  (app)/people/[id]          ← the Person page (same for self / manager / HR)
  (app)/team, projects, clients, recognition, ask
  (app)/integrations, admin/{org,people,roles,signals,ai,audit}
  api/…                      ← thin handlers grouped by module
modules/
  core/         db (Kysely), tx, ids, clock, crypto (envelope keys), errors, config, logger
  tenancy/      orgs, org settings, plan limits
  identity/     users, sessions, password/Google sign-in, invites, policy.ts (who can see whom)
  people/       persons, reporting_lines, teams, role_templates, clients, projects, project_sources
  connectors/   framework/ (contract, registry, runner, cursors, oauth, http+ratelimit)
                clickup/ github/ jira/ gcal/ slack/ figma/ msgraph/
  activity/     work_items, work_events, identity linking, bulk-import flagging, data check
  signals/      catalogue, evaluator, daily rollups, notes (overdue, quiet days, open PRs)
  recognition/  highlights (detector + review queue), kudos, wins, nominations
  ai/           providers/ (bedrock, gemini, groq, local-claude), router, caps, ai_runs,
                grounding.ts, tools/ (built over services), prompts/ (versioned files)
  assistant/    My Work: chats, approval gate, ClickUp/GitHub write tools, check-in,
                PR comments, task sync   [from lib/clickup, git, sync, approval, pr-comments, chats]
  notifications/ in-app, web push, digests, Slack/Teams posts   [from lib/push, app/api/cron]
  jobs/         jobs table, scheduler, worker loop
  audit/        audit_log writes and queries
components/ ui/ (shared library), me/, people/, recognition/, admin/
```

Every module has the same layout:
- `index.ts`: its public functions, the only file other modules may import
- `repo.ts`: its SQL
- `types.ts` and `schema.ts`: its types and zod schemas
- tests next to the code

An ESLint `no-restricted-imports` rule enforces this. `app/**` may import only `modules/*/index`, and `repo.ts` is private to its own module. The "where does what live" map is in [README.md §7](README.md#7-where-does-what-live-after-the-restructure).

---

## 3. Domain and data model

The tenant is the **Org**: rename `workspaces` → `orgs` and `workspace_id` → `org_id`. **Every table has `org_id NOT NULL`, and every unique key and index starts with `org_id`.**

| Table | Key columns | Notes |
|---|---|---|
| `orgs` | id, name, slug, settings_json, ai_monthly_cap_usd | |
| `users` | id, email (unique), name, password_hash?, google_sub?, status | The login account. |
| `memberships` | org_id, user_id, person_id, access_json (`employee`, `manager`, `hr`, `leadership`, `org_admin`), status | Links a login to a Person. **Access level ≠ job role.** |
| `invites` | org_id, email, access, token_hash, expires_at | Replaces open sign-up. |
| `sessions` | id_hash, user_id, org_id, expires_at | Keeps the current design. |
| `persons` | id, org_id, name, primary_email, role_template_id, secondary_role_ids_json, designation, team_id?, start_date (first interaction, automatic), timezone, active | |
| `reporting_lines` | org_id, person_id, manager_person_id, kind (`line`, `lead`, `dotted`), valid_from, valid_to | History is kept. Index (org_id, manager_person_id). |
| `teams` | org_id, id, name, lead_person_id | |
| `role_templates` | org_id, id, key, label, signal_keys_json, highlight_rules_json, sections_json | Developer, TL, Manager, BA, BDE, HR and Designer are rows. |
| `clients` | org_id, id, name, domains_json | |
| `projects` / `project_sources` | org_id, client_id?, name / connection_id, kind (repo, list, jira_project, figma_project, calendar), ref, layer | Extends the current tables. |
| `connections` | org_id, id, provider, scope (`org`/`person`), owner_person_id?, client_id?, label, auth_kind, secret_enc, key_version, config_json, status, health_json | Replaces both `integrations` and `lib/connections` secrets. |
| `sync_cursors` | org_id, connection_id, stream, cursor, updated_at | One cursor per stream. |
| `identities` | org_id, id, provider, connection_id, external_id, account_kind (`work`, `client`, `bot`), client_id?, email, login, display_name, person_id?, link_method | **Many per person per source.** UNIQUE(org_id, provider, external_id). |
| `work_items` | org_id, id, source, external_id, kind (task, pr, design_file, meeting), project_id?, title, url, state, status_raw, parent_id?, created_at, due_at, done_at, flags_json, props_json | **Current state**, so counts match the tool. |
| `work_item_people` | org_id, item_id, identity_id, relation (assignee, author, reviewer, attendee, organizer) | Fixes "one row per assignee". |
| `work_events` | org_id, id, source, connection_id, external_id, type, actor_identity_id, person_id, item_id?, project_id?, client_id?, occurred_at, flags (`bulk_import`, `merge`, `promotion`, `bot`, `off_hours`), props_json, ingested_at | **Append-only facts.** UNIQUE(org_id, source, external_id, type). Indexes (org_id, person_id, occurred_at) and (org_id, type, occurred_at). |
| `signal_definitions` / `daily_rollups` | see §5 | |
| `highlights` | org_id, id, person_id, rule_key, evidence_event_ids_json, draft_text, final_text, status (`pending`, `confirmed`, `dismissed`, `snoozed`), reviewer_person_id, dismiss_reason, reviewed_at, escalated_at, ai_run_id | Only `confirmed` highlights are readable outside the reviewer and HR audit (D11). |
| `workload_notes` | org_id, person_id, kind (`off_hours_repeat`), period, evidence_json | Private to the manager chain and the person (D10). |
| `kudos` | org_id, id, from_person_id, to_person_id, message, evidence_urls_json, value_tag, visibility, source (app, slack, teams), hidden_by?, hidden_reason? | |
| `wins` | org_id, id, person_id, title, description, evidence_urls_json, occurred_on, category, status (`logged`, `acknowledged`, `question`), feed_opt_in | Evidence is required. |
| `nominations` / `nomination_cycles` | org_id, id, cycle_id, nominee_person_id, nominator_person_id, citation, evidence_json, outcome | |
| `ai_runs` | org_id, id, job, provider, model, prompt_key, prompt_version, input_hash, in_tokens, out_tokens, cost_micro_usd, grounded, status, ms | |
| `audit_log` | org_id, id, actor_user_id, action, subject_kind, subject_id, before_json, after_json, at | Admin actions, approvals, link changes, recognition decisions, page views. |
| `jobs` | id, org_id, kind, payload_json, run_at, attempts, lease_until, status, last_error | See §8. |
| `chats`, `pending_actions`, `push_subscriptions`, `user_settings` | org_id, person_id, … | Moved from KV. |

**Event types** are namespaced strings checked against a registry, for example `task.completed`, `pr.merged`, `pr.reviewed`, `design.version_saved` and `meeting.attended`. **`bulk_import` and `off_hours` are decided at ingestion and stored**, so past numbers never shift. Off-hours uses the person's time zone, shift and org holidays.

**Org isolation is enforced four ways:**
1. Every repository function's first argument is an `OrgScope`. This is a branded type you can only get from a verified session or a job's stored `org_id`.
2. A unit test parses every SQL string in `repo.ts` files and fails if one touches a tenant table without `org_id`.
3. A two-org fixture test calls every service as org A and checks that nothing from org B comes back.
4. On Postgres, add Row-Level Security as a second layer.

---

## 4. Connector framework

```ts
interface Connector<Cfg> {
  provider: string;                                   // "github"
  auth: { kind: "token" } | { kind: "oauth2"; authorizeUrl; tokenUrl; scopes: string[]; pkce: boolean };
  scope: ("org" | "person")[];                        // gcal = person (incl. client accounts); github = org
  capabilities: { streams: StreamSpec[]; webhooks?: WebhookSpec; writes?: string[] };
  configSchema: ZodType<Cfg>;
  validate(ctx: ConnCtx): Promise<{ ok: true; account: string } | { ok: false; error: string }>;
  sync(ctx: ConnCtx, stream: string, cursor: string | null, budget: SyncBudget):
    AsyncIterable<{ items?: NormItem[]; events?: NormEvent[]; people?: PersonHint[]; cursor: string; notes?: string[] }>;
  handleWebhook?(ctx: ConnCtx, req: VerifiedRequest): Promise<NormEvent[] | "resync">;
  dataCheck?(ctx: ConnCtx): Promise<SourceAudit>;    // recount by a second route (today's audit.ts)
}
```

**The runner** (`connectors/framework`) does everything an adapter shouldn't have to:
- decrypting secrets and refreshing OAuth tokens
- one shared rate limiter per connection, stored in SQLite
- retries
- saving the cursor after each page, so a crash resumes where it stopped
- transactions, identity linking, and logging each run to `sync_runs`

**Backfill** is a sync with `cursor = null` and a `since` floor (120 days by default). It runs as low-priority jobs, one page per job.

**Caps are never silent.** If a cap is hit, the run is marked `partial`, the UI says "counts may be incomplete", and a follow-up job continues.

**Health.** `health_json` records the last OK time, last error, rate-limit headroom and Data check status.

**Webhooks** for GitHub, Jira, ClickUp, Figma, Slack, Microsoft Graph and Google push go to `/api/hooks/<provider>/<connectionId>`. Signatures are verified, and a webhook usually just queues a sync job. The timed sync stays as the safety net.

**How the new tools fit:**
- **Google Calendar / Meet.**
  - Uses person-scoped OAuth (`calendar.events.readonly`). In **My Work › My accounts**, an employee clicks "Connect another calendar", signs in with the *client-issued* account, and picks the Client. That creates a `connections` row (scope `person`, with `client_id`) and an `identities` row (`account_kind = client`).
  - Events become `work_items(kind = meeting)` and `meeting.attended` events. They record start, end, attendee count and domains, whether the person organised it, and whether it has a Meet link.
  - The title is **not stored by default**; it is replaced by the client or project label.
  - **Two Google OAuth apps (D13, D14):**
    - an **Internal** app in DigiProdigy's Workspace for company calendars, which needs no Google verification
    - an **External** app for client-issued accounts. It needs verification because calendar read access is a "sensitive" scope. This is lighter than a "restricted" scope, which would need a paid security audit. Submit it during Stage 3.
  - **Three ways to add a client calendar**, all producing the same `meeting.attended` events, with `props.via` recording the source:
    1. `ics`: a read-only secret iCal URL, polled.
    2. `mirror`: events in the person's own DigiProdigy calendar that match a client tag or colour the person picked.
    3. `oauth`: once the External app is verified.
  - **Risk:** a client's Workspace admin may block both third-party apps and secret iCal addresses. The `mirror` path always works.
  - Meet attendance detail needs Workspace admin consent, so calendar data comes first.
- **Microsoft Teams / Outlook.** Microsoft Graph with a multi-tenant app. Calendar works exactly like Google, client accounts included. Teams chat is metadata only and off by default.
- **Slack.**
  - Used first as a **recognition channel**: `/kudos` and emoji reactions create `kudos`, and DigiOrbit posts confirmed highlights and digests.
  - Activity counts are **off by default** and metadata only.
  - Message text is never stored or sent to the AI.
- **Figma.**
  - OAuth or a personal token, with the admin choosing which projects to read (Figma can't list every file in an org).
  - Versions become `design.version_saved` and comments become `design.commented`.
- **Privacy rule in code.** `NormEvent.props` is checked against a per-connector zod schema that has **no body or content fields**. Anything else is dropped before storage, and a test checks this for each connector.

---

## 5. Signals / metrics engine

A **signal** is a named, explainable fact. Signals are configuration (`signal_definitions`), seeded per role template and editable per org:

```
key: "prs_merged"      label: "Pull requests merged"
event_types: ["pr.merged"]   filter: { exclude_flags: ["promotion","bot"] }
aggregation: count | count_distinct(item) | median_between(task.started→task.completed) | list
window: period            exclude_bulk_import_for_speed: true
how_counted: { counts: "...", leaves_out: "...", source: "GitHub" }   ← shown in the UI popover
applies_to_roles: [developer, team_lead]
```

The filter language is deliberately small: event types, flags, source, project or client, and equality on approved props. It has no free SQL. **Notes** (overdue, quiet days, PRs open more than N days) are the same kind of config with a threshold, and they appear as plain notes, never grades.

**Computation.** After each sync, and nightly, a job rebuilds `daily_rollups(org_id, person_id, day, signal_key, value, evidence_count)` for the affected days. Period totals are a `SUM` over days. Current-state counts (open tasks, overdue) come straight from `work_items`, which is why they match the tool.

**Consistency.** There is one service, `signals.getPersonFacts(ctx, personId, period)`. The person page, team page, digests, AI tools and highlight detector all call it. Every number carries an `evidence` query (the list of items, with links), so any figure can be clicked through. A parity test asserts that page numbers equal AI tool numbers.

**There is no sort or rank operation on signals.** Team lists come back alphabetically (D9), and the service has no "top N".

**Stage 2 note.** `getPersonFacts` ships first as a facade over today's tables (`lib/analytics/personWork.ts`). Screens and AI move onto it straight away. The events track (§10, step 4) later swaps its internals without touching the screens.

---

## 6. AI layer (AWS Bedrock behind a provider interface)

```ts
interface LlmProvider {
  id: string;
  chat(req: { system: string; messages: Msg[]; tools?: ToolSpec[]; maxTokens: number; json?: ZodType }):
    Promise<{ message: Msg; usage: { in: number; out: number } }>;
}
```

We use our own neutral `Msg`/`ToolSpec` types and convert inside each provider. This removes the Gemini-shaped coupling in `lib/llm/index.ts`.

- **Bedrock provider.** `@aws-sdk/client-bedrock-runtime` with the **Converse API**. One code path covers Amazon Nova and Claude on Bedrock, including tool calling.
- **Gemini, Groq and local Claude** stay as development-only providers. They are disabled for real employee data (D5).
- An org setting picks the model for each job.

| Job | Default | Fallback |
|---|---|---|
| Chat with tools (My Work assistant, Ask AI) | Claude Haiku on Bedrock (better tool use) | Nova Lite |
| Person/week summaries | Nova Lite | Claude Haiku |
| Highlight drafting (one sentence from evidence) | Nova Micro | Nova Lite |
| Kudos/win tidy-up | Nova Micro | |

**Cost at 30–50 employees.** These figures are estimates; check the current prices on the Bedrock pricing page for the region we choose.
- Highlight drafts: about 1,100 calls a month, roughly $0.50.
- Summaries: roughly $0.20.
- Chat: about 50 people × 3 questions a day × 4 tool steps. With prompt caching on the fixed system prompt and tools, roughly $3–8.
- **Total: about $5–15 a month.**

The `ai/router` enforces a hard org cap (default $20) before every call. When the cap is reached it refuses, or falls back to rule-based text. AWS Budgets also sends email alerts at $1 and $15.

**AWS setup (explained step by step when we do it).**
1. Turn on MFA for the root account.
2. Create an IAM user whose policy allows only `bedrock:InvokeModel*` and `bedrock:Converse*` on the chosen models.
3. Choose a region: Mumbai `ap-south-1` if the models are offered there, otherwise a cross-region inference profile.
4. Enable model access in the console.
5. Keep keys in the server environment, never in the DB.

**Tools over the same services.** `ai/tools` is a registry of read-only tools that call `signals`, `people`, `activity` and `recognition` services **with the asking user's ctx**, so the AI sees only what that user can see. Write tools (ClickUp updates, PR comments) stay behind the approval gate, now stored in SQLite. **`compare_people` is deleted.**

**Guardrails:**
1. **Numbers only from tools.** Generalise `ungroundedNumbers` (`lib/analytics/insights.ts`) to check every reply against every tool result in that turn. Retry once, then fall back to rule text.
2. **Evidence.** Each highlight or summary statement cites event or item IDs. A validator checks the IDs exist and belong to that person, and the UI shows the links.
3. **No ranking.** Prompts (versioned files in `ai/prompts/`) forbid it, tools can't do it, and an output check rejects comparison wording about people.
4. **Untrusted text.** Titles, commit messages and comments are wrapped as data, never treated as instructions.

**Highlight detector (nightly job per org):**
1. **Rules** from the role template find candidates against the person's **own** baseline, never against peers. Examples: reviews outside their project, an urgent task closed, helping another team, a first contribution to a new area. Specific off-hours events also qualify (D10). A repeated off-hours pattern instead writes a `workload_notes` row for the manager.
2. The **LLM** drafts one sentence from a pseudonymised evidence bundle.
3. The **validator** checks grounding and evidence IDs.
4. **Review.** The candidate goes to `highlights(status = pending)` for the **TL if there is one, otherwise the direct manager**. Escalation runs from a job: after 7 days to the next manager up, after 14 days into HR's stale list.
5. **Visibility.** Only `confirmed` highlights are visible to the person, their reporting chain, HR and leadership. `dismissed` highlights are visible only in the HR audit view (D11). Dismiss reasons are counted per rule so rules can be tuned. Every decision is written to `audit_log`.

**PII minimisation:**
- Send aliases (`P1`, `P2`) instead of names and emails, and map them back afterwards.
- Send titles only when the job needs them.
- Never send message, chat or calendar bodies.
- Log an `input_hash`, not raw prompts, by default. An admin can switch on 7-day raw logging for debugging.
- Bedrock doesn't use inputs for training and keeps data in the chosen region.

---

## 7. Sign-in and permissions

**One sign-in.** Keep the platform auth (`lib/platform/auth.ts`: SQLite sessions, scrypt, Google) and add:
- **Google sign-in limited to the company domain**
- invites, with open sign-up closed

Delete the ClickUp-token login (`lib/auth/clickupAuth.ts`, `session.ts`, KV sessions, `ca_session`). ClickUp becomes a **person-scoped connection** in My Work, and code that read `currentAuth().token` calls `connectors.getCredential(ctx, "clickup")` instead.

There is one cookie and one `RequestCtx { userId, orgId, personId, access }`, set by one `withSession(handler, { permission })` wrapper that replaces both `withAuth` and `withPlatform`. `proxy.ts` (Next 16's replacement for middleware) only checks that the cookie is present; real checks happen in services.

**Permissions are access levels plus relationships, decided only in `identity/policy.ts`:**

```
canViewPerson(ctx, p) = ctx.personId === p                     // self: same page the manager sees
                      || isInManagerChain(ctx.personId, p)     // recursive CTE over current reporting_lines
                      || has(ctx, "hr") || has(ctx, "leadership") || has(ctx, "org_admin")
canReviewHighlight(ctx, h) = isReviewerFor(ctx.personId, h.person_id)   // TL, else direct manager; escalation target
canSeeDismissed(ctx)       = has(ctx, "hr")                             // audit view only (D11)
canAdmin(ctx, area)        = has(ctx, "org_admin")
```

**Enforcement:**
- Every service function that takes a person id calls `policy.assert…` first.
- List services filter by `visiblePersonIds(ctx)`, one recursive CTE that works on both SQLite and Postgres.
- Routes hold no permission logic beyond the wrapper.
- AI tools and jobs go through the same services (jobs use a system ctx scoped to one org).
- A **permission matrix test** runs in CI. It covers self, manager, skip-level, peer, HR, leadership and other-org access, for each service, each with an expected allow or deny.

---

## 8. Runtime: AWS EC2, background jobs, backups

**Recommendation: one small, always-on EC2 instance (D7).** Serverless can't keep a SQLite file and kills background work.

- **Instance.**
  - `t4g.small` (ARM, 2 GB RAM) with a 20 GB gp3 disk, in Mumbai `ap-south-1` (if Bedrock models are available there).
  - Node 24, `next build && next start` under systemd.
  - A `t4g.micro` (1 GB) only works if we build in GitHub Actions and copy the build over, or add swap.
- **Cost reality.**
  - AWS accounts created after July 2025 get starting **credits for a limited period (about 6 months)**, not 12 months of free instances. Confirm this at sign-up.
  - After the credits, a `t4g.small` costs roughly $12 a month.
  - The design has no AWS lock-in. The same setup moves to an Oracle free VM or an office machine with no code changes.
- **Public HTTPS and webhooks.** A named Cloudflare Tunnel on a domain (free). There are no open inbound ports, and the webhook URLs stay stable. `next.config.ts` already allows tunnel hosts.
- **Background work.** An in-process worker started from `instrumentation.ts` `register()` (only when `NEXT_RUNTIME === "nodejs"`).
  - Every 15–30 seconds it claims a job with a lease (`UPDATE … SET lease_until … WHERE status='queued' AND run_at<=now`). On Postgres this becomes `FOR UPDATE SKIP LOCKED`.
  - Schedule:
    - incremental sync per connection every 30–60 minutes
    - rollups after each sync
    - highlight detection, escalations and digests nightly, in org local time
    - the Data check weekly
- **Backup wake-up.** Keep the GitHub Actions hourly cron (`.github/workflows/digest.yml`), pointed at `/api/cron/tick` with `CRON_SECRET`. "Sync now" queues a job and the UI polls it.
- **SQLite.**
  - WAL and `busy_timeout` (both already on).
  - **One process only**, because SQLite allows a single writer.
- **Backups.**
  - **Litestream** streams the WAL continuously to an S3 bucket (5 GB free), alternatively Cloudflare R2.
  - A nightly `VACUUM INTO` snapshot is kept for 30 days.
  - Do a restore drill once per stage.
- **Remove Upstash/KV entirely.** Rate limits move to in-memory counters (one process) or SQLite.

---

## 9. SQLite → Postgres path

**Recommendation: Kysely** (a typed query builder) behind the repository layer. Use it in new modules now and move old ones over gradually.
- Kysely produces readable SQL, has SQLite and Postgres dialects, and needs no codegen.
- **Caveat:** Kysely's SQLite dialect expects a better-sqlite3-style object, and `node:sqlite`'s `DatabaseSync` needs a small adapter. **Do a 1-day spike first.** If the adapter is awkward, keep raw SQL, but only inside `repo.ts` files.
- The alternative is Drizzle, which has nicer schema-as-code but is a heavier abstraction.

**Migrations.** Keep numbered, append-only TypeScript migrations in a portable subset of SQL:
- TEXT ids
- INTEGER epoch-ms timestamps
- JSON stored as TEXT (moved to `jsonb` later)
- `ON CONFLICT DO NOTHING` instead of `INSERT OR IGNORE`

A **CI job with a free `postgres` service container** runs all migrations and repository tests against Postgres on every PR from Stage 1. The switch then becomes a config change plus a one-time copy script.

---

## 10. Migration plan

These are the engineering steps behind the combined roadmap in [README.md §5](README.md#5-combined-roadmap). Each step ships and is verified before the next.

| Step | Roadmap stage | Work | Verify |
|---|---|---|---|
| **0. Safety net** | Stage 0 | EC2 hosting, Litestream and a restore drill. Characterization snapshots of `personWork`, `buildOverview` and AI tool outputs on a real DB copy (kept outside the repo). Remove `compare_people`, `PRIORITY_WEIGHT`/`completedPoints` and judgemental forecast wording. Move `seed.ts` to `tests/fixtures`. Visible `partial` syncs. | `npm run check`, snapshots match, restore works |
| **1. Foundation** | Stage 1 | `modules/core` db (after the Kysely spike), `jobs` and the worker, `audit_log`, and envelope encryption: a per-org data key wrapped by a separate `DATA_KEY`, with `key_version`. Drop `plain:` tokens. Migrate workspaces→orgs. Sync runs through jobs. | Migration tests on a DB copy, worker crash/resume test, same counts as step 0 |
| **2. One sign-in, one shell** | Stage 1 | `withSession`, invites, domain Google sign-in, and ClickUp as a person connection. A one-time KV→SQLite importer (`data/u/*`). My Work moves under `app/(app)/me`, with one shell. **Delete** `lib/auth/{clickupAuth,session,config,context,profile}.ts`, `lib/kv.ts`, `lib/store.ts`, `lib/connections/secrets.ts`, `ca_session` and the Upstash env vars. | E2E sign-in, approvals still work, chats survive the import, CI grep finds no `kv()` |
| **3. Org model and visibility** | Stage 1 | persons↔memberships, `reporting_lines`, `role_templates` (seeded from today's 4 roles plus BA, BDE, HR, TL), access levels, `policy.ts`. `/api/cxo/*` moves onto services. | Permission matrix, two-org isolation test |
| **3b. Facts facade** | Stage 2 | `signals.getPersonFacts` over today's tables. Person page, Home, Team, digests and AI tools move onto it. | Page/AI parity test, step 0 snapshots (only intended removals differ) |
| **4. Activity model** | Engineering track (Stages 2–3) | `work_items`, `work_item_people`, `work_events`, extended `identities` and `connections`. Adapters use the new contract with cursors and **dual-write**. A nightly parity job must show zero differences for 2 weeks, then reads switch and old tables are dropped. `bulk_import`/`off_hours` are stored at ingestion. | Parity report, Data check still matches the sources |
| **5. Signals engine** | Engineering track | Catalogue and rollups replace the facade's internals. Retire `lib/analytics/{load,metrics,capability}`; the classification helpers move into `activity/`. | Parity test, snapshots |
| **6. AI layer** | Stage 2 | Provider interface, Bedrock, `ai_runs`, caps, grounding on all outputs, versioned prompts. Gemini/Groq kept for development only. | A fixed set of about 30 questions with expected tool calls, 100% grounding pass, cost report |
| **7. Recognition** | Stages 2–3 | Wins and developer highlights with the review queue (Stage 2). Kudos, nominations, HR views and more patterns (Stage 3). | An unconfirmed highlight is invisible through every API, dismissed is HR-only, pilot team runs the full flow |
| **8. New connectors** | Stage 4 | Google Calendar (client accounts), Slack (kudos and notifications), Figma, Microsoft Graph. | Per connector: privacy schema test, cursor-resume test, Data check |
| **9. SaaS readiness** | Stage 5 | Org self-signup, OAuth apps, plan limits, Postgres switch, RLS. | Cross-org tests, onboarding in under 30 minutes |

---

## 11. Technical risks

1. **Kysely + `node:sqlite` adapter maturity.** Do the spike first. The fallback is raw SQL inside `repo.ts` files.
2. **SQLite is single-writer.** Run one process. This is fine at this scale, and Postgres removes the limit later.
3. **The worker in `instrumentation.ts` needs a long-running server.** It must never be deployed to serverless.
4. **Dual-writing doubles sync writes** for a few weeks. This is acceptable.
5. **ClickUp/GitHub page caps** must become resumable jobs, or "counts match the source" can't be guaranteed.
6. **Google OAuth verification** for the External (client-account) app takes days to weeks. Submit it during Stage 3; until then, client calendars use ICS links or mirror events (D14). DigiProdigy's own calendars use the Internal app and aren't affected.
7. **The AWS credit period ends.** Put a calendar reminder a month before, and decide then: keep paying (about $12 a month) or move to a free host.
