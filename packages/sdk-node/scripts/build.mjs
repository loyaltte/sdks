// Plain tsc, twice: ES modules to dist/esm and CommonJS to dist/cjs (each with its .d.ts). No bundler, no runtime
// dependencies. The package.json in dist/esm tells Node those files are ES modules.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");

rmSync(join(root, "dist"), { recursive: true, force: true });
for (const [config, type] of [
  ["tsconfig.esm.json", "module"],
  ["tsconfig.cjs.json", "commonjs"],
]) {
  const run = spawnSync(process.execPath, [tsc, "-p", join(root, config)], { stdio: "inherit" });
  if (run.status !== 0) process.exit(run.status ?? 1);
  const dir = join(root, "dist", config.includes("esm") ? "esm" : "cjs");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ type })}\n`);
}
