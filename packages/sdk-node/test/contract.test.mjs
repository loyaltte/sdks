// The server contract (packages/sdk-spec/contract/server/scenarios) against the SDK, through harness/harness.mjs,
// on the mock spawned in this process on port 0: one test per scenario.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { ROOT, SPEC } from "./helpers.mjs";

const { createMock, FIXTURES } = await import(pathToFileURL(join(SPEC, "mock", "server.mjs")).href);
const { loadScenarios, runScenario } = await import(
  pathToFileURL(join(SPEC, "contract", "server-run.mjs")).href
);
const { serverVars } = await import(pathToFileURL(join(SPEC, "contract", "run.mjs")).href);

const mock = createMock();
let baseUrl;
before(async () => {
  baseUrl = `http://127.0.0.1:${await mock.listen(0)}`;
});
after(() => mock.close());

const harnessCommand = `${JSON.stringify(process.execPath)} ${JSON.stringify(join(ROOT, "harness", "harness.mjs"))}`;
const scenarios = loadScenarios();

test("there are server scenarios to run", () => assert.ok(scenarios.length >= 25));

for (const scenario of scenarios)
  test(`contract: ${scenario.name}`, async () => {
    const vars = serverVars({
      key: FIXTURES.publishableKey,
      identify_secret: FIXTURES.identifySecret,
      unknown_customer: FIXTURES.unknownCustomer,
    });
    const problems = await runScenario(scenario, { baseUrl, harnessCommand, vars });
    assert.deepEqual(problems, []);
  });
