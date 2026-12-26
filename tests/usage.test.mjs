// A run is booked at what it cost. Claude Code says the whole process's running total on every result line; a subagent's own lines say
// only what stood when each message began. The kept run here (fixtures/usage/chess_run.ndjson: its starts, ends, subagent lines and
// results, every text replaced by filler of the same length) is played through the plugin, and what is booked is held against the totals.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { runVendor, withPlugin } from "./harness.mjs";
import { bringUpHost, carriedTurn, COORDINATOR_AGENT, hostResult, messagesWritten, orderOf, outcomeLine, recordedJson, startOf, taskDone, taskStarted, withHost } from "./rig.mjs";

const RUN = () => recordedJson("usage/chess_run.ndjson");
const sumOf = (usage, member) => Object.values(usage ?? {}).reduce((sum, one) => sum + (one[member] ?? 0), 0);
const PLANNER_CHAPTERS = 19;

// An agent cut off with its process has no result after it: its output is reckoned from the bytes it wrote.
test("ClaudeCodeUsage.WhatAnEndedProcessNeverTotalledIsReckonedFromItsBytes", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    const words = "x".repeat(4000);
    child.line(JSON.stringify({ type: "assistant", agent_id: COORDINATOR_AGENT, message: {
      id: "msg_cut", model: "claude-haiku-5-5", role: "assistant", content: [{ type: "text", text: words }],
      usage: { input_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 8 } } }));
    await rig.settle();
    child.exit(1);
    await rig.engine.awaitUsage((usage) => usage.some((one) => one.tokens_out === 1000 - 8));
  }));

/** Starts the call `words` under `routeKey` as the subagent `task`, up to its order's outcome; answers {call}. */
async function started(rig, child, words, task, routeKey) {
  const at = child.lines().length;
  const call = rig.call(words, carriedTurn("cc-low", "haiku", "low", words, { conversation: `c#1/${task}`, route_key: routeKey }));
  await child.awaitLines(at + 1);
  const asked = messagesWritten(child).at(-1);
  await startOf(rig, child, `USE-${task}`, asked);
  child.line(JSON.stringify({ ...taskStarted(task, `USE-${task}`), description: orderOf(asked).title }));
  child.line(JSON.stringify(outcomeLine(`USE-${task}`, task)));
  child.line(JSON.stringify(hostResult()));
  return { call };
}

// A stopped turn shows no line of what it was writing: what a total holds beyond the finished agents' own ends is the stopped one's.
test("ClaudeCodeUsage.WhatNoLineShowedIsBookedToTheStoppedAgentNotTheOneBesideIt", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    const done = await started(rig, child, "DONE-WORDS", "AGENT-DONE", "kept_key");
    await started(rig, child, "CUT-WORDS", "AGENT-CUT", "stopped_key");
    child.line(JSON.stringify({ type: "assistant", agent_id: "AGENT-DONE", message: {
      id: "msg_done", model: "claude-haiku-5-5", role: "assistant", content: [{ type: "text", text: "short" }],
      usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } } }));
    child.line(JSON.stringify({ ...taskDone("AGENT-DONE", "USE-AGENT-DONE"), usage: { total_tokens: 30 } }));
    await done.call;
    child.line(JSON.stringify({ ...taskDone("AGENT-CUT", "USE-AGENT-CUT"), status: "stopped" }));
    child.line(JSON.stringify({ ...hostResult(), modelUsage: { "claude-haiku-5-5": { inputTokens: 10, outputTokens: 5020 } } }));
    const usage = await rig.engine.awaitUsage((lines) => lines.some((one) => one.tokens_out === 5000));
    assert.equal(usage.find((one) => one.tokens_out === 5000).route, "stopped_key", JSON.stringify(usage));
  }));

