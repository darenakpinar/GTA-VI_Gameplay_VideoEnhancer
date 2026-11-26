import type { EnhancementJob, JobStage } from "@/types/enhancement";

export interface StageInfo {
  id: JobStage;
  label: string;
  /** What the real pipeline is planned to do in this stage. */
  description: string;
}

/**
 * The demo walkthrough's stages: the planned AI pipeline, shown on a timer.
 * Real jobs do not use this list. They carry their own `pipeline`, reported
 * by the engine that runs them (see `stagesFor`).
 */
export const JOB_STAGES: readonly StageInfo[] = [
  {
    id: "validating",
    label: "Validating footage",
    description: "Container, codec, duration and resolution checks.",
  },
  {
    id: "preparing",
    label: "Preparing frames",
    description: "Decoding the clip into frames for the model.",
  },
  {
    id: "enhancing",
    label: "AI enhancement",
    description: "Restoration model inference on GPU workers.",
  },
  {
    id: "encoding",
    label: "Encoding",
    description: "Re-encoding enhanced frames with the original audio.",
  },
  {
    id: "finalizing",
    label: "Finalizing",
    description: "Storing the output and preparing the download.",
  },
];

/** The stages a job actually goes through: its engine's pipeline, or the demo walkthrough. */
export function stagesFor(job: Pick<EnhancementJob, "pipeline">): readonly StageInfo[] {
  return job.pipeline ?? JOB_STAGES;
}

export function stageIndex(stage: JobStage | null, stages: readonly StageInfo[] = JOB_STAGES): number {
  return stage ? stages.findIndex((s) => s.id === stage) : -1;
}
