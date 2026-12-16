// Claude Code's host trimmed to one process: each carried agent is a user-level agent file in the plugin's config folder, naming its role's
// cache lifetime, and the host is given no JSON list of agents and no plugin folder; the environment and the settings name no cache lifetime; the relay
// runs on the model and effort the settings (or the cheapest one on) say; a carried turn's figures are read once from the subagent's own lines.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin with the engine's fact `engine.role_routes` answered at load (one flat array of {role, route, model, provider, effort,
// tools, cache_lifetime_s}) and plays the made-up Claude on the process's lines. Chat's route is on another provider in these cases, so the
// load starts nothing and the first call starts the host.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agentOf, bringUpHost, carriedTurn, claudeRoutes, decisionOf, messagesWritten, resultLine, startOf, taskDone, taskStarted, updatedOf, withHost,
} from "./rig.mjs";
import { facts } from "./harness.mjs";

const PLUGIN = "claude_code_cli";
const line = (child, object) => child.line(JSON.stringify(object));

const role = (name, model, effort, tools, seconds, provider = PLUGIN) => ({ role: name, route: model === "haiku" ? "cc-low" : "cc-high", model, provider, effort, tools, cache_lifetime_s: seconds });

/** The roles of the cases: chat elsewhere, the leads for an hour, a file worker for five minutes. */
const ROLES = { routes: [
  role("chat", "haiku", "low", ["echo"], 3600, "some_other_plugin"),
  role("coordinator", "sonnet", "high", ["echo"], 3600),
  role("orchestrator", "haiku", "low", ["echo"], 3600),
  role("file_worker", "sonnet", "medium", ["echo", "read_file"], 300),
] };

/** The facts with the relay's candidate words and the models the account offers edited by @p models (id: on). */
const relayFacts = (models = {}) => (edited) => {
  edited.process.host.relay_models = ["haiku", "sonnet", "opus"];
  for (const one of edited.models) if (one.id in models) one.on = models[one.id];
};

const valueAfter = (list, flag) => list[list.indexOf(flag) + 1];

/** The frontmatter of an agent file: its top-level members as text, and the lifetime of its nested `experimental`. */
function frontmatterOf(text) {
  const parts = text.split(/\r?\n---\r?\n|^---\r?\n/);
  const block = text.startsWith("---") ? text.slice(3, text.indexOf("\n---", 3)) : "";
  const out = { cacheTtl: "" };
  for (const row of block.split(/\r?\n/)) {
    const nested = /^\s+cacheTtl:\s*"?([^"\s]+)"?\s*$/.exec(row);
    if (nested) { out.cacheTtl = nested[1]; continue; }
    const top = /^([A-Za-z_]+):\s*(.*)$/.exec(row);
    if (top) out[top[1]] = top[2].replace(/^"|"$/g, "");
  }
  void parts;
  return out;
}

/** The agent files the start wrote in the plugin's config folder (claude_config/agents of its kept folder): { name: frontmatter }. */
async function agentFiles(rig) {
  const log = await rig.engine.folderLog();
  const found = {};
  for (const path of log.writes.filter((one) => /\/claude_config\/agents\/[^/]+\.md$/.test(one))) {
    found[path.slice(path.lastIndexOf("/") + 1, -3)] = frontmatterOf((await rig.engine.folderRead(path)).text);
  }
  return found;
}

