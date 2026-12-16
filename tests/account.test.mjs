// The account's side of the plugin: its status naming the plan, the shared names of its table, the login console, the folders the program is
// searched in, a route entry's address, and the routes each answer of the status command brings.
// SPDX-License-Identifier: Apache-2.0
//
// The status command is a child the engine spawns for the routes ask; the case prints what the CLI printed and ends it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { facts, manifest, loadPlugin, withPlugin } from "./harness.mjs";
import { noHost, recorded, recordedJson, withClaude } from "./rig.mjs";

const subscribedOn = (plan) => JSON.stringify({ ...JSON.parse(recorded("status.json")), subscriptionType: plan });
const planIds = () => (facts().plans ?? []).map((plan) => plan.id);

/** Asks the routes; the status command prints @p printed and ends. Answers the routes. */
async function routesWithStatus(engine, printed) {
  const asked = engine.routes(5000);
  const child = await engine.nextSpawn();
  assert.ok(child.argv.includes("status"), `the probe ran no status command: ${JSON.stringify(child.argv)}`);
  child.line(printed);
  const told = engine.told.length + 1;
  child.exit(0);
  await engine.awaitTold(told);
  return (await asked).body.routes;
}

/** The routes after the status command printed @p printed, on a plugin holding @p settings (and the facts changed by @p edit). */
async function routesFor(printed, settings = {}, edit = undefined) {
  const { engine } = await loadPlugin({ settings, edit });
  try {
    return await routesWithStatus(engine, printed);
  } finally {
    engine.stop();
  }
}

// Every one of the twelve models needs the Max plan, and the plan table names it. A status that names the plan the account holds, as the CLI does in
// subscriptionType, turns off every model that needs another plan and only those: with a second plan given to one model, that model alone is not
// brought when the status says max.
test("ClaudeCodeCli.ItsStatusNamesItsPlan", async () => {
  const all = facts();
  assert.deepEqual(planIds(), ["max"], "the plan table does not name the Max plan");
  assert.notEqual(all.plans[0].name ?? "", "", "the Max plan has no name");
  assert.equal(all.models.length, 12);
  for (const model of all.models) assert.deepEqual(model.plans, ["max"], `${model.id} does not name the Max plan`);
  const routes = await routesFor(subscribedOn("max"), {}, (edited) => {
    edited.plans.push({ id: "pro", name: "Pro" });
    for (const model of edited.models) if (model.id === "haiku") model.plans = ["pro"];
  });
  assert.equal(routes.length, 11, "a status naming max did not turn off the one model that needs another plan");
  for (const route of routes) assert.notEqual(route.model, "haiku", "haiku needs a plan the status does not name");
});

// The recorded answer of a subscription login: every route is brought, checked and prepaid, keyed plugin:claude_code_cli/<id>, on the cli style,
// named by its shared name when the model has one.
test("ClaudeCodeCli.StatusFromAuthStatusASubscription", async () => {
  const routes = await routesFor(recorded("status.json"));
  assert.notEqual(routes.length, 0, "a subscription login brought no route");
  for (const route of routes) {
    assert.equal(route.checked, true, route.key);
    assert.equal(route.prepaid, true, route.key);
  }
  const table = facts().models;
  assert.equal(routes.length, table.length);
  for (const entry of table) {
    const route = routes.find((one) => one.model === entry.id);
    assert.ok(route, `no route was brought for ${entry.id}`);
    assert.equal(route.key, `plugin:claude_code_cli/${entry.id}`);
    if (!entry.name) assert.equal(route.register, `claude_code_cli/${entry.id}`);
  }
});

// The same answer with another method: an API key is a login that is not a subscription, so with pay as you go on its routes are checked and not
// prepaid.
test("ClaudeCodeCli.StatusFromAuthStatusAnApiKey", async () => {
  const byKey = JSON.stringify({ ...JSON.parse(recorded("status.json")), authMethod: "api_key" });
  const routes = await routesFor(byKey, { allow_pay_as_you_go: true });
  assert.notEqual(routes.length, 0, "an API-key login brought no route with pay as you go on");
  for (const route of routes) {
    assert.equal(route.checked, true, route.key);
    assert.equal(route.prepaid, false, route.key);
  }
});

// No method at all is no login: no route is brought.
test("ClaudeCodeCli.StatusFromAuthStatusLoggedOut", async () => {
  const out = JSON.stringify({ ...JSON.parse(recorded("status.json")), authMethod: "none", loggedIn: false });
  assert.deepEqual(await routesFor(out), [], "a logged-out CLI brought routes");
});

