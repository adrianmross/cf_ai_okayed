import type { ReactNode } from "react";
import { cn } from "@okayed/design/lib/utils";

/** A view's frame: a title, a sentence, actions on the right, then the content. */
export function Page({ title, description, actions, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className={cn("mx-auto w-full max-w-5xl px-4 pt-8 pb-20 md:px-10 md:pt-14", className)}>
        <div className="mb-10 flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-2">
            <h1 className="okayed-display text-4xl leading-[1.1] md:text-[44px]">{title}</h1>
            {description && <p className="max-w-[58ch] text-[15px] text-muted-foreground leading-relaxed">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Section({ title, description, action, children }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[17px]">{title}</h2>
          {description && <p className="mt-1 max-w-[68ch] text-muted-foreground text-sm leading-relaxed">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
