import { MoreHorizontalIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import type { Look } from "@okayed/engine";
import { lookOf } from "./looks";
import { Artwork, VERDICT } from "./primitives";

export interface RuleTileProps extends ComponentProps<"button"> {
  act: string;
  title: string;
  subtitle: string;
  effect: "allow" | "ask" | "deny";
  spent?: boolean;
  /** The colour and icon the person chose for this rule, in place of its action's. */
  look?: Look;
}

/**
 * A rule in the library, as Shortcuts shows a shortcut: a colour, its icon large and cut off by the edge, a name, and
 * what it does. A rule can have a look of its own, but it always says whether it allows, asks or blocks, and one that
 * blocks is always grey.
 */
export function RuleTile({ act, title, subtitle, effect, spent, look, className, ...props }: RuleTileProps) {
  const { icon: Icon, tone } = lookOf(act, look);
  return (
    <button
      type="button"
      data-tone={effect === "deny" ? "any" : tone}
      className={cn(
        "okayed-tile group relative isolate flex aspect-[1.55] w-full flex-col justify-between max-sm:aspect-[1.3] rounded-2xl p-3.5 text-left shadow-sm outline-none okayed-press hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
      {...props}
    >
      <Artwork className="text-[color-mix(in_oklab,var(--tile-to)_84%,black)] [&>svg]:-left-[11%] [&>svg]:-top-[23%] [&>svg]:h-[116%] [&>svg]:origin-top-left [&>svg]:w-auto [&>svg]:transition-[scale] [&>svg]:duration-500 [&>svg]:ease-smooth motion-safe:group-hover:[&>svg]:scale-105">
        <Icon strokeWidth={1.9} />
      </Artwork>
      <span className="flex items-start justify-end">
        <span className="flex items-center gap-1">
          <span className={cn("rounded-full bg-white/20 px-2 py-0.5 font-medium text-[11px] backdrop-blur-sm", spent && "bg-black/25")}>{spent ? "Limit reached" : VERDICT[effect].label}</span>
          <MoreHorizontalIcon className="size-5 opacity-70" />
        </span>
      </span>
      <span>
        <span className="line-clamp-2 font-semibold text-[15px] leading-tight">{title}</span>
        {subtitle && <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-white/80">{subtitle}</span>}
      </span>
    </button>
  );
}

/** The "+" tile at the end of the library. */
export function NewRuleTile({ className, children = "New rule", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn("flex aspect-[1.55] w-full flex-col items-center max-sm:aspect-[1.3] justify-center gap-1 rounded-2xl border-2 border-dashed okayed-press text-muted-foreground hover:border-primary/50 hover:text-primary", className)}
      {...props}
    >
      <span className="text-3xl leading-none">+</span>
      <span className="font-medium text-sm">{children}</span>
    </button>
  );
}
