// Where a carried subagent's answer is in the CLI's stream: its forwarded text lines when the CLI sends them, and otherwise the report on its task
// notification (the same words the CLI hands the host back). A subagent's reply is never lost for want of the forwarded lines, and never read twice.
// SPDX-License-Identifier: Apache-2.0
//
// The recordings are the plugin's own (tests/fixtures); each is read line after line by the vendor's cliLine in the plugin's module world with the host's
// state, and the events and the reader's log lines are gathered. Nothing is written.

import { test } from "node:test";
import assert from "node:assert/strict";

import { recordedLines } from "./rig.mjs";
import { runVendor, withPlugin } from "./harness.mjs";

const HOST = { mode: "mcp", schema: false, server: "bvn", tasks: {}, held: {}, starting: {} };

/** Reads the recording @p file as the host session and answers { events, logs } (the reader's own TRACE lines). */
async function playRecording(file) {
  const lines = recordedLines(file).map((one) => JSON.parse(one)).filter((one) => one.type !== undefined && one.dir === undefined).map((one) => JSON.stringify(one));
  return withPlugin({}, async ({ engine }) => {
    engine.logStart("trace");
    const read = await runVendor(engine, `let state = ${JSON.stringify(HOST)};
const events = [];
for (const line of ${JSON.stringify(lines)}) {
  const one = v.cliLine({ line, state });
  state = one.state;
  for (const event of one.events) events.push(event);
}
globalThis.bvnCase = JSON.stringify({ events });`);
    return { events: read.events, logs: (await engine.logTake()).filter((line) => line.includes("claude_code_cli: line ")) };
  });
}

const deltasOf = (events, caller) => events.filter((event) => event.name === "reply_delta" && event.caller === caller);

// In this recording the CLI forwarded none of the subagent's text: its answer is on the task notification's summary, and the reader takes it as the
// subagent's reply, once, before the call that started the subagent is told done.
test("CliPluginCarriedReply.ASubagentsReportOnItsTaskNotificationIsItsReplyWhenNoTextWasForwarded", async () => {
  const { events, logs } = await playRecording("process_c4b_rewrite.ndjson");
  const deltas = deltasOf(events, "AGENT-01");
  assert.equal(deltas.length, 1, JSON.stringify(deltas));
  assert.equal(deltas[0].text, "CC1-DONE CC1-SUB-ECHO");
  const notified = logs.filter((line) => line.includes("line system/task_notification"));
  assert.equal(notified.length, 1, logs.join("\n"));
  assert.ok(notified[0].includes("summary taken as the subagent's reply"), notified[0]);
});

// In this recording the CLI did forward each subagent's text: the summary is the same words again and is not taken a second time.
test("CliPluginCarriedReply.AForwardedTextIsNotTakenAgainFromTheSummary", async () => {
  const { events, logs } = await playRecording("process_c4a_two_at_once.ndjson");
  assert.equal(deltasOf(events, "AGENT-01").length, 1, JSON.stringify(deltasOf(events, "AGENT-01")));
  assert.equal(deltasOf(events, "AGENT-02").length, 1, JSON.stringify(deltasOf(events, "AGENT-02")));
  assert.ok(logs.some((line) => line.includes("summary ignored") && line.includes("already taken")), logs.join("\n"));
});
