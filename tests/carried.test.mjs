// What the host admits of a carried subagent (its start, its calls of Beethoven's server, a start nobody asked for) and the coordinator agents the host
// session carries as ordinary conversations.
// SPDX-License-Identifier: Apache-2.0
//
// Each case brings the host up the way a coordinator agent's first turn does (tests/rig.mjs bringUpHost) and plays the made-up Claude by hand.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agentOf, bringUpHost, carriedTurn, decisionOf, definitionNamedFor, definitionsOf, messagesWritten, mintedTicketOf, recordedJson, resultLine, startOf,
  subagentSays, taskDone, taskStarted, ticketOf, toolResultLine, toolUseLine, updatedOf, withHost,
} from "./rig.mjs";

const line = (child, object) => child.line(JSON.stringify(object));
const hookOf = (rig, use, tool, input, agent) => rig.hook(0, { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: use, tool_input: input, ...(agent ? { agent_id: agent } : {}) });

// A carried call's subagent is started on the definition its call is for: the host is asked to start the subagent by a ticket, and the start's hook is
// answered with the definition's name, the words the call was given, the definition's model and the background flag (a start in the background
// returns at once).
test("ClaudeCodeServed.ACarriedSubagentsStartIsRewrittenOntoItsDefinition", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    const content = messagesWritten(child)[1];
    const agent = agentOf(content);
    assert.notEqual(agent, "", content);
    assert.equal(agent, definitionNamedFor(await definitionsOf(rig), "sonnet", "high"), "the host is asked for another definition");
    const printed = await startOf(rig, child, "TOOL-USE-41", content);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const updated = updatedOf(printed);
    assert.equal(updated.subagent_type, agent);
    assert.ok(updated.prompt.endsWith("THE-CARRIED-WORDS"), JSON.stringify(printed));
    assert.equal(updated.model, "sonnet");
    assert.equal(updated.run_in_background, true, JSON.stringify(printed));
  }));

// The start of a carried subagent on a route whose model is a full model id is answered with an input the CLI's subagent tool takes. Claude Code
// checks a hook's updatedInput against the tool's own input schema and, when it fails, runs nothing; the Agent tool's model member takes only the words
// its schema lists (sonnet, opus, haiku and fable): an answer whose model is any other word is a start the CLI never runs.
test("ClaudeCodeServed.ACarriedStartOnAFullModelIdIsAnsweredWithAnInputTheAgentToolTakes", () =>
  withHost({ second: "claude-opus-5-5" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "claude-opus-5-5", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    const content = messagesWritten(child)[1];
    const agent = agentOf(content);
    assert.notEqual(agent, "", content);
    assert.equal(agent, definitionNamedFor(await definitionsOf(rig), "claude-opus-5-5", "high"), "the host is asked for another definition");
    const recorded = recordedJson("process_c4b_rewrite_hooks.ndjson");
    const input = JSON.parse(JSON.stringify(recorded[0].input));
    assert.equal(input.tool_name, "Agent", "the recording's first hook is not the host's start");
    input.tool_input = { ...input.tool_input, subagent_type: agent, prompt: ticketOf(content), description: ticketOf(content) };
    line(child, toolUseLine(input.tool_use_id, "Agent", input.tool_input));
    await rig.settle();
    const printed = await rig.hook(0, input);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const updated = updatedOf(printed);
    assert.equal(updated.subagent_type, agent, JSON.stringify(printed));
    if ("model" in updated) assert.ok(["sonnet", "opus", "haiku", "fable"].includes(updated.model), `the start names the model '${updated.model}', which the Agent tool's input schema refuses`);
  }));

// A carried subagent's call of Beethoven's server is admitted: its hook names the subagent the stream linked to the call that started it, and the call
// is judged under the server its host was started with.
test("ClaudeCodeServed.ACarriedSubagentsServerCallIsAdmitted", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    assert.equal(decisionOf(await startOf(rig, child, "TOOL-USE-41", messagesWritten(child)[1])), "allow");
    line(child, taskStarted("AGENT-41", "TOOL-USE-41"));
    line(child, toolUseLine("TOOL-USE-42", "mcp__bvn__echo", { text: "x" }, "AGENT-41"));
    await rig.settle();
    const printed = await hookOf(rig, "TOOL-USE-42", "mcp__bvn__echo", { text: "x" }, "AGENT-41");
    assert.equal(decisionOf(printed), "allow", `the carried subagent's call of the server was refused: ${JSON.stringify(printed)}`);
  }));

