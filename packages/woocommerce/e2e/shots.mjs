// Browser steps for the end-to-end walk and the screenshots.
//   node shots.mjs configure          save the key through the real settings page, run Test connection, pick a store
//   node shots.mjs retry <orderId>    press "Retry now" on an order
//   node shots.mjs shots <orderId>    screenshots (settings, test result, order box, My Account > Points)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire("/Users/apurvtyagi/workspace/loyaltte/apps/web/package.json");
const { chromium } = require("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const shotsDir = path.resolve(here, "../../../.shots");
mkdirSync(shotsDir, { recursive: true });
const BASE = "http://localhost:8890";
const KEY = "lyt_test_stub_0123456789abcdef";
const STORE = "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f";
const [mode, arg] = process.argv.slice(2);

const browser = await chromium.launch();

async function login(ctx, user, pass, url = "/wp-login.php") {
  const page = await ctx.newPage();
  await page.goto(BASE + url);
  await page.fill("#user_login", user);
  await page.fill("#user_pass", pass);
  await Promise.all([page.waitForNavigation(), page.click("#wp-submit")]);
  return page;
}

async function shot(page, name, opts = {}) {
  const png = path.join(shotsDir, `woo-${name}.png`);
  await page.screenshot({ path: png, ...opts });
  const jpg = png.replace(/\.png$/, ".jpg");
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "40", "-Z", "1100", png, "--out", jpg], { stdio: "ignore" });
  execFileSync("rm", [png]);
  console.log("shot", jpg);
}

const settingsUrl = BASE + "/wp-admin/admin.php?page=wc-settings&tab=loyaltte";

try {
  const admin = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await login(admin, "admin", "admin-e2e-only");

  if (mode === "configure") {
    await page.goto(settingsUrl);
    if (await page.locator("#loyaltte-replace-key").count()) await page.click("#loyaltte-replace-key");
    await page.fill("#loyaltte_wc_secret_key_input", KEY);
    await Promise.all([page.waitForNavigation(), page.click("button[name=save]")]);
    // The key is now saved: the page shows its tail, never the key.
    const html = await page.content();
    if (html.includes(KEY)) throw new Error("the secret key is in the settings page HTML");
    if (!html.includes("ends in …cdef")) throw new Error("saved-key line missing");
    // Pick a store and the debug log, then save again.
    await page.evaluate((store) => {
      const sel = document.getElementById("loyaltte_wc_store_id");
      sel.value = store;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }, STORE);
    await page.check("#loyaltte_wc_debug");
    await Promise.all([page.waitForNavigation(), page.click("button[name=save]")]);
    console.log("configured");
  } else if (mode === "retry") {
    await page.goto(`${BASE}/wp-admin/admin.php?page=wc-orders&action=edit&id=${arg}`);
    await page.click("#loyaltte-retry");
    await page.waitForNavigation({ timeout: 15000 });
    console.log("retry pressed");
  } else if (mode === "shots") {
    // 1 settings page
    await page.goto(settingsUrl);
    await page.waitForSelector("#loyaltte-test-connection");
    await shot(page, "settings", { fullPage: true });
    // 2 test connection result (live call through admin-ajax)
    await page.click("#loyaltte-test-connection");
    await page.waitForSelector("#loyaltte-test-result .notice-success");
    const table = page.locator("#loyaltte-test-result").locator("xpath=ancestor::table");
    const raw = path.join(shotsDir, "woo-test-connection.png");
    await table.screenshot({ path: raw });
    execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "40", "-Z", "1100", raw, "--out", raw.replace(/png$/, "jpg")], { stdio: "ignore" });
    execFileSync("rm", [raw]);
    // 3 order meta box
    await page.goto(`${BASE}/wp-admin/admin.php?page=wc-orders&action=edit&id=${arg}`);
    await page.waitForSelector("#loyaltte-wc-order");
    await page.locator("#loyaltte-wc-order").scrollIntoViewIfNeeded();
    await shot(page, "order-box", { fullPage: false });
    await page.locator("#loyaltte-wc-order").screenshot({ path: path.join(shotsDir, "woo-order-box-closeup.png") });
    execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "40", "-Z", "1100", path.join(shotsDir, "woo-order-box-closeup.png"), "--out", path.join(shotsDir, "woo-order-box-closeup.jpg")], { stdio: "ignore" });
    execFileSync("rm", [path.join(shotsDir, "woo-order-box-closeup.png")]);
    // 4 My Account > Points, as a customer whose phone has bills
    const cust = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    const cp = await cust.newPage();
    await cp.goto(BASE + "/my-account/");
    await cp.fill("#username", "ananya");
    await cp.fill("#password", "cust-e2e-only");
    await Promise.all([cp.waitForNavigation(), cp.click("button[name=login]")]);
    await cp.goto(BASE + "/my-account/loyaltte-points/");
    await cp.waitForSelector(".loyaltte-wc-points");
    await shot(cp, "my-account-points");
  }
} finally {
  await browser.close();
}
