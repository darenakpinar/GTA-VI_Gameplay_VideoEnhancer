"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Cpu, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { LOCAL_STAGES } from "@/features/enhancement/local-render";
import {
  isLocalRenderFinished,
  listLocalRenderRecords,
  LOCAL_RENDER_HISTORY_EVENT,
  LOCAL_RENDER_SCOPE,
  removeLocalRenderRecord,
  type LocalRenderRecord,
} from "@/features/jobs/local-render-history";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type HistoryEntry = LocalRenderRecord & { running: boolean };

export function LocalRenderHistory() {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [removeError, setRemoveError] = useState(false);

  useEffect(() => {
    let pending = 0;
    async function refresh() {
      const revision = ++pending;
      const records = listLocalRenderRecords();
      const locks = records.some((record) => !record.interrupted && !isLocalRenderFinished(record.stage))
        ? await navigator.locks?.query().catch(() => undefined)
        : undefined;
      if (revision !== pending) return;
      const held = new Set(locks?.held?.map((lock) => lock.name));
      setHistory(records.map((record) => ({
        ...record,
        running: !record.interrupted && !isLocalRenderFinished(record.stage) &&
          held.has(`${LOCAL_RENDER_SCOPE}-${record.id}`),
      })));
    }
    const update = () => { void refresh(); };
    update();
    const timer = window.setInterval(update, 2500);
    window.addEventListener("storage", update);
    window.addEventListener(LOCAL_RENDER_HISTORY_EVENT, update);
    return () => {
      pending += 1;
      window.clearInterval(timer);
      window.removeEventListener("storage", update);
      window.removeEventListener(LOCAL_RENDER_HISTORY_EVENT, update);
    };
  }, []);

  if (!history.length) return null;

  return (
    <section aria-labelledby="local-render-history" className="mb-8">
      <h2 id="local-render-history" className="flex items-center gap-2 text-lg font-semibold">
        <Cpu aria-hidden className="size-5 text-primary" />
        My GPU history
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Recent My GPU runs saved in this browser.</p>
      <ul className="mt-4 grid gap-3" aria-label="My GPU runs">
        {history.map((record) => {
          const completed = record.stage === "Complete";
          const paused = !record.running && !isLocalRenderFinished(record.stage);
          const stage = record.lastStage ?? record.stage;
          const step = LOCAL_STAGES.findIndex((item) => item === (stage === "AI model download" ? "Model download" : stage));
          const label = record.running ? "In progress" : paused ? "Interrupted" : completed ? "Completed" : record.stage;
          return (
            <li key={record.id} data-agent-ledge className="surface p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold" title={record.fileName}>{record.fileName}</h3>
                  <time className="text-xs text-muted-foreground" dateTime={new Date(record.startedAt).toISOString()}>
                    {formatDateTime(new Date(record.startedAt).toISOString())}
                  </time>
                </div>
                <StatusPill tone={completed ? "green" : record.running ? "cyan" : paused ? "amber" : record.stage === "Failed" ? "red" : "neutral"}>
                  {label}
                </StatusPill>
              </div>
              <ol aria-label="Render stages" className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                {LOCAL_STAGES.map((name, index) => {
                  const state = completed || index < step ? "complete" : index === step ? record.running ? "current" : "last reached" : "pending";
                  return (
                    <li key={name} aria-current={state === "current" ? "step" : undefined}
                      className={cn("rounded-lg border px-2 py-2", state === "pending" ? "border-border text-muted-foreground" : "border-primary/30 bg-primary/10")}>
                      {name}<span className="sr-only">{` (${state})`}</span>
                    </li>
                  );
                })}
              </ol>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <p>
                  {completed ? "Download the export from the Studio tab where it finished." :
                    paused ? `Stopped at ${stage.toLowerCase()}. Start the render again in Studio.` :
                      record.error ?? (record.running ? stage : `Last stage reached: ${stage}.`)}
                  {(stage === "Rendering" || stage === "Finalizing") && record.total
                    ? ` ${record.completed ?? 0} of ${record.total} frames rendered.` : ""}
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  {paused && <Button asChild size="sm" variant="outline"><Link href="/studio#gameplay-workspace">Open Studio <ArrowRight /></Link></Button>}
                  {!record.running && <Button type="button" size="sm" variant="ghost"
                    aria-label={`Remove ${record.fileName} from My GPU history`}
                    onClick={() => {
                      try {
                        removeLocalRenderRecord(record.id);
                        setRemoveError(false);
                      } catch {
                        setRemoveError(true);
                      }
                    }}><Trash2 />Remove</Button>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {removeError && <p role="alert" className="mt-2 text-sm text-red-200">Browser storage couldn’t remove that run.</p>}
    </section>
  );
}
