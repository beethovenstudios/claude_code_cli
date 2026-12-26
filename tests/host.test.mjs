// The host conversation: one process that carries every agent as a subagent, driven by hand.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin on the product's facts (the host block in place), brings the host up the way a coordinator agent's first turn does,
// and plays the made-up Claude on the process's lines.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agentOf, bringUpHost, carriedTurn, decisionOf, definitionNamedFor, definitionsOf, facts, hostResult, messagesWritten, orderOf, outcomeLine, recorded, recordedJson, startOf, subagentSays, taskDone, taskStarted, withHost,
} from "./rig.mjs";
import { loadPlugin, runVendor, withPlugin } from "./harness.mjs";

const line = (child, object) => child.line(JSON.stringify(object));
const has = (whole, part) => whole.includes(part);
/** A barrier on the plugin's lane: answered once everything queued before it was handled. */
const barrier = (rig) => rig.engine.ask("account", "status", {});

// The host session starts with every subagent definition and Beethoven's server, and forwards each subagent's text: the CLI's own tools stay
// off but the subagent tool and the tool that continues a subagent it started (SendMessage), the session is kept on disk so a finished subagent can
// be continued, and every definition is written with its model, its effort, its prompt and its description and the tools of Beethoven's server as
// the CLI names them (a definition with no tool it can use is refused by the CLI).
test("ClaudeCodeCli.HostReplayTheHostSessionsStart", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const dir = child.argv[child.argv.indexOf("--settings") + 1].replace(/\/settings\.json$/, "");
    const args = child.argv;
    const adjacent = (first, second) => args.some((arg, at) => arg === first && args[at + 1] === second);
    assert.equal(args.filter((arg) => arg === "--forward-subagent-text").length, 1);
    assert.ok(!args.includes("--no-session-persistence"), "a finished subagent cannot be continued without its session");
    assert.ok(adjacent("--tools", "Agent,SendMessage"), JSON.stringify(args));
    // The agents are project agent files of the session's folder: a JSON list given with --agents drops each agent's own cache lifetime, and a
    // plugin folder's agents ignore the servers they name.
    assert.ok(adjacent("--plugin-dir", `${dir}/mod`), "the mod is not the one plugin folder given");
    assert.ok(!args.includes("--agents"), "the agents were given as a JSON list");
    assert.ok((await rig.engine.folderLog()).writes.some((one) => /\/claude_config\/agents\//.test(one)), "no agent file was written in the config folder");
    assert.ok(adjacent("--mcp-config", `${dir}/mcp.json`));
    assert.ok(adjacent("--input-format", "stream-json"));
    // The host starts as any agent's turn does, so a definition lists the tools of Beethoven's server as its serve handler lists them: the rig's
    // serve handler lists the one tool `echo`, as MCP lists it, and the CLI names it `mcp__bvn__echo`.
    const agents = await definitionsOf(rig);
    for (const [model, effort] of [["haiku", "low"], ["sonnet", "high"]]) {
      const name = definitionNamedFor(agents, model, effort);
      assert.notEqual(name, "", `no definition is written for the route: ${JSON.stringify(agents)}`);
      assert.notEqual(agents[name].prompt ?? "", "");
      assert.notEqual(agents[name].description ?? "", "");
      assert.deepEqual(agents[name].tools, ["mcp__bvn__echo"]);
    }
    {
      // The block says what the recorded runs showed, and nothing they did not run: the host runs the leading mode and carries the subagents of the
      // library, a session sets nothing of its own, the definition carries the model, the effort and the prompt, a start rewritten into the background
      // returns at once, and every recorded host ran on haiku.
      const block = facts().process;
      assert.ok(block, "claude_code_cli has no process block");
      assert.equal(block.mode, "mcp");
      assert.deepEqual(block.carries, ["subagents"]);
      assert.deepEqual(block.per_session ?? [], [], "the CLI has no session of its own to open");
      assert.deepEqual([...block.host.subagent_fields].sort(), ["effort", "model", "system_prompt"]);
      assert.equal(block.host.background, true, "a start rewritten into the background returns at once");
      assert.ok(!("model_switch" in block.host), "no coordinator agent sits in the host's conversation, so nothing switches its model");
      assert.notEqual(block.one_model_per_process, true);
      assert.equal(block.host.model, "haiku", "the host's own conversation is asked nothing and runs on haiku, as every recorded host session ran");
      assert.equal(block.host.continues, true);
    }
    {
      // The MCP request carries the hook's call id, the hook runs under the shell the CLI's own Bash tool uses, the session is one process that takes many
      // turns as stream-json lines, and a message written mid-turn joins the running turn.
      const { mcp } = facts();
      assert.equal(mcp.pairing, "call-id");
      assert.equal(mcp.hook_shell, "posix_sh");
      assert.equal(mcp.process, "kept");
      assert.equal(mcp.framing, "lines");
      assert.equal(mcp.prompt_via, "stdin");
      assert.equal(mcp.mid_turn_messages, false);
      assert.equal(mcp.hook_fail.exit_code, 2);
    }
    {
      // The capture's note says the MCP request carries the hook's call id in its _meta as claudecode/toolUseId: the block names that member.
      const { mcp } = facts();
      assert.equal(mcp.pairing, "call-id");
      assert.equal(mcp.pairing_meta, "claudecode/toolUseId");
    }
    {
      // The conversation mode is served and proven by its recordings: the mark is set, the mode takes context after a tool ran as the text mode does, and
      // the facts cite the recordings.
      const { modes, sources } = facts();
      const mode = modes.conversation;
      assert.equal(mode.served, "proven");
      assert.equal(mode.after_tool, true);
      assert.notEqual(mode.hook_shell ?? "", "");
      const served = sources["modes.conversation.served"];
      assert.ok(served);
      for (const proof of ["conversation.ndjson", "conversation_input.ndjson", "conversation_tools.ndjson", "conversation_hooks.ndjson"]) assert.ok(has(served, proof), `modes.conversation.served does not name ${proof}`);
      assert.ok(!has(served, "Unproven"), served);
      assert.ok(!has(served, "no two-turn run is recorded"), served);
      for (const edited of ["conversation_tools.ndjson", "conversation_hooks.ndjson"]) assert.ok(has(sources["fixtures.hand_edited"], edited), `fixtures.hand_edited does not name ${edited}`);
    }
    {
      // The init's capability list holds the vendor's own names: a name that reads like an id is still the vendor's.
      const text = recorded("text.ndjson");
      assert.ok(has(text, '"msg_lifecycle_v1"'));
      assert.ok(!has(text, "MESSAGE-ID_v1"));
    }
    {
      // Every call the model made in the recordings was caught by a hook, and the two name it alike: each hook input of the calls recorded has its
      // tool-use block in one of the streams, with the very id.
      const inStreams = new Set();
      for (const file of ["text.ndjson", "text_files.ndjson", "text_subagent.ndjson"]) {
        for (const line of recordedJson(file)) {
          if (line.type !== "assistant") continue;
          for (const block of line.message.content) if (block.type === "tool_use") inStreams.add(block.id);
        }
      }
      let before = 0;
      for (const input of recordedJson("text_hooks.ndjson")) {
        if (input.hook_event_name !== "PreToolUse") continue;
        before += 1;
        assert.ok(inStreams.has(input.tool_use_id), `${input.tool_name} has no tool-use block in the streams`);
      }
      assert.ok(before >= 15);
    }
  }));