test("ClaudeCodeUsage.TheResultsSayTheRunsOutputAndThinking", async () => {
  const rows = RUN();
  const spent = await withPlugin({}, ({ engine }) => runVendor(engine, `let state = { mode: "mcp", tasks: {}, uses: {} }; const out = [];
    for (const line of ${JSON.stringify(rows.filter((row) => row.type === "result").map((row) => JSON.stringify(row)))}) {
      const read = v.cliLine({ mode: "mcp", state, line }); state = read.state ?? state;
      for (const event of read.events ?? []) if (event.name === "spend") out.push(event);
    }
    globalThis.bvnCase = JSON.stringify(out);`));
  const sum = (member) => spent.reduce((all, one) => all + one[member], 0);
  assert.equal(sum("output"), 226223, "the output added up from the results");
  assert.equal(sum("thinking"), 122177, "the thinking added up from the results");
});

test("ClaudeCodeUsage.WhatIsBookedAddsUpToTheRunsTotalsAndEachChapterToItsOwn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const { child } = await bringUpHost(rig, false);
    await child.awaitLines(1);
    let lines = child.lines().length;
    const running = new Map();
    let answered = 0;
    let last = 0;
    let before = 0;
    let ran = [];
    const chapters = [];
    const booked = async () => {
      await rig.settle();
      return answered + rig.engine.usage.reduce((sum, one) => sum + (one.tokens_out ?? 0), 0);
    };
    for (const row of RUN()) {
      if (row.subtype === "task_started") {
        const role = row.description.split(" ")[0];
        // Every line fed so far is read before a new order goes out, so no earlier result is taken for its line's.
        await rig.settle();
        const words = `CALL-${row.tool_use_id}`;
        const call = rig.call(words, carriedTurn("cc-low", "haiku", "low", words, { conversation: `c#1/${row.task_id}`, role }));
        await child.awaitLines(++lines);
        const asked = messagesWritten(child).at(-1);
        await startOf(rig, child, row.tool_use_id, asked);
        child.line(JSON.stringify({ ...row, description: orderOf(asked).title ?? row.description }));
        child.line(JSON.stringify(outcomeLine(row.tool_use_id, row.task_id)));
        child.line(JSON.stringify(hostResult()));
        running.set(row.task_id, { call, role });
        continue;
      }
      child.line(JSON.stringify(row));
      if (row.subtype === "task_notification") {
        const one = running.get(row.task_id);
        running.delete(row.task_id);
        last = Math.max(0, (await one.call).body.completion_tokens ?? 0);
        answered += last;
        ran.push(one.role);
      }
      if (row.type === "result" && row.modelUsage !== undefined) {
        const now = sumOf(row.modelUsage, "outputTokens");
        // One planner's chapter alone since the last total moved: what the total moved by is that chapter's.
        if (now > before && ran.length === 1 && ran[0] === "planner") {
          chapters.push({ said: now - before, answered: last });
        }
        if (now > before) {
          before = now;
          ran = [];
        }
      }
    }
    assert.equal(await booked(), 226223 + 468, "the run's output as booked");
    // The last reviewer ends after the last result, and its end says only its last call: when the process ends, the rest is reckoned from
    // the 30,000 bytes it wrote, its thinking's signature among them.
    child.exit(0);
    await rig.engine.awaitUsage((usage) => usage.reduce((sum, one) => sum + (one.tokens_out ?? 0), answered) > 226223 + 7500);
    const all = await booked();
    assert.ok(all < 226223 + 10000, "the last reviewer was booked at far more than it wrote: " + all);
    // The planner's turn that was stopped had written 28,927 tokens no line showed: they are booked to the planner, not to whoever ran beside it.
    // A chapter is its call's own answer and, where the answer fell short, one record of the rest.
    const records = rig.engine.usage.map((one) => one.tokens_out ?? 0);
    const exact = chapters.filter((one) => one.said === one.answered || records.includes(one.said - one.answered));
    assert.ok(exact.length >= PLANNER_CHAPTERS, `chapters booked at their own figure: ${exact.length} of ${JSON.stringify(chapters)}`);
  }));
