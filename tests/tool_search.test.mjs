// What the reader says when the CLI does not list the server's tools (tool search deferred them), and what it does with a subagent the CLI
// reports as failed: the failure is the subagent's, in the CLI's words, and is never read as its reply.
// SPDX-License-Identifier: Apache-2.0
//
// The lines are made here from the owner's live run of Claude Code 2.1.337 (an init line listing only Task and SendMessage with the server
// connected; a task notification whose status is failed and whose summary is the CLI's refusal); nothing is recorded or written.

import { test } from "node:test";
import assert from "node:assert/strict";

import { runVendor, withPlugin } from "./harness.mjs";

const HOST = { mode: "mcp", schema: false, server: "bvn", tasks: {}, held: {}, starting: {} };

const REFUSAL = "Agent 'bvn_55' would be spawned with zero tools - refusing. Its tools list resolved to nothing: unrecognized [mcp__bvn__read_file]";

/** Reads @p lines from @p seed; answers { events, logs } (every log line of the plugin at warn and below). */
async function read(seed, lines) {
  return withPlugin({}, async ({ engine }) => {
    engine.logStart("trace");
    const out = await runVendor(engine, `let state = ${JSON.stringify(seed)};
const events = [];
for (const line of ${JSON.stringify(lines.map((one) => JSON.stringify(one)))}) {
  const one = v.cliLine({ line, state });
  state = one.state;
  for (const event of one.events) events.push(event);
}
globalThis.bvnCase = JSON.stringify({ events });`);
    return { events: out.events, logs: await engine.logTake() };
  });
}

const initLine = (tools) => ({ type: "system", subtype: "init", claude_code_version: "2.1.337", tools, model: "claude-haiku-5-5",
                               mcp_servers: [{ name: "bvn", status: "connected", source: "dynamic" }] });

// A connected server none of whose tools the CLI lists is said at WARN, naming the cause and the setting that keeps the tools listed.
test("CliPluginToolSearch.AConnectedServerWithNoToolListedIsWarnedWithItsCause", async () => {
  const { logs } = await read(HOST, [initLine(["Task", "SendMessage"])]);
  const said = logs.filter((line) => line.includes("[WARN ") && line.includes("claude_code_cli"));
  assert.equal(said.length, 1, logs.join("\n"));
  assert.ok(said[0].includes("none of the tools"), said[0]);
  assert.ok(said[0].includes("ENABLE_TOOL_SEARCH"), said[0]);
  assert.ok(said[0].includes("2.1.337"), said[0]);
});

// A server whose tools are listed warns of nothing.
test("CliPluginToolSearch.AListedServerWarnsOfNothing", async () => {
  const { logs } = await read(HOST, [initLine(["Task", "SendMessage", "mcp__bvn__echo"])]);
  assert.equal(logs.filter((line) => line.includes("[WARN ") && line.includes("claude_code_cli")).length, 0, logs.join("\n"));
});

// A task that ended failed is the subagent's failure in the CLI's words: one subagent_failed event for its id, and no reply of its own.
test("CliPluginToolSearch.AFailedTaskIsTheSubagentsFailureAndNeverItsReply", async () => {
  const started = { type: "system", subtype: "task_started", task_id: "AGENT-01", tool_use_id: "TOOL-1", description: "chat", subagent_type: "bvn_55" };
  const ended = { type: "system", subtype: "task_notification", task_id: "AGENT-01", tool_use_id: "TOOL-1", status: "failed", summary: REFUSAL };
  const { events, logs } = await read(HOST, [started, ended]);
  const failed = events.filter((event) => event.name === "subagent_failed");
  assert.equal(failed.length, 1, JSON.stringify(events));
  assert.equal(failed[0].caller, "AGENT-01");
  assert.equal(failed[0].text, REFUSAL);
  assert.equal(events.filter((event) => event.name === "reply_delta").length, 0, "the refusal was taken as the subagent's reply");
  assert.ok(logs.some((line) => line.includes("line system/task_notification") && line.includes("failed") && line.includes("subagent's failure")), logs.join("\n"));
});
