import { defineConfig } from "vitest/config";

// Separate from `pnpm test`: this calls real models. The report is the output, so print it as is.
export default defineConfig({
  test: { include: ["eval/*.eval.ts"], reporters: ["default"], disableConsoleIntercept: true, testTimeout: 1_800_000 },
});
