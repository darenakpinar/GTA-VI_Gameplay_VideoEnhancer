"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Clapperboard, Cloud, Cpu, FlaskConical, LayoutDashboard, Loader2, RefreshCw, ServerCrash, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FrameLoader } from "@/components/ui/frame-loader";
import { StatusPill } from "@/components/ui/status-pill";
import { Switch } from "@/components/ui/switch";
import { getHolderVerification, networkName, tierMinimum, useHolderPolicy, useHolderVerification, verifyHolder } from "@/features/enhancement/holder-access";
import { LOCAL_HOLDER_VALUE_EUR, LOCAL_PRICING_MAX_SECONDS } from "@/features/pricing/calculator";
import type { WalletOption } from "@/features/enhancement/browser-wallets";
import { deriveStudioPhase, phaseLabel, type StudioPhase } from "@/features/enhancement/phase";
import { DEFAULT_SETTINGS } from "@/features/enhancement/presets";
import { useProcessingModes } from "@/features/enhancement/use-processing-modes";
import { classifyLocalPlatform, exportFrameRate, NOT_QUALIFIED_NOTE, readPlatformSignals, type LocalPlatform } from "@/features/enhancement/local-render";
import { useJobs } from "@/features/jobs/use-jobs";
import { useVideoFile } from "@/features/upload/use-video-file";
import { restoreStudioDraft, saveStudioDraft } from "@/features/upload/studio-draft";
import { validateFile } from "@/features/upload/validation";
import { asDemoClient, getEnhancementApi, IS_DEMO_MODE, toApiError } from "@/lib/api";
import { CLOUD_RENDERING_ENABLED, CLOUD_RENDERING_OFF_NOTE } from "@/lib/config/site";
import { cn } from "@/lib/utils";
import type { APIError, EnhancementSettings, StudioMode, TrimRange } from "@/types/enhancement";
import { fit, trimWindow } from "../../../public/browser-gpu/source.mjs";
import { GameplayCaptureGuide, GameplayHero } from "./gameplay-hero";
import { VideoComparison } from "@/components/video/video-comparison";
import { LocalRender, useLocalProbe } from "./local-render";
import { GameplayShowcase } from "./gameplay-showcase";
import { GameplaySettings, gameplayInputIssue } from "./gameplay-settings";
import { canUpscaleLocally, FREE_CLIP_SECONDS, supportsGameplayUpscaling } from "@/lib/config/limits";
import { computeOutputDimensions } from "@/features/enhancement/presets";
import { ProcessingPanel } from "./processing-panel";
import { FailurePanel, ResultPanel } from "./result-panel";
import { SettingsPanel, VideoInfoPanel } from "./settings-panel";
import { SourcePanel } from "./source-panel";
import { WalletPicker } from "./wallet-picker";

const PHASE_TONE: Record<StudioPhase, React.ComponentProps<typeof StatusPill>["tone"]> = {
  IDLE: "neutral",
  FILE_SELECTED: "blue",
  READY: "green",
  UPLOADING: "cyan",
  PROCESSING: "cyan",
  COMPLETE: "blue",
  ERROR: "red",
};

const PHASE_HINT: Record<StudioPhase, string> = {
  IDLE: "Load a video to begin.",
  FILE_SELECTED: "Reading your video…",
  READY: "Your video passed validation.",
  UPLOADING: "Sending your video to FORGE.",
  PROCESSING: "A run is in progress.",
  COMPLETE: "The run has finished.",
  ERROR: "Something needs your attention.",
};

