import { defineUnitConfig } from "obsidian-plugin-dev-kit/vitest";

export default defineUnitConfig({
  rootDir: import.meta.dirname,
  // The unit tests, and the tests of the Pages site's build scripts (plain Node, outside the coverage gate).
  include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
  // The gate counts the pure core. The review modal and main.ts run in real Obsidian under e2e/.
  coverage: { include: ["src/core/**/*.ts"] },
});
