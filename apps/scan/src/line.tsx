import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

/** One thing a check found: yes, no, or worth knowing and neither. */
export function Line({ mark, children }: { mark: "yes" | "no" | "none"; children: ReactNode }) {
  const Icon = mark === "yes" ? CheckIcon : mark === "no" ? XIcon : MinusIcon;
  return (
    <li className="flex items-center gap-2.5 text-sm">
      <Icon className={mark === "yes" ? "size-4 text-allow" : mark === "no" ? "size-4 text-deny" : "size-4 text-muted-foreground"} strokeWidth={2.6} />
      {children}
    </li>
  );
}
