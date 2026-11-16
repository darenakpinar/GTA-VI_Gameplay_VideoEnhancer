import type { JobStage } from "@/types/enhancement";

export interface StageInfo {
  id: JobStage;
  label: string;
  /** What the real pipeline is planned to do in this stage. */
  description: string;
}

/** Ordered pipeline stages, as the backend is expected to report them. */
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

export function stageIndex(stage: JobStage | null): number {
  return stage ? JOB_STAGES.findIndex((s) => s.id === stage) : -1;
}
