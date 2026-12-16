// The kept conversation on the text arguments: one process for many turns, each turn's message written alone, the context leading the turn's
// message, each result's cost its own share, and the names a hook's call carries to the served tools.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, noHost, playStream, recordedJson, recordedLines, resultLine, withClaude, withText, throughHandler } from "./rig.mjs";

const msg = (role, content, segments = []) => ({ role, content, text: content, segments });
const messageOf = (line) => (line && typeof line === "object" ? line.message?.content ?? "" : "");
const firstResultAt = (lines) => lines.findIndex((line) => line.includes('"type":"result"'));

// One process carries the conversation: the first turn opens it with its message, the second writes only its own new message, and each turn ends
// with a result of its own, which is that turn's reply.
test("ClaudeCodeCli.ConversationTwoTurns", () =>
  withClaude({ edit: noHost }, async (rig) => {
    const sent = recordedJson("conversation_input.ndjson");
    assert.equal(sent.length, 2);
    const first = sent[0].message.content;
    const second = sent[1].message.content;
    const lines = recordedLines("conversation.ndjson");
    const split = firstResultAt(lines);
    assert.ok(split >= 0 && split < lines.length);
    const one = rig.call(first, { conversation: "two-turns", messages: [msg("user", first)] });
    const child = await rig.process(0);
    // The first turn opens the process: the served arguments of the text mode with the CLI told its input is a stream, the process kept open, and
    // the message written as the recorded envelope.
    assert.equal(child.argv[child.argv.indexOf("--input-format") + 1], "stream-json");
    assert.ok(!child.argv.includes("--safe-mode"));
    assert.ok(child.argv.includes("--setting-sources"));
    await child.awaitLines(1);
    assert.ok(messageOf(child.lines()[0]).endsWith(first), messageOf(child.lines()[0]));
    assert.equal(child.exited, false);
    for (const line of lines.slice(0, split + 1)) child.line(line);
    const reply = (await one).body;
    assert.equal(reply.error, "", reply.error);
    assert.equal(reply.content, "CTX-MARK-ONE: the project's codename is Larkspur.\n\nnoted.");
    // The second turn writes the new message and nothing of the first. Its ask holds the first turn and its reply before it, as a chat's always does.
    const two = rig.call(second, { conversation: "two-turns", messages: [msg("user", first), msg("assistant", reply.content), msg("user", second)] });
    await child.awaitLines(2);
    assert.ok(messageOf(child.lines()[1]).endsWith(second), messageOf(child.lines()[1]));
    assert.ok(!messageOf(child.lines()[1]).includes("Turn one"));
    assert.equal(rig.children.length, 1);
    for (const line of lines.slice(split + 1)) child.line(line);
    const answer = (await two).body;
    assert.equal(answer.error, "", answer.error);
    assert.ok(answer.content.startsWith("(a) I can't see any text containing CTX-MARK-TWO"), answer.content);
  }));

// The CLI's hook for a user message delivered its context on the first turn only, and what it delivered stayed in the history. So the mode does not
// use that hook: the turn's context is written at the head of each turn's message, and the plugin sends the whole text it is given as the one message.
test("ClaudeCodeCli.ConversationContextLeadsTheTurnsMessage", () =>
  withClaude({ edit: noHost }, async (rig) => {
    const { modes, sources } = facts();
    assert.equal(modes.conversation.context, "message");
    assert.ok(sources["modes.conversation.context"].includes("extra_context_b.ndjson"));
    const one = rig.call("first", { conversation: "with-context", messages: [msg("user", "first")] });
    const child = await rig.process(0);
    // Nothing in the session's settings asks for the prompt hook.
    assert.ok(!(await rig.file(0, "settings.json")).includes("UserPromptSubmit"));
    await child.awaitLines(1);
    child.line(JSON.stringify(resultLine("noted")));
    const reply = (await one).body;
    // A turn's message with the context at its head goes out whole, as the one message of the turn.
    const segment = { id: "note:larkspur", type: "Note", text: "CTX-MARK-ONE: the project's codename is Larkspur." };
    const content = `${segment.text}\n\nTurn two.`;
    rig.call("Turn two.", { conversation: "with-context", messages: [msg("user", "first"), msg("assistant", reply.content), { role: "user", content, text: "Turn two.", segments: [segment] }] });
    await child.awaitLines(2);
    const written = messageOf(child.lines()[1]);
    assert.ok(written.includes("CTX-MARK-ONE"), written);
    assert.ok(written.includes("Turn two."), written);
    assert.ok(written.indexOf("CTX-MARK-ONE") < written.indexOf("Turn two."), "the context does not lead the message");
  }));

