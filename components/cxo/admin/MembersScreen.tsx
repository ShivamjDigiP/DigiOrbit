"use client";

import { useState } from "react";
import type { Access } from "@/modules/identity/access";
import { api, useApi } from "../api";
import { Avatar, Btn, Empty, ErrorBox, inputCls, PageHeader, Section, TableSkeleton } from "../ui";
import { AccessPicker, accessText, CopyButton, dateTime, dayText, invitePageLink, nameSort } from "./shared";

type Member = { userId: string; name: string; email: string; access: Access[]; personId: string | null; personName: string | null; lastLoginAt: number | null; joinedAt: number };
type Invite = { id: string; email: string; access: Access[]; personId: string | null; personName: string | null; createdByName: string | null; createdAt: number; expiresAt: number; acceptedAt: number | null; status: "pending" | "expired" | "accepted" };
type PersonLite = { id: string; name: string; email: string | null };

const STATUS: Record<Invite["status"], { label: string; color: string }> = {
  pending: { label: "Waiting", color: "var(--sky, #74b9ff)" },
  expired: { label: "Expired", color: "var(--muted)" },
  accepted: { label: "Accepted", color: "var(--teal)" },
};

function Pill({ color, children }: { color: string; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px]" style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}><span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />{children}</span>;
}

