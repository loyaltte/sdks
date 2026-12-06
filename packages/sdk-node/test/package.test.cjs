// The CommonJS build works with require(), and the package ships exactly dist, README, LICENSE and package.json.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { join } = require("node:path");

const root = join(__dirname, "..");

test("require('@loyaltte/node') exposes the same API as import", async () => {
  const cjs = require("../dist/cjs/index.js");
  const esm = await import("../dist/esm/index.js");
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  assert.equal(typeof cjs.Loyaltte, "function");
  assert.equal(typeof cjs.Loyaltte.signIdentity, "function");
  assert.equal(typeof cjs.Loyaltte.webhooks.verify, "function");
  assert.ok(new cjs.Loyaltte("lyt_test_abcdefghijkl", { fetch: async () => new Response("{}") }));
  assert.ok(cjs.AuthenticationError.prototype instanceof cjs.LoyaltteError);
});

test("the package resolves by name through exports for import and require", async () => {
  const run = spawnSync(
    process.execPath,
    [
      "-e",
      "const a=require('@loyaltte/node');import('@loyaltte/node').then(b=>{process.stdout.write(String(typeof a.Loyaltte+typeof b.Loyaltte))})",
    ],
    { cwd: root, encoding: "utf8", env: { ...process.env, NODE_PATH: join(root, "..") } },
  );
  // @loyaltte/node resolves to this package through a self-reference (exports + name)
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "functionfunction");
});

test("npm pack lists only dist, README, LICENSE and package.json", () => {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const files = JSON.parse(run.stdout)[0].files.map((f) => f.path);
  for (const f of files) assert.match(f, /^(dist\/|README\.md$|LICENSE$|package\.json$)/, f);
  for (const f of [
    "README.md",
    "LICENSE",
    "package.json",
    "dist/esm/index.js",
    "dist/cjs/index.js",
    "dist/esm/index.d.ts",
    "dist/cjs/index.d.ts",
    "dist/esm/package.json",
    "dist/cjs/package.json",
  ])
    assert.ok(files.includes(f), `${f} is shipped`);
  assert.ok(!files.some((f) => /test|harness|src\/|\.map$/.test(f)));
});