// Every carried agent is a project agent file under the session's own folder, with the lifetime of its role (an hour for the leads, five
// minutes for a file worker); the host starts with no `--plugin-dir` and no `--agents`; nothing is written to the project's `.claude` or the home
// (every agent file is under the start's own working folder, a folder Beethoven made); one process carries all of them.
test("ClaudeCodeHostTrim.EachDefinitionNamesItsRolesLifetime", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-low", "haiku", "low", "THE-WORDS"), role: "orchestrator" });
    const child = await rig.process(0);
    const args = child.argv;
    assert.ok(!args.includes("--plugin-dir"), "the host was given a plugin folder, whose agents ignore the servers they name");
    assert.ok(!args.includes("--agents"), "the host was given its agents as JSON, which drops each one's lifetime");
    const log = await rig.engine.folderLog();
    const files = await agentFiles(rig);
    const wanted = (model, effort) => Object.values(files).find((one) => one.model === model && one.effort === effort);
    assert.equal(wanted("sonnet", "high")?.cacheTtl, "1h", JSON.stringify(files));
    assert.equal(wanted("haiku", "low")?.cacheTtl, "1h", JSON.stringify(files));
    assert.equal(wanted("sonnet", "medium")?.cacheTtl, "5m", JSON.stringify(files));
    assert.equal(wanted("sonnet", "medium")?.tools, "mcp__bvn__echo, mcp__bvn__read_file", "the file worker's agent lists other than its tools");
    assert.equal(wanted("haiku", "low")?.tools, "mcp__bvn__echo");
    for (const [name, one] of Object.entries(files)) assert.equal(one.name, name, "an agent's file is not named for the agent");
    assert.deepEqual(log.writes.filter((one) => /\/\.claude\/agents\//.test(one)), [], JSON.stringify(log.writes));
    assert.ok(!log.writes.some((one) => one.endsWith("/agents.json")), JSON.stringify(log.writes));
    assert.equal(rig.children.length, 1, "more than one process carries the agents");
  }));

// A project agent is named for itself: the line that asks the host for a subagent names `<agent>`, the agent is a file of that name, and the start's
// answer names the same.
test("ClaudeCodeHostTrim.AnAgentIsNamedForItself", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    const asked = messagesWritten(child)[1];
    const named = agentOf(asked);
    assert.ok(!named.includes(":"), `the start line names '${named}', an agent with a plugin in front of it: ${asked}`);
    assert.ok(Object.keys(await agentFiles(rig)).includes(named), `no agent file is named ${named}`);
    const printed = await startOf(rig, child, "TOOL-USE-61", asked);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    assert.equal(updatedOf(printed).subagent_type, named);
    assert.equal(updatedOf(printed).model, "sonnet");
  }));

// The start names no cache variable and the settings no cache setting: a person's own variables are unset, so each agent's own lifetime decides.
test("ClaudeCodeHostTrim.TheEnvironmentHoldsNoCacheVariable", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.call("THE-WORDS", carriedTurn("cc-low", "haiku", "low", "THE-WORDS"));
    const child = await rig.process(0);
    for (const name of ["CLAUDE_CODE_PROMPT_CACHE_TTL", "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL"]) {
      assert.ok(child.envUnset.includes(name), `${name} is not unset in the start's environment`);
      assert.ok(!(name in child.env), `${name} is set in the start's environment`);
      assert.ok(facts().env.unset.includes(name), `${name} is not among the facts' variables to unset`);
    }
    const settings = await rig.jsonFile(0, "settings.json");
    assert.deepEqual(Object.keys(settings).sort(), ["disableClaudeAiConnectors", "hooks"], "the session's settings hold more than the hooks and the connectors switch");
  }));

// The relay runs on the model its setting names, else the first of the facts' candidate words the account has on, at the setting's effort, else the
// lowest the CLI takes; a setting the account does not offer warns once, naming it, and the default stands.
test("ClaudeCodeHostTrim.TheRelayRunsOnTheSettingsOrTheCheapestOnAndTheLowestEffort", async () => {
  const startedWith = async (settings, models) => {
    let out = null;
    await withHost({ settings: { ...claudeRoutes("sonnet"), ...settings }, roleRoutes: ROLES, edit: relayFacts(models) }, async (rig) => {
      rig.engine.logStart("info");
      rig.call("THE-WORDS", carriedTurn("cc-low", "haiku", "low", "THE-WORDS"));
      const child = await rig.process(0);
      const logs = await rig.engine.logTake();
      out = { model: valueAfter(child.argv, "--model"), effort: valueAfter(child.argv, "--effort"), logs };
    });
    return out;
  };
  // An account offering sonnet and opus with opus off: the cheapest on is sonnet, at the lowest effort.
  const plain = await startedWith({}, { haiku: false, "claude-haiku-5-5": false, opus: false, "claude-opus-5-5": false });
  assert.equal(plain.model, "sonnet");
  assert.equal(plain.effort, "low");
  // A setting that names a model and an effort is the relay's.
  const named = await startedWith({ relay_model: "sonnet", relay_effort: "high" }, { haiku: false });
  assert.equal(named.model, "sonnet");
  assert.equal(named.effort, "high");
  // A setting the account does not offer warns once, naming it, and the default stands.
  const off = await startedWith({ relay_model: "opus" }, { haiku: false, "claude-haiku-5-5": false, opus: false, "claude-opus-5-5": false });
  assert.equal(off.model, "sonnet");
  assert.equal(off.logs.filter((one) => one.includes("[WARN ") && one.includes("opus")).length, 1, off.logs.join("\n"));
});