// A start of a subagent no ticket asked for is refused on the host, with a coordinator agent's turn running or not: the host's conversation starts
// subagents for Beethoven's tickets alone, and the host refuses it itself. The start names the very definition the coordinator runs as, so only its
// missing ticket refuses it.
test("ClaudeCodeServed.AStartNoTicketAskedForIsRefusedOnTheHost", () =>
  withHost({ settings: {} }, async (rig) => {
    // The spawn exit answers for tickets Beethoven wrote; a start with no ticket is the library's own refusal, so the exit must not be asked.
    const { child } = await bringUpHost(rig, false);
    const coordinators = agentOf(messagesWritten(child)[0]);
    assert.notEqual(coordinators, "", "the host was never asked for the coordinator's subagent");
    const input = { subagent_type: coordinators, prompt: "Write the task.", description: "the task" };
    line(child, toolUseLine("TOOL-USE-52", "Agent", input));
    await rig.settle();
    const printed = await hookOf(rig, "TOOL-USE-52", "Agent", input);
    assert.equal(decisionOf(printed), "deny", `a start no ticket asked for ran: ${JSON.stringify(printed)}`);
  }));

// A chat's carried subagent reads a file through Beethoven's server: its call is admitted on the host a plain call started. (The request that follows
// on the process's key over MCP is not reached by the run mode's helper: the admission is what is read here.)
test("ClaudeCodeServed.AChatsCarriedSubagentsCallOfTheServerIsAdmittedOnTheHost", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.call("THE-CHATS-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CHATS-WORDS"));
    const child = await rig.process(0);
    await child.awaitLines(1);
    const content = messagesWritten(child)[0];
    assert.notEqual(agentOf(content), "", content);
    assert.equal(decisionOf(await startOf(rig, child, "TOOL-USE-81", content)), "allow");
    line(child, taskStarted("AGENT-81", "TOOL-USE-81"));
    line(child, toolUseLine("TOOL-USE-82", "mcp__bvn__read_file", { path: "notes.txt" }, "AGENT-81"));
    await rig.settle();
    const printed = await hookOf(rig, "TOOL-USE-82", "mcp__bvn__read_file", { path: "notes.txt" }, "AGENT-81");
    assert.equal(decisionOf(printed), "allow", `the chat's subagent's call of the server was refused: ${JSON.stringify(printed)}`);
  }));

// ---- ClaudeCarriesTheCoordinator: carried coordinator / orchestrator conversations on Claude Code's host session ----

/** A first turn of the named conversation, finished by the made-up Claude: the subagent @p task says @p said and ends; answers the call's answer. */
async function firstTurn(rig, child, name, route, model, effort, words, task, use, said) {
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
}

/** The continue of @p task Beethoven asks the host for: its hook is answered; answers { next, continued }. */
async function continued(rig, child, next, task, use, written) {
  await child.awaitLines(written);
  const later = messagesWritten(child).at(-1);
  assert.ok(later.includes(task), later);
  assert.equal(agentOf(later), "", later);
  const ticket = mintedTicketOf(later);
  assert.notEqual(ticket, "", later);
  const sendInput = { to: task, message: ticket };
  line(child, toolUseLine(use, "SendMessage", sendInput));
  await rig.settle();
  return hookOf(rig, use, "SendMessage", sendInput);
}

test("ClaudeCarriesTheCoordinator.AsAnOrdinaryConversation", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/A", "cc-high", "sonnet", "high", "COORDINATOR-OPEN", "AGENT-91", "TOOL-USE-91", "FIRST-REPLY");
    const next = rig.call("COORDINATOR-NEWS", carriedTurn("cc-high", "sonnet", "high", "COORDINATOR-NEWS", { conversation: "coordinator#1/A" }));
    const answer = await continued(rig, child, next, "AGENT-91", "TOOL-USE-92", 3);
    assert.equal(decisionOf(answer), "allow", JSON.stringify(answer));
    const words = updatedOf(answer).message;
    assert.ok(words.endsWith("COORDINATOR-NEWS"), JSON.stringify(answer));
    assert.ok(!words.includes("COORDINATOR-OPEN"), words);
  }));

