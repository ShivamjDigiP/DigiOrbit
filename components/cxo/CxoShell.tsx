"use client";

import { usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { BRAND } from "@/lib/brand";
import { AppHeader } from "@/components/ui/AppHeader";
import { AppRail } from "@/components/ui/AppRail";
import { BottomNav } from "@/components/ui/BottomNav";
import { navItems } from "@/components/ui/nav";
import { ShellContext, type Me } from "@/components/ui/shell";
import { api, useApi } from "./api";

const TITLES: [string, string][] = [
  ["/ask", "Ask AI"],
  ["/projects", "Projects"],
  ["/repos", "Repositories"],
  ["/people", "People"],
  ["/integrations", "Integrations"],
  ["/overview", "Team overview"],
];
const titleFor = (path: string | null) => TITLES.find(([p]) => path === p || path?.startsWith(`${p}/`))?.[1] ?? BRAND.name;

// Reading the path makes these parts wait for the browser, so each sits in its own Suspense boundary and the rest of the
// shell renders at once (the fallback is the same thing with nothing highlighted).
function Rail({ me, loading }: { me: Me | null; loading: boolean }) {
  return <AppRail items={navItems(me)} path={usePathname()} loading={loading} />;
}
function Bottom({ me, signOut }: { me: Me | null; signOut: () => void }) {
  return <BottomNav items={navItems(me)} path={usePathname()} onSignOut={signOut} />;
}
function HeaderWithPath(props: Omit<Parameters<typeof AppHeader>[0], "fallbackTitle">) {
  return <AppHeader {...props} fallbackTitle={titleFor(usePathname())} />;
}

const contentPad = "pb-[calc(var(--bottom-nav-h)+24px+env(safe-area-inset-bottom))] md:pb-10 md:pl-[calc(var(--rail-inset)+var(--rail-w)+24px)]";

// The chat uses the whole area under the header, with no page padding.
function Main({ children }: { children: ReactNode }) {
  const full = usePathname() === "/ask";
  if (full) {
    return (
      <main id="content" tabIndex={-1} className={`min-w-0 outline-none md:pl-[calc(var(--rail-inset)+var(--rail-w)+8px)]`}>
        <div className="h-[calc(100dvh-var(--shell-header,var(--header-h))-var(--bottom-nav-h)-24px-env(safe-area-inset-bottom))] overflow-hidden md:h-[calc(100dvh-var(--shell-header,var(--header-h)))] [&>*]:h-full!">
          {children}
        </div>
      </main>
    );
  }
  return <PaddedMain>{children}</PaddedMain>;
}
const PaddedMain = ({ children }: { children: ReactNode }) => (
  <main id="content" tabIndex={-1} className={`min-w-0 px-4 pt-4 outline-none md:pr-8 ${contentPad}`}>
    <div className="mx-auto max-w-[var(--content-max)]">{children}</div>
  </main>
);

export function CxoShell({ children }: { children: ReactNode }) {
  const { data: me, error: meError, loading } = useApi<Me>("/api/cxo/me");
  const [leaving, setLeaving] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const [header, setHeader] = useState<HTMLElement | null>(null);

  // The header grows when page actions wrap; the rail and the chat follow its real height.
  useEffect(() => {
    if (!header || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty("--shell-header", `${header.offsetHeight}px`));
    ro.observe(header);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--shell-header");
    };
  }, [header]);

  const signOut = useCallback(async () => {
    setLeaving(true);
    await api("/api/platform/logout", { method: "POST", body: {} }).catch(() => {});
    // a full page load on purpose: it clears everything held in memory
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  }, []);

  const value = useMemo(() => ({ me, meError, titleSlot, actionsSlot }), [me, meError, titleSlot, actionsSlot]);
  // If /me cannot be read, show the full menu and let each screen's API decide (it answers 403 when not allowed).
  const navMe = me ?? null;
  const railLoading = loading && !me && !meError;
  const headerProps = { brand: BRAND.name, me, titleSlot: setTitleSlot, actionsSlot: setActionsSlot, headerRef: setHeader, onSignOut: signOut, leaving };

  return (
    <ShellContext.Provider value={value}>
      <a href="#content" className="ui-focus sr-only z-[var(--z-toast)] rounded-full bg-surface-3 px-4 py-2 text-body text-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <div className="min-h-dvh">
        <Suspense fallback={<AppHeader {...headerProps} fallbackTitle={BRAND.name} />}>
          <HeaderWithPath {...headerProps} />
        </Suspense>
        <Suspense fallback={<AppRail items={navItems(navMe)} path={null} loading={railLoading} />}>
          <Rail me={navMe} loading={railLoading} />
        </Suspense>
        <Suspense fallback={<PaddedMain>{children}</PaddedMain>}>
          <Main>{children}</Main>
        </Suspense>
        {!railLoading && (
          <Suspense fallback={null}>
            <Bottom me={navMe} signOut={signOut} />
          </Suspense>
        )}
      </div>
    </ShellContext.Provider>
  );
}
