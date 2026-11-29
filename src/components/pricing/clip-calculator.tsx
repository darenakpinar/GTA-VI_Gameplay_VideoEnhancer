"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useProcessingModes } from "@/features/enhancement/use-processing-modes";
import { CLOUD_HOLDER_VALUE_EUR, CLOUD_PRICING_MAX_SECONDS, LOCAL_HOLDER_VALUE_EUR, LOCAL_PRICING_MAX_SECONDS, estimateClip } from "@/features/pricing/calculator";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";
import { tokenAddressFrom } from "@/components/token/token-contract";
import { tierMinimum, useHolderPolicy } from "@/features/enhancement/holder-access";
import { CLOUD_RENDERING_ENABLED } from "@/lib/config/site";

const control = "mt-2 h-11 w-full rounded-lg border border-input bg-background px-3";
const localEnabled = process.env.NEXT_PUBLIC_BROWSER_GPU === "1";

export function ClipCalculator() {
  const [preferCloud, setPreferCloud] = useState(!localEnabled);
  const [output, setOutput] = useState("original");
  const [seconds, setSeconds] = useState(String(FREE_CLIP_SECONDS));
  const modes = useProcessingModes();
  const policy = useHolderPolicy();
  const tokenAddress = tokenAddressFrom(policy);
  const cloud = modes?.find((mode) => mode.id === "gameplay");
  const destination = preferCloud ? "cloud" : "local";
  const maxDuration = destination === "local" ? LOCAL_PRICING_MAX_SECONDS : CLOUD_PRICING_MAX_SECONDS;
  const estimate = estimateClip(Number(seconds), destination);
  const cloudReady = cloud?.available === true && cloud.qualifiedInputs?.some(({ height, targetHeight, upscaleFactor }) =>
    output === "original" ? (targetHeight ?? height * upscaleFactor) === height
      : (targetHeight ?? height * upscaleFactor) === Number(output));
  const holderValue = policy?.valueEur?.[destination] ?? (destination === "local" ? LOCAL_HOLDER_VALUE_EUR : CLOUD_HOLDER_VALUE_EUR);
  // Live token amount for this tier, only once FORGE has a market price.
  const liveTokens = policy?.price ? tierMinimum(policy, destination) : null;
  const available = destination === "cloud" ? CLOUD_RENDERING_ENABLED && cloudReady && !estimate?.requiresHolder : localEnabled && (!estimate?.requiresHolder || policy?.enabled === true);
  const href = `/studio?render=${destination}&output=${output}#gameplay-workspace`;

  return (
    <section id="calculator" aria-labelledby="calculator-title" className="container-page scroll-mt-20 pb-12">
      <h2 id="calculator-title" className="mb-6 text-2xl font-semibold tracking-tight sm:text-3xl">Enhancement calculator</h2>
      <div className="surface grid gap-6 p-5 sm:p-7 lg:grid-cols-2">
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium">Render on
            <select className={control} value={destination} onChange={(event) => {
              const cloudSelected = event.target.value === "cloud";
              setPreferCloud(cloudSelected);
              setSeconds(String(cloudSelected ? CLOUD_PRICING_MAX_SECONDS : FREE_CLIP_SECONDS));
              if (cloudSelected) setOutput("2160");
            }}>
              <option value="local" disabled={!localEnabled}>Your GPU</option>
              <option value="cloud">FORGE Cloud</option>
            </select>
          </label>
          <label className="text-sm font-medium">Output resolution
            <select className={control} value={output} onChange={(event) => setOutput(event.target.value)}>
              <option value="original">Original resolution</option>
              <option value="1440">1440p</option>
              <option value="2160">4K</option>
            </select>
          </label>
          <label className="text-sm font-medium">Clip duration (seconds)
            <input className={control} type="number" min="0" max={maxDuration}
              step="any" inputMode="decimal" value={seconds} onChange={(event) => setSeconds(event.target.value)} />
          </label>
        </div>
        <div className="rounded-xl border border-border bg-background p-5">
          <div aria-live="polite" className="space-y-2">
            {!estimate ? <p>Enter a duration above zero and up to {maxDuration} seconds.</p> : (
              <>
                <p className="text-2xl font-semibold text-primary">{estimate.requiresHolder ? `€${holderValue.toFixed(2)} worth of FORGE` : "Free"}</p>
                {estimate.requiresHolder && liveTokens && (
                  <p className="text-sm font-medium">≈ {Number(liveTokens).toLocaleString("en-US")} FORGE at the current price</p>
                )}
                {destination === "local" ? (
                  <p className="text-sm text-muted-foreground">Clips up to {FREE_CLIP_SECONDS} seconds are free. Clips up to {LOCAL_PRICING_MAX_SECONDS} seconds require €{(policy?.valueEur?.local ?? LOCAL_HOLDER_VALUE_EUR).toFixed(2)} worth of FORGE in your wallet.</p>
                ) : (
                  <p className="text-sm text-muted-foreground">Cloud jobs wait for a qualified GPU worker. The holder requirement is based on the value of your FORGE balance in euros.</p>
                )}
                {estimate.requiresHolder && (
                  <p className="text-sm font-medium">{liveTokens ? "The token amount follows the live FORGE price." : tokenAddress ? "Live FORGE pricing is pending." : "The token equivalent will be available once FORGE has a live price."} Your tokens stay in your wallet. {destination === "cloud" && "Each verified wallet gets 300 seconds of holder cloud exports per week, resetting Mondays at 00:00 UTC."}</p>
                )}
                {!available && <p className="text-sm text-muted-foreground">{destination === "cloud" ? (estimate.requiresHolder ? "Five-minute holder exports are pending." : "This cloud output is currently unavailable.") : (estimate.requiresHolder ? "Longer browser GPU exports are pending." : "Browser GPU rendering is unavailable in this build.")}</p>}
              </>
            )}
          </div>
          {estimate && available && (
            <Button asChild className="mt-5"><Link href={href}>Open Studio <ArrowRight /></Link></Button>
          )}
        </div>
      </div>
    </section>
  );
}
