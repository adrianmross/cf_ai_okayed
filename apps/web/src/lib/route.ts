import { useCallback, useEffect, useState } from "react";

export const VIEWS = ["chat", "rules", "activity", "settings"] as const;
export type View = (typeof VIEWS)[number];
/** The home page at /, the design page, or one of the demo's views at its own path. */
export type Route = "home" | "design" | View;

const isView = (s: string): s is View => (VIEWS as readonly string[]).includes(s);
export const pathOf = (r: Route): string => (r === "home" ? "/" : `/${r}`);

function read(): Route {
  const path = location.pathname.replace(/^\/|\/$/g, "");
  if (isView(path) || path === "design") return path;
  // Views used to live in the hash (/#rules): those links still open them.
  const old = location.hash.slice(1);
  if (isView(old)) {
    history.replaceState(null, "", pathOf(old));
    return old;
  }
  return "home";
}

/** Where the person is, kept in the URL's path so each view can be opened, bookmarked or shared. */
export function useRoute(): [Route, (r: Route) => void] {
  const [route, set] = useState<Route>(read);
  useEffect(() => {
    const on = () => {
      const next = read();
      // Back to the home page is a full load: the chat can't be taken down and put up again in one page without
      // showing its messages as they were when it first loaded.
      if (next === "home" && route !== "home") location.reload();
      else set(next);
    };
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, [route]);
  const go = useCallback((r: Route) => {
    if (location.pathname !== pathOf(r)) history.pushState(null, "", pathOf(r));
    set(r);
  }, []);
  return [route, go];
}
