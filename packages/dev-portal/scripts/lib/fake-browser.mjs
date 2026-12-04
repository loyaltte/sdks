// A just-enough browser for running loyaltte.js (and the samples that use it) in node, against the mock server.
// It is not a DOM: it provides what loyaltte.js touches (window, document.currentScript, localStorage, fetch, timers).
import { webcrypto } from "node:crypto";
import vm from "node:vm";

export function makeBrowser({ scriptAttrs, scriptSrc = "https://app.loyaltte.com/loyaltte.js", fetchImpl, href = "https://shop.example/products/k-1029" }) {
  const store = new Map();
  const listeners = { window: {}, document: {} };
  const listen = (bucket) => (type, fn) => ((listeners[bucket][type] ??= []).push(fn));
  const script = {
    src: scriptSrc,
    getAttribute: (name) => (name in scriptAttrs ? scriptAttrs[name] : null),
  };
  const document = {
    title: "Teak sofa",
    referrer: "",
    visibilityState: "visible",
    currentScript: script,
    head: { appendChild() {} },
    documentElement: { appendChild() {} },
    querySelector: () => null,
    createElement: () => ({ setAttribute() {} }),
    addEventListener: listen("document"),
  };
  const timers = new Set();
  const context = {
    document,
    navigator: { doNotTrack: null },
    location: { href },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    history: { pushState() {}, replaceState() {} },
    crypto: webcrypto,
    fetch: fetchImpl,
    URL,
    URLSearchParams,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    console,
    setTimeout: (...a) => { const t = setTimeout(...a); timers.add(t); return t; },
    clearTimeout,
    setInterval: (...a) => { const t = setInterval(...a); timers.add(t); return t; },
    clearInterval,
    addEventListener: listen("window"),
    dispatchEvent: () => true,
  };
  context.window = context;
  vm.createContext(context);
  return {
    context,
    run: (code, filename = "sample.js") => vm.runInContext(code, context, { filename }),
    stop: () => timers.forEach((t) => { clearTimeout(t); clearInterval(t); }),
  };
}
