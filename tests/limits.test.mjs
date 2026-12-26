// A CLI's model has a known window: the facts' model table says it, each route is told it, and a result that names another corrects it.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { facts, loadPlugin, runVendor, withPlugin } from "./harness.mjs";
import { recorded } from "./rig.mjs";

/** The routes the plugin brings in `engine`, asked for and answered with the recorded login status. */
async function routesOf(engine, spawned) {
  const asked = engine.routes(5000);
  if (spawned) {
    const child = await engine.nextSpawn();
    child.line(recorded("status.json"));
    const told = engine.told.length + 1;
    child.exit(0);
    await engine.awaitTold(told);
  }
  return (await asked).body.routes;
}

test("ClaudeCodeLimits.EveryModelOfTheTableHasItsWindowAndItsRoom", () => {
  for (const model of facts().models) {
    assert.equal(model.context, 1000000, model.id);
    assert.equal(model.output, 128000, model.id);
  }
});

test("ClaudeCodeLimits.ARoutesWindowAndRoomAreTheTables", async () => {
  const { engine } = await loadPlugin({});
  try {
    const routes = await routesOf(engine, true);
    assert.notEqual(routes.length, 0);
    for (const route of routes) {
      assert.equal(route.context_window, 1000000, route.key);
      assert.equal(route.max_output, 128000, route.key);
    }
  } finally {
    engine.stop();
  }
});

test("ClaudeCodeLimits.AResultNamesAModelsLimitsOnceAndAgainOnlyWhenTheyChange", async () => {
  const result = (context, output) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "r",
    modelUsage: { "claude-haiku-5-5": { contextWindow: context, maxOutputTokens: output } } });
  const lines = [result(200000, 32000), result(200000, 32000), result(1000000, 128000)];
  const events = await withPlugin({}, ({ engine }) => runVendor(engine, `let state = { mode: "text" }; const out = [];
    for (const line of ${JSON.stringify(lines)}) {
      const read = v.cliLine({ mode: "text", state, line }); state = read.state ?? state;
      for (const event of read.events ?? []) if (event.name === "model_limits") out.push(event);
    }
    globalThis.bvnCase = JSON.stringify(out);`));
  assert.deepEqual(events.map((one) => [one.model, one.context_window, one.max_output]),
                   [["claude-haiku-5-5", 200000, 32000], ["claude-haiku-5-5", 1000000, 128000]]);
});
