// The host conversation: one process that carries every agent as a subagent, replayed from the recorded process runs and driven by hand.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin on the product's facts (the host block in place) with the routes the recorded runs carried, brings the host up
// the way a coordinator agent's first turn does, and plays the made-up Claude on the process's lines. A recorded run is replayed by
// ClaudeReplay (tests/rig.mjs): the CLI's lines are printed as recorded, each line the recording's driver wrote is held to the line the library
// wrote, and each recorded hook input is sent at its moment.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CARRIED_PROMPT, ClaudeReplay, agentOf, bringUpHost, carriedTurn, controlsWritten, decisionOf, definitionNamedFor, definitionsOf, expectStartAnswer,
  facts, initLine, messagesWritten, mintedTicketOf, recorded, recordedJson, recordedLines, resultLine, startOf, subagentSays, taskDone, taskStarted, ticketOf, toolResultLine,
  toolUseLine, updatedOf, withHost,
} from "./rig.mjs";
import { loadPlugin } from "./harness.mjs";

const line = (child, object) => child.line(JSON.stringify(object));
const has = (whole, part) => whole.includes(part);
/** A barrier on the plugin's lane: answered once everything queued before it was handled. */
const barrier = (rig) => rig.engine.ask("account", "status", {});
const TOOLS = ["Task", "mcp__bvn__echo", "mcp__bvn__slow"];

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
    assert.ok(!args.includes("--plugin-dir"), "the agents were given as a plugin folder");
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
      assert.equal(block.host.relay_models[0], "haiku", "the relay's cheapest candidate is haiku, as every recorded host session ran");
      assert.ok(!("model" in block.host), "the relay's model is chosen from its candidates and the account, not fixed by the facts");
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

// Each subagent's text is forwarded as a line naming it: the carried call's reply is that text, and it arrives before the call that started the
// subagent ends.
test("ClaudeCodeCli.HostReplayEachSubagentsTextForwardedAsALineNamingIt", () =>
  withHost({ second: "haiku" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const high = definitionNamedFor(await definitionsOf(rig), "haiku", "high");
    assert.notEqual(high, "");
    const replay = new ClaudeReplay("process_c4d_forwarded_text");
    replay.skipWritten(1);
    replay.mapName("bvn_2", high);
    const call = rig.call(CARRIED_PROMPT, carriedTurn("cc-high", "haiku", "high", CARRIED_PROMPT));
    await replay.play(rig, child);
    const answer = (await call).body;
    assert.equal(answer.error, "", answer.error);
    assert.equal(answer.content, "CC1-DONE CC1-SUB-ECHO");
    assert.ok(replay.played.length >= 1);
    expectStartAnswer(replay.played[0], CARRIED_PROMPT);
  }));

// A start rewritten onto the definition its call is for, its model in the input: the host is asked to start the subagent by a ticket, its start is
// rewritten onto the definition and the words the carried call was given, and the subagent's usage is its model's share of the result while it ran,
// the host's own usage taken off since the host runs the same model.
test("ClaudeCodeCli.HostReplayAStartRewrittenOntoAnotherDefinitionItsModelInTheInput", () =>
  withHost({ second: "haiku" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const high = definitionNamedFor(await definitionsOf(rig), "haiku", "high");
    assert.notEqual(high, "");
    const replay = new ClaudeReplay("process_c4b_rewrite");
    replay.skipWritten(1);
    replay.mapName("bvn_2", high);
    const call = rig.call(CARRIED_PROMPT, carriedTurn("cc-high", "haiku", "high", CARRIED_PROMPT));
    await replay.play(rig, child);
    const answer = (await call).body;
    assert.equal(answer.error, "", answer.error);
    assert.equal(answer.content, "CC1-DONE CC1-SUB-ECHO", "the subagent's reply was not the call's answer");
    assert.ok(replay.played.length >= 2);
    expectStartAnswer(replay.played[0], CARRIED_PROMPT);
    assert.equal(decisionOf(replay.played[1].answer), "allow", "the subagent's call of the server was refused");
    // The subagent's figures are those of its own assistant lines (one message here), whole input first: 2 fresh, none read, 1,564 written; 24 out.
    // They ride the call's answer and are filed with it by the host, not by the plugin.
    assert.equal(answer.prompt_tokens, 2 + 1564);
    assert.equal(answer.cached_tokens, 0);
    assert.equal(answer.cache_written_tokens, 1564);
    assert.equal(answer.completion_tokens, 24);
  }));

