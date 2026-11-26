"use client";

import Image from "next/image";
import { useState } from "react";
import { ArrowRight, ChevronDown, Clock3, Coins, SlidersHorizontal } from "lucide-react";
import { CALCULATOR_OPTIONS, estimateClip } from "@/features/pricing/calculator";
import { FREE_CLIP_SECONDS, UPLOAD_LIMITS } from "@/lib/config/limits";

const control = "mt-2 h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground";
const label = "block min-w-0 text-sm font-medium text-foreground";
const numberFormat = new Intl.NumberFormat("en", { maximumSignificantDigits: 9 });

function processingTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes ? `${numberFormat.format(minutes)} min${rest ? ` ${rest} sec` : ""}` : `${rest} sec`;
}

function AssumptionInput({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={label}>{name}
      <input type="number" min="0" step="any" inputMode="decimal" value={value} onChange={e => onChange(e.target.value)} className={control} />
    </label>
  );
}

export function ClipCalculator() {
  const [optionIndex, setOption] = useState(0);
  const [exampleIndex, setExample] = useState(0);
  const [minutes, setMinutes] = useState("0");
  const [seconds, setSeconds] = useState("30");
  const [overrides, setOverrides] = useState<Record<string, { rate: string; speed: string }>>({});
  const option = CALCULATOR_OPTIONS[optionIndex];
  const example = option.examples[exampleIndex];
  const key = `${optionIndex}-${exampleIndex}`;
  const assumptions = overrides[key] ?? { rate: String(example.tokensPerSecond), speed: String(example.processingFps) };
  const { rate, speed } = assumptions;
  const duration = Number(minutes) * 60 + Number(seconds);
  const durationValid = Number.isSafeInteger(Number(minutes)) && Number(minutes) >= 0
    && Number(seconds) >= 0 && Number(seconds) < 60 && duration > 0;
  const estimate = durationValid && rate !== "" && speed !== ""
    ? estimateClip(duration, example.outputFps, Number(speed), Number(rate)) : null;

  function editAssumption(field: "rate" | "speed", value: string) {
    setOverrides(prev => ({ ...prev, [key]: { ...assumptions, [field]: value } }));
  }

  return (
    <section id="calculator" aria-labelledby="calculator-title" className="container-page pb-12 scroll-mt-20">
      <header className="mb-6">
        <h2 id="calculator-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Enhancement calculator</h2>
        <p className="mt-2 max-w-2xl text-muted-foreground">Choose an export to estimate processing time and FORGE cost using editable example rates.</p>
      </header>
      <div className="surface grid overflow-hidden lg:grid-cols-[1.15fr_1fr]">
        <div className="space-y-6 p-5 sm:p-7">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div>
              <label htmlFor="calc-enhancement" className={label}>Enhancement</label>
              <select id="calc-enhancement" className={control} value={optionIndex} onChange={e => { setOption(Number(e.target.value)); setExample(0); }}>
                {CALCULATOR_OPTIONS.map((item, i) => <option key={item.name} value={i}>{item.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="calc-profile" className={label}>Export profile</label>
              <select id="calc-profile" className={control} value={exampleIndex} disabled={option.examples.length === 1} onChange={e => setExample(Number(e.target.value))}>
                {option.examples.map((item, i) => <option key={item.output} value={i}>{item.source} → {item.output}</option>)}
              </select>
            </div>
          </div>
          <fieldset>
            <legend className={label}>Source duration</legend>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <label className="flex h-11 items-center gap-2 rounded-lg border border-input bg-background px-3">
                <input className="w-16 text-base" aria-label="Source minutes" type="number" min="0" step="1" value={minutes} onChange={e => setMinutes(e.target.value)} />
                <span className="text-sm text-muted-foreground">min</span>
              </label>
              <label className="flex h-11 items-center gap-2 rounded-lg border border-input bg-background px-3">
                <input className="w-16 text-base" aria-label="Source seconds" type="number" min="0" max="59.999" step="any" value={seconds} onChange={e => setSeconds(e.target.value)} />
                <span className="text-sm text-muted-foreground">sec</span>
              </label>
            </div>
            {!durationValid && <p className="mt-2 text-sm text-warning">Enter a positive duration with whole minutes and seconds below 60.</p>}
            {durationValid && duration > UPLOAD_LIMITS.maxDurationSeconds && <p className="mt-2 text-sm text-muted-foreground">Planning estimate for the full duration. Studio currently accepts up to {UPLOAD_LIMITS.maxDurationSeconds} seconds per clip.</p>}
          </fieldset>
          <details className="group border-t border-border pt-4">
            <summary className="flex cursor-pointer items-center gap-2 rounded text-sm font-medium text-primary">
              <SlidersHorizontal aria-hidden className="size-4" /> Edit example rates
              <ChevronDown aria-hidden className="ml-auto size-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <AssumptionInput name="FORGE per source second" value={rate} onChange={v => editAssumption("rate", v)} />
              <AssumptionInput name="Output frames processed per second" value={speed} onChange={v => editAssumption("speed", v)} />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">Replace the example speed with measured worker throughput to refine the time estimate.</p>
          </details>
        </div>
        <div className="min-w-0 border-t border-border bg-background lg:border-t-0 lg:border-l">
          <div className="relative isolate overflow-hidden px-6 py-5 sm:px-7">
            <Image src="/gameplay/coastal-bend.webp" fill sizes="(min-width: 1024px) 500px, 100vw" alt="" className="-z-20 object-cover object-center" />
            <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-[#140e21]/95 via-[#21132b]/80 to-[#21132b]/40" />
            <p className="font-mono text-xs tracking-widest text-purple-200 uppercase">Output profile</p>
            <p className="mt-2 flex items-center gap-3 text-2xl font-semibold text-white">{example.source}<ArrowRight aria-hidden className="size-5 text-primary" />{example.output}</p>
          </div>
          <div className="p-6 sm:p-7">
            <dl aria-live="polite" aria-atomic="true" className="grid grid-cols-1 gap-5 min-[430px]:grid-cols-2">
              <div>
                <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Clock3 aria-hidden className="size-4" />Processing time</dt>
                <dd className="mt-1 break-words text-2xl font-semibold tabular-nums">{estimate ? processingTime(estimate.processingSeconds) : "—"}</dd>
                <dd className="mt-1 text-xs text-muted-foreground">At {speed || "—"} output frames/sec</dd>
              </div>
              <div>
                <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Coins aria-hidden className="size-4" />Example token cost</dt>
                <dd className="mt-1 break-words text-2xl font-semibold text-primary tabular-nums">{estimate ? numberFormat.format(estimate.tokens) : "—"} <span className="text-sm">FORGE</span></dd>
                <dd className="mt-1 text-xs text-muted-foreground">{durationValid && duration <= FREE_CLIP_SECONDS ? "Free clip" : `At ${rate || "—"} FORGE/source sec`}</dd>
              </div>
            </dl>
            {durationValid && !estimate && <p role="status" className="mt-3 text-sm text-warning">Use a nonnegative token rate and a positive processing speed within the calculator’s numeric range.</p>}
            <p className="mt-5 border-t border-border pt-4 text-sm leading-relaxed">{option.status}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Estimates exclude queue and upload time. Live holder access checks your wallet balance without spending tokens.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
