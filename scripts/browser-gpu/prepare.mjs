// Serve matching runtime glue and WASM from the Studio origin, including offline deployments.
import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = new URL("../../", import.meta.url);
const dest = new URL("public/browser-gpu/vendor/", root);
await mkdir(dest, { recursive: true });
for (const [pkg, names] of [
  [
    "onnxruntime-web/dist",
    [
      "ort.webgpu.min.mjs",
      "ort-wasm-simd-threaded.asyncify.mjs",
      "ort-wasm-simd-threaded.asyncify.wasm",
    ],
  ],
  ["mediabunny/dist/bundles", ["mediabunny.min.mjs"]],
  ["mediabunny", ["LICENSE"]],
]) {
  for (const name of names)
    await copyFile(
      new URL(`node_modules/${pkg}/${name}`, root),
      new URL(name, dest),
    );
}
const { rolldown } = await import("rolldown");
const bundle = await rolldown({
  input: fileURLToPath(new URL("avc.mjs", import.meta.url)),
  platform: "browser",
});
await bundle.write({
  file: fileURLToPath(new URL("avc.mjs", dest)),
  format: "esm",
  minify: true,
});
await bundle.close();