// A background start returns at once and its call stays open until the subagent ends: the host's turn ends while the subagent runs, nothing is
// written to stop it and nothing is killed.
test("ClaudeCodeCli.HostReplayABackgroundStartReturnsAtOnceAndItsCallStaysOpen", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const high = definitionNamedFor(await definitionsOf(rig), "sonnet", "high");
    assert.notEqual(high, "");
    const replay = new ClaudeReplay("process_c4c_background");
    replay.skipWritten(1);
    replay.mapName("bvn_2", high);
    let done = false;
    const call = rig.call(CARRIED_PROMPT, carriedTurn("cc-high", "sonnet", "high", CARRIED_PROMPT));
    call.then(() => { done = true; }).catch(() => {});
    await replay.playUntilInput(rig, child);
    await replay.takeInput(child);
    // The host's turn ends while the subagent runs, so the carried call is still open.
    await replay.playUntilInput(rig, child);
    await rig.settle();
    await barrier(rig);
    assert.equal(done, false, "the background subagent's call ended with its start's acknowledgement");
    assert.deepEqual(controlsWritten(child, "interrupt"), [], "an interrupt was written while a carried subagent runs");
    assert.equal(child.killed, false);
  }));

// A carried call's usage is its subagent's own: the subagent's end brings a host turn nobody asked for, which ends no turn; the call ends once,
// after the host's turn and after its subagent's text; the subagent's usage is its model's share of each result while it ran, the host's own taken
// off where the host runs the same model. (The recording holds two subagents; the library holds the second request until the first turn ends, so the
// second is cut.)
test("ClaudeCodeCli.HostReplayACarriedCallsUsageIsItsSubagentsOwn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const replay = new ClaudeReplay("process_c4a_two_at_once");
    replay.skipWritten(1);
    replay.dropNaming(["AGENT-02", "TOOL-USE-03", "TOOL-USE-04", "T-c3a00002"]);
    const first = rig.call("FIRST-WORDS", carriedTurn("cc-low", "haiku", "low", "FIRST-WORDS"));
    await replay.playUntilInput(rig, child);
    await replay.takeInput(child);
    await replay.play(rig, child);
    const answer = (await first).body;
    assert.equal(answer.error, "", answer.error);
    // The subagent's figures are the sum of its own assistant lines (two messages): the whole input of each, what was read, and the output each line reports.
    assert.equal(answer.prompt_tokens, (2 + 898 + 665) + (2 + 1563 + 105));
    assert.equal(answer.cached_tokens, 898 + 1563);
    assert.equal(answer.cache_written_tokens, 665 + 105);
    assert.equal(answer.completion_tokens, 24 + 8);
  }));

// Two plain calls on two routes of different models ride the one host: each start is rewritten onto its own model's definition, and the second
// request is written after the first turn ends (a request written while a turn runs is held).
test("ClaudeCodeCli.TwoCarriedCallsAtOnceEachRunOnTheirOwnModel", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const agents = await definitionsOf(rig);
    const low = definitionNamedFor(agents, "haiku", "low");
    const high = definitionNamedFor(agents, "sonnet", "high");
    assert.ok(low !== "" && high !== "" && low !== high);
    rig.call("FIRST-WORDS", carriedTurn("cc-low", "haiku", "low", "FIRST-WORDS"));
    await child.awaitLines(2);
    const firstLine = messagesWritten(child)[1];
    assert.equal(agentOf(firstLine), low);
    rig.call("SECOND-WORDS", carriedTurn("cc-high", "sonnet", "high", "SECOND-WORDS"));
    await barrier(rig);
    assert.equal(messagesWritten(child).length, 2, "the second request was written into the turn that runs");
    // The first start is rewritten onto the haiku definition, and its subagent starts.
    const first = await startOf(rig, child, "TOOL-USE-71", firstLine);
    assert.equal(decisionOf(first), "allow", JSON.stringify(first));
    assert.equal(updatedOf(first).subagent_type, low);
    assert.equal(updatedOf(first).model, "haiku");
    assert.ok(updatedOf(first).prompt.endsWith("FIRST-WORDS"));
    line(child, taskStarted("AGENT-71", "TOOL-USE-71"));
    await rig.settle();
    // The first turn ends; the held request is written then, as a turn of its own.
    line(child, resultLine("started"));
    await child.awaitLines(3);
    const secondLine = messagesWritten(child)[2];
    assert.equal(agentOf(secondLine), high);
    const second = await startOf(rig, child, "TOOL-USE-72", secondLine);
    assert.equal(decisionOf(second), "allow", JSON.stringify(second));
    assert.equal(updatedOf(second).subagent_type, high);
    assert.equal(updatedOf(second).model, "sonnet");
    assert.ok(updatedOf(second).prompt.endsWith("SECOND-WORDS"));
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
  line(child, toolResultLine(use, "Async agent launched successfully."));
  line(child, subagentSays(task, `claude-${model}-5-5`, said));
  line(child, taskDone(task, use));
  line(child, resultLine("relayed"));
  const body = (await one).body;
  assert.equal(body.error, "", body.error);
  return body;
}

