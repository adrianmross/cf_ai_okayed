import { Loading } from "@okayed/design/okayed";
import { SiteHeader } from "@okayed/design/site";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { lazy, Suspense, useEffect, useState } from "react";
import { AskView } from "./ask";

// The first view loads with the page; the rest load when opened.
const WordsView = lazy(() => import("./words").then((m) => ({ default: m.WordsView })));
const OrgsView = lazy(() => import("./orgs").then((m) => ({ default: m.OrgsView })));
const ComponentsView = lazy(() => import("./components").then((m) => ({ default: m.ComponentsView })));

// Served at /playground by the same Worker as the demo; in development the demo is on its own port.
const WEB = (import.meta.env.VITE_WEB_URL as string | undefined) ?? (import.meta.env.DEV ? "http://localhost:5173/" : "../");
type View = "ask" | "words" | "orgs" | "components";
const VIEWS: View[] = ["ask", "words", "orgs", "components"];
const read = (): View => VIEWS.find((v) => `#${v}` === location.hash) ?? "ask";

export function App() {
  const [view, setView] = useState<View>(read);
  useEffect(() => {
    const on = () => setView(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return (
    <div className="min-h-svh">
      <SiteHeader home={WEB} here="playground" />
      <div className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto max-w-6xl px-5 py-2.5 md:px-8">
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && (location.hash = v)} aria-label="Playground" className="max-md:w-full max-md:*:[button]:flex-auto">
            <ToggleGroupItem value="ask">Rules</ToggleGroupItem>
            <ToggleGroupItem value="words">Words</ToggleGroupItem>
            <ToggleGroupItem value="orgs">Sign-in</ToggleGroupItem>
            <ToggleGroupItem value="components">Components</ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
      <Suspense fallback={<Loading className="min-h-svh" />}>
        {view === "ask" ? <AskView /> : view === "words" ? <WordsView /> : view === "orgs" ? <OrgsView /> : <ComponentsView />}
      </Suspense>
    </div>
  );
}
