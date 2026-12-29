import { Info } from "@okayed/design/okayed";
import type { ReactNode } from "react";
import { cn } from "@okayed/design/lib/utils";

/** A view's frame: a title, what it's for a tap away, actions on the right, then the content. */
export function Page({ title, description, actions, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className={cn("mx-auto w-full max-w-5xl animate-view px-5 pt-8 pb-20 md:px-10 md:pt-12", className)}>
        <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h1 className="okayed-display text-3xl md:text-[40px]">{title}</h1>
            {description && <Info>{description}</Info>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** A part of a view. Its `description` waits behind an info button, so the page stays a page of things, not of text. */
export function Section({ title, badge, description, action, children }: { title: string; badge?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold text-lg">{title}</h2>
          {badge}
          {description && <Info>{description}</Info>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
