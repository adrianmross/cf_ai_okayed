import { Brand, PAGES } from "@okayed/design/site";
import { Loading } from "@okayed/design/okayed";
import { Badge } from "@okayed/design/ui/badge";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@okayed/design/ui/sidebar";
import { Thumb } from "@okayed/design/ui/thumb";
import { ActivityIcon, MessageCircleIcon, Settings2Icon, ShieldCheckIcon } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { OkayedProvider, useOkayed } from "./lib/okayed";
import { pathOf, useRoute, type Route, type View as ViewName } from "./lib/route";
import { DEFAULT_API, TURNSTILE, accessSession, call, createUser, loadSession, saveSession, type Session } from "./lib/session";
import { ChatView, RESET_CHAT } from "./views/chat";
import { Connect } from "./views/connect";
import { Welcome } from "./views/welcome";

const ActivityView = lazy(() => import("./views/activity").then((m) => ({ default: m.ActivityView })));
const RulesView = lazy(() => import("./views/rules").then((m) => ({ default: m.RulesView })));
const SettingsView = lazy(() => import("./views/settings").then((m) => ({ default: m.SettingsView })));

const DesignView = lazy(() => import("./views/design").then((m) => ({ default: m.DesignView })));

const NAV: { route: ViewName; label: string; icon: typeof MessageCircleIcon }[] = [
  { route: "chat", label: "Chat", icon: MessageCircleIcon },
  { route: "rules", label: "Rules", icon: ShieldCheckIcon },
  { route: "activity", label: "Activity", icon: ActivityIcon },
  { route: "settings", label: "Settings", icon: Settings2Icon },
];

export function App() {
  const [route, go] = useRoute();
  const [session, setSession] = useState<Session | null>(loadSession);
  const keep = useCallback((s: Session) => {
    saveSession(s);
    setSession(s);
  }, []);
  const signOut = useCallback(() => {
    saveSession(null);
    location.assign("/");
  }, []);
  /** A fresh demo account; the old one's permissions are taken back first, so nothing it held stays usable. */
  const reset = useCallback(async () => {
    if (!session) return;
    dispatchEvent(new Event(RESET_CHAT));
    await call(session, "POST", "/stop", { reason: "the demo was reset" }).catch(() => undefined);
    const next = await createUser(session.api);
    saveSession(next);
    // A full load: swapping accounts in place left the chat suspended on the new account's history.
    location.assign("/chat");
  }, [session]);
  // An MCP client sent the person here to approve it (OAuth consent from /authorize).
  const connecting = location.hash.startsWith("#connect");
  if (connecting) {
    if (session) return <Connect session={session} />;
    return <Welcome note="An app wants to connect to your okayed. Start, or use your account, and you'll be asked to allow it." signedIn={false} onSession={keep} onOpen={() => undefined} />;
  }
  if (route === "home") return <Welcome signedIn={!!session} onSession={keep} onOpen={() => go("chat")} />;
  // Anyone can look: it needs no account.
  if (route === "design") return <Suspense fallback={<Loading className="min-h-svh" />}><DesignView /></Suspense>;
  if (!session) return <Begin onSession={keep} onFail={() => go("home")} />;
  return (
    <OkayedProvider session={session} onSignOut={signOut} onReset={reset}>
      <Shell route={route} go={go} />
    </OkayedProvider>
  );
}

let beginning: Promise<Session> | undefined;

/** Someone new who opened the demo by its own address: it starts by itself, unless a check that they're a person is due. */
function Begin({ onSession, onFail }: { onSession: (s: Session) => void; onFail: () => void }) {
  useEffect(() => {
    // One account, however many times the effect runs.
    beginning ??= accessSession(DEFAULT_API).then((s) => {
      if (s) return s;
      if (TURNSTILE) throw new Error("press Start the demo");
      return createUser(DEFAULT_API);
    });
    let here = true;
    beginning
      .then((s) => here && onSession(s))
      .catch((e: Error) => {
        if (!here) return;
        beginning = undefined;
        if (!TURNSTILE) toast.error(`Couldn't start the demo: ${e.message}`);
        onFail();
      });
    return () => {
      here = false;
    };
  }, [onSession, onFail]);
  return <div className="flex min-h-svh"><Loading label="Starting the demo" /></div>;
}

function Shell({ route, go }: { route: ViewName; go: (r: Route) => void }) {
  const { snap } = useOkayed();
  const waiting = snap?.cards.filter((c) => c.status === "open" && (c.kind === "grant" || c.kind === "policy")).length ?? 0;
  const View = route === "chat" ? null : { rules: RulesView, activity: ActivityView, settings: SettingsView }[route];
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader>
          <Brand className="mx-0.5 my-1"><span className="group-data-[collapsible=icon]:hidden">okayed</span></Brand>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu className="relative">
                <li aria-hidden="true" className="contents"><Thumb className="rounded-xl bg-sidebar-accent" /></li>
                {NAV.map((n) => (
                  <SidebarMenuItem key={n.route}>
                    <SidebarMenuButton asChild isActive={route === n.route} tooltip={n.label} className="relative h-9 rounded-xl data-[active=true]:bg-transparent">
                      <a
                        href={pathOf(n.route)}
                        onClick={(e) => {
                          // Opened in a new tab or window, it's a link like any other.
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          go(n.route);
                        }}
                      >
                        <n.icon />
                        <span>{n.label}</span>
                      </a>
                    </SidebarMenuButton>
                    {n.route === "activity" && waiting > 0 && <SidebarMenuBadge className="bg-ask/20 text-foreground">{waiting}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="group-data-[collapsible=icon]:hidden">
          <nav className="flex gap-4 px-2 pb-1 text-muted-foreground text-sm" aria-label="okayed">
            {PAGES.filter((p) => p.id !== "demo").map((p) => <a key={p.id} href={`/${p.path}`} className="hover:text-foreground">{p.label}</a>)}
          </nav>
          {snap?.paused ? (
            <Badge variant="secondary" className="justify-center bg-deny/12 py-1 text-deny">Rules paused</Badge>
          ) : route === "chat" ? null : (
            <p className="px-2 text-muted-foreground text-xs leading-relaxed">Every action an agent takes here is simulated. The permissions are real.</p>
          )}
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-h-svh overflow-hidden md:min-h-[calc(100svh-1rem)]">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3 md:hidden">
          <SidebarTrigger />
          <Brand />
        </header>
        {/* The chat stays mounted on other pages: remounting it mid-reply lost or reordered the replies. */}
        <div className={route === "chat" ? "contents *:animate-view" : "hidden"}>
          {/* The chat loads its saved messages before it shows. */}
          <Suspense fallback={<Loading />}>
            <ChatView />
          </Suspense>
        </div>
        {View && <Suspense fallback={<Loading />}><View /></Suspense>}
      </SidebarInset>
    </SidebarProvider>
  );
}