/** A later turn of the named conversation: the host is asked to continue the subagent @p task, and the continue's hook is answered. */
async function continueTurn(rig, child, name, route, model, effort, words, task, use, written) {
  const next = rig.call(words, carriedTurn(route, model, effort, words, { conversation: name }));
  await child.awaitLines(written);
  const later = messagesWritten(child).at(-1);
  assert.ok(later.includes(task), `the later turn did not ask the host to continue the subagent its first turn started: ${later}`);
  assert.equal(agentOf(later), "", `the later turn asked the host for a new subagent: ${later}`);
  const ticket = mintedTicketOf(later);
  assert.notEqual(ticket, "", later);
  const sendInput = { to: task, message: ticket };
  line(child, toolUseLine(use, "SendMessage", sendInput));
  await rig.settle();
  const continued = await rig.hook(0, { hook_event_name: "PreToolUse", tool_name: "SendMessage", tool_use_id: use, tool_input: sendInput });
  return { next, continued };
}

// A later turn of a named conversation continues the subagent its first turn started: the host is asked to send that subagent the ticket of the
// later turn, and the continue's hook is answered with the later turn's words alone (the subagent holds the earlier ones), sent to the same subagent.
test("ClaudeCodeCli.ANamedConversationsLaterTurnContinuesItsSubagent", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await finishFirstTurn(rig, child, "plan#1/A", "cc-high", "sonnet", "high", "FIRST-WORDS", "AGENT-81", "TOOL-USE-81", "FIRST-ANSWER");
    const { continued } = await continueTurn(rig, child, "plan#1/A", "cc-high", "sonnet", "high", "SECOND-WORDS", "AGENT-81", "TOOL-USE-82", 3);
    assert.equal(decisionOf(continued), "allow", JSON.stringify(continued));
    assert.equal(updatedOf(continued).to, "AGENT-81");
    const words = updatedOf(continued).message;
    assert.ok(words.endsWith("SECOND-WORDS"), JSON.stringify(continued));
    assert.ok(!words.includes("FIRST-WORDS"), `the subagent was given again what it already holds: ${words}`);
  }));

// A request asked for while a host turn nobody asked for runs (the CLI began it on a background subagent's end) is held until that turn has ended:
// a line written while it runs would join it, and its one result, the host's own, would end no turn of the request's. The held request is written
// once the host's own turn is over, and that turn answers no one.
test("ClaudeCodeCli.ARequestAskedForWhileAHostTurnNobodyAskedForRunsIsHeldUntilItEnds", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const lines = recordedLines("process_c4a_two_at_once.ndjson").map((one) => JSON.parse(one));
    const init = lines.filter((one) => one.type === "system" && one.subtype === "init").at(-1);
    const result = lines.filter((one) => one.type === "result").at(-1);
    assert.ok(init && result);
    // The CLI begins a turn of its own, and a plain call's request is asked for while it runs.
    line(child, init);
    await rig.settle();
    let done = false;
    const call = rig.call("THE-CALLS-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CALLS-WORDS"));
    call.then(() => { done = true; }).catch(() => {});
    await barrier(rig);
    assert.equal(messagesWritten(child).length, 1, "a request asked for while a host turn nobody asked for runs was written into it");
    // The turn nobody asked for ends: it answers no one, and the held request is written now.
    line(child, result);
    await child.awaitLines(2);
    await barrier(rig);
    assert.equal(done, false, "the turn nobody asked for answered the held request");
  }));

/** Each host turn nobody asked for (the CLI begins one on each background subagent's end, and its result names a task notification as its origin)
 *  ends as the host's own: it ends no coordinator's turn and no call's, so every asked turn still answers its call. */
