import { CheckCircle2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Token, type TokenTone } from "./primitives";

/** A tappable token that opens a list of choices, like a Shortcuts parameter. */
export function Choice<T>({ value, options, onPick, tone = "plain", label }: { value: T; options: [string, T, ReactNode?][]; onPick: (v: T) => void; tone?: TokenTone; label: string }) {
  const [open, setOpen] = useState(false);
  const current = options.find(([, v]) => JSON.stringify(v) === JSON.stringify(value))?.[0] ?? String(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Token tone={tone} interactive aria-label={label}>{current}</Token>
      </PopoverTrigger>
      <PopoverContent className="max-h-(--radix-popover-content-available-height) w-64 overflow-y-auto p-1.5" align="start">
        {options.map(([text, v, icon]) => (
          <button
            key={text}
            type="button"
            onClick={() => (onPick(v), setOpen(false))}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent"
          >
            {icon}
            <span className="flex-1">{text}</span>
            {text === current && <CheckCircle2Icon className="size-4 text-primary" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
