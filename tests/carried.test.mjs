// What the host admits of a carried subagent (its start, its calls of Beethoven's server, a start nobody asked for) and the coordinator agents the host
// session carries as ordinary conversations.
// SPDX-License-Identifier: Apache-2.0
//
// Each case brings the host up the way a coordinator agent's first turn does (tests/rig.mjs bringUpHost) and plays the made-up Claude by hand.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  agentOf, bringUpHost, carriedTurn, decisionOf, definitionNamedFor, definitionsOf, hostResult, messagesWritten, orderOf, outcomeLine, startOf, subagentSays, taskDone, taskStarted, toolUseLine, updatedOf, withHost,
} from "./rig.mjs";

const line = (child, object) => child.line(JSON.stringify(object));
const hookOf = (rig, use, tool, input, agent) => rig.hook(0, { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: use, tool_input: input, ...(agent ? { agent_id: agent } : {}) });

// A carried call's subagent is started on the definition its call is for: the host is written the order that names the definition and
// the words the call was given, and the start the mod makes of it is allowed with nothing of it rewritten.
test("ClaudeCodeServed.ACarriedSubagentsStartRunsOnItsDefinitionAsTheOrderSays", () =>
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
    assert.deepEqual(updatedOf(printed), {}, "the start's input was rewritten");
    assert.ok(orderOf(content).text.endsWith("THE-CARRIED-WORDS"), content);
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
    line(child, outcomeLine("TOOL-USE-41", "AGENT-41"));
    line(child, toolUseLine("TOOL-USE-42", "mcp__bvn__echo", { text: "x" }, "AGENT-41"));
    await rig.settle();
    const printed = await hookOf(rig, "TOOL-USE-42", "mcp__bvn__echo", { text: "x" }, "AGENT-41");
    assert.equal(decisionOf(printed), "allow", `the carried subagent's call of the server was refused: ${JSON.stringify(printed)}`);
  }));

// A start of a subagent that says no open order's text is refused on the host, with a coordinator agent's turn running or not. The start
// names the very definition the coordinator runs as, so only its words refuse it.
test("ClaudeCodeServed.AStartNoOpenOrderSaysIsRefusedOnTheHost", () =>
  withHost({ settings: {} }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    const coordinators = agentOf(messagesWritten(child)[0]);
    assert.notEqual(coordinators, "", "the host was never asked for the coordinator's subagent");
    const input = { subagent_type: coordinators, prompt: "Write the task.", description: "the task" };
    line(child, toolUseLine("TOOL-USE-52", "Agent", input));
    await rig.settle();
    const printed = await hookOf(rig, "TOOL-USE-52", "Agent", input);
    assert.equal(decisionOf(printed), "deny", `a start no order says ran: ${JSON.stringify(printed)}`);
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
    line(child, outcomeLine("TOOL-USE-81", "AGENT-81"));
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
  line(child, outcomeLine(use, task));
  line(child, subagentSays(task, `claude-${model}-5-5`, said));
  line(child, taskDone(task, use));
  line(child, hostResult());
  const body = (await one).body;
  assert.equal(body.error, "", body.error);
}

/** The continue of @p task Beethoven orders: its hook is answered and its order's outcome printed; answers { continued, order }. */
async function continued(rig, child, next, task, use, written) {
  await child.awaitLines(written);
  const later = messagesWritten(child).at(-1);
  const order = orderOf(later);
  assert.equal(order.do, "continue", later);
  assert.equal(order.id, task, later);
  return { printed: await startOf(rig, child, use, later), order };
}

test("ClaudeCarriesTheCoordinator.AsAnOrdinaryConversation", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/A", "cc-high", "sonnet", "high", "COORDINATOR-OPEN", "AGENT-91", "TOOL-USE-91", "FIRST-REPLY");
    const next = rig.call("COORDINATOR-NEWS", carriedTurn("cc-high", "sonnet", "high", "COORDINATOR-NEWS", { conversation: "coordinator#1/A" }));
    const { printed, order } = await continued(rig, child, next, "AGENT-91", "TOOL-USE-92", 3);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const words = order.text;
    assert.ok(words.endsWith("COORDINATOR-NEWS"), words);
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
    const { printed, order } = await continued(rig, child, next, "AGENT-97", "TOOL-USE-98", 3);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const words = order.text;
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
    const prompt = orderOf(asked).text;
    assert.ok(prompt.includes("FIRST-TURN"), prompt);
    assert.ok(prompt.endsWith("SECOND-TURN"), prompt);
  }));

test("ClaudeCarriesTheCoordinator.AHeldQuestionsAnswerReachesItsNextTurn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    await firstTurn(rig, child, "coordinator#1/ask", "cc-high", "sonnet", "high", "FIRST-TURN", "AGENT-95", "TOOL-USE-95", "WAITING-FOR-ANSWER");
    const two = rig.call("HELD-QUESTION-ANSWER-42", carriedTurn("cc-high", "sonnet", "high", "HELD-QUESTION-ANSWER-42", { conversation: "coordinator#1/ask" }));
    const { printed, order } = await continued(rig, child, two, "AGENT-95", "TOOL-USE-96", 3);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    assert.ok(order.text.endsWith("HELD-QUESTION-ANSWER-42"), order.text);
    line(child, taskStarted("AGENT-95", "TOOL-USE-96"));
    line(child, outcomeLine("TOOL-USE-96", "AGENT-95"));
    line(child, subagentSays("AGENT-95", "claude-sonnet-5-5", "CONTINUED-WITH-ANSWER"));
    line(child, taskDone("AGENT-95", "TOOL-USE-96"));
    line(child, hostResult());
    const body = (await two).body;
    assert.equal(body.error, "", body.error);
    assert.equal(body.content, "CONTINUED-WITH-ANSWER");
  }));
