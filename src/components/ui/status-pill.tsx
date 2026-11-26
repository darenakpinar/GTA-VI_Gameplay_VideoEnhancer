import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/**
 * Small status label. Used wherever the UI has to say what is real, what is
 * simulated and what is only planned.
 */
const pillVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[0.68rem] leading-none font-medium tracking-[0.08em] whitespace-nowrap uppercase [&>svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "border-border bg-secondary text-muted-foreground",
        blue: "border-primary/20 bg-accent text-accent-foreground",
        cyan: "border-cyan/30 bg-cyan/10 text-cyan",
        accent: "border-primary/40 bg-primary/30 text-accent-foreground",
        amber: "border-amber-400/35 bg-amber-950/45 text-amber-200",
        green: "border-emerald-400/35 bg-emerald-950/45 text-emerald-200",
        red: "border-red-400/30 bg-red-950/40 text-red-300",
        dark: "border-transparent bg-graphite text-white",
      },
    },
    defaultVariants: { tone: "neutral" },
  }
)

function StatusPill({
  className,
  tone,
  dot = false,
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof pillVariants> & { dot?: boolean }) {
  return (
    <span data-slot="status-pill" className={cn(pillVariants({ tone }), className)} {...props}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export { StatusPill }