// Two plain calls on two routes of different models ride the one host: each is an order of its own naming its model's definition, and the
// second is written while the first runs.
test("ClaudeCodeCli.TwoCarriedCallsAtOnceEachRunOnTheirOwnModel", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const agents = await definitionsOf(rig);
    const low = definitionNamedFor(agents, "haiku", "low");
    const high = definitionNamedFor(agents, "sonnet", "high");
    assert.ok(low !== "" && high !== "" && low !== high);
    rig.call("FIRST-WORDS", carriedTurn("cc-low", "haiku", "low", "FIRST-WORDS"));
    await child.awaitLines(2);
    rig.call("SECOND-WORDS", carriedTurn("cc-high", "sonnet", "high", "SECOND-WORDS"));
    // One order is out at a time: the second is written once the first one's outcome is read.
    const decided = await startOf(rig, child, "TOOL-USE-71", messagesWritten(child)[1]);
    assert.equal(decisionOf(decided), "allow", JSON.stringify(decided));
    child.line(JSON.stringify(outcomeLine("TOOL-USE-71", "AGENT-71")));
    await child.awaitLines(3);
    const [first, second] = messagesWritten(child).slice(1);
    assert.equal(agentOf(first), low);
    assert.equal(agentOf(second), high);
    assert.ok(orderOf(first).text.endsWith("FIRST-WORDS"), first);
    assert.ok(orderOf(second).text.endsWith("SECOND-WORDS"), second);
    const then = await startOf(rig, child, "TOOL-USE-72", second);
    assert.equal(decisionOf(then), "allow", JSON.stringify(then));
  }));

// Claude Code's routes keep their conversation: its one host process continues a subagent it started, so the calls of one piece of work ride one
// context.
test("ClaudeCodeCli.ItsRoutesKeepTheirConversation", async () => {
  const { engine } = await loadPlugin({});
  try {
    const asked = engine.routes(5000);
    const child = await engine.nextSpawn();
    child.line(recorded("status.json"));
    const told = engine.told.length + 1;
    child.exit(0);
    await engine.awaitTold(told);
    const routes = (await asked).body.routes;
    assert.notEqual(routes.length, 0);
    for (const route of routes) assert.equal(route.keeps_conversation, true, `${route.key} starts a new subagent for every call of one piece of work`);
  } finally {
    engine.stop();
  }
});

