"use client";

import { useEffect, useRef } from "react";
import "./ledge-runner.css";

type Ledge = { left: number; right: number; top: number };

export function LedgeRunner() {
  const sprite = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sprite.current;
    const main = node?.closest("main");
    if (!node || !main) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let ledges: Ledge[] = [];
    let frame = 0, measurement = 0;
    let x = 0, y = 0, direction = -1, elapsed = 0, previous = 0;
    let initialized = false;
    let landing: Ledge | undefined;
    let leap: { from: number; to: number; time: number } | undefined;

    function measure() {
      measurement = 0;
      landing = undefined;
      leap = undefined;
      ledges = Array.from(main!.querySelectorAll<HTMLElement>("[data-agent-ledge]")).flatMap(element => {
        const box = element.getBoundingClientRect();
        if (box.width < 48 || box.height < 8) return [];
        return [{ left: box.left + 19, right: box.right - 19, top: box.top + window.scrollY }];
      });
    }
    function queueMeasure() {
      if (!measurement) measurement = requestAnimationFrame(measure);
    }
    function step(now: number) {
      const dt = Math.min((now - (previous || now)) / 1000, 0.05);
      previous = now;
      elapsed += dt;
      const target = window.scrollY + window.innerHeight * 0.68;
      const nearest = ledges.reduce<Ledge | undefined>((current, ledge) => {
        if (!current) return ledge;
        const score = (l: Ledge) => Math.abs(l.top - target) + Math.abs(l.right - (initialized ? x : window.innerWidth)) * 0.035;
        return score(ledge) < score(current) ? ledge : current;
      }, undefined);
      if (nearest) {
        if (!landing || Math.abs(landing.top - nearest.top) > 24) {
          landing = nearest;
          leap = undefined;
        }
        const best = landing;
        if (!initialized) { x = best.right - 10; y = best.top; initialized = true; }
        const gap = best.top - y;
        const traveling = Math.abs(gap) > 6;
        const cycle = elapsed % 10;
        let pose = cycle < 3.8 ? "walk" : cycle < 6.8 ? "run" : cycle < 7.6 ? "jump" : "crawl";
        let lift = pose === "jump" ? Math.sin((cycle - 6.8) / 0.8 * Math.PI) * 24 : 0;
        if (traveling) {
          pose = gap > 0 ? "crawl" : "jump";
          lift = 4;
          x += (best.right - x) * (1 - Math.exp(-dt * 4));
          y += gap * (1 - Math.exp(-dt * 2.7));
        } else if (leap) {
          leap.time = Math.min(1, leap.time + dt / 0.55);
          x = leap.from + (leap.to - leap.from) * leap.time;
          lift = 32 * Math.sin(Math.PI * leap.time);
          pose = "jump";
          if (leap.time >= 1) leap = undefined;
        } else {
          y = best.top;
          x += direction * dt * (pose === "run" ? 72 : pose === "crawl" ? 16 : 32);
          if (x <= best.left || x >= best.right) {
            const neighbor = ledges.find(l => {
              const distance = direction === 1 ? l.left - best.right : best.left - l.right;
              return Math.abs(best.top - l.top) <= 4 && distance > 0 && distance < 110;
            });
            if (neighbor) {
              landing = neighbor;
              leap = { from: x, to: direction === 1 ? neighbor.left : neighbor.right, time: 0 };
            } else {
              direction = x <= best.left ? 1 : -1;
            }
          }
          x = Math.min(best.right, Math.max(best.left, x));
        }
        node!.dataset.pose = pose;
        node!.style.setProperty("--facing", String(direction));
        node!.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y - window.scrollY - lift) + 'px,0)';
        node!.style.visibility = "visible";
      }
      frame = requestAnimationFrame(step);
    }
    function start() {
      cancelAnimationFrame(frame);
      previous = 0;
      if (!motion.matches && !document.hidden) frame = requestAnimationFrame(step);
    }
    measure();
    start();
    const resize = new ResizeObserver(queueMeasure);
    resize.observe(main);
    const changes = new MutationObserver(queueMeasure);
    changes.observe(main, { childList: true, subtree: true });
    window.addEventListener("resize", queueMeasure);
    window.addEventListener("scrollend", queueMeasure);
    motion.addEventListener("change", start);
    document.addEventListener("visibilitychange", start);
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(measurement);
      changes.disconnect(); resize.disconnect();
      window.removeEventListener("resize", queueMeasure);
      window.removeEventListener("scrollend", queueMeasure);
      motion.removeEventListener("change", start);
      document.removeEventListener("visibilitychange", start);
    };
  }, []);
  return (
    <div ref={sprite} className="ledge-runner" aria-hidden>
      <div className="ledge-creature">
        <i className="ledge-foot" /><i className="ledge-foot rear" />
        <b className="ledge-body" /><b className="ledge-arm" />
        <div className="ledge-head"><span className="ledge-face" /></div>
      </div>
    </div>
  );
}
