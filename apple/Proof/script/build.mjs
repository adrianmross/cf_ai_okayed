// Puts the checks into one script for JavaScriptCore: Sources/Proof/Resources/check.js. Kept in the repository, so the
// app builds without Node; check.test.ts fails when it's older than what it's made from.
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const OUT = fileURLToPath(new URL("../Sources/Proof/Resources/check.js", import.meta.url));

export async function bundled() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("./check.ts", import.meta.url))],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "safari18",
    minify: true,
    legalComments: "none",
    logLevel: "error",
  });
  return outputFiles[0].text;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = await bundled();
  writeFileSync(OUT, text);
  console.log(`${OUT}: ${Math.round(text.length / 1024)} KB`);
}
