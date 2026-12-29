import type { ReactNode } from "react";
import { cn } from "./lib/utils";
import { Mark } from "./okayed/mark";

const REPO = "https://github.com/adrianmross/cf_ai_okayed";

/** The okayed logo, the same on every page. It always goes home. */
export function Brand({ home = "/", className, children }: { home?: string; className?: string; children?: ReactNode }) {
  return (
    <a href={home} title="Home" className={cn("flex w-fit items-center gap-2 rounded-lg font-semibold text-lg tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}>
      <Mark className="size-7 shrink-0" />
      {children ?? "okayed"}
    </a>
  );
}

/** The site's pages, in the order every header lists them. */
export const PAGES = [
  { id: "demo", label: "Demo", path: "chat" },
  { id: "playground", label: "Playground", path: "playground/" },
  { id: "design", label: "Design", path: "design" },
] as const;

/**
 * The header of every page that isn't the app itself: the logo, and the way to the others. `home` is where the site is
 * served from, with its slash; `here` is the page you're on.
 */
export function SiteHeader({ home = "/", here }: { home?: string; here?: (typeof PAGES)[number]["id"] }) {
  const link = "rounded-md py-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return (
    <header className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-5 md:px-8">
      <Brand home={home} />
      <nav className="ml-auto flex items-center gap-3.5 text-muted-foreground text-sm sm:gap-6" aria-label="okayed">
        {PAGES.map((p) => (
          <a key={p.id} href={home + p.path} aria-current={p.id === here ? "page" : undefined} className={cn(link, p.id === here && "font-medium text-foreground")}>{p.label}</a>
        ))}
        <a href={`${REPO}#documentation`} className={cn(link, "max-sm:hidden")}>Docs</a>
        <a href={REPO} className={cn(link, "max-sm:hidden")}>GitHub</a>
      </nav>
    </header>
  );
}
