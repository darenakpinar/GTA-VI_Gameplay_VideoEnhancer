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

/** Each poster is frame zero of its corresponding silent comparison loop. */
function drivingScene(name: string, title: string) {
  const base = `/gameplay/${name}`;
  return {
    title,
    original: {
      src: `${base}-source.mp4`,
      poster: `${base}-source.webp`,
      label: "Degraded copy",
    },
    reference: {
      src: `${base}-reference.mp4`,
      poster: `${base}-reference.webp`,
      label: "Clean reference",
    },
    badge: "Illustrative scene",
  };
}

export const BOULEVARD_PAIR = drivingScene("boulevard", "Compare the coastal driving scene");
export const BRIGHTWATER_PAIR = drivingScene("brightwater", "Compare the Brightwater Causeway scene");
