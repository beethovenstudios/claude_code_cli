// The host's hand-backs are one word: the host is told, in its own prompt and at the moment the CLI's tool result asks it for a sentence, to write only
// the word of the library's ack section when a subagent starts or ends.
// SPDX-License-Identifier: Apache-2.0
//
// Each case brings the host up the way a coordinator agent's first turn does and plays the made-up Claude's hooks by hand. Nothing is written to disk but
// what the plugin writes in its own session folder, which the scripted engine keeps in memory.

import { test } from "node:test";
import assert from "node:assert/strict";

import { bringUpHost, carriedTurn, decisionOf, messagesWritten, startOf, withHost } from "./rig.mjs";

/** The hook the CLI runs after the tool @p tool of the call @p use ran, in the host's own conversation (it names no agent). */
const afterTool = (tool, use, agent = "") => ({ hook_event_name: "PostToolUse", tool_name: tool, tool_use_id: use, tool_input: {}, ...(agent ? { agent_id: agent } : {}) });

const contextOf = (printed) => printed?.hookSpecificOutput?.additionalContext ?? "";

// The after-tool hook of a start answers with the one-word rule, at the moment the CLI's own tool result asks the host for a sentence.
test("ClaudeCodeHandBack.AStartsAfterToolWordIsOk", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    assert.equal(decisionOf(await startOf(rig, child, "TOOL-USE-71", messagesWritten(child)[1])), "allow");
    const printed = await rig.hook(0, afterTool("Agent", "TOOL-USE-71"));
    assert.equal(printed?.hookSpecificOutput?.hookEventName, "PostToolUse", JSON.stringify(printed));
    assert.equal(contextOf(printed), "write only: ok", JSON.stringify(printed));
  }));

// A continue of a subagent the host started is answered the same way.
test("ClaudeCodeHandBack.AContinuesAfterToolWordIsOk", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    await bringUpHost(rig);
    const printed = await rig.hook(0, afterTool("SendMessage", "TOOL-USE-72"));
    assert.equal(contextOf(printed), "write only: ok", JSON.stringify(printed));
  }));

// A subagent's own tool is no start and no end: the hook after its call brings the one-word rule to no one.
test("ClaudeCodeHandBack.ASubagentsOwnToolGetsNoSuchWord", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    await bringUpHost(rig);
    const printed = await rig.hook(0, afterTool("mcp__bvn__echo", "TOOL-USE-73", "AGENT-9"));
    assert.ok(!contextOf(printed).includes("write only"), JSON.stringify(printed));
  }));

// The host's own prompt says the same: a start's answer and a subagent's end are written as the one word.
test("ClaudeCodeHandBack.TheHostsPromptSaysToAnswerWithTheOneWord", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    await bringUpHost(rig);
    const system = await rig.file(0, "system.md");
    assert.ok(system.includes("the one word ok"), system);
  }));
