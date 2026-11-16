/**
 * The illustrative before/after pair shipped with the app.
 *
 * Both files are rendered by scripts/generate-demo-clips.swift from one
 * procedural scene. The "original" is a deliberately degraded copy of the
 * "reference" (downscaled, grain added, bitrate-starved). Neither is the
 * output of an AI model, and the UI must always say so.
 */
export const DEMO_PAIR = {
  original: {
    src: "/demo/sample-original.mp4",
    label: "Original · degraded copy",
  },
  reference: {
    src: "/demo/sample-reference.mp4",
    label: "Illustrative target",
  },
  aspectRatio: 16 / 9,
  badge: "Illustrative demo · not AI output",
  disclosure:
    "Both sides come from one procedurally generated clip. The left is a downscaled, noisy, heavily compressed copy; the right is the clean master it was made from. It illustrates the kind of gap ClipRescue is being built to close. It is not output from our models.",
} as const;
