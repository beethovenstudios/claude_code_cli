// The definitions a host starts with are the roles' own, as the engine tells them: a role's route named by the name it is registered
// under, on the route's model, with every tool the role can be given. So a role's first call runs, whatever it happens to bring, and a
// call that needs a tool the running host was started without is carried on a host that has it.
// SPDX-License-Identifier: Apache-2.0
//
// Each case drives the host as tests/rig.mjs does and reads the agent files from the run mode's folder log; nothing is written to disk.

import { test } from "node:test";
import assert from "node:assert/strict";

import { agentOf, bringUpHost, definitionsOf, messagesWritten, withHost, outcomeLine, startOf } from "./rig.mjs";

const PLANNER_TOOLS = ["read_file", "list_files", "history", "run"];
const CHAT_TOOLS = ["read_file", "memorize"];

/** A role as the engine announces it: the route's key, and the name it is registered under as its model. */
const role = (name, register, effort, tools, seconds) =>
  ({ role: name, route: `plugin:claude_code_cli/${register}`, model: register, provider: "claude_code_cli", effort, tools, cache_lifetime_s: seconds });

const ROLES = { routes: [role("chat", "cc-low", "low", CHAT_TOOLS, 3600), role("coordinator", "cc-low", "low", ["echo"], 3600),
                         role("planner", "cc-high", "high", PLANNER_TOOLS, 300), role("triage", "cc-low", "low", [], 300)] };

/** One call of role `name` with the tools `tools`, on the route and with the lifetime the engine's facts give that role. */
const callOf = (name, tools, words = "THE-WORDS") => {
  const entry = ROLES.routes.find((one) => one.role === name);
  return [words, { role: name, route: entry.model, route_key: `${entry.model}_key`, model: entry.model === "cc-high" ? "sonnet" : "haiku", effort: entry.effort,
                   cache_lifetime_s: entry.cache_lifetime_s, served_tools: tools }];
};

const served = (definition) => definition.tools.map((one) => one.replace("mcp__bvn__", "")).sort();

test("ClaudeCodeRoleDefinitions.ARolesDefinitionIsOnItsRoutesModelWithEveryToolOfTheRole", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    await bringUpHost(rig);
    const found = Object.values(await definitionsOf(rig));
    const planner = found.find((one) => one.model === "sonnet" && one.effort === "high");
    assert.ok(planner, `the planner has no definition on its model: ${JSON.stringify(found.map((one) => [one.model, one.effort]))}`);
    assert.deepEqual(served(planner), [...PLANNER_TOOLS].sort());
    assert.ok(found.every((one) => !one.model.startsWith("cc-")), "a definition names a route's registered name as its model");
  }));

test("ClaudeCodeRoleDefinitions.ARolesFirstCallThatBringsNoToolsAndItsNextBothRunOnTheSameHost", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    rig.call(...callOf("planner", []));
    await child.awaitLines(2);
    rig.call(...callOf("planner", PLANNER_TOOLS, "SECOND-WORDS"));
    // One order is out at a time: the second is written once the first one's outcome is read.
    await startOf(rig, child, "TOOL-USE-P1", messagesWritten(child)[1]);
    child.line(JSON.stringify(outcomeLine("TOOL-USE-P1", "AGENT-P1")));
    await child.awaitLines(3);
    const agents = await definitionsOf(rig);
    for (const content of messagesWritten(child).slice(1)) {
      assert.deepEqual(served(agents[agentOf(content)]), [...PLANNER_TOOLS].sort(), content);
    }
    assert.equal(rig.children.length, 1, "a second process was started");
  }));

test("ClaudeCodeRoleDefinitions.ARoleWithNoToolsHasADefinitionWithNone", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    rig.call(...callOf("triage", []));
    await child.awaitLines(2);
    const agent = (await definitionsOf(rig))[agentOf(messagesWritten(child)[1])];
    assert.ok(agent, "the call was not written as a start");
    assert.deepEqual(agent.tools, [], JSON.stringify(agent.tools));
    assert.ok(!/mcpServers/.test(agent.text), "a role with no tool was given a server");
  }));

// A tool no role was told of (a plugin's, added later): the host at work is left to its work, and another is started that has it.
test("ClaudeCodeRoleDefinitions.ACallWithAToolTheHostLacksIsCarriedOnAHostThatHasIt", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    rig.call(...callOf("planner", [...PLANNER_TOOLS, "added_later"]));
    const next = await rig.process(1);
    await next.awaitLines(1);
    const agent = (await definitionsOf(rig))[agentOf(messagesWritten(next)[0])];
    assert.ok(agent?.tools.includes("mcp__bvn__added_later"), `the second host's definition lacks the tool: ${JSON.stringify(agent?.tools)}`);
    assert.equal(child.killed, false, "the host at work was ended");
    assert.equal(child.lines().length, 1, "the call was written to the host that lacks its tool");
  }));
