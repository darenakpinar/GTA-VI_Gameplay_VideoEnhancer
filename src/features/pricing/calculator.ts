import { FREE_CLIP_SECONDS } from "@/lib/config/limits";

export interface ExportExample {
  source: string;
  output: string;
  outputFps: number;
  tokensPerSecond: number;
  processingFps: number;
}

interface CalculatorOption {
  name: string;
  status: string;
  examples: ExportExample[];
}

// Scenario inputs only. Production billing and GPU qualification do not read these values.
export const CALCULATOR_OPTIONS: CalculatorOption[] = [
  {
    name: "Increase FPS only",
    status: "Implemented. Each resolution needs a qualified GPU worker.",
    examples: [
      { source: "1080p30", output: "1080p60", outputFps: 60, tokensPerSecond: 1, processingFps: 30 },
      { source: "4K30", output: "4K60", outputFps: 60, tokensPerSecond: 3, processingFps: 12 },
    ],
  },
  {
    name: "Increase FPS and upscale to 1440p",
    status: "Implemented with 2× bicubic GPU scaling. Export depends on worker qualification.",
    examples: [{ source: "720p30", output: "1440p60", outputFps: 60, tokensPerSecond: 1.5, processingFps: 24 }],
  },
  {
    name: "Increase FPS and upscale to 4K",
    status: "Requires a GPU worker qualified for the combined interpolation and 4K export profile.",
    examples: [{ source: "1080p30", output: "4K60", outputFps: 60, tokensPerSecond: 4, processingFps: 10 }],
  },
  {
    name: "Upscale to 4K at source FPS",
    status: "The 20 FPS upscale can be tested separately with FFmpeg.",
    examples: [{ source: "1080p20", output: "4K20", outputFps: 20, tokensPerSecond: 1.25, processingFps: 20 }],
  },
  {
    name: "AI upscaling or 120 FPS output",
    status: "Experimental. Super-resolution and 120 FPS each require a separate profile and qualification.",
    examples: [
      { source: "1080p30", output: "4K30", outputFps: 30, tokensPerSecond: 5, processingFps: 8 },
      { source: "1080p30", output: "1080p120", outputFps: 120, tokensPerSecond: 3, processingFps: 24 },
    ],
  },
];

export function estimateClip(seconds: number, outputFps: number, processingFps: number, tokensPerSecond: number) {
  if (![seconds, outputFps, processingFps, tokensPerSecond].every(Number.isFinite)
      || seconds <= 0 || outputFps <= 0 || processingFps <= 0 || tokensPerSecond < 0) return null;

  const processingSeconds = Math.ceil(seconds * outputFps / processingFps);
  const tokens = seconds <= FREE_CLIP_SECONDS ? 0 : seconds * tokensPerSecond;
  if (!Number.isSafeInteger(processingSeconds) || tokens > Number.MAX_SAFE_INTEGER) return null;
  return { processingSeconds, tokens };
}