// A candidate word matches a model id exactly first, else the newest id that holds it: `haiku` is `claude-haiku-5-5` when the alias is off; with no
// candidate at all the relay uses the facts' first word and warns once.
test("ClaudeCodeHostTrim.TheRelayModelMatchesAnIdOrAFamily", async () => {
  const startedWith = async (models) => {
    let out = null;
    await withHost({ second: "sonnet", roleRoutes: ROLES, edit: relayFacts(models) }, async (rig) => {
      rig.engine.logStart("info");
      rig.call("THE-WORDS", carriedTurn("cc-low", "haiku", "low", "THE-WORDS"));
      const child = await rig.process(0);
      out = { model: valueAfter(child.argv, "--model"), logs: await rig.engine.logTake() };
    });
    return out;
  };
  assert.equal((await startedWith({ haiku: false })).model, "claude-haiku-5-5");
  const none = await startedWith({ haiku: false, "claude-haiku-5-5": false, sonnet: false, "claude-sonnet-5-5": false, opus: false, "claude-opus-5-5": false,
    "sonnet[1m]": false, "opus[1m]": false, opusplan: false, best: false, default: false, fable: false, "claude-opus-5-5": false });
  assert.equal(none.model, "haiku", "with no candidate the relay does not use the facts' first word");
  assert.equal(none.logs.filter((one) => one.includes("[WARN ")).length, 1, none.logs.join("\n"));
});

// ---- a carried turn's figures --------------------------------------------------------------------------------------------------

/** An assistant line of the subagent started by the call @p use: one block of the message @p id, whose whole usage is given. */
const subagentLine = (use, id, block, usage) => ({ type: "assistant", parent_tool_use_id: use, session_id: "s",
  message: { id, model: "claude-haiku-5-5", role: "assistant", content: [block], usage } });
const usage = (input, read, wrote, output, column) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: wrote, output_tokens: output,
  cache_creation: { ephemeral_5m_input_tokens: column === "5m" ? wrote : 0, ephemeral_1h_input_tokens: column === "1h" ? wrote : 0 } });
const THINKING = { type: "thinking", thinking: "..." };
const TEXT = (words) => ({ type: "text", text: words });

/**
 * A carried call whose subagent makes three model calls (whole inputs of 20,000, 25,000 and 30,000 tokens, the third in two blocks of one message)
 * and answers THE-ANSWER; plays it to the end and answers { body, rig }'s body and the usage records the sink received.
 */
async function carriedThreeCalls(rig) {
  const { child } = await bringUpHost(rig);
  const post = rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
  await child.awaitLines(2);
  const asked = messagesWritten(child)[1];
  assert.equal(decisionOf(await startOf(rig, child, "TOOL-USE-81", asked)), "allow");
  line(child, taskStarted("AGENT-81", "TOOL-USE-81"));
  line(child, subagentLine("TOOL-USE-81", "msg_1", THINKING, usage(20, 19980, 0, 10, "5m")));
  line(child, subagentLine("TOOL-USE-81", "msg_2", THINKING, usage(5, 20000, 4995, 20, "5m")));
  line(child, subagentLine("TOOL-USE-81", "msg_3", THINKING, usage(5, 25000, 4995, 30, "5m")));
  line(child, subagentLine("TOOL-USE-81", "msg_3", TEXT("THE-ANSWER"), usage(5, 25000, 4995, 30, "5m")));
  line(child, taskDone("AGENT-81", "TOOL-USE-81"));
  line(child, resultLine("started"));
  const body = (await post).body;
  await rig.settle();
  return body;
}

