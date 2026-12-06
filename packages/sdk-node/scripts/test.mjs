// `node --test` with the test files named out (a directory or glob argument means different things on Node 18,
// 20 and 22). Runs against dist/, so build first (npm test does).
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = readdirSync(join(root, "test"))
  .filter((f) => /\.test\.(mjs|cjs|js)$/.test(f))
  .sort()
  .map((f) => join("test", f));
const run = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", ...process.argv.slice(2), ...files],
  {
    cwd: root,
    stdio: "inherit",
  },
);
process.exit(run.status ?? 1);
