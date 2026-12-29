// One file that runs on any Node 22.18+ with nothing installed: node dist/server.mjs. The Docker image is this and the site.
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  // pg uses its native driver only if it's there; it isn't.
  external: ["pg-native"],
  legalComments: "linked",
  // Some dependencies are CommonJS and call require for Node's own modules.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
});
