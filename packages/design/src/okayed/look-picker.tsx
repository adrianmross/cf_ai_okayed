import type { Effect, Look } from "@okayed/engine";
import { RotateCcwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/utils";
import { Input } from "../ui/input";
import { LOOK_COLORS, LOOK_ICONS, lookOf, searchIcons } from "./looks";
import { RuleTile } from "./rule";

/** A rule's name, colour and icon, with its tile as it will look. Nothing here changes what the rule does. */
export function LookPicker({ act, effect, look, title, subtitle, onChange }: { act: string; effect: Effect; look?: Look; title: string; subtitle: string; onChange: (look: Look | undefined) => void }) {
  const [q, setQ] = useState("");
  const now = lookOf(act, look);
  const set = (patch: Look) => {
    const next = { ...look, ...patch };
    for (const k of ["name", "color", "icon"] as const) if (!next[k]) delete next[k];
    onChange(Object.keys(next).length ? next : undefined);
  };
  const label = "mb-1.5 font-medium text-muted-foreground text-xs uppercase tracking-wide";
  const icons = searchIcons(q);
  const blocks = effect === "deny";
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <RuleTile act={act} effect={effect} look={look} title={title} subtitle={subtitle} className="pointer-events-none max-sm:mx-auto max-sm:aspect-[1.55] max-sm:max-w-60" tabIndex={-1} aria-hidden="true" />
        <div className="space-y-3">
          <div>
            <div className={label}>Name</div>
            <Input value={look?.name ?? ""} maxLength={40} placeholder={look?.name ? undefined : title} aria-label="Rule name" onChange={(e) => set({ name: e.target.value.trimStart() })} />
          </div>
          <div>
            <div className={label}>Color</div>
            {blocks ? (
              <p className="text-muted-foreground text-sm">Rules that block are always grey.</p>
            ) : (
              <div className="grid w-fit grid-cols-5 gap-2" role="group" aria-label="Color">
                {Object.entries(LOOK_COLORS).map(([name, tone]) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    title={name}
                    aria-pressed={now.tone === tone}
                    data-tone={tone}
                    onClick={() => set({ color: name })}
                    className="okayed-tile size-8 rounded-full outline-none ring-offset-2 ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary"
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className={cn(label, "mb-0")}>Icon</div>
          <label className="flex items-center gap-1.5 rounded-lg border px-2 text-sm focus-within:ring-2 focus-within:ring-ring">
            <SearchIcon className="size-3.5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search icons" aria-label="Search icons" className="h-8 w-32 bg-transparent outline-none placeholder:text-muted-foreground max-sm:text-base" />
          </label>
        </div>
        <div className="grid h-40 auto-rows-min grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2 overflow-y-auto p-0.5" role="group" aria-label="Icon">
          {icons.map((name) => {
            const { icon: Icon } = LOOK_ICONS[name]!;
            return (
              <button
                key={name}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={now.icon === Icon}
                onClick={() => set({ icon: name })}
                className="grid aspect-square place-items-center rounded-xl bg-muted outline-none transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary/10 aria-pressed:text-primary aria-pressed:ring-2 aria-pressed:ring-primary"
              >
                <Icon className="size-5" />
              </button>
            );
          })}
          {!icons.length && <p className="col-span-full py-6 text-center text-muted-foreground text-sm">No icon for “{q}”.</p>}
        </div>
      </div>
      {look && (
        <button type="button" onClick={() => onChange(undefined)} className="inline-flex items-center gap-1.5 rounded-md text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <RotateCcwIcon className="size-3.5" />Use the action's own look
        </button>
      )}
    </div>
  );
}
