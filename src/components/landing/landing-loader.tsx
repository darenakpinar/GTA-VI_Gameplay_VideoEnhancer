"use client";

import { useEffect, useRef } from "react";
import { LogoMark } from "@/components/layout/logo";
import styles from "./landing-loader.module.css";

export function LandingLoader() {
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = overlay.current;
    if (!element) return;
    let mounted = true;
    void document.fonts.ready.then(() => {
      if (mounted) element.dataset.ready = "true";
    });
    return () => { mounted = false; };
  }, []);

  return (
    <div ref={overlay} className={styles.overlay} aria-hidden="true">
      <LogoMark className={`size-16 sm:size-20 ${styles.mark}`} />
    </div>
  );
}
