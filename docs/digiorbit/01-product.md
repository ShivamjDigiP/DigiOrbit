# DigiOrbit: Product

*Sr. Product Owner section. Reconciled with the architecture and UX sections; the decision numbers (D1…) refer to [README.md §3](README.md#3-decision-log).*

---

## 1. Problem and vision

**Problem.** At DigiProdigy, managers mostly notice the work that happens in front of them. Some good work is invisible to them:
- a developer fixing production at 11 pm
- a designer redoing a handoff three times
- a BDE on client calls from a client-issued calendar
- an HR person running 14 interviews in a week

That work goes unthanked. When appraisal time comes, people rely on memory and on whoever spoke up most. The facts already sit in the tools, but nobody joins them up.

**Vision.** DigiOrbit gathers each person's work from the tools they already use and shows it as plain facts with links. AI helps spot work that goes beyond the normal, and a human confirms it before anyone sees it, so it becomes recognition. Every employee also gets **My Work**, a personal space that helps them do their work.

**Core promise: "No good work goes unnoticed."**

**Non-goals (written into the product charter):**
- **Not surveillance.** No keystrokes, screenshots, active-window tracking, message content or meeting content. Chat and calendar data is metadata only.
- **Not a ranking tool.** No scores, ranks, bands, percentiles, "exceeding / needs support", leaderboards or better/worse comparisons, on any screen, export, AI answer or API. People lists are alphabetical (D9).
- **Not an HRMS or payroll system.** DigiOrbit can *feed* an appraisal conversation (an export of confirmed recognition). It never holds a rating.
- **Not a productivity meter.** No lines of code, "hours active" or "utilisation %".

---

## 2. Personas and jobs-to-be-done

| Persona | Top 3 jobs |
|---|---|
| **Employee (any role)** | 1. See my own work exactly as my manager sees it. 2. Add what the tools miss (a client call, mentoring) with proof. 3. Get through my day: check in on tasks, update ClickUp, draft PR comments, keep tasks and PRs in sync. |
| **Team Lead** | 1. See what my people did this week, by project, with links, in 5 minutes. 2. Catch extra effort and confirm it so it's recorded. 3. Spot what's stuck (overdue, PRs waiting, someone quiet for days) early. |
| **Manager** | 1. Clear my review queue quickly and fairly. 2. Nominate people with evidence. 3. Understand my teams' projects without asking for status reports. |
| **HR** | 1. Make sure every person, including quiet roles, gets recognition coverage. 2. Run nomination cycles and keep a record. 3. Pull confirmed recognition for appraisal or promotion talks. |
| **Leadership / CXO** | 1. See what the org delivered per project and client, in plain words. 2. Ask the AI questions over real data and get linked answers. 3. Trust the numbers (the Data check proves they match the tools). |
| **Org Admin** | 1. Connect tools once, map accounts to people (including client accounts), and watch sync health. 2. Set up teams, reporting lines, roles and templates without a developer. 3. Control recognition, AI and privacy settings. |

---

## 3. Role measurement framework

Each role gets a **role template**. A template has two parts:
- a list of **signals**: observable facts, each with an evidence link
- a list of **"beyond regular work" patterns** that the highlight detector watches for

These are **defaults**. An Org Admin can rename, add, remove or switch off any signal or pattern, and can build roles from scratch.

A signal is shown as a count plus its links ("12 PRs reviewed, see all"), never as a score.

**Source key:**
- **[Now]**: ClickUp, Jira or GitHub
- **[Planned]**: Google Calendar/Meet, Slack, Figma, Teams/Outlook
- **[Self-log]**: the person adds it, with an evidence link

### Developer
**Signals:**
- Tasks finished, open and overdue, per project. [Now]
- Commits per repo, and PRs opened, merged and open, with links. [Now]
- PR reviews given and review comments. [Now]
- Bugs fixed. [Now]
- Releases they were part of. Promotion PRs are listed but not credited as their own. [Now]

**Beyond regular work:**
- A production fix outside the person's working hours or on a holiday (D10).
- Reviews in repos outside their own project.
- Review load above *their own* usual.
- Unblocking someone else's blocked task.
- Picking up an urgent reassigned task.
- Docs or README work.
- Mentoring. [Self-log]

### Team Lead
**Signals:**
- Everything in the Developer template.
- Reviews across the team. [Now]
- Tasks triaged or re-planned, where the API exposes it. [Now]
- Planning, stand-up and client meetings. [Planned]
- 1:1s held, using metadata only. [Planned]

**Beyond regular work:**
- Covering a sprint during someone's leave.
- Incident coordination.
- Onboarding a new joiner: reviews and pairing in their first 60 days.
- Client escalation calls. [Planned + Self-log]

### Manager
**Signals:**
- Projects and clients overseen. [config]
- Client and internal meetings. [Planned]
- Highlights reviewed and nominations made. [DigiOrbit]
- Hiring interviews. [Planned]
- Tasks owned. [Now]

**Beyond regular work:**
- A client rescue.
- A scope expansion or new account won. [Self-log + Calendar]

### Business Analyst
**Signals:**
- Stories, specs and acceptance criteria written: issues they created or own, of type story or epic. [Now]
- Documents authored. [Self-log until a docs integration exists]
- Requirement and client workshops. [Planned]
- Clarifying comments on tasks, counted only. [Now]

**Beyond regular work:**
- Overnight requirement turnaround for a client deadline.
- Documenting a legacy system.
- UAT support outside hours.

### Business Development Executive
**Signals:**
- Client and prospect meetings, tagged to the client, **including client-issued calendar accounts**. [Planned]
- Proposals and estimates. [Self-log with a doc link]
- RFP responses. [Self-log]
- Follow-up tasks. [Now, if tracked]

**Beyond regular work:**
- A proposal turned around in under 48 hours.
- Meetings across time zones.
- A new client won or an existing one expanded. [Self-log, manager acknowledges]

**Note:** BDE depends most on self-logging until a CRM integration exists. Their page says so.

### HR
**Signals:**
- Interviews held, matched by an interview calendar or a title pattern. Titles are not stored. [Planned]
- Onboarding and offboarding sessions. [Planned]
- Engagement events. [Self-log]
- HR tasks. [Now, if used]

**Beyond regular work:**
- A hiring drive, compared with their own usual.
- Organising an event.
- Handling a sensitive case. This is a Self-log, **private to HR and the reporting chain, and never published**.

### UI/UX Designer
**Signals:**
- Design tasks finished. [Now]
- Figma versions published and comments resolved. [Planned]
- Handoffs: a Figma link on a dev task, or a "ready for dev" status. [Now + Planned]
- Design reviews and client demos. [Planned]

**Beyond regular work:**
- Several handoff rounds on one feature in a short time.
- A design-system contribution.
- Supporting developers after handoff.
- A late client-feedback turnaround.

### Custom role
The admin builds a custom role in two steps:
- **Signals:** picked from a catalog of everything the connected tools produce, plus "self-logged win".
- **Patterns:** built from three blocks:
  - *signal*
  - *condition*: off-hours / holiday / outside own team / above own usual / client-tagged / first time
  - *evidence required*

Examples: QA (bugs raised, release sign-offs) and DevOps (deploys, incident tasks).

### Rules for every role
- **"Above usual" compares a person only with their own history** (for example, their last 90 days). It never compares them with colleagues or "their level".
- **Off-hours uses the person's own working calendar**: their time zone, shift and the org's holidays.
- **Bulk-imported tasks** are counted and labelled, and are left out of speed, on-time and "above usual".
- Each signal shows its **source and last sync time**. A missing source shows "Not connected", never "0".

---

## 4. Recognition system

All four sources produce one **Recognition record** with these fields: who, what, when, evidence links, source type, status, visibility, and confirmed-by.

### 4.1 AI-spotted highlights
1. **Detect.** Each night the rules engine (not the LLM) checks each person's signals against their template's patterns. A match creates a *candidate* with its facts and links.
2. **Explain.** A low-cost Bedrock model drafts one or two sentences using only those facts. If the draft contains a number that is not in the input, it is rejected and replaced with a rule-built sentence.
3. **Review queue.** The candidate goes to the person's **Team Lead if they have one, otherwise their direct manager**. The person does not see it yet. The queue shows the draft, the evidence and *"Why this was flagged"*.
4. **Decide.** The reviewer picks one of:
   - **Confirm**
   - **Edit & confirm** (both versions are kept for audit)
   - **Dismiss**, with a reason: *Part of normal duties / Wrong data / Wrong person / Duplicate / Other*
   - **Snooze** for up to 7 days

   Dismiss reasons tune the pattern. A pattern that is dismissed often is flagged to the admin.
5. **Publish.** Only confirmed highlights appear on the person's page under "Recognised", in the feed and in the digest, and the person is notified. They can reply with a thank-you, or hide the item from the feed (it stays on their page).
6. **Dismissed suggestions are never shown to the employee (D11).** They stay in the audit log, which HR can see.
7. **SLA.** After 7 days unreviewed, the candidate goes to the next level up. After 14 days, HR sees it in a "stale queue". **It is never auto-published.**

### 4.2 Peer kudos
- Anyone can give kudos to anyone, with a message of up to 280 characters, an optional link and an optional value tag (from the org's configured values).
- Kudos are **visible to the whole org by default**. The sender can pick team-only or **private** (recipient and their manager).
- **Limits:**
  - 5 per person per week (configurable)
  - no self-kudos
  - at most 2 per week to the same person
- No approval is needed. A recipient's manager can hide an inappropriate kudos, with a reason, and HR sees every hide.
- **There is never a ranking total.** Managers see the messages, not a count. The person sees their own count.

### 4.3 Self-logged wins
- Each win has a title, what happened, a date, a project or client, **at least one evidence link** (or a file), and a category: client meeting / mentoring / document / incident / other.
- **Visibility:** a new win is *Logged*, seen by the person and their reporting chain. It goes to the manager's review queue, where the manager can **acknowledge** it (it becomes eligible for the feed if the person chose that) or **ask a question**.
- **The manager cannot delete a win.** The person's record of their work stays theirs.
- Self-logging is promoted for thin-data roles (BDE, HR, BA, Manager): "Nothing from tools this week? Log what you did."

### 4.4 Manager nominations
**Cycles:** a monthly **Spotlight** and a quarterly **Orbit Award**. Names, cadence and categories are configurable (for example Client Hero, Above and Beyond, Team Player).

**Flow:**
1. **HR opens the cycle.** Each manager gets a pre-filled, alphabetical list of their people's confirmed highlights, acknowledged wins and kudos for that cycle.
2. **Nominate.** The manager writes a citation and attaches records. Each manager can make at most N nominations per cycle (default 2).
3. **Shortlist.** A panel (HR plus 2 leaders) reviews the nominations **blind first**: citation and evidence are shown, with name and team hidden.
4. **Outcome.** Each nomination is marked winner / special mention / not selected. Every nominee gets a "Nominated by …" entry on their page, whatever the outcome. "Not selected" is never shown as a negative.
5. **Announce.** Winners go to the feed, and optionally to Slack or Teams.

Nominations carry recognition only; any reward is handled outside DigiOrbit.

### 4.5 Notifications and digests
- **Employee:**
  - in-app and email (Slack/Teams in Stage 4) when something is published about them, kudos arrive, or a win is acknowledged
  - a **"Your week"** digest on Fridays
- **Manager/TL:**
  - a review queue badge
  - a **Monday digest**: highlights to review, wins to acknowledge, people with nothing recognised in 30 days, and things going on (overdue work, PRs waiting)
- **HR:** a monthly coverage report and cycle reminders.
- **Leadership:** a monthly org digest.
- Every notification type can be switched off, except review-queue items for reviewers.

### 4.6 Guard rails against gaming and bias
- **Coverage, not counts.** HR's main view is "People with no recognition in the last 30/60/90 days", listed alphabetically, with a reason for each: *thin tool data* / *queue unreviewed* / *nothing flagged*.
- **Thin-data detection.** Fewer than 2 connected signal sources for a role is called out on the person's page and in the digest. Low tool activity is never presented as low effort.
- **Self vs self.** "Above usual" only ever compares a person with themselves.
- **Off-hours is not a reward for overwork (D10).** The highlight names the specific event. A repeated pattern produces a private **workload note** for the manager, never a badge.
- **Reviewer spread.** HR sees confirm and dismiss rates per *reviewer*. This shows how each reviewer behaves and never judges employees.
- **Gaming is pointless.** There are no scores to inflate, and highlights need a human to confirm them.

---

## 5. Privacy and trust principles

1. **The mirror rule.** An employee sees everything about themselves that their manager, HR or leadership sees: published recognition, notes about them, workload notes, and the raw data behind every number. There are two exceptions:
   - dismissed AI suggestions (D11), which only HR sees in the audit log
   - nomination panel notes, until the outcome is announced
2. **Metadata only for chat and calendar.**
   - **Calendar:** start and end time, organizer domain, attendee *count* and *domains* (for client tagging), and a title pattern match. Titles are stored only if the person opts in.
   - **Slack/Teams:** counts only, and off by default. Message text is never read, and recordings and transcripts are never read.
3. **A "What we collect" page.** It lists, for each integration, the exact fields, how often they are read, and how long they are kept. It is linked from every person page, along with **"Download my data"**.
4. **Consent for account linking.** People link their own secondary accounts (client calendars, a personal GitHub) through OAuth from **My Work › My accounts**, and choose the client each one belongs to. Admins can *suggest* a mapping but cannot link a client account without the person's consent. Unlinking stops collection right away and offers to delete the history.
5. **Client accounts are fenced.** Their data is tagged to that client, read-only and metadata-only, and never written back. The person can exclude specific events.
6. **Retention (defaults):**
   - activity metadata: 24 months
   - recognition: until the person leaves plus 24 months
   - calendar and chat metadata: 12 months
   - dismissed AI drafts: 90 days
   - on exit, the page is frozen and visible to HR only, then purged on schedule
7. **What the AI can and cannot do.** It *can*:
   - summarise facts with links
   - explain where a number comes from
   - draft highlight text

   It *cannot*:
   - rank or compare people
   - guess intent, attitude or performance
   - state a number that isn't in its input
   - comment on protected attributes
   - recommend HR actions

   These rules are enforced by the prompt *and* by checks on every output (a number check and a comparison-wording check).
8. **Every page view is logged.** A person can see who viewed their page, by name and month.

---

## 6. Configurability (no code needed)

| Area | What an admin configures |
|---|---|
| **Org** | Name, logo, time zone, working week, values (for kudos tags), feed on/off, AI output language |
| **People and teams** | Roster import (from tools or CSV), teams, **reporting lines** (manager, TL, dotted line), extra viewing grants, HR and leadership groups |
| **Roles** | Create, rename and archive roles. Pick a template. Designation levels (a free list). One primary role plus up to 2 secondary roles. |
| **Signals per role** | On/off, rename, which ones show on the person page, "beyond regular" patterns, the "above usual" lookback window |
| **Integrations and accounts** | Connect or disconnect, choose repos, spaces and projects, sync frequency, an unmatched-accounts inbox, allow or deny client accounts |
| **Clients and projects** | Client list, mapping of repos, lists, Jira projects and Figma files to project and client, **client email domains** (for meeting tagging) |
| **Recognition** | Which sources are on, kudos limits and default visibility, who reviews highlights, SLA and escalation, nomination cycles, categories, panel members, max nominations |
| **AI** | On/off per feature, model tier, monthly spend cap, tone, data the AI may use, banned phrases |
| **Working calendar** | Holidays per location, each person's shift and time zone, self-marked leave (so quiet days show as "on leave") |
| **Privacy** | Retention periods, whether titles are stored, feed visibility, export rules |

Every setting has a sensible default. A new org can go live with just integrations and a roster.

---

## 7. What happens to existing features

| Feature | Decision | Reason |
|---|---|---|
| CXO Overview | **Rework** into a role-aware Home and the Team screen | Keep the stat cards, "What is going on" and trends. **Remove the "Capacity, next 2 weeks" chart** and the "most active first" ordering. Add a recognition coverage card. |
| CXO People | **Keep, rework** | Alphabetical (D9). Add team and reporting-line filters and a "last recognised" date. |
| CXO Person page | **Rework** into *the* Person page | The same page for everyone (mirror rule). Keep the AI summary, activity, projects, tasks and code. **Remove the level-pace forecast fallback, the avatar ring and the "On track / Worth a conversation" band.** Keep the open-work forecast for planning only. Add Recognised, Wins and Kudos sections. |
| Projects / Project detail | **Keep, extend** | Add clients and client-tagged meetings. |
| Repositories | **Merge** into Integrations (repo picker) and Projects | It is admin plumbing. |
| Integrations | **Keep, extend** | Account linking, the unmatched-accounts inbox and sync health. |
| Data check | **Keep, promote** | This is the trust feature. Run it on a schedule, show "last verified", and let anyone open it from a number. |
| CXO Chat | **Keep** as Ask AI | Scoped to what the viewer can see. The `compare_people` tool is removed. |
| Personal chat with approvals | **Merge** into My Work and Ask AI | The approval gate stays mandatory for every write. |
| Pulse 3D orb | **Keep, optional** | The My Work › My projects hero, with a static fallback. |
| Daily check-in deck | **Keep** in My Work | It ends with "anything to log as a win?" |
| Me tab | **Merge** into the Person page (own view) | Two "me" pages would break the mirror rule. **Retire the completion streak** (it is gamification). |
| PR comment drafting | **Keep** in My Work | It helps people work. |
| ClickUp↔GitHub sync | **Keep** in My Work, later an org option | It improves data quality. |
| `lib/analytics/seed.ts` | **Move to test fixtures** | Real data only. |

---

## 8. Roadmap

See the combined roadmap and acceptance criteria in [README.md §5](README.md#5-combined-roadmap).

---

## 9. Success metrics for DigiOrbit itself

These measure the platform, never people.

| Metric | Target (3 months after Stage 3) |
|---|---|
| Recognition coverage: % of active people with at least 1 confirmed highlight, acknowledged win, kudos or nomination per month | ≥ 80% |
| Thin-data coverage: the same metric for roles with fewer than 2 connected sources | within 10 points of overall |
| Manager review time: median days from candidate to decision | ≤ 3 days, with stale (over 14 days) under 5% |
| AI highlight precision: % confirmed or edited | ≥ 60% |
| Weekly active managers/TLs | ≥ 85% |
| Weekly active employees in My Work | ≥ 60% |
| Data check accuracy: % "match" or "explained" | ≥ 99%, with no unexplained mismatch open more than 48 hours |
| Self-logged wins in thin-data roles | ≥ 2 per person per month |
| Trust pulse (quarterly 2-question survey) | "Shows my work fairly" ≥ 4/5, "I feel watched" ≤ 2/5 |
| AI cost | ≤ $15/month (hard cap $20) |