/** The first turn of a named conversation, started and finished by the made-up Claude: the host is asked to start the subagent, the start is
 *  admitted, the subagent says @p said and ends and the host's turn ends. */
async function finishFirstTurn(rig, child, name, route, model, effort, words, task, use, said) {
  const one = rig.call(words, carriedTurn(route, model, effort, words, { conversation: name }));
  await child.awaitLines(2);
  const started = await startOf(rig, child, use, messagesWritten(child).at(-1));
  assert.equal(decisionOf(started), "allow", JSON.stringify(started));
  line(child, taskStarted(task, use));
  line(child, outcomeLine(use, task));
  line(child, subagentSays(task, `claude-${model}-5-5`, said));
  line(child, taskDone(task, use));
  line(child, hostResult());
  const body = (await one).body;
  assert.equal(body.error, "", body.error);
  return body;
}

// A later turn of a named conversation continues the subagent its first turn started: the order names that subagent and holds the later
// turn's words alone (the subagent holds the earlier ones), and the send the mod makes of it is allowed.
test("ClaudeCodeCli.ANamedConversationsLaterTurnContinuesItsSubagent", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await finishFirstTurn(rig, child, "plan#1/A", "cc-high", "sonnet", "high", "FIRST-WORDS", "AGENT-81", "TOOL-USE-81", "FIRST-ANSWER");
    rig.call("SECOND-WORDS", carriedTurn("cc-high", "sonnet", "high", "SECOND-WORDS", { conversation: "plan#1/A" }));
    await child.awaitLines(3);
    const later = messagesWritten(child).at(-1);
    const order = orderOf(later);
    assert.equal(order.do, "continue", later);
    assert.equal(order.id, "AGENT-81");
    assert.ok(order.text.endsWith("SECOND-WORDS"), later);
    assert.ok(!order.text.includes("FIRST-WORDS"), `the subagent was given again what it already holds: ${order.text}`);
    const decided = await startOf(rig, child, "TOOL-USE-82", later);
    assert.equal(decisionOf(decided), "allow", JSON.stringify(decided));
  }));

// The cost a result reports is the process's running total: each result of the host's own conversation reports its own share, one of a turn
// the CLI began on a subagent's end included, and the shares add up to what the process spent.
test("ClaudeCodeCli.EachResultsCostIsItsOwnShareOfTheProcessTotalOnTheHostSession", async () => {
  const lines = [{ total_cost_usd: 0.001 }, { total_cost_usd: 0.0025, origin: { type: "task-notification" } }]
    .map((one) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", usage: {}, ...one }));
  const events = await withPlugin({}, ({ engine }) => runVendor(engine, `let state = { mode: "mcp", server: "bvn" };
const events = [];
for (const line of ${JSON.stringify(lines)}) {
  const read = v.cliLine({ line, state });
  state = read.state;
  for (const event of read.events) events.push(event);
}
globalThis.bvnCase = JSON.stringify(events);`));
  const shares = events.filter((one) => one.name === "usage").map((one) => one.cost_usd);
  assert.equal(shares.length, 2, JSON.stringify(events));
  assert.ok(Math.abs(shares[0] - 0.001) < 1e-12 && Math.abs(shares[1] - 0.0015) < 1e-12, `the costs reported are ${JSON.stringify(shares)}`);
});

// A coordinator agent and a plain call share the one process: the coordinator agent starts the host and a plain call that comes after it is a
// subagent of that same host, not a process of its own.
test("ClaudeCodeCli.ACoordinatorAgentAndAPlainCallShareTheOneProcess", () =>
  // Both calls' entries are what the engine says the roles use, so the one host starts with a definition for each.
  withHost({ settings: {}, roleRoutes: { routes: [
    { role: "file_worker", route: "", model: "haiku", provider: "claude_code_cli", effort: "low", tools: ["echo"], cache_lifetime_s: 300 },
    { role: "file_worker", route: "", model: "sonnet", provider: "claude_code_cli", effort: "", tools: ["echo"], cache_lifetime_s: 300 }] } }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("reply with the word ready", { agent: "x" });
    await child.awaitLines(2);
    assert.equal(rig.children.length, 1, "the plain call started a process of its own");
    const messages = messagesWritten(child);
    assert.equal(messages.length, 2);
    assert.notEqual(agentOf(messages[1]), "", `the plain call was not asked of the host as a start of a subagent: ${messages[1]}`);
  }));

