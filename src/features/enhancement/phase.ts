import type { Inspection } from "@/features/upload/use-video-file";
import { hasErrors } from "@/features/upload/validation";
import type { EnhancementJob } from "@/types/enhancement";
import { isActive } from "@/types/enhancement";

/**
 * The Studio's workflow states. PROCESSING and COMPLETE are presented as
 * DEMO_PROCESSING / DEMO_COMPLETE whenever the job is simulated.
 */
export type StudioPhase = "IDLE" | "FILE_SELECTED" | "READY" | "UPLOADING" | "PROCESSING" | "COMPLETE" | "ERROR";

export function deriveStudioPhase(
  inspection: Inspection | null,
  job: EnhancementJob | null,
  /** True while the source file is being sent to the backend. */
  uploading = false,
): StudioPhase {
  if (!inspection) return "IDLE";
  if (uploading) return "UPLOADING";
  if (job) {
    if (isActive(job)) return "PROCESSING";
    if (job.status === "completed") return "COMPLETE";
    if (job.status === "failed") return "ERROR";
    // A canceled job returns the Studio to READY (or whatever the file allows).
  }
  if (inspection.status === "inspecting") return "FILE_SELECTED";
  if (inspection.status === "rejected") return "ERROR";
  return hasErrors(inspection.issues) ? "ERROR" : "READY";
}

/** State name as shown in the UI, e.g. "DEMO_PROCESSING". */
export function phaseLabel(phase: StudioPhase, simulated: boolean): string {
  if (simulated && (phase === "PROCESSING" || phase === "COMPLETE")) return `DEMO_${phase}`;
  return phase;
}
