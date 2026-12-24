import { PlusIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { ActionTile, VerdictPill } from "./primitives";

export interface RuleTileProps extends ComponentProps<"button"> {
  act: string;
  title: string;
  subtitle: string;
  effect: "allow" | "ask" | "deny";
  spent?: boolean;
}


/** A rule in the library: its action's mark, what it decides, a name, and what it covers. */
export function RuleTile({ act, title, subtitle, effect, spent, className, ...props }: RuleTileProps) {
  return (
    <button
      type="button"
            className={cn(
        "group relative flex min-h-34 w-full flex-col justify-between gap-5 rounded-2xl border bg-card p-4 text-left outline-none transition-colors hover:border-foreground/25 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    >
      <span className="flex items-start justify-between">
        <ActionTile act={act} tone={effect === "deny" ? "any" : undefined} />
        <VerdictPill verdict={spent ? "ask" : effect}>{spent ? "Limit reached" : undefined}</VerdictPill>
      </span>
      <span>
        <span className="block font-medium text-[15px] leading-tight">{title}</span>
        <span className="mt-0.5 block line-clamp-2 text-[13px] text-muted-foreground">{subtitle}</span>
      </span>
    </button>
  );
}

/** The "+" tile at the end of the library. */
export function NewRuleTile({ className, children = "New rule", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn("flex min-h-34 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-input border-dashed text-muted-foreground outline-none transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}
      {...props}
    >
      <PlusIcon className="size-5" strokeWidth={1.75} aria-hidden="true" />
      <span className="font-medium text-sm">{children}</span>
    </button>
  );
}
