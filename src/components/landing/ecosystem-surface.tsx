"use client";

import type { PointerEvent, ReactNode } from "react";

function moveTiles(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const surface = event.currentTarget;
  const bounds = surface.getBoundingClientRect();
  const x = 2 * (event.clientX - bounds.left) / bounds.width - 1;
  const y = 2 * (event.clientY - bounds.top) / bounds.height - 1;
  surface.style.setProperty("--depth-rx", `${-y * 2}deg`);
  surface.style.setProperty("--depth-ry", `${x * 2.5}deg`);
  surface.style.setProperty("--depth-x", `${x * 4}px`);
  surface.style.setProperty("--depth-y", `${y * 3}px`);
}

function resetTiles(event: PointerEvent<HTMLDivElement>) {
  for (const property of ["--depth-rx", "--depth-ry", "--depth-x", "--depth-y"]) {
    event.currentTarget.style.removeProperty(property);
  }
}

export function EcosystemSurface({ children }: { children: ReactNode }) {
  return (
    <div className="ecosystem-depth rounded-[2rem] border border-border-tint bg-card p-8 shadow-soft sm:p-12"
      onPointerMove={moveTiles} onPointerLeave={resetTiles} onPointerCancel={resetTiles}>
      <div aria-hidden="true" className="ecosystem-tiles" />
      {children}
    </div>
  );
}
