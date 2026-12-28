import { useEffect, useState } from "react";
import { Check } from "./check";
import { Show } from "./show";

type View = "show" | "check";

// One site, two screens: the one that holds a permission shows its seal, and the other checks it with its camera.
// A phone opens on the camera and anything wider on the seal; either can change over.
export function App() {
  const [view, setView] = useState<View>(() => (location.hash === "#show" ? "show" : location.hash === "#check" ? "check" : matchMedia("(max-width: 700px)").matches ? "check" : "show"));
  useEffect(() => history.replaceState(null, "", `#${view}`), [view]);
  return view === "check" ? <Check onShow={() => setView("show")} /> : <Show onCheck={() => setView("check")} />;
}