// A host a plain call starts is written one line, the order that starts the call's subagent.
test("ClaudeCodeCli.AHostAPlainCallStartsWritesNoFirstMessage", () =>
  withHost({ settings: {} }, async (rig) => {
    rig.call("THE-CALLERS-OWN-WORDS", { agent: "x" });
    const child = await rig.process(0);
    await child.awaitLines(1);
    await rig.settle();
    const lines = child.lines();
    assert.equal(lines.length, 1, "the start wrote more than the order");
    const order = orderOf(lines[0].message.content);
    assert.equal(order.do, "start", JSON.stringify(lines[0]));
    assert.ok(order.text.includes("THE-CALLERS-OWN-WORDS"), order.text);
  }));

// A host a plain call starts names no server of Beethoven's in its own server file (its prompt holds none of the tools), and every definition it was
// started with lists its role's tools as the CLI names them and holds the server inline, with the relay's own words and the tools the engine lists a
// connection (a connection that names none is listed nothing, and the CLI's init line then held none of the server's tools and refused each subagent).
test("ClaudeCodeCli.AHostAPlainCallStartsNamesNoServerAndEveryDefinitionHoldsItsOwn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.call("THE-CALLS-OWN-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CALLS-OWN-WORDS"));
    const child = await rig.process(0);
    const dir = child.argv[child.argv.indexOf("--settings") + 1].replace(/\/settings\.json$/, "");
    const servers = await rig.jsonFile(0, "mcp.json");
    assert.deepEqual(Object.keys(servers.mcpServers ?? {}), [], `the host a plain call started names a server: ${JSON.stringify(servers)}`);
    const agents = await definitionsOf(rig);
    assert.ok(Object.keys(agents).length > 0, "the host was started with no definition");
    for (const [name, entry] of Object.entries(agents)) {
      assert.ok(entry.tools.length > 0, `${name} lists no tool it can use`);
      assert.deepEqual(entry.tools, ["mcp__bvn__echo"], `${name} lists other than one tool for each tool the start lists: ${JSON.stringify(entry)}`);
      for (const tool of entry.tools) assert.ok(tool.startsWith("mcp__bvn__"), `${name} lists ${tool}, which is not the server's`);
      const command = /^\s+command:\s*(".*")\s*$/m.exec(entry.text);
      const args = /^\s+args:\s*(\[.*\])\s*$/m.exec(entry.text);
      assert.ok(command && args, `${name} holds no inline server: ${entry.text}`);
      assert.ok(JSON.parse(command[1]).endsWith("bvn_relay"), command[1]);
      assert.deepEqual(JSON.parse(args[1]), ["mcp", "--conf", `${dir}/bvn_relay.json`, "--tools", "echo"]);
    }
  }));

// A host a coordinator agent starts runs on the facts' model with no effort and no prompt of anyone's: the coordinator agent's system
// prompt and words reach the CLI only in the order for its subagent.
test("ClaudeCodeCli.AHostACoordinatorAgentStartsRunsOnTheHostsOwnPromptAndModel", () =>
  withHost({ settings: {} }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const system = await rig.file(0, "system.md");
    assert.ok(!system.includes("begin the day"), `the host was started on the coordinator agent's words: ${system}`);
    assert.equal(child.argv[child.argv.indexOf("--model") + 1], "haiku", "the host does not run on its own model");
    assert.ok(!child.argv.includes("--effort"), "the host was given an effort");
    const messages = messagesWritten(child);
    assert.equal(messages.length, 1);
    assert.equal(orderOf(messages[0]).do, "start", messages[0]);
  }));

// The prompt a carried call's subagent is started on holds the call's context segments in their place: the context leads the call's own words, in
// the order for its start.
test("ClaudeCodeCli.ACarriedCallsPromptHoldsItsContext", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const segment = { id: "note:context", type: "Note", text: "SEGMENT-FACT-123" };
    rig.call("THE-CALLS-OWN-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CALLS-OWN-WORDS", {
      messages: [{ role: "user", content: `${segment.text}\n\nTHE-CALLS-OWN-WORDS`, text: "THE-CALLS-OWN-WORDS", segments: [segment] }] }));
    await child.awaitLines(2);
    const content = messagesWritten(child)[1];
    assert.notEqual(agentOf(content), "", content);
    const printed = await startOf(rig, child, "TOOL-USE-31", content);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const prompt = orderOf(content).text;
    assert.ok(prompt.includes("SEGMENT-FACT-123"), `the call's context is not in its subagent's prompt: ${prompt}`);
    assert.ok(prompt.includes("THE-CALLS-OWN-WORDS"), prompt);
    assert.ok(prompt.indexOf("SEGMENT-FACT-123") < prompt.indexOf("THE-CALLS-OWN-WORDS"), "the context does not lead the call's words");
  }));