// Members & invites: who can sign in to this org, what each login may see and do, which person they are, and the
// open invitations. Logins and people are different things: a person comes from the tools, a login is someone signing in.
export function MembersScreen() {
  const members = useApi<{ members: Member[] }>("/api/cxo/members");
  const invites = useApi<{ invites: Invite[] }>("/api/cxo/invites");
  const people = useApi<{ people: PersonLite[] }>("/api/cxo/people");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [form, setForm] = useState<{ email: string; access: Access[]; personId: string }>({ email: "", access: ["employee"], personId: "" });
  const [created, setCreated] = useState<{ email: string; link: string } | null>(null);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setProblem(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setProblem((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }

  const patch = (m: Member, body: { access?: Access[]; personId?: string | null }) =>
    run(m.userId, async () => {
      await api(`/api/cxo/members/${m.userId}`, { method: "PATCH", body });
      await members.reload();
    });

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (!form.email.trim()) return;
    await run("invite", async () => {
      const res = await api<{ link: string; invite: Invite }>("/api/cxo/invites", { method: "POST", body: { email: form.email.trim(), access: form.access, personId: form.personId || null } });
      setCreated({ email: res.invite.email, link: invitePageLink(res.link) });
      setForm({ email: "", access: ["employee"], personId: "" });
      await invites.reload();
    });
  }

  const revoke = (inv: Invite) =>
    run(inv.id, async () => {
      await api(`/api/cxo/invites/${inv.id}`, { method: "DELETE" });
      if (created?.email === inv.email) setCreated(null);
      await invites.reload();
    });

  const header = <PageHeader title="Members & invites" sub="Who can sign in, what each login may see, and which person in the tools they are." />;
  if (members.error && !members.data) return <>{header}<ErrorBox message={members.error} onRetry={members.reload} /></>;
  if (!members.data) return <>{header}<TableSkeleton rows={5} /></>;

  const peopleAZ = nameSort(people.data?.people ?? []);
  const linked = new Set(members.data.members.map((m) => m.personId).filter(Boolean));
  const open = (invites.data?.invites ?? []).filter((i) => i.status === "pending");
  const closed = (invites.data?.invites ?? []).filter((i) => i.status !== "pending");

  return (
    <>
      {header}
      {problem && <div className="mb-4"><ErrorBox message={problem} /></div>}

      <Section title="Invite someone" className="mb-5">
        <form onSubmit={invite} className="grid gap-3 md:grid-cols-[1fr_auto] md:items-start">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs text-[var(--muted)]">
                Work e-mail
                <input type="email" required value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="name@company.com" className={`${inputCls} mt-1`} />
              </label>
              <label className="block text-xs text-[var(--muted)]">
                They are (optional)
                <select value={form.personId} onChange={(e) => setForm((f) => ({ ...f, personId: e.target.value }))} className={`${inputCls} mt-1`}>
                  <option value="" className="bg-slate-900">Link a person later</option>
                  {peopleAZ.filter((p) => !linked.has(p.id)).map((p) => <option key={p.id} value={p.id} className="bg-slate-900">{p.name}</option>)}
                </select>
              </label>
            </div>
            <div>
              <p className="mb-1.5 text-xs text-[var(--muted)]">Access, on top of their own page</p>
              <AccessPicker label="Access for the invite" value={form.access} onChange={(access) => setForm((f) => ({ ...f, access }))} />
            </div>
          </div>
          <button disabled={busy === "invite" || !form.email.trim()} className={`${Btn.primary} md:mt-5`} style={Btn.primaryStyle}>{busy === "invite" ? "Inviting…" : "Create invite"}</button>
        </form>
        {created && (
          <div className="mt-4 rounded-xl bg-[rgb(var(--tint)/0.06)] p-3 text-sm" role="status">
            <p>Invite for <b>{created.email}</b> is ready. Send them this link. It works once and for 7 days, and it is shown only now.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input readOnly value={created.link} onFocus={(e) => e.target.select()} aria-label="Invite link" className={`${inputCls} min-w-0 flex-1 font-mono text-xs`} />
              <CopyButton text={created.link} />
            </div>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-[var(--muted)]">People whose e-mail domain is in Org settings can also join by themselves, as employees. An invite to the same address replaces the open one.</p>
      </Section>

      <Section title="Members" hint={`${members.data.members.length} · A to Z`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-[10px] uppercase tracking-widest text-[var(--muted)]">
              <tr><th className="pb-2 font-normal">Login</th><th className="pb-2 font-normal">Access</th><th className="pb-2 font-normal">Person in the tools</th><th className="pb-2 font-normal">Last sign-in</th></tr>
            </thead>
            <tbody>
              {members.data.members.map((m) => (
                <tr key={m.userId} className="border-t border-[var(--glass-border)] align-middle">
                  <td className="py-2.5 pr-3">
                    <span className="flex items-center gap-2.5"><Avatar name={m.name} size={30} /><span className="min-w-0"><span className="block truncate">{m.name}</span><span className="block truncate text-[11px] text-[var(--muted)]">{m.email}</span></span></span>
                  </td>
                  <td className="py-2.5 pr-3"><AccessPicker label={`Access of ${m.name}`} value={m.access} disabled={busy === m.userId} onChange={(access) => patch(m, { access })} /></td>
                  <td className="py-2.5 pr-3">
                    <select aria-label={`Person for ${m.name}`} value={m.personId ?? ""} disabled={busy === m.userId} onChange={(e) => patch(m, { personId: e.target.value || null })} className={`${inputCls} !w-48`}>
                      <option value="" className="bg-slate-900">Not linked</option>
                      {m.personId && !peopleAZ.some((p) => p.id === m.personId) && <option value={m.personId} className="bg-slate-900">{m.personName ?? "Linked person"}</option>}
                      {peopleAZ.filter((p) => p.id === m.personId || !linked.has(p.id)).map((p) => <option key={p.id} value={p.id} className="bg-slate-900">{p.name}</option>)}
                    </select>
                  </td>
                  <td className="whitespace-nowrap py-2.5 text-[var(--muted)]">{m.lastLoginAt ? dateTime(m.lastLoginAt) : "never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-[var(--muted)]">Everyone with a login sees their own page. Manager adds the people who report to them; HR, Leadership and Admin see everyone. Leadership and Admin can change org setup. The last admin cannot lose Admin. Linking a person makes My page show that person&apos;s work.</p>
      </Section>

      <Section title="Invitations" className="mt-5" hint={invites.data ? `${open.length} waiting` : undefined}>
        {invites.error && !invites.data ? <ErrorBox message={invites.error} onRetry={invites.reload} /> : !invites.data ? <TableSkeleton rows={2} /> : invites.data.invites.length === 0 ? (
          <Empty title="No invitations yet">Invite someone above, or set join domains in Org settings so colleagues can join by themselves.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="text-left text-[10px] uppercase tracking-widest text-[var(--muted)]">
                <tr><th className="pb-2 font-normal">E-mail</th><th className="pb-2 font-normal">Access</th><th className="pb-2 font-normal">Person</th><th className="pb-2 font-normal">Status</th><th className="pb-2 font-normal">Sent</th><th className="pb-2" /></tr>
              </thead>
              <tbody>
                {[...open, ...closed].map((inv) => (
                  <tr key={inv.id} className="border-t border-[var(--glass-border)] align-middle">
                    <td className="py-2.5 pr-3">{inv.email}</td>
                    <td className="py-2.5 pr-3 text-[var(--muted)]">{accessText(inv.access)}</td>
                    <td className="py-2.5 pr-3 text-[var(--muted)]">{inv.personName ?? "–"}</td>
                    <td className="py-2.5 pr-3"><Pill color={STATUS[inv.status].color}>{STATUS[inv.status].label}</Pill>{inv.status === "pending" && <span className="ml-2 text-[11px] text-[var(--muted)]">until {dayText(inv.expiresAt)}</span>}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-[var(--muted)]">{dayText(inv.createdAt)}{inv.createdByName ? ` by ${inv.createdByName}` : ""}</td>
                    <td className="py-2.5 text-right">{inv.status === "pending" && <button disabled={busy === inv.id} onClick={() => revoke(inv)} className={Btn.danger}>Revoke</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] text-[var(--muted)]">Only a fingerprint of each link is stored, so a lost link cannot be shown again: create a new invite to the same address and the old link stops working.</p>
          </div>
        )}
      </Section>
    </>
  );
}
