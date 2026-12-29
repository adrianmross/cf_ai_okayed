import { useEffect, useState } from "react";
import { Check } from "./check";
import { LinkPage } from "./link";
import { Show } from "./show";
import { readTap, TapPage } from "./tap";

const VIEWS = ["show", "check", "link", "tap"] as const;
type View = (typeof VIEWS)[number];
const named = () => VIEWS.find((v) => location.hash === `#${v}`);

// One site, two screens: the one that holds a permission shows its seal, and the other checks it with its camera.
// A phone opens on the camera and anything wider on the seal; either can change over. A third (link.tsx)
// connects the two directly, and a fourth (tap.tsx) is what a tapped card opens.
export function App() {
  const [tapped, setTapped] = useState(readTap);
  const [view, setView] = useState<View>(() => (tapped ? "tap" : named()) ?? (matchMedia("(max-width: 700px)").matches ? "check" : "show"));
  // A card's link works once, so it doesn't stay in the address for a reload to use again.
  useEffect(() => history.replaceState(null, "", `#${view}`), [view]);
  useEffect(() => {
    const changed = () => {
      const next = readTap();
      if (next) {
        setTapped(next);
        setView("tap");
        history.replaceState(null, "", "#tap");
      } else setView((now) => named() ?? now);
    };
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  const to = (v: View) => () => {
    setTapped(undefined);
    setView(v);
  };
  if (view === "tap") return <TapPage tapped={tapped} onTapped={setTapped} onBack={to("show")} />;
  if (view === "link") return <LinkPage onBack={to("check")} />;
  return view === "check" ? <Check onShow={to("show")} onLink={to("link")} onTap={to("tap")} /> : <Show onCheck={to("check")} onLink={to("link")} onTap={to("tap")} />;
}
