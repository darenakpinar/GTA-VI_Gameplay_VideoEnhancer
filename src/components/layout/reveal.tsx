"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";

interface RevealProps {
  children: React.ReactNode;
  className?: string;
  ledge?: boolean;
  /** Seconds to wait after entering the viewport. */
  delay?: number;
  as?: "div" | "li" | "section";
}

/** Fades content up the first time it scrolls into view. */
export function Reveal({ children, className, delay = 0, ledge = false, as = "div" }: RevealProps) {
  const Component = motion[as];
  return (
    <Component
      data-agent-ledge={ledge || undefined}
      className={cn(className)}
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -80px 0px" }}
      transition={{ duration: 0.6, delay, ease: [0.21, 0.6, 0.35, 1] }}
    >
      {children}
    </Component>
  );
}
