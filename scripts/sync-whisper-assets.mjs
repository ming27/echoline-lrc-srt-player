import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "public", "whisper", "ort");
fs.mkdirSync(outDir, { recursive: true });

const transformersSrc = path.join(
  root,
  "node_modules",
  "@huggingface",
  "transformers",
  "dist",
  "transformers.web.min.js"
);
if (fs.existsSync(transformersSrc)) {
  fs.copyFileSync(transformersSrc, path.join(outDir, "transformers.web.min.js"));
}

const ortDist = path.join(root, "node_modules", "onnxruntime-web", "dist");
if (fs.existsSync(ortDist)) {
  for (const name of fs.readdirSync(ortDist)) {
    if (
      name.startsWith("ort-wasm-simd-threaded") &&
      (name.endsWith(".mjs") || name.endsWith(".wasm"))
    ) {
      fs.copyFileSync(path.join(ortDist, name), path.join(outDir, name));
    }
  }
}
