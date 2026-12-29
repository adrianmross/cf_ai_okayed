import type { ComponentProps } from "react";
import { cn } from "../lib/utils";

const PETALS = "M22.5 12.0L22.2 12.7L21.5 13.2L20.4 13.7L19.4 14.0L18.6 14.2L18.2 14.6L18.2 15.1L18.6 15.8L19.2 16.8L19.6 17.8L19.7 18.8L19.4 19.4L18.8 19.7L17.8 19.6L16.8 19.2L15.8 18.6L15.1 18.2L14.6 18.2L14.2 18.6L14.0 19.4L13.7 20.4L13.2 21.5L12.7 22.2L12.0 22.5L11.3 22.2L10.8 21.5L10.3 20.4L10.0 19.4L9.8 18.6L9.4 18.2L8.9 18.2L8.2 18.6L7.2 19.2L6.2 19.6L5.2 19.7L4.6 19.4L4.3 18.8L4.4 17.8L4.8 16.8L5.4 15.8L5.8 15.1L5.8 14.6L5.4 14.2L4.6 14.0L3.6 13.7L2.5 13.2L1.8 12.7L1.5 12.0L1.8 11.3L2.5 10.8L3.6 10.3L4.6 10.0L5.4 9.8L5.8 9.4L5.8 8.9L5.4 8.2L4.8 7.2L4.4 6.2L4.3 5.2L4.6 4.6L5.2 4.3L6.2 4.4L7.2 4.8L8.2 5.4L8.9 5.8L9.4 5.8L9.8 5.4L10.0 4.6L10.3 3.6L10.8 2.5L11.3 1.8L12.0 1.5L12.7 1.8L13.2 2.5L13.7 3.6L14.0 4.6L14.2 5.4L14.6 5.8L15.1 5.8L15.8 5.4L16.8 4.8L17.8 4.4L18.8 4.3L19.4 4.6L19.7 5.2L19.6 6.2L19.2 7.2L18.6 8.2L18.2 8.9L18.2 9.4L18.6 9.8L19.4 10.0L20.4 10.3L21.5 10.8L22.2 11.3Z";

/** Waiting: the rosette at its smallest, two lines turning against each other. It takes the text's colour. */
function Spinner({ className, ...props }: ComponentProps<"svg">) {
  return (
    <svg role="status" aria-label="Loading" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" className={cn("size-4", className)} {...props}>
      <path d={PETALS} className="origin-center motion-safe:animate-[spin_3s_linear_infinite]" />
      <path d={PETALS} opacity="0.55" className="origin-center motion-safe:animate-[spin_4s_linear_infinite_reverse]" />
    </svg>
  );
}

export { Spinner }
