import { ChevronRightIcon, InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/** The detail behind a heading, a tap away instead of under it. */
export function Info({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger aria-label="More about this" className={cn("relative grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors after:absolute after:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}>
        <InfoIcon className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={20} className="w-72 text-muted-foreground text-sm">{children}</PopoverContent>
    </Popover>
  );
}

/** Rows that open where they are, one under another in a single box. */
export function MoreList({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("divide-y overflow-hidden rounded-2xl border bg-card", className)}>{children}</div>;
}

/** One of those rows: a title, perhaps where it stands now, and the rest once it's opened. */
export function More({ title, now, children }: { title: ReactNode; now?: ReactNode; children: ReactNode }) {
  return (
    <Collapsible className="group/more">
      <CollapsibleTrigger className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm outline-none hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
        <span className="font-medium">{title}</span>
        {now && <span className="ml-auto min-w-0 truncate text-muted-foreground">{now}</span>}
        <ChevronRightIcon className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-data-[state=open]/more:rotate-90", !now && "ml-auto")} />
      </CollapsibleTrigger>
      <CollapsibleContent><div className="space-y-3 px-4 pt-1 pb-4">{children}</div></CollapsibleContent>
    </Collapsible>
  );
}
