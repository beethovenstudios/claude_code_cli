// What a carried subagent and a plain call report of their usage reaches the call's answer: the whole input charged, the cache reads, the cache
// writes and the output, read from the CLI's own lines.
// SPDX-License-Identifier: Apache-2.0
//
// The lines are cut from the owner's run of Claude Code 2.1.341 on Haiku (a subagent's assistant line carries its own usage; its task notification ends
// it) and from the recorded one-shot text runs; the figures here are made up to be told apart. No CLI is started and no model is called.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  bringUpHost, carriedTurn, decisionOf, hostResult, messagesWritten, outcomeLine, recordedLines, runText, startOf, taskDone, taskStarted, withHost,
} from "./rig.mjs";

const line = (child, object) => child.line(JSON.stringify(object));

/** A subagent's own assistant line with the usage of its model call, as the CLI prints it with the subagent's agent_id. */
const subagentCall = (task, model, id, text, used) => ({
  type: "assistant", agent_id: task,
  message: {
    model, id, type: "message", role: "assistant", content: [{ type: "text", text }],
    usage: {
      input_tokens: used.fresh, cache_creation_input_tokens: used.wrote, cache_read_input_tokens: used.read, output_tokens: used.out,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: used.wrote },
    },
  },
});

// A carried subagent's turn answers with the figures of its own model calls: every input token charged (fresh, read and written), the reads alone
// as the cached count, the writes, and the output. They ride the call's answer; the host's own turn is the host's.
test("ClaudeCodeCarriedUsage.ASubagentsFiguresReachTheCallsAnswer", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const one = rig.call("USAGE-WORDS", carriedTurn("cc-high", "sonnet", "high", "USAGE-WORDS", { conversation: "usage#1/A" }));
    await child.awaitLines(2);
    const started = await startOf(rig, child, "TOOL-USE-91", messagesWritten(child).at(-1));
    assert.equal(decisionOf(started), "allow", JSON.stringify(started));
    line(child, taskStarted("AGENT-91", "TOOL-USE-91"));
    line(child, outcomeLine("TOOL-USE-91", "AGENT-91"));
    line(child, subagentCall("AGENT-91", "claude-sonnet-5-5", "msg_u91", "The answer.", { fresh: 2, read: 25917, wrote: 6254, out: 139 }));
    line(child, taskDone("AGENT-91", "TOOL-USE-91"));
    line(child, hostResult());
    const body = (await one).body;
    assert.equal(body.error, "", body.error);
    assert.equal(body.prompt_tokens, 2 + 25917 + 6254, "the input the subagent was charged for never reached the answer");
    assert.equal(body.cached_tokens, 25917);
    assert.equal(body.cache_written_tokens, 6254, "the cache writes never reached the answer");
    assert.equal(body.completion_tokens, 139);
  }));

// A subagent's own line says the output as it stood when the message began; the notification of its end says what its last call held
// in all, and the output is that less the call's input.
test("ClaudeCodeCarriedUsage.TheOutputIsReadFromTheEndsTotalWhenTheLineSaidLess", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const one = rig.call("USAGE-WORDS", carriedTurn("cc-high", "sonnet", "high", "USAGE-WORDS", { conversation: "usage#1/C" }));
    await child.awaitLines(2);
    const started = await startOf(rig, child, "TOOL-USE-93", messagesWritten(child).at(-1));
    assert.equal(decisionOf(started), "allow", JSON.stringify(started));
    line(child, taskStarted("AGENT-93", "TOOL-USE-93"));
    line(child, outcomeLine("TOOL-USE-93", "AGENT-93"));
    line(child, subagentCall("AGENT-93", "claude-sonnet-5-5", "msg_u93", "The answer.", { fresh: 4, read: 1000, wrote: 200, out: 8 }));
    line(child, { ...taskDone("AGENT-93", "TOOL-USE-93"), usage: { total_tokens: 4 + 1000 + 200 + 900, tool_uses: 0, duration_ms: 1 } });
    line(child, hostResult());
    const body = (await one).body;
    assert.equal(body.prompt_tokens, 1204, JSON.stringify(body));
    assert.equal(body.completion_tokens, 900, "the output the subagent wrote never reached the answer");
  }));

// A subagent that made two model calls (a tool round) answers with their sum, each call counted once whatever the number of lines it printed.
test("ClaudeCodeCarriedUsage.ASubagentsTwoCallsAreSummedOnceEach", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig);
    const one = rig.call("USAGE-WORDS", carriedTurn("cc-high", "sonnet", "high", "USAGE-WORDS", { conversation: "usage#1/B" }));
    await child.awaitLines(2);
    const started = await startOf(rig, child, "TOOL-USE-92", messagesWritten(child).at(-1));
    assert.equal(decisionOf(started), "allow", JSON.stringify(started));
    line(child, taskStarted("AGENT-92", "TOOL-USE-92"));
    line(child, outcomeLine("TOOL-USE-92", "AGENT-92"));
    line(child, subagentCall("AGENT-92", "claude-sonnet-5-5", "msg_a", "First.", { fresh: 3, read: 100, wrote: 50, out: 10 }));
    line(child, subagentCall("AGENT-92", "claude-sonnet-5-5", "msg_a", "First again, a second block of the same message.", { fresh: 3, read: 100, wrote: 50, out: 10 }));
    line(child, subagentCall("AGENT-92", "claude-sonnet-5-5", "msg_b", "Second.", { fresh: 4, read: 200, wrote: 20, out: 30 }));
    line(child, taskDone("AGENT-92", "TOOL-USE-92"));
    line(child, hostResult());
    const body = (await one).body;
    assert.equal(body.prompt_tokens, (3 + 100 + 50) + (4 + 200 + 20));
    assert.equal(body.cached_tokens, 100 + 200);
    assert.equal(body.cache_written_tokens, 50 + 20);
    assert.equal(body.completion_tokens, 10 + 30);
  }));

// A plain one-shot call reads its result line's usage the same way: the cache writes ride the answer beside the reads.
test("ClaudeCodeCarriedUsage.AResultsCacheWritesReachTheAnswer", async () => {
  const lines = recordedLines("text_haiku.ndjson").map((one) => JSON.parse(one)).map((one) => (
    one.type === "result"
      ? { ...one, usage: { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 300, output_tokens: 4 } }
      : one));
  const { body } = await runText(lines, { extra: { model: "haiku" } });
  assert.equal(body.error, "", body.error);
  assert.equal(body.prompt_tokens, 5 + 100 + 300);
  assert.equal(body.cached_tokens, 100);
  assert.equal(body.cache_written_tokens, 300, "the result's cache writes never reached the answer");
  assert.equal(body.completion_tokens, 4);
});