/** The cost each result of a recorded conversation reports (its total_cost_usd, the process's running total), in order. */
const recordedTotals = (lines) => lines.map((line) => JSON.parse(line)).filter((line) => line.type === "result" && typeof line.total_cost_usd === "number").map((line) => line.total_cost_usd);

/** The recorded kept conversation played over two turns, its hooks at their moments: each turn's call reports its result's own share of the cost,
 *  and the shares add up to the last total. */
async function expectConversationCosts(file, hooksFile) {
  const lines = recordedLines(file);
  const totals = recordedTotals(lines);
  assert.equal(totals.length, 2, "the recording holds another number of priced results");
  assert.ok(totals[0] < totals[1], "the recording's totals do not run on");
  const expected = [totals[0], totals[1] - totals[0]];
  const hooks = hooksFile ? recordedJson(hooksFile) : [];
  const split = firstResultAt(lines);
  await withClaude({ edit: noHost, agents: ["x"] }, async (rig) => {
    const one = rig.call("first message", { conversation: "costs", agent: "x", messages: [msg("user", "first message")] });
    const child = await rig.process(0);
    await child.awaitLines(1);
    await playStream(rig, child, lines.slice(0, split + 1), hooks);
    const first = (await one).body;
    const two = rig.call("the second message", { conversation: "costs", agent: "x", messages: [msg("user", "first message"), msg("assistant", first.content), msg("user", "the second message")] });
    await child.awaitLines(2);
    await playStream(rig, child, lines.slice(split + 1), hooks);
    const second = (await two).body;
    assert.equal(typeof first.cost_usd, "number", "the first result's cost never reached its call");
    assert.equal(typeof second.cost_usd, "number", "the second result's cost never reached its call");
    assert.ok(Math.abs(first.cost_usd - expected[0]) < 1e-12, "the first call reported a cost that is not its own share");
    assert.ok(Math.abs(second.cost_usd - expected[1]) < 1e-12, "the second call reported a cost that is not its own share");
    assert.ok(Math.abs(first.cost_usd + second.cost_usd - totals.at(-1)) < 1e-12);
  });
}

// The cost a result reports (total_cost_usd) is the process's running total, each result's figure holding the earlier turns'. So a kept process
// reports each result's own share: its total less the total of the last result read, and the costs reported add up to what the process spent.
test("ClaudeCodeCli.EachResultsCostIsItsOwnShareOfTheProcessTotalOnTheConversation", () => expectConversationCosts("conversation.ndjson", null));
test("ClaudeCodeCli.EachResultsCostIsItsOwnShareOfTheProcessTotalOnTheConversationWithTools", () => expectConversationCosts("conversation_tools.ndjson", "conversation_hooks.ndjson"));

// The call a hook's input becomes carries the names of Beethoven's own tool: a search the pattern, the root, the glob and the flags; a command its
// one line; the web its url or query, whatever the CLI called them.
const hookCall = (rig, tool, input, n) => throughHandler(rig, { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: `TOOL-USE-SYNTH-${n}`, tool_input: input }).then((seen) => seen.served);

test("ClaudeCodeCli.AServedSearchTakesTheNamesOfTheRealTool", () =>
  withText({}, async (rig) => {
    const plain = await hookCall(rig, "Grep", { pattern: "foo" }, 1);
    assert.deepEqual(Object.keys(plain.args).sort(), ["glob", "path", "regex", "text"]);
    const optioned = await hookCall(rig, "Grep", { pattern: "foo", path: "src", glob: "*.md", "-i": true }, 2);
    assert.equal(optioned.args.text, "foo");
    assert.equal(optioned.args.glob, "*.md");
    assert.equal(optioned.args.path, "src");
    assert.equal(optioned.args.ignore_case, true);
  }));

test("ClaudeCodeCli.AServedCommandTakesTheNamesOfTheRealTool", () =>
  withText({}, async (rig) => {
    let n = 0;
    for (const tool of ["Bash", "PowerShell"]) {
      const call = await hookCall(rig, tool, { command: "make all" }, ++n);
      assert.equal(call.served_tool, "run", tool);
      assert.deepEqual(Object.keys(call.args).sort(), ["cwd", "line"], tool);
      assert.equal(call.args.line, "make all", tool);
    }
  }));

test("ClaudeCodeCli.AServedWebCallTakesTheNamesOfTheRealTool", () =>
  withText({}, async (rig) => {
    const fetch = await hookCall(rig, "WebFetch", { url: "https://example.com/page" }, 1);
    assert.equal(fetch.served_tool, "web");
    assert.deepEqual(fetch.args, { url: "https://example.com/page" });
    const search = await hookCall(rig, "WebSearch", { query: "a question" }, 2);
    assert.equal(search.served_tool, "web");
    assert.deepEqual(search.args, { query: "a question" });
  }));