async function expectUnaskedTurnsEndAsTheHostsOwn(stem, calls, dropSecond, replayLater, firstText = undefined) {
  await withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const replay = new ClaudeReplay(stem);
    replay.skipWritten(1);
    if (dropSecond) replay.dropNaming(["AGENT-02", "TOOL-USE-03", "TOOL-USE-04", "T-c3a00002"]);
    const sent = [];
    for (let at = 0; at < calls; at += 1) {
      await replay.playUntilInput(rig, child);
      if (at > 0 && sent.length > 0) await sent.at(-1);
      sent.push(rig.call(`WORDS-${at}`, carriedTurn("cc-high", "sonnet", "high", `WORDS-${at}`)));
      await replay.takeInput(child);
      if (at > 0 && !replayLater) {
        const later = messagesWritten(child).at(-1);
        assert.notEqual(agentOf(later), "", `the later turn was not asked as a start of a subagent: ${later}`);
        assert.notEqual(ticketOf(later), "", later);
        sent.pop();
        const first = (await sent.at(-1)).body;
        assert.equal(first.error, "");
        if (firstText !== undefined) assert.equal(first.content, firstText, "the first carried turn's reply was not its subagent's answer");
        return;
      }
    }
    await replay.play(rig, child);
    for (const call of sent) assert.equal((await call).body.error, "");
  });
}

test("ClaudeCodeCli.EachHostTurnNobodyAskedForEndsAsTheHostsOwnTwoAtOnce", () => expectUnaskedTurnsEndAsTheHostsOwn("process_c4a_two_at_once", 1, true, true));
test("ClaudeCodeCli.EachHostTurnNobodyAskedForEndsAsTheHostsOwnAContinuedAgent", () => expectUnaskedTurnsEndAsTheHostsOwn("process_c4e_continue", 2, false, false, "NOTED"));

// The cost a result reports is the process's running total: a host process reports each result's own share, a turn nobody asked for included, and
// the costs reported add up to what the process spent. The capture's costs were scrubbed to 0, so its three results are priced here.
test("ClaudeCodeCli.EachResultsCostIsItsOwnShareOfTheProcessTotalOnTheHostSession", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const priced = [0.001, 0.0025, 0.004];
    const { child } = await bringUpHost(rig);
    const replay = new ClaudeReplay("process_c4a_two_at_once");
    replay.skipWritten(1);
    replay.dropNaming(["AGENT-02", "TOOL-USE-03", "TOOL-USE-04", "T-c3a00002"]);
    replay.priceResults(priced);
    const first = rig.call("FIRST-WORDS", carriedTurn("cc-low", "haiku", "low", "FIRST-WORDS"));
    await replay.playUntilInput(rig, child);
    await replay.takeInput(child);
    await replay.play(rig, child);
    await first;
    // The call ends at its subagent's end, but the results the capture prints after that line may still be queued for the library: a round trip
    // through the vendor's VM behind all of the process's output reads the sum once every printed line has been folded.
    await rig.settle();
    await barrier(rig);
    const sum = rig.engine.usage.reduce((total, record) => total + (record.cost_usd ?? 0), 0);
    assert.ok(Math.abs(sum - priced.at(-1)) < 1e-12, `the costs reported add up to ${sum}, not what the process spent`);
  }));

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

