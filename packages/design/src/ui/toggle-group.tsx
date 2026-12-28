"use client"

import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { Thumb } from "./thumb"
import { toggleVariants } from "./toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }
>({
  size: "default",
  variant: "default",
  spacing: 0,
})

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 0,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }) {
  // One choice in a row is a segmented control: a track, and a thumb that slides to the choice.
  const segmented = props.type === "single" && spacing === 0
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      data-segmented={segmented || undefined}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit items-center gap-[--spacing(var(--gap))] rounded-full",
        segmented && "relative bg-muted p-[3px]",
        className
      )}
      {...props}
    >
      {segmented && <Thumb className="rounded-full bg-card shadow-sm ring-1 ring-black/4 dark:bg-white/14" />}
      <ToggleGroupContext.Provider value={{ variant, size, spacing }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        "w-auto min-w-0 shrink-0 px-3 focus:z-10 focus-visible:z-10",
        "group-data-[segmented]/toggle-group:relative group-data-[segmented]/toggle-group:border-0 group-data-[segmented]/toggle-group:bg-transparent group-data-[segmented]/toggle-group:px-3.5 group-data-[segmented]/toggle-group:text-foreground/60 group-data-[segmented]/toggle-group:hover:bg-transparent group-data-[segmented]/toggle-group:hover:text-foreground group-data-[segmented]/toggle-group:data-[state=on]:bg-transparent group-data-[segmented]/toggle-group:data-[state=on]:text-foreground",
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
