// The generators (Dokka, DocC, TypeDoc) each make a whole site with its own look. This gives every one the portal's
// bar (way back to the guides and across to the other references), its colours and dark mode, no third-party scripts,
// and marks the content for the portal's search. It changes HTML around the generated pages, never their content.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CSS, EARLY, bar } from "./lib/bar.mjs";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".html")) out.push(p);
  }
  return out;
}

const EXTRA = {
  // Dokka: its tokens are CSS variables; the portal's go on top. Fixed header bars stay as Dokka draws them.
  android: `html{--hover-link-color:#1746bf!important;--active-section-color:#1f5eff!important;--sidemenu-section-active-color:#1f5eff!important;--default-font-family:"Bai Jamjuree",Inter,system-ui,sans-serif;--default-monospace-font-family:"JetBrains Mono",SFMono-Regular,Menlo,monospace}
html{--color-dark:#1b2434!important}
html.theme-dark body,html.theme-dark .table-row,html.theme-dark .copy-popup-wrapper{background-color:#111113!important}
html.theme-dark{--background-color:#111113!important;--color-dark:#26262b!important;--default-font-color:#f1f1f3!important;--border-color:#26262b!important;--active-section-color:#86abf6!important;--hover-link-color:#86abf6!important;--sidemenu-section-active-color:#86abf6!important;--footer-background:#151518!important}
.navigation-wrapper{--top-navigation-height:73px}`,
  ios: ``,
  web: ``,
  "react-native": ``,
  // dartdoc: it keeps its own two-column layout; only the portal bar is added above it.
  flutter: ``,
};

export function postprocess(refDir, id) {
  let n = 0;
  for (const file of walk(refDir)) {
    let html = readFileSync(file, "utf8");
    if (id === "ios" && file === join(refDir, "index.html")) {
      // DocC's own root page is not a landing page: send people to the module
      writeFileSync(file, '<!doctype html><meta charset="utf-8"><title>Loyaltte SDK for iOS</title><meta http-equiv="refresh" content="0; url=/reference/ios/documentation/loyalttesdk/"><link rel="canonical" href="/reference/ios/documentation/loyalttesdk/"><a href="/reference/ios/documentation/loyalttesdk/">Loyaltte SDK for iOS</a>');
      continue;
    }
    if (html.includes("lp-bar")) continue;
    // no third-party scripts at run time (Dokka loads the Kotlin playground from unpkg)
    html = html.replace(/<script[^>]*src="https:\/\/unpkg\.com\/[^"]*"[^>]*><\/script>/g, "");
    html = html.replace(/<head>/, `<head>${EARLY}<link rel="stylesheet" href="/fonts/bai.css"><style id="lp-bar-css">${CSS}${EXTRA[id] ?? ""}</style>`);
    html = html.replace(/(<body[^>]*>)/, `$1${bar(id)}`);
    // the portal's search indexes the readable content (DocC is rendered by script: it has its own search)
    if (id === "android") html = html.replace(/<div id="content"/, '<div data-pagefind-body id="content"');
    if (id === "flutter") html = html.replace(/<main(\s|>)/, "<main data-pagefind-body$1");
    if (id === "web" || id === "react-native") html = html.replace(/<div class="col-content"/, '<div data-pagefind-body class="col-content"');
    writeFileSync(file, html);
    n += 1;
  }
  return n;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, id] = process.argv.slice(2);
  console.log(`${postprocess(dir, id)} pages`);
}
