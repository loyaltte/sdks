// Copies what the site serves but does not own: the OpenAPI spec (the one the SDKs are built from) and the Scalar
// bundle that renders it. Both are generated into public/ (git-ignored), so there is a single copy of each.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";

import { PACKAGES, PORTAL } from "./versions.mjs";

const pub = join(PORTAL, "public");
mkdirSync(join(pub, "openapi"), { recursive: true });
mkdirSync(join(pub, "_scalar"), { recursive: true });

const spec = join(PACKAGES, "sdk-spec");
copyFileSync(join(spec, "openapi.json"), join(pub, "openapi", "openapi.json"));
copyFileSync(join(spec, "openapi.yaml"), join(pub, "openapi", "openapi.yaml"));
// the JSON and YAML must describe the same API (both are generated together; this catches a hand edit of one)
const same = JSON.stringify(YAML.parse(readFileSync(join(spec, "openapi.yaml"), "utf8"))) === JSON.stringify(JSON.parse(readFileSync(join(spec, "openapi.json"), "utf8")));
if (!same) throw new Error("packages/sdk-spec/openapi.yaml and openapi.json differ: run `pnpm -C packages/sdk-spec spec:write`");

const scalar = join(PORTAL, "node_modules", "@scalar", "api-reference", "dist", "browser");
if (!existsSync(join(scalar, "standalone.js"))) throw new Error("@scalar/api-reference is not installed: run pnpm install");
copyFileSync(join(scalar, "standalone.js"), join(pub, "_scalar", "standalone.js"));
// the brand font (Bai Jamjuree), self-hosted: the generated references load it from /fonts/bai.css, no Google Fonts call
mkdirSync(join(pub, "fonts"), { recursive: true });
for (const w of [400, 500, 600, 700])
  copyFileSync(join(PORTAL, "node_modules", "@fontsource", "bai-jamjuree", "files", `bai-jamjuree-latin-${w}-normal.woff2`), join(pub, "fonts", `bai-jamjuree-${w}.woff2`));
console.log("prepared: openapi.json, openapi.yaml, scalar standalone.js");