// A host a plain call starts is given no word of the call: the one line the library writes is the request to start the subagent, with its ticket,
// and the call's own words ride the start's answer and never the line.
test("ClaudeCodeCli.AHostAPlainCallStartsWritesNoFirstMessage", () =>
  withHost({ settings: {} }, async (rig) => {
    rig.call("THE-CALLERS-OWN-WORDS", { agent: "x" });
    const child = await rig.process(0);
    await child.awaitLines(1);
    await rig.settle();
    const lines = child.lines();
    assert.equal(lines.length, 1, "the start wrote more than the request to start the subagent");
    const content = lines[0].message.content;
    assert.notEqual(agentOf(content), "", content);
    assert.notEqual(ticketOf(content), "", content);
    assert.ok(!content.includes("THE-CALLERS-OWN-WORDS"), "the call's words were written as the host's first message");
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

// A host a coordinator agent starts runs on the host's own prompt and model, with no word of the coordinator agent: the coordinator agent's system
// prompt and words reach the CLI only as the prompt of the subagent the host starts for it.
test("ClaudeCodeCli.AHostACoordinatorAgentStartsRunsOnTheHostsOwnPromptAndModel", () =>
  withHost({ settings: {} }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const system = await rig.file(0, "system.md");
    assert.ok(system.includes("You are Beethoven's host session"), system);
    assert.ok(!system.includes("be brief"), `the host was started on the coordinator agent's system prompt: ${system}`);
    assert.equal(child.argv[child.argv.indexOf("--model") + 1], "haiku", "the host does not run on its own model");
    const messages = messagesWritten(child);
    assert.equal(messages.length, 1);
    assert.ok(!messages[0].includes("begin the day"), `the coordinator agent's words were written as a message of the host: ${messages[0]}`);
  }));

// The prompt a carried call's subagent is started on holds the call's context segments in their place: the context leads the call's own words, in
// the answer to the start's hook.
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
    const prompt = updatedOf(printed).prompt;
    assert.ok(prompt.includes("SEGMENT-FACT-123"), `the call's context is not in its subagent's prompt: ${prompt}`);
    assert.ok(prompt.includes("THE-CALLS-OWN-WORDS"), prompt);
    assert.ok(prompt.indexOf("SEGMENT-FACT-123") < prompt.indexOf("THE-CALLS-OWN-WORDS"), "the context does not lead the call's words");
  }));

// A request held behind a host turn is written when the host is free, never into a turn that has just begun. The host ends its turn without
// starting the first request's subagent, so that request is asked once more, which begins a turn; the request that was held behind the first turn
// stays held behind this one (a message written while a turn runs joins that turn and shares its one result), and is written when it ends.
test("ClaudeCodeCli.ARequestHeldBehindAHostTurnIsNotWrittenIntoTheTurnThatBeginsAtItsEnd", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.call("FIRST-CALLS-WORDS", carriedTurn("cc-high", "sonnet", "high", "FIRST-CALLS-WORDS"));
    const child = await rig.process(0);
    await child.awaitLines(1);
    rig.call("SECOND-CALLS-WORDS", carriedTurn("cc-low", "haiku", "low", "SECOND-CALLS-WORDS"));
    await barrier(rig);
    assert.equal(child.lines().length, 1, "the second request was written into the host's running turn");
    line(child, resultLine("nothing started"));
    await child.awaitLines(2);
    await barrier(rig);
    assert.equal(child.lines().length, 2, "the request held behind the first turn was written into the turn that had just begun");
    line(child, resultLine("nothing started"));
    await child.awaitLines(3);
  }));

/** The result of a turn the CLI began itself on a background subagent's end: it names a task notification as its origin. */
const notificationResultLine = () => ({ ...resultLine("noted"), origin: { type: "task-notification" } });

// A turn the CLI began on a subagent's end is the host's own even when a request's line was written just before it began: the line was written to
// a free host, the CLI took the subagent's end first, and the result of that turn names the task notification as its origin. It is not the turn of
// the written line, so the request is not counted as missed: it is not written again and its call does not fail, however many such turns end before
// the host reaches the line. When the host reads the line and starts the subagent, the start is admitted.
test("ClaudeCodeCli.ATurnTheCliBeganOnASubagentsEndIsNotTheTurnOfALineWrittenJustBeforeIt", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    let done = false;
    const call = rig.call("CARRIED-WORDS", carriedTurn("cc-low", "haiku", "low", "CARRIED-WORDS"));
    call.then(() => { done = true; }).catch(() => {});
    await child.awaitLines(2);
    const asked = messagesWritten(child).at(-1);
    assert.notEqual(ticketOf(asked), "", asked);
    for (let own = 1; own <= 2; own += 1) {
      line(child, initLine("claude-haiku-5-5", TOOLS));
      line(child, notificationResultLine());
      await rig.settle();
      await barrier(rig);
      assert.equal(child.lines().length, 2, `the result of the CLI's own turn number ${own} was taken for the end of the written line's turn`);
      assert.equal(done, false, `the result of the CLI's own turn number ${own} failed the call`);
    }
    line(child, initLine("claude-haiku-5-5", TOOLS));
    const decided = await startOf(rig, child, "TOOL-USE-LATE", asked);
    assert.equal(decisionOf(decided), "allow", `the start the host made when it reached the line was not admitted: ${JSON.stringify(decided)}`);
  }));