// An answer that is not JSON is no login to rely on, not a crash: the routes are brought, unchecked.
test("ClaudeCodeCli.StatusFromAuthStatusAGarbledAnswer", async () => {
  const routes = await routesFor("not json at all");
  assert.notEqual(routes.length, 0);
  for (const route of routes) {
    assert.equal(route.checked, false, `${route.key} is checked though its status could not be read`);
    assert.equal(route.prepaid, false, route.key);
  }
});

// A plan word the table does not name says nothing about which plan is held: no model is turned off.
test("ClaudeCodeCli.AStatusWithAnotherPlanWordTurnsNothingOff", async () => {
  assert.ok(planIds().length > 0, "the plan table names no plan");
  const routes = await routesFor(subscribedOn("some-other-plan"));
  assert.equal(routes.length, 12, "a plan word outside the table turned a model off");
});

// With pay as you go on, an API-key login brings every route checked and not prepaid; with it off, none.
test("ClaudeCodeCli.AnApiKeyLoginIsPayAsYouGo", async () => {
  const config = JSON.parse(readFileSync(new URL("../config.json", import.meta.url), "utf8"));
  assert.ok("value" in config.allow_pay_as_you_go, "claude_code_cli describes no allow_pay_as_you_go setting");
  const byKey = JSON.stringify({ ...JSON.parse(recorded("status.json")), authMethod: "api_key" });
  const metered = await routesFor(byKey, { allow_pay_as_you_go: true });
  assert.equal(metered.length, 12, "an API-key login brought no route with pay as you go on");
  for (const route of metered) {
    assert.equal(route.checked, true, route.key);
    assert.equal(route.prepaid, false, route.key);
  }
  assert.deepEqual(await routesFor(byKey), [], "an API-key login brought routes with pay as you go off");
});

// A login opens a console on the CLI's own program with the facts' login arguments, and ends when its window closes.
test("ClaudeCodeCli.LoginOpensTheCliOwnConsoleWithItsArgs", () =>
  withPlugin({ edit: (edited) => { edited.status_args = []; } }, async ({ engine }) => {
    const opened = [];
    const windows = [];
    engine.onExit("console", (frame) => {
      if (frame.op === "start") { opened.push({ program: frame.program, args: frame.args }); engine.poke(); return { ok: true }; }
      return new Promise((resolve) => windows.push(resolve));
    });
    // The section is pushed once the plugin has answered its first ask; the Login button is a press on the target the manifest registered.
    await engine.ask("account", "status", {});
    await engine.press("login", "login");
    await engine.changed(() => opened.length >= 1 && windows.length >= 1, "the login console never opened");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].program, "/ram/bin/claude", "the login did not open the CLI's own program");
    assert.deepEqual(opened[0].args, ["auth", "login"]);
    windows[0]({ ended: "exited", code: 0 });
    // A login that ended is followed by the routes being read again.
    await engine.awaitRoutesChanged(1);
  }));

// The program is found in the search folders the manifest's process grant names for this platform: the user's own Claude folder, and the folder
// Claude's installer uses for the program files. A load that asks for the search finds the program in the first of them, and a call starts the
// program from there.
test("ClaudeCodeCli.TheProgramIsFoundInItsSearchFolders", () => {
  const dirs = manifest().capabilities.process.search_dirs;
  assert.deepEqual(dirs.windows, ["%USERPROFILE%\\.claude\\bin", "%LOCALAPPDATA%\\Programs\\Claude"]);
  assert.deepEqual(dirs.posix, ["~/.claude/bin"]);
  return withClaude({ edit: noHost, searchFolders: true }, async (rig) => {
    rig.call("hi", {});
    const child = await rig.process(0);
    assert.ok(child.program.includes(".claude"), `the process did not start from a search folder: ${child.program}`);
    assert.ok(child.program.endsWith("claude"), child.program);
  });
});

// A route entry's address is dropped: Claude Code brings no route with an address of its own, so no import into the endpoint files is offered for
// any route.
test("ClaudeCodeCli.ARouteEntrysAddressIsDroppedAndNoImportIsOffered", async () => {
  assert.ok(!("route_address" in facts()), "the facts name an address a route is served at");
  const { engine } = await loadPlugin({ settings: { routes: [{ register: "mine", model: "opus", base_url: "http://127.0.0.1:1/v1" }] } });
  try {
    const target = (await engine.ask("account", "import_target", { register: "mine" })).body;
    assert.ok(!target.found && !target.api_style, `an import is offered for a route of a CLI with no address of its own: ${JSON.stringify(target)}`);
    const routes = await routesWithStatus(engine, recorded("status.json"));
    for (const route of routes) {
      assert.ok(!route.base_url, `${route.key} names an address`);
      assert.ok(!route.offers_import, `${route.key} offers an import`);
    }
  } finally {
    engine.stop();
  }
});