// A continued carried subagent is sent each context segment once: the turn's planned segments already lead the turns it lacks, and the
// continue passes none on beside them.
test("ClaudeCarriesTheCoordinator.ACarriedContinueCarriesEachSegmentOnce", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/once", "cc-high", "sonnet", "high", "FIRST-TURN", "AGENT-97", "TOOL-USE-97", "FIRST-ANSWER");
    const segment = { id: "memory:note:1:1", type: "Memory", text: "SEG-ONCE the lease runs to May" };
    const history = [{ role: "user", content: "FIRST-TURN", text: "FIRST-TURN", segments: [] }, { role: "assistant", content: "FIRST-ANSWER", text: "FIRST-ANSWER", segments: [] },
      { role: "user", content: "NEWS-TURN", text: "NEWS-TURN", segments: [segment] }];
    const next = rig.call("NEWS-TURN", carriedTurn("cc-high", "sonnet", "high", "NEWS-TURN", { conversation: "coordinator#1/once", messages: history }));
    next.catch(() => {});
    const answer = await continued(rig, child, next, "AGENT-97", "TOOL-USE-98", 3);
    assert.equal(decisionOf(answer), "allow", JSON.stringify(answer));
    const words = updatedOf(answer).message;
    assert.ok(words.includes("SEG-ONCE"), `the continue lost the segment: ${words}`);
    assert.equal(words.split("SEG-ONCE").length - 1, 1, `the continue carries the segment more than once: ${words}`);
  }));

test("ClaudeCarriesTheCoordinator.AMovedOneStartsANewSubagentWithItsHistory", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/move", "cc-high", "sonnet", "high", "FIRST-TURN", "AGENT-93", "TOOL-USE-93", "FIRST-ANSWER");
    const history = [{ role: "user", content: "FIRST-TURN", text: "FIRST-TURN", segments: [] }, { role: "assistant", content: "FIRST-ANSWER", text: "FIRST-ANSWER", segments: [] },
      { role: "user", content: "SECOND-TURN", text: "SECOND-TURN", segments: [] }];
    rig.call("SECOND-TURN", carriedTurn("cc-low", "haiku", "low", "SECOND-TURN", { conversation: "coordinator#1/move", messages: history }));
    await child.awaitLines(3);
    const asked = messagesWritten(child).at(-1);
    const agent = agentOf(asked);
    assert.notEqual(agent, "", `moving to a new model did not ask for a new subagent: ${asked}`);
    assert.equal((await definitionsOf(rig))[agent].model, "haiku");
    const allowed = await startOf(rig, child, "TOOL-USE-94", asked);
    assert.equal(decisionOf(allowed), "allow", JSON.stringify(allowed));
    const prompt = updatedOf(allowed).prompt;
    assert.ok(prompt.includes("FIRST-TURN"), prompt);
    assert.ok(prompt.endsWith("SECOND-TURN"), prompt);
  }));

test("ClaudeCarriesTheCoordinator.AHeldQuestionsAnswerReachesItsNextTurn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/ask", "cc-high", "sonnet", "high", "FIRST-TURN", "AGENT-95", "TOOL-USE-95", "WAITING-FOR-ANSWER");
    const two = rig.call("HELD-QUESTION-ANSWER-42", carriedTurn("cc-high", "sonnet", "high", "HELD-QUESTION-ANSWER-42", { conversation: "coordinator#1/ask" }));
    const answer = await continued(rig, child, two, "AGENT-95", "TOOL-USE-96", 3);
    assert.equal(decisionOf(answer), "allow", JSON.stringify(answer));
    assert.ok(updatedOf(answer).message.endsWith("HELD-QUESTION-ANSWER-42"), JSON.stringify(answer));
    line(child, taskStarted("AGENT-95", "TOOL-USE-96"));
    line(child, toolResultLine("TOOL-USE-96", "Sent."));
    line(child, subagentSays("AGENT-95", "claude-sonnet-5-5", "CONTINUED-WITH-ANSWER"));
    line(child, taskDone("AGENT-95", "TOOL-USE-96"));
    line(child, resultLine("relayed"));
    const body = (await two).body;
    assert.equal(body.error, "", body.error);
    assert.equal(body.content, "CONTINUED-WITH-ANSWER");
  }));
