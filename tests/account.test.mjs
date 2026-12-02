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

// Every shared name the table gives is a name of the product's models.ini (read from the installed Beethoven's own config folder): a name that
// follows a moving alias carries no fitness, the versioned name a model reached carries one; and the full model each recorded run reached is a table
// model whose name is the versioned one.
const ROLES = ["coordinator", "orchestrator", "file_worker", "chat", "triage", "planner", "designer", "sysop", "web", "memorize", "redact", "reviewer", "live_watch", "general"];

/** The product's models.ini as { name: { moves, fitness: { role: score } } }. */
function sharedNames() {
  const installed = process.env.BVN_BEETHOVEN ?? "";
  const text = readFileSync(`${installed.replaceAll("\\", "/").replace(/\/[^/]*$/, "")}/config/models.ini`, "utf8");
  const names = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const section = /^\[(.+)\]$/.exec(line);
    if (section) { current = { moves: false, fitness: {} }; names[section[1]] = current; continue; }
    if (!current || line.startsWith("#") || line === "") continue;
    const [key, ...rest] = line.split("=");
    const value = rest.join("=").trim();
    if (key.trim() === "moves") current.moves = value === "1";
    if (key.trim() === "fitness") for (const part of value.split(",")) { const [role, score] = part.split(":"); current.fitness[role.trim()] = Number(score); }
  }
  return names;
}

test("ClaudeCodeCli.ItsTableNamesAreShared", () => {
  const names = sharedNames();
  assert.ok(Object.keys(names).length > 0, "no shared model name was read from the installed models.ini");
  for (const [name, entry] of Object.entries(names)) {
    if (entry.moves) assert.deepEqual(entry.fitness, {}, `${name} moves and must carry no fitness`);
    for (const [role, score] of Object.entries(entry.fitness)) {
      assert.ok(ROLES.includes(role), `${name} names the unknown role ${role}`);
      assert.ok(score >= 1 && score <= 100, `${name}:${role}`);
    }
  }
  const sharedById = {};
  for (const entry of facts().models) {
    if (!entry.name) continue;
    sharedById[entry.id] = entry.name;
    assert.ok(entry.name in names, `${entry.id} names '${entry.name}', which models.ini does not hold`);
  }
  for (const [alias, file, full, moving, versioned] of [
    ["opus", "text_opus.ndjson", "claude-opus-5-5", "claude-opus", "claude-opus-5.5"],
    ["sonnet", "text_sonnet_low.ndjson", "claude-sonnet-5-5", "claude-sonnet", "claude-sonnet-5.5"],
    ["haiku", "text_haiku.ndjson", "claude-haiku-5-5", "claude-haiku", "claude-haiku-5.5"],
  ]) {
    const init = recordedJson(file).find((line) => line.type === "system" && line.subtype === "init");
    assert.equal(init.model, full);
    assert.equal(sharedById[alias], moving);
    assert.equal(sharedById[full], versioned);
    assert.equal(names[moving].moves, true);
    assert.equal(names[versioned].moves, false);
    assert.notDeepEqual(names[versioned].fitness, {}, "a versioned name is one Beethoven can pick for a role");
  }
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
  withPlugin({}, async ({ engine }) => {
    const opened = [];
    const windows = [];
    engine.onExit("console", (frame) => {
      if (frame.op === "start") { opened.push({ program: frame.program, args: frame.args }); engine.poke(); return { ok: true }; }
      return new Promise((resolve) => windows.push(resolve));
    });
    const login = engine.ask("account", "login", { login_id: await engine.mintLogin(), program: "" });
    await engine.changed(() => opened.length >= 1 && windows.length >= 1, "the login console never opened");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].program, "/ram/bin/claude", "the login did not open the CLI's own program");
    assert.deepEqual(opened[0].args, ["auth", "login"]);
    windows[0]({});
    const answer = (await login).body;
    assert.equal(answer.code, "login_opened", JSON.stringify(answer));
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
