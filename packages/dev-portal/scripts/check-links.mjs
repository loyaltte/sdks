#!/usr/bin/env node
// Checks every link and asset reference in the built site (dist/): the guides AND the generated references.
// Internal links must resolve to a file in dist/ (and, on guide pages, to an existing #anchor). External links are
// listed, not fetched (the build must not depend on the network). Exit 1 on any broken one.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
if (!existsSync(DIST)) {
  console.error("dist/ does not exist: run the build first");
  process.exit(1);
}
const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    // dartdoc's "*-sidebar.html" are fragments fetched into pages in other folders: their links are relative to the page
    // that includes them, so each page is checked through the real page, not the fragment.
    statSync(p).isDirectory() ? walk(p) : n.endsWith(".html") && !/\/reference\/flutter\/.*-sidebar\.html$/.test(p) && files.push(p);
  }
})(DIST);

const pageUrl = (f) => "/" + posix.relative(DIST, f).split("\\").join("/").replace(/index\.html$/, "");
const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file)) ids.set(file, new Set([...readFileSync(file, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
  return ids.get(file);
};
const resolve = (url) => {
  let p = decodeURIComponent(url);
  if (p.endsWith("/")) p += "index.html";
  const candidates = [p, p + "/index.html", p + ".html"];
  return candidates.map((c) => join(DIST, c)).find((c) => existsSync(c) && statSync(c).isFile());
};

const broken = [];
const external = new Set();
let checked = 0;
for (const file of files) {
  const html = readFileSync(file, "utf8");
  const base = pageUrl(file);
  const isGuide = !base.startsWith("/reference/") && !base.startsWith("/api/");
  // no <script> bodies: they hold code, not links
  const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (m) => m.replace(/>[\s\S]*<\/script>/, "></script>")).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
  for (const m of body.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const raw = m[1].trim().replace(/&#47;/g, "/").replace(/&amp;/g, "&");
    if (!raw || /^(mailto:|tel:|data:|javascript:|blob:)/.test(raw)) continue;
    if (/^(https?:)?\/\//.test(raw)) {
      external.add(raw.split("#")[0]);
      continue;
    }
    const [path, hash] = raw.split("#");
    const [clean] = path.split("?");
    const target = clean === "" ? base : clean.startsWith("/") ? clean : posix.join(base.endsWith("/") ? base : posix.dirname(base) + "/", clean);
    checked += 1;
    const found = resolve(target === "" ? "/" : target);
    if (!found) {
      broken.push(`${base}  ->  ${raw}  (no such file)`);
      continue;
    }
    if (hash && isGuide && found.endsWith(".html") && !pageUrl(found).startsWith("/reference/") && !idsOf(found).has(decodeURIComponent(hash)))
      broken.push(`${base}  ->  ${raw}  (no such anchor)`);
  }
}
console.log(`${files.length} pages, ${checked} internal links checked, ${external.size} external addresses (not fetched)`);
if (broken.length) {
  console.error(`\n${broken.length} broken link(s):\n${[...new Set(broken)].slice(0, 80).join("\n")}`);
  process.exit(1);
}
console.log("no broken links");
