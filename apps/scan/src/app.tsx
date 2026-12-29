import { useEffect, useState } from "react";
import { Check } from "./check";
import { LinkPage } from "./link";
import { Show } from "./show";

type View = "show" | "check" | "link";

// One site, two screens: the one that holds a permission shows its seal, and the other checks it with its camera.
// A phone opens on the camera and anything wider on the seal; either can change over. A third (link.tsx)
// connects the two directly.
export function App() {
  const [view, setView] = useState<View>(() => (location.hash === "#show" ? "show" : location.hash === "#check" ? "check" : location.hash === "#link" ? "link" : matchMedia("(max-width: 700px)").matches ? "check" : "show"));
  useEffect(() => history.replaceState(null, "", `#${view}`), [view]);
  if (view === "link") return <LinkPage onBack={() => setView("check")} />;
  return view === "check" ? <Check onShow={() => setView("show")} onLink={() => setView("link")} /> : <Show onCheck={() => setView("check")} onLink={() => setView("link")} />;
}
