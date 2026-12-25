import * as React from "react"
import { cn } from "cn"

/** Grows a text box to fit what's in it, in browsers that don't do it themselves (`field-sizing`, new in Safari). */
function useFit(el: React.RefObject<HTMLTextAreaElement | null>) {
  // After every render, as the text may have changed.
  React.useLayoutEffect(() => {
    const box = el.current
    if (!box || CSS.supports("field-sizing", "content")) return
    box.style.height = "auto"
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`
  })
}

function Textarea({ className, ref, ...props }: React.ComponentProps<"textarea">) {
  const el = React.useRef<HTMLTextAreaElement>(null)
  useFit(el)
  React.useImperativeHandle(ref, () => el.current!, [])
  return (
    <textarea
      ref={el}
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-xl border border-input bg-transparent px-3 py-2 text-base transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
