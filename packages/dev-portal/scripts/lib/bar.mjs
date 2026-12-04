// The portal bar shown above the generated references (Dokka, DocC, TypeDoc) and the REST API page: one definition.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PORTAL } from "../versions.mjs";

export const glyph = readFileSync(join(PORTAL, "src", "assets", "logo-mark.svg"), "utf8").replace(/<svg /, '<svg class="lp-glyph" ');

export const REFS = [
  ["android", "Android", "/reference/android/"],
  ["ios", "iOS", "/reference/ios/documentation/loyalttesdk/"],
  ["web", "Website", "/reference/web/"],
  ["react-native", "React Native", "/reference/react-native/"],
  ["flutter", "Flutter", "/reference/flutter/"],
];

export const CSS = `
.lp-bar{position:relative;z-index:2147483000;box-sizing:border-box;display:flex;align-items:center;gap:1.1rem;min-height:46px;padding:0 1rem;
 background:#fff;border-bottom:1px solid #e4e7ec;color:#2a3446;font:600 13px/1 "Bai Jamjuree",system-ui,-apple-system,"Segoe UI",sans-serif}
.lp-bar *{box-sizing:border-box}
.lp-bar a{color:inherit;text-decoration:none}
.lp-brand{display:inline-flex;align-items:center;gap:.5rem;font-weight:700;font-size:14px;letter-spacing:-.01em}
.lp-glyph{height:24px;width:auto}
.lp-brand b{font-weight:700;color:inherit}.lp-div{width:1px;height:18px;background:#cdd3dc}.lp-brand span{color:#5d6879;font-weight:600}
.lp-bar nav{display:flex;gap:.15rem;margin-left:.4rem}
.lp-bar nav a{padding:.45rem .65rem;border-radius:8px;color:#3d485b}
.lp-bar nav a:hover{background:#f3f5f8}
.lp-bar nav a[aria-current=true]{background:#edf3ff;color:#1746bf}
.lp-spacer{flex:1}
.lp-theme{all:unset;cursor:pointer;display:grid;place-items:center;width:30px;height:30px;border-radius:8px;border:1px solid #e4e7ec;color:#3d485b}
.lp-theme:hover{background:#f3f5f8}
.lp-theme svg{width:16px;height:16px}
.lp-dark .lp-bar{background:#111113;border-color:#26262b;color:#f1f1f3}
.lp-dark .lp-brand span{color:#9fa1a8}.lp-dark .lp-div{background:#3a3a41}
.lp-dark .lp-bar nav a{color:#c0c1c7}
.lp-dark .lp-bar nav a:hover{background:#1a1a1e}
.lp-dark .lp-bar nav a[aria-current=true]{background:#172036;color:#86abf6}
.lp-dark .lp-theme{border-color:#26262b;color:#c0c1c7}
.lp-dark .lp-theme:hover{background:#1a1a1e}
@media(max-width:760px){.lp-bar{gap:.5rem;padding:0 .6rem;overflow-x:auto;white-space:nowrap}.lp-brand span{display:none}.lp-bar nav{margin-left:0}.lp-bar nav a{padding:.45rem .5rem}}
`;

// Runs before the generator's own script: carries the portal's light/dark choice over (same origin, same storage).
export const EARLY = `<script>(function(){try{var t=localStorage.getItem("starlight-theme");var d=t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches);
if(t==="dark"||t==="light"){localStorage.setItem("dokka-dark-mode",d?"true":"false");localStorage.setItem("tsd-theme",t);localStorage.setItem("developer.setting.preferredColorScheme",t);}
document.documentElement.classList.toggle("lp-dark",d);}catch(e){}})();</script>`;

export const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>';

export function bar(current) {
  const links = REFS.map(([id, name, href]) => `<a href="${href}"${id === current ? ' aria-current="true"' : ""}>${name}</a>`).join("");
  return `<header class="lp-bar"><a class="lp-brand" href="/">${glyph}<b>Loyaltte</b><i class="lp-div" aria-hidden="true"></i><span>Developers</span></a>
<nav aria-label="SDK references">${links}<a href="/api/"${current === "api" ? ' aria-current="true"' : ""}>REST API</a></nav><span class="lp-spacer"></span>
<nav aria-label="Portal"><a href="/start/quick-start/">Quick start</a><a href="/guides/sign-customers-in/">Guides</a></nav>
<button class="lp-theme" type="button" aria-label="Switch light and dark" onclick="(function(){var d=!document.documentElement.classList.contains('lp-dark');localStorage.setItem('starlight-theme',d?'dark':'light');localStorage.setItem('dokka-dark-mode',d?'true':'false');localStorage.setItem('tsd-theme',d?'dark':'light');localStorage.setItem('developer.setting.preferredColorScheme',d?'dark':'light');location.reload();})()">${MOON}</button></header>`;
}