export function StudioWorkspace({ mode }: { mode: StudioMode }) {
  const gameplay = mode === "gameplay";
  const { jobs, store, status: jobsStatus } = useJobs();
  const modes = useProcessingModes();
  const liveMode = modes?.find((option) => option.id === mode) ?? null;
  const profiles = gameplay ? liveMode?.qualifiedInputs ?? undefined : undefined;
  const localEnabled = gameplay && process.env.NEXT_PUBLIC_BROWSER_GPU === "1";
  const { file, inspection, select, clear } = useVideoFile(profiles, gameplay, localEnabled);
  const [chosenSettings, setSettings] = useState<EnhancementSettings>(
    gameplay ? { mode, preset: "balanced", scale: 1 } : DEFAULT_SETTINGS,
  );
  const draftRevision = useRef(0);
  const [draftNotice, setDraftNotice] = useState("");
  useEffect(() => {
    if (!localEnabled || draftRevision.current !== 0) return;
    let active = true;
    void restoreStudioDraft().then((draft) => {
      if (!active || !draft || draftRevision.current !== 0) return;
      draftRevision.current += 1;
      select(draft.file);
      setSettings(draft.settings);
      setDraftNotice("Clip and export settings restored. If a render was interrupted, start it again.");
    }).catch(() => {
      // Studio can still render if browser storage is unavailable.
    });
    return () => { active = false; };
  }, [localEnabled, select]);
  // The run belongs to the file it was started for; a new file starts clean.
  const [run, setRun] = useState<{ jobId: string; file: File } | null>(null);
  const [destination, setDestination] = useState<"local" | "cloud" | null>(null);
  const [localPhase, setLocalPhase] = useState<"PROCESSING" | "COMPLETE" | "ERROR" | null>(null);
  const [aiDetailResult, setAiDetailResult] = useState(false);
  const [localResult, setLocalResult] = useState("");
  const [selection, setSelection] = useState(0);
  // Local rendering only: the part of the clip to render and whether to crop black bars.
  const [trimRequest, setTrimRequest] = useState<TrimRange | null>(null);
  const [cropBars, setCropBars] = useState(false);
  // Platform qualification is client-only, so it starts unknown and Studio
  // shows the cloud path until the device is known to be qualified.
  const [platform, setPlatform] = useState<LocalPlatform | null>(null);
  useEffect(() => {
    if (!localEnabled) return;
    let live = true;
    readPlatformSignals().then(
      (signals) => live && setPlatform(classifyLocalPlatform(signals)),
      () => live && setPlatform({ tier: "unqualified", note: NOT_QUALIFIED_NOTE }),
    );
    return () => {
      live = false;
    };
  }, [localEnabled]);
  const canProbe = localEnabled && platform !== null && platform.tier !== "mobile";
  const basicProbe = useLocalProbe(canProbe, 720);
  // Local is offered only once this device passed the probe; it is the default
  // only on qualified platforms. A failed probe always falls back to cloud.
  const localAvailable = canProbe && basicProbe !== null && basicProbe.error === null;
  // With cloud rendering switched off, the device's GPU is the only path, so it is always the default.
  const cloudEnabled = !gameplay || CLOUD_RENDERING_ENABLED;
  const autoDestination = (platform?.tier === "qualified" || !cloudEnabled) && localAvailable ? "local" : "cloud";
  const local = localAvailable && (cloudEnabled ? (destination ?? autoDestination) : "local") === "local";
  const [submitting, setSubmitting] = useState(false);
  // Fraction of the file sent, from the browser's own upload events. Null when not uploading.
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const uploadAbort = useRef<AbortController | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [submitError, setSubmitError] = useState<APIError | null>(null);
  const submitErrorRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [simulateFailure, setSimulateFailure] = useState(false);
  const failureSwitchId = useId();
  const activityRef = useRef<HTMLDivElement>(null);

  // On small screens the progress panel sits below the settings, so bring it
  // into view when a run starts. "nearest" is a no-op if it is already visible.
  const runId = run?.jobId;
  useEffect(() => {
    if (!runId) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    activityRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [runId]);

  // Make sure a failed start is seen, even when the error lands below the fold.
  useEffect(() => {
    if (submitError) submitErrorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [submitError]);

  const job = run && run.file === file ? (jobs.find((candidate) => candidate.id === run.jobId) ?? null) : null;
  const phase = (local && localPhase) || deriveStudioPhase(inspection, local ? null : job, uploadProgress !== null);
  const simulated = !local && (job ? job.simulated : IS_DEMO_MODE);
  const metadata = inspection?.status === "ready" ? inspection.metadata : null;
  const holderPolicy = useHolderPolicy();
  const needsHolder = !local && !IS_DEMO_MODE && metadata !== null && metadata.duration > FREE_CLIP_SECONDS;
  // Local clips longer than the free length can render up to LOCAL_PRICING_MAX_SECONDS for a verified holder.
  const localLong = local && !IS_DEMO_MODE && metadata !== null && metadata.duration > FREE_CLIP_SECONDS;
  const [holderVerification, setHolderVerification] = useHolderVerification((needsHolder || localLong) && holderPolicy?.enabled === true);
  const localHolder = local && holderPolicy?.enabled === true && Boolean(holderVerification);
  const localMax = localHolder ? LOCAL_PRICING_MAX_SECONDS : FREE_CLIP_SECONDS;
  const [localPickerOpen, setLocalPickerOpen] = useState(false);
  const connectButton = useRef<HTMLButtonElement>(null);
  const [verifying, setVerifying] = useState(false);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [pendingWallet, setPendingWallet] = useState<string | null>(null);
  const [walletError, setWalletError] = useState("");
  const runButton = useRef<HTMLButtonElement>(null);
  const busy = phase === "PROCESSING" || phase === "UPLOADING" || submitting;
  // Local renders can trim the clip, crop black bars (off by default) and scale pictures
  // larger than 1080p down on the GPU; outputs follow the picture that renders.
  // Free local renders cover up to FREE_CLIP_SECONDS (verified holders: LOCAL_PRICING_MAX_SECONDS);
  // longer clips are trimmed to that.
  const trim = metadata ? (trimWindow(metadata.duration, trimRequest, localMax) as TrimRange) : null;
  const bars = local ? metadata?.bars ?? null : null;
  const crop = bars && cropBars ? bars : null;
  const turned = metadata?.rotation === 90 || metadata?.rotation === 270;
  const width = crop ? (turned ? crop.height : crop.width) : metadata?.width ?? 1280;
  const height = crop ? (turned ? crop.width : crop.height) : metadata?.height ?? 720;
  const fitted = local && metadata ? fit(width, height) : null;
  const processed = fitted?.downscaled ? { width: fitted.width, height: fitted.height } : null;
  const targetHeight = chosenSettings.targetHeight ?? (chosenSettings.scale === 2 ? 1440 : undefined);
  const settings: EnhancementSettings = gameplay ? {
    ...chosenSettings,
    scale: targetHeight === 1440 && width === 1280 && height === 720 ? 2 : 1,
    targetHeight: (local
      ? targetHeight !== undefined && canUpscaleLocally(width, height, targetHeight)
      : supportsGameplayUpscaling(width, height) && !(targetHeight === 1440 && width === 1280)) ? targetHeight : undefined,
  } : chosenSettings;
  const backendDown = !IS_DEMO_MODE && (jobsStatus === "error" || modes === null);
  const inputIssue = gameplay && metadata ? gameplayInputIssue(metadata, profiles) : null;
  const outputSize = computeOutputDimensions(width, height, settings.scale, settings.targetHeight);
  const outputHeight = outputSize.height;
  // The render worker takes the output's short edge (the source shape is kept).
  const localTarget = Math.min(outputSize.width, outputSize.height);
  const targetProbe = useLocalProbe(local && localTarget !== 720, localTarget);
  const probe = localTarget === 720 ? basicProbe : targetProbe;
  const qualified = profiles?.some((input) => input.width === width && input.height === height &&
    computeOutputDimensions(width, height, input.upscaleFactor, input.targetHeight).height === outputHeight) ?? false;
  const gameplayWorkerIssue = !gameplay
    ? null
    : !cloudEnabled
      ? CLOUD_RENDERING_OFF_NOTE
    : IS_DEMO_MODE || backendDown
    ? null
    : !liveMode?.available
      ? liveMode?.unavailableReason ?? "Gameplay processing is waiting for a qualified GPU worker."
      : !qualified
        ? "A qualified GPU worker is required for this export setting."
        : null;
  const canRun = file !== null && metadata !== null && (phase === "READY" || phase === "COMPLETE" || job?.status === "failed");
  const runDisabled = !canRun || busy || (needsHolder && !holderPolicy?.enabled) || backendDown || Boolean(inputIssue || gameplayWorkerIssue);

  const start = async (wallet?: WalletOption) => {
    if (local || !file || !metadata || runDisabled) return;
    // Pin the choice so a late probe result cannot switch away mid-upload.
    if (localEnabled) setDestination("cloud");
    setSubmitting(true);
    setSubmitError(null);
    setWalletError("");
    const controller = new AbortController();
    uploadAbort.current = controller;
    let checkingWallet = false;
    try {
      if (needsHolder && holderPolicy) {
        checkingWallet = true;
        setVerifying(true);
        setPendingWallet(wallet?.id ?? null);
        const existing = await getHolderVerification();
        setHolderVerification(existing);
        if (!existing) {
          if (!wallet?.provider) {
            setWalletPickerOpen(true);
            return;
          }
          setHolderVerification(await verifyHolder(holderPolicy, wallet.provider));
        }
        checkingWallet = false;
        setPendingWallet(null);
        setWalletPickerOpen(false);
        setVerifying(false);
      }
      asDemoClient(getEnhancementApi())?.setFailNextJob(simulateFailure);
      const created = await store.submit(file, metadata, settings, {
        // Demo mode transfers nothing, so it never reports upload progress.
        onUploadProgress: IS_DEMO_MODE ? undefined : setUploadProgress,
        signal: controller.signal,
      });
      setRun({ jobId: created.id, file });
      setSimulateFailure(false); // one-shot: it applies to the run that was just started
      // A started gameplay job is followed on the Dashboard (queue position, progress, result or error).
      if (gameplay) router.push("/dashboard");
    } catch (cause) {
      const error = toApiError(cause);
      if (error.code !== "ABORTED") {
        if (checkingWallet && wallet) setWalletError(error.message);
        else setSubmitError(error);
      }
    } finally {
      uploadAbort.current = null;
      setUploadProgress(null);
      setPendingWallet(null);
      setVerifying(false);
      setSubmitting(false);
    }
  };

  const cancelUpload = () => uploadAbort.current?.abort();

  const cancel = async () => {
    if (!job) return;
    setCanceling(true);
    try {
      await store.cancel(job.id);
    } catch (cause) {
      setSubmitError(toApiError(cause));
    } finally {
      setCanceling(false);
    }
  };

  const saveDraft = (source: File | null, options: EnhancementSettings) => {
    if (!localEnabled) return;
    const revision = ++draftRevision.current;
    setDraftNotice("");
    void saveStudioDraft(source && validateFile(source).length === 0 ? source : null, options).catch(() => {
      if (revision === draftRevision.current) {
        setDraftNotice(source
          ? "Browser storage couldn’t save this draft. Keep Studio open to retain your clip."
          : "Browser storage couldn’t clear the saved draft.");
      }
    });
  };

  const handleSelect = (next: File) => {
    setSubmitError(null);
    setTrimRequest(null);
    setCropBars(false);
    setLocalPhase(null);
    setLocalResult("");
    setSelection(n=>n+1);
    select(next);
    saveDraft(next, chosenSettings);
  };

  const handleRemove = () => {
    setSubmitError(null);
    setTrimRequest(null);
    setCropBars(false);
    setRun(null);
    setLocalPhase(null);
    setLocalResult("");
    setSelection(n=>n+1);
    clear();
    saveDraft(null, chosenSettings);
  };

  const useCloud = () => {
    setLocalPhase(null);
    setLocalResult("");
    setDestination("cloud");
  };
  const exportRate = exportFrameRate(metadata?.frameRate ?? null);
  const localBadge = !platform || (canProbe && !basicProbe)
    ? "Checking…"
    : platform.tier === "mobile"
      ? "Desktop only"
      : !localAvailable
        ? "Unavailable"
        : platform.tier === "qualified" ? `Free · up to ${FREE_CLIP_SECONDS} s` : "Not yet qualified";
  const localDescription = platform?.tier === "mobile"
    ? cloudEnabled ? platform.note : "Local GPU rendering needs a desktop computer with Chrome or Edge."
    : basicProbe?.error ?? "Renders on this device. Your clip never leaves it.";

  const status = (
    <div className="flex items-center gap-2.5" aria-live="polite">
      {!gameplay && <span className="text-xs text-muted-foreground">{PHASE_HINT[phase]}</span>}
      <StatusPill tone={PHASE_TONE[phase]} dot className={gameplay && phase === "IDLE" ? "text-muted-foreground" : undefined} data-testid="studio-phase">
        {phaseLabel(phase, simulated)}
      </StatusPill>
    </div>
  );

  return (
    <div className={gameplay ? "gameplay-studio flex-1" : undefined}>
    <div className={gameplay ? "gameplay-container pt-5 pb-14 sm:pt-7" : "container-page py-8 sm:py-10"}>
      {gameplay ? (
        <>
          <GameplayHero />
          <div id="gameplay-workspace" className="mt-8 flex scroll-mt-20 flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold tracking-tight">Workspace</h2>
              {status}
            </div>
            <Link href="/technology" className="gameplay-mode-link inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground hover:text-foreground">
              How it works
              <ArrowUpRight aria-hidden className="size-3.5" />
            </Link>
          </div>
        </>
      ) : <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <p className="eyebrow">ClipRescue</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">Standard Studio</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {status}
          <Button asChild variant="outline" size="sm">
            <Link href="/studio"><Clapperboard /> Gameplay Studio</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard">
              <LayoutDashboard />
              Dashboard
            </Link>
          </Button>
        </div>
      </header>}

      {localEnabled && <section aria-label="Render location" className="surface mt-4 p-3 sm:p-4">
        <div role="group" aria-label="Render location" className="grid gap-2 sm:grid-cols-2">
          <DestinationOption
            label="Use my GPU"
            icon={<Cpu />}
            badge={localBadge}
            description={localDescription}
            selected={local}
            disabled={busy || !localAvailable}
            onSelect={() => setDestination("local")}
          />
          <DestinationOption
            label="Render in the cloud"
            icon={<Cloud />}
            badge={!cloudEnabled ? "Offline" : IS_DEMO_MODE ? "Demo" : "Upload"}
            description={!cloudEnabled
              ? "FORGE cloud GPU rendering isn't connected yet."
              : IS_DEMO_MODE
                ? "Demo mode: settings and progress are simulated."
                : "Uploads your clip to FORGE. Uses worker availability and wallet access rules."}
            selected={!local}
            disabled={busy || !cloudEnabled}
            onSelect={useCloud}
          />
        </div>
        {local && platform?.tier === "unqualified" && (
          <p role="note" className="mt-3 rounded-lg bg-accent px-3 py-2.5 text-xs leading-relaxed text-accent-foreground">
            {cloudEnabled ? platform.note : "FORGE hasn't qualified local rendering on this browser yet. It may be slower or fail. Chrome or Edge on a desktop computer works best."}
          </p>
        )}
      </section>}
      {!local && IS_DEMO_MODE && (
        <div
          role="note"
          data-testid="demo-banner"
          className={cn("mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3", gameplay ? "border-border bg-card" : "border-primary/40 bg-primary/20")}
        >
          <StatusPill tone="dark">
            <FlaskConical aria-hidden />
            Demo mode
          </StatusPill>
          <p className={cn("min-w-0 flex-1 basis-64 text-sm leading-relaxed", gameplay ? "text-muted-foreground" : "text-accent-foreground")}>
            {gameplay ? "Settings and progress are simulated. Your clip stays in this browser." :
              "Processing is simulated. No AI enhancement is performed, your video never leaves this browser, and no enhanced file is produced."}
          </p>
        </div>
      )}

      {!local && backendDown && (
        <div
          role="alert"
          data-testid="backend-down"
          className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-red-400/30 bg-red-950/40 px-4 py-3"
        >
          <ServerCrash aria-hidden className="size-5 shrink-0 text-red-300" />
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-red-200">
            The FORGE processing service cannot be reached, so videos cannot be processed right now.
            Nothing is being simulated in its place.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw />
            Retry
          </Button>
        </div>
      )}

      {!gameplay && !IS_DEMO_MODE && !backendDown && liveMode && (
        <div
          role="note"
          data-testid="mode-banner"
          className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border-tint bg-accent/60 px-4 py-3"
        >
          <StatusPill tone="blue">
            <Wand2 aria-hidden />
            {liveMode.label}
          </StatusPill>
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-foreground">
            {liveMode.description} AI restoration is not available yet.
          </p>
        </div>
      )}

      <div className={cn("mt-5 grid gap-5 lg:items-start", gameplay ? "lg:grid-cols-[minmax(0,1fr)_24rem]" : "lg:grid-cols-[minmax(0,1fr)_22.5rem]")}>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {draftNotice && <p role="status" className="mb-3 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">{draftNotice}</p>}
          <SourcePanel
            file={file}
            inspection={inspection}
            locked={busy}
            onSelect={handleSelect}
            onRemove={handleRemove}
            gameplay={gameplay}
            trim={local && trim && metadata?.local?.path === "local" ? { value: trim, onChange: setTrimRequest, max: localMax } : undefined}
            trimming={localEnabled}
          />
          {localEnabled && (
            <p className="mt-2 text-xs text-muted-foreground">Studio saves a browser draft for up to 24 hours so you can reload this tab. Remove the clip to clear the draft.</p>
          )}
          {gameplay && metadata && <div className="mt-4"><VideoInfoPanel metadata={metadata} /></div>}
        </div>

        <aside className="flex flex-col gap-6 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {!gameplay && <><VideoInfoPanel metadata={metadata} />
          <SettingsPanel
            settings={settings}
            onChange={setSettings}
            metadata={metadata}
            disabled={busy}
            demoMode={IS_DEMO_MODE}
            modes={modes?.filter((option) => option.id !== "gameplay") ?? []}
          /></>}

          <section aria-label={gameplay ? "Gameplay export" : "Run"} className="surface p-5">
            {gameplay && (
              <GameplaySettings
                input={metadata}
                settings={settings}
                onChange={(targetHeight) => {
                  setSubmitError(null);
                  const next = { ...settings, scale: 1 as const, targetHeight };
                  setSettings(next);
                  saveDraft(file, next);
                }}
                disabled={busy}
                local={local}
                onStyleChange={(style) => {
                  const next = { ...settings, style };
                  setSettings(next);
                  saveDraft(file, next);
                }}
                picture={{ width, height }}
                processed={processed}
                crop={bars && metadata ? {
                  enabled: cropBars,
                  onChange: (enabled) => {
                    setSubmitError(null);
                    setCropBars(enabled);
                  },
                  full: { width: metadata.width, height: metadata.height },
                } : null}
              />
            )}
            {local ? <>
            <LocalRender key={selection} file={file} onResult={(url, aiDetail) => { setLocalResult(url); setAiDetailResult(aiDetail === true); }}
              allowAiDetail={process.env.NEXT_PUBLIC_BROWSER_AI_DETAIL === "1" &&
                ((width === 1280 && height === 720) || (width === 1920 && height === 1080)) &&
                (outputSize.width === 2560 || outputSize.width === 3840)}
              height={localTarget} style={local ? settings.style ?? "standard" : "standard"} trim={trim} crop={crop} onPhase={setLocalPhase} onUseCloud={cloudEnabled ? useCloud : undefined} disabled={!metadata || inspection?.status!=="ready" || inspection.issues.some(i=>i.severity==="error")}
              issue={metadata && (trim ? trim.end - trim.start : metadata.duration) > localMax + 0.00001
                ? `Choose up to ${localMax} seconds of the clip with the trim handles${localHolder ? "." : " for a free browser GPU render."}`
                : !probe ? "Checking device support…" : probe.error ?? (metadata?.local && metadata.local.path !== "local"
                ? `${metadata.local.reasons.join(" ")}${metadata.local.path === "cloud" ? cloudEnabled ? " Render it in the cloud." : " Cloud rendering isn't available yet, so this clip can't render here." : ""}`
                : null)} />
            {localLong && holderPolicy?.enabled && (
              <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
                <span>
                  {localHolder
                    ? `Wallet verified: renders on your GPU can cover up to ${LOCAL_PRICING_MAX_SECONDS} seconds.`
                    : `Render up to ${LOCAL_PRICING_MAX_SECONDS} seconds with ${Number(tierMinimum(holderPolicy, "local") ?? 0).toLocaleString("en-US")} FORGE${holderPolicy.price ? ` (≈ €${(holderPolicy.valueEur?.local ?? LOCAL_HOLDER_VALUE_EUR).toFixed(2)})` : ""} in your wallet. Your tokens stay in your wallet.`}
                </span>
                {!localHolder && (
                  <Button ref={connectButton} type="button" size="sm" variant="outline" aria-haspopup="dialog" disabled={busy || holderVerification === undefined}
                    onClick={() => { setWalletError(""); setLocalPickerOpen(true); }}>
                    Connect wallet
                  </Button>
                )}
                <WalletPicker
                  open={localPickerOpen}
                  onOpenChange={setLocalPickerOpen}
                  onSelect={async (wallet) => {
                    if (!wallet.provider) return;
                    setPendingWallet(wallet.id);
                    setWalletError("");
                    try {
                      setHolderVerification(await verifyHolder(holderPolicy, wallet.provider));
                      setLocalPickerOpen(false);
                    } catch (cause) {
                      setWalletError(cause instanceof Error ? cause.message : "Wallet verification failed. Try again.");
                    } finally {
                      setPendingWallet(null);
                    }
                  }}
                  network={networkName(holderPolicy.chainId)}
                  chainId={holderPolicy.chainId}
                  pendingWallet={pendingWallet}
                  error={walletError}
                  returnFocus={() => connectButton.current?.focus({ preventScroll: true })}
                />
              </div>
            )}
            </> : <>
            {needsHolder && (
              <p role="status" className="my-3 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
                {holderPolicy?.enabled && holderVerification
                  ? "Wallet verified for longer cloud exports."
                  : holderPolicy?.enabled
                  ? `This clip requires a wallet holding at least ${Number(tierMinimum(holderPolicy, "cloud") ?? 0).toLocaleString("en-US")} FORGE.`
                  : `Holder access is unavailable. Trim this clip to ${FREE_CLIP_SECONDS} seconds for a free export.`}{" "}
                <Link href="/pricing" className="underline underline-offset-4">Pricing</Link>
              </p>
            )}
            <Button
              ref={runButton}
              type="button"
              size="lg"
              className={cn("w-full", gameplay && "gameplay-render mt-5")}
              aria-haspopup={needsHolder && !holderVerification ? "dialog" : undefined}
              onClick={() => void start()}
              disabled={runDisabled}
              data-testid="run-button"
            >
              {submitting ? (gameplay ? <FrameLoader /> : <Loader2 className="animate-spin" />) : <Sparkles />}
              {verifying ? "Checking wallet access…" : needsHolder && holderPolicy?.enabled && !holderVerification && !busy ? "Connect wallet & export" : IS_DEMO_MODE
                ? phase === "COMPLETE" || job?.status === "failed"
                  ? "Run demo again"
                  : "Run demo"
                : phase === "UPLOADING"
                  ? "Uploading…"
                  : phase === "COMPLETE" || job?.status === "failed"
                    ? "Process again"
                    : gameplay ? "Enhance gameplay" : "Process video"}
            </Button>
            {holderPolicy?.enabled && needsHolder && (
              <WalletPicker
                open={walletPickerOpen}
                onOpenChange={setWalletPickerOpen}
                onSelect={start}
                network={networkName(holderPolicy.chainId)}
                chainId={holderPolicy.chainId}
                pendingWallet={pendingWallet}
                error={walletError}
                returnFocus={() => runButton.current?.focus({ preventScroll: true })}
              />
            )}

            {uploadProgress !== null && (
              <div className="mt-4" data-testid="upload-progress">
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="text-muted-foreground">Uploading to FORGE</span>
                  <span className="font-mono text-foreground tabular-nums">{Math.round(uploadProgress * 100)}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(uploadProgress * 100)}
                  className="h-1.5 overflow-hidden rounded-full bg-secondary"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-primary to-cyan transition-[width] duration-150 ease-linear"
                    style={{ width: `${uploadProgress * 100}%` }}
                  />
                </div>
                <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={cancelUpload}>
                  Cancel upload
                </Button>
              </div>
            )}
            {gameplay ? (inputIssue || gameplayWorkerIssue) && (
              <p role="status" className="mt-3 text-xs leading-relaxed text-muted-foreground" data-testid="gameplay-blocked">
                {inputIssue ?? gameplayWorkerIssue}
              </p>
            ) : <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {phase === "IDLE" && "Load a video to enable this."}
              {phase === "FILE_SELECTED" && "Checking your video…"}
              {phase === "ERROR" && !job && "Resolve the issue with this file, or choose another."}
              {phase === "ERROR" && job && "The last run failed. You can run it again."}
              {phase === "READY" &&
                (IS_DEMO_MODE
                  ? "Starts a simulated run of the processing pipeline."
                  : "Uploads your video to FORGE and queues it for processing.")}
              {phase === "UPLOADING" && "Your video is being uploaded. Processing starts as soon as it arrives."}
              {phase === "PROCESSING" && "A run is in progress. Cancel it to change settings."}
              {phase === "COMPLETE" && "Adjust settings and run again whenever you like."}
            </p>}
            {job?.status === "canceled" && phase === "READY" && (
              <p role="status" className="mt-3 rounded-lg bg-secondary px-3 py-2 text-xs text-foreground">
                The last run was canceled.
              </p>
            )}
            {submitError && (
              <div
                ref={submitErrorRef}
                role="alert"
                data-testid="submit-error"
                className="mt-3 flex items-start gap-2.5 rounded-lg border border-red-400/30 bg-red-950/40 px-3 py-2.5 text-sm text-red-200"
              >
                <ServerCrash aria-hidden className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-red-100">The render couldn&apos;t start</p>
                  <p className="mt-0.5 text-xs leading-relaxed">{submitError.message}</p>
                </div>
              </div>
            )}

            {IS_DEMO_MODE && !gameplay && (
              <div className="mt-5 border-t border-border pt-4">
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Demo options</p>
                <div className="mt-3 flex items-center justify-between gap-4">
                  <label htmlFor={failureSwitchId} className="text-sm text-foreground">
                    Simulate a failure
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Makes the next run stop mid-way so you can see the error state.
                    </span>
                  </label>
                  <Switch
                    id={failureSwitchId}
                    checked={simulateFailure}
                    onCheckedChange={setSimulateFailure}
                    disabled={busy}
                  />
                </div>
              </div>
            )}
            </>}
          </section>
        </aside>

        {local && localResult && inspection?.status === "ready" && <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <VideoComparison original={{src:inspection.url,label:"Original"}} enhanced={{src:localResult,label:aiDetailResult ? "AI detail" : "GPU export"}}
            download={{href:localResult,fileName:(file?.name.replace(/\.[^.]+$/,"") || "gameplay")+`-${exportRate.fileSuffix}${aiDetailResult ? "-ai-detail" : ""}${settings.style === "cinematic" ? "-cinematic" : ""}.mp4`}} />
        </div>}
        {!local && job && job.status !== "canceled" && (
          <div ref={activityRef} className="min-w-0 scroll-mt-24 scroll-mb-6 lg:col-start-1 lg:row-start-2">
            {phase === "PROCESSING" && <ProcessingPanel job={job} onCancel={cancel} canceling={canceling} animatedFrames={gameplay} />}
            {phase === "COMPLETE" && <ResultPanel job={job} onRunAgain={start} running={busy} />}
            {job.status === "failed" && <FailurePanel job={job} onRetry={start} retrying={busy} />}
          </div>
        )}
      </div>
      {gameplay && (
        <>
          <GameplayShowcase scene="brightwater" />
          <GameplayCaptureGuide />
        </>
      )}
    </div>
    </div>
  );
}

function DestinationOption({
  label,
  icon,
  badge,
  description,
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  icon: React.ReactNode;
  badge: string;
  description: string | null;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const descriptionId = useId();
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      aria-describedby={descriptionId}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex min-w-0 items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition [&_svg]:size-4",
        selected ? "border-primary/65 bg-primary/8" : "border-border bg-background enabled:hover:border-muted-foreground",
        disabled && !selected && "cursor-not-allowed opacity-60",
      )}
    >
      <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", selected ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <span className="text-sm font-semibold">{label}</span>
          <span className={cn("font-mono text-[0.68rem] uppercase", selected ? "text-primary" : "text-muted-foreground")}>{badge}</span>
        </span>
        <span id={descriptionId} className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{description}</span>
      </span>
    </button>
  );
}