// A subagent's figures are read from its own assistant lines, once for each message id (a message in two blocks counts once): the spend is the sum
// of its calls, the turn's kept input is the last call's whole input, and the lifetime is the column its writes landed in.
test("ClaudeCodeHostTrim.ASubagentsFiguresAreReadFromItsAssistantLinesOnce", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const body = await carriedThreeCalls(rig);
    assert.equal(body.error, "", body.error);
    assert.equal(body.content, "THE-ANSWER");
    assert.equal(body.kept_input_tokens, 30000, "the turn's kept input is not the last call's whole input");
    assert.equal(body.cache_lifetime_s, 300, "the lifetime is not the column the subagent's writes landed in");
    // The spend is the sum of its three calls (each message once) and rides the call's answer, which the host files from; the plugin files none beside it.
    assert.equal(body.prompt_tokens, 75000, "the turn's spend is not the sum of its three calls");
    assert.equal(body.cached_tokens, 64980);
    assert.equal(body.cache_written_tokens, 4995 + 4995);
    assert.equal(body.completion_tokens, 60);
  }));

// The turn's tokens are counted once: they ride the call's answer, which the host files from, and the host's result, which also carries the subagent's tokens
// for the time it ran, adds no record of them (the plugin files only the host's own turns).
test("ClaudeCodeHostTrim.ACarriedTurnsFiguresRideTheAnswerAndAreNotFiledBesideIt", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const body = await carriedThreeCalls(rig);
    assert.equal(body.prompt_tokens, 75000);
    const records = await rig.engine.awaitUsage((list) => list.length > 0);
    const mine = records.filter((one) => one.tokens_in === 75000);
    assert.equal(mine.length, 0, `a carried turn's tokens were filed beside the answer that carries them: ${JSON.stringify(records)}`);
  }));

// `end_session` with a background subagent still running ends the turn as an error and the process with code 1, and the subagent gets no notice of its
// end: the plugin reports it ended, and does not read the exit as a crash of the CLI.
test("ClaudeCodeHostTrim.AnEndedSessionReportsItsBackgroundSubagentEndedAndIsNoCrash", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.engine.logStart("info");
    const { child } = await bringUpHost(rig, false);
    const post = rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    assert.equal(decisionOf(await startOf(rig, child, "TOOL-USE-91", messagesWritten(child)[1])), "allow");
    line(child, taskStarted("AGENT-91", "TOOL-USE-91"));
    await rig.settle();
    line(child, { type: "result", subtype: "error_during_execution", is_error: true, stop_reason: "tool_use", usage: { input_tokens: 2, output_tokens: 134 } });
    child.exit(1);
    const body = (await post).body;
    assert.ok(/subagent/i.test(String(body.error)) && /ended/i.test(String(body.error)) && !/server gone/i.test(String(body.error)),
      `the carried call does not say its subagent ended: ${JSON.stringify(body)}`);
    const logs = await rig.engine.logTake();
    assert.ok(!logs.some((one) => /\[ERROR/.test(one) && /(crash|exit(ed)? with code 1|code 1)/i.test(one)), `the exit was read as a crash: ${logs.join("\n")}`);
  }));

// The folder service holds a folder to a number of files, and the host's session folder takes one agent file for every definition besides its four fixed
// files: a host whose roles give twenty distinct definitions still starts, and every one of the twenty is written as an agent file.
test("ClaudeCodeHostTrim.AHostWithTwentyDefinitionsStartsAndWritesEveryAgentFile", () =>
  withHost({ second: "sonnet", roleRoutes: { routes: Array.from({ length: 20 }, (_, at) => role(at === 0 ? "orchestrator" : `lane_${at}`, "haiku", "low", ["echo", `tool_${at}`], 3600)) } }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-low", "haiku", "low", "THE-WORDS"), role: "orchestrator" });
    await rig.process(0);
    const files = await agentFiles(rig);
    assert.equal(Object.keys(files).length, 20, `the host's folder holds ${Object.keys(files).length} agent files: ${Object.keys(files).join(", ")}`);
    assert.equal(rig.children.length, 1, "more than one process carries the agents");
  }));
