// What the reader says of each line it reads: one TRACE line for each, naming the line's type and subtype, the agent it names (agent_id) and what
// the reader did with it, so a reply that was dropped can be read from the log. Every arm that drops something says so.
// SPDX-License-Identifier: Apache-2.0
//
// The lines are made here (nothing is recorded or written); each case reads them through the vendor's own cliLine in the plugin's module world with
// the engine's log at trace level, and reads the lines the reader logged.

import { test } from "node:test";
import assert from "node:assert/strict";

import { runVendor, withPlugin } from "./harness.mjs";

const TEXT = { mode: "text", schema: false, server: "" };
const HOST = { mode: "mcp", schema: false, server: "bvn", tasks: {}, held: {}, starting: {} };

/** Reads @p lines (objects, or text for a line that is no JSON) from @p seed and answers the reader's own log lines of them, in order. */
async function readerLog(seed, lines) {
  return withPlugin({}, async ({ engine }) => {
    engine.logStart("trace");
    await runVendor(engine, `let state = ${JSON.stringify(seed)};
for (const line of ${JSON.stringify(lines.map((one) => (typeof one === "string" ? one : JSON.stringify(one))))}) state = v.cliLine({ line, state }).state;
globalThis.bvnCase = JSON.stringify({});`);
    return (await engine.logTake()).filter((line) => line.includes("claude_code_cli: line "));
  });
}

const assistantText = (text, agent) => ({ type: "assistant", ...(agent ? { agent_id: agent } : {}), message: { model: "m", content: [{ type: "text", text }] } });

// A subagent's own text, named by its agent_id, is taken into the reply, and the log says whose.
test("CliPluginReadLog.ASubagentsTextIsLoggedAsTakenIntoTheReply", async () => {
  const logged = await readerLog(TEXT, [assistantText("hello there", "AGENT-01")]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("line assistant"), logged[0]);
  assert.ok(logged[0].includes("agent_id=AGENT-01"), logged[0]);
  assert.ok(logged[0].includes("taken into the reply"), logged[0]);
});

// Text on a line that names no agent is not taken (the host's own reply is read from its result line), and the log says so: this is the
// arm that drops a subagent's text when the CLI names it another way.
test("CliPluginReadLog.TextOfNoNamedAgentIsLoggedAsNotTaken", async () => {
  const logged = await readerLog(TEXT, [assistantText("hello there")]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("agent_id=-"), logged[0]);
  assert.ok(logged[0].includes("not taken"), logged[0]);
});

// A subagent's end carries its final report, which the reader does not use: the log says the summary is ignored.
test("CliPluginReadLog.ATaskNotificationsSummaryIsLoggedAsIgnored", async () => {
  const logged = await readerLog(HOST, [{ type: "system", subtype: "task_notification", task_id: "AGENT-01", tool_use_id: "TOOL-1", status: "completed", summary: "the report" }]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("line system/task_notification"), logged[0]);
  assert.ok(logged[0].includes("summary ignored"), logged[0]);
});

// A result with no text ends the turn with an empty reply, and the log says it was empty.
test("CliPluginReadLog.AResultOfNoTextIsLoggedAsEmpty", async () => {
  const logged = await readerLog(TEXT, [{ type: "result", subtype: "success", is_error: false, result: "", usage: {} }]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("line result"), logged[0]);
  assert.ok(logged[0].includes("empty"), logged[0]);
  assert.ok(logged[0].includes("turn ends"), logged[0]);
});

// A result with text is logged as taken into the reply, with its length.
test("CliPluginReadLog.AResultWithTextIsLoggedAsTakenIntoTheReply", async () => {
  const logged = await readerLog(TEXT, [{ type: "result", subtype: "success", is_error: false, result: "four", usage: {} }]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("taken into the reply"), logged[0]);
  assert.ok(logged[0].includes("4 characters"), logged[0]);
});

// A line of a type the reader does not know is ignored, and the log says so, naming the type; a line that is no JSON says that.
test("CliPluginReadLog.AnUnknownTypeAndALineThatIsNoJsonAreLoggedAsIgnored", async () => {
  const logged = await readerLog(TEXT, [{ type: "brand_new_event", agent_id: "AGENT-09" }, "this is not json"]);
  assert.equal(logged.length, 2, logged.join("\n"));
  assert.ok(logged[0].includes("brand_new_event"), logged[0]);
  assert.ok(logged[0].includes("does not know"), logged[0]);
  assert.ok(logged[0].includes("agent_id=AGENT-09"), logged[0]);
  assert.ok(logged[1].includes("not JSON"), logged[1]);
});

// A system line of a subtype the reader has no arm for is ignored, and the log says which.
test("CliPluginReadLog.ASystemLineWithNoArmIsLoggedAsIgnored", async () => {
  const logged = await readerLog(TEXT, [{ type: "system", subtype: "something_new" }]);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("system/something_new"), logged[0]);
  assert.ok(logged[0].includes("ignored"), logged[0]);
});
