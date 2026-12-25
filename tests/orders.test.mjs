// The plugin's side of the orders: what its host start gives the CLI, the line an order is, the request that ends one subagent, and the
// recorded runs of the mod read line after line.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { facts, runVendor, withPlugin } from "./harness.mjs";

const MOD_RUNS = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "mod");

/** What the vendor's module answers for @p expression, over the module `v`. */
const answered = (expression) => withPlugin({}, ({ engine }) => runVendor(engine, `globalThis.bvnCase = JSON.stringify(${expression});`));

/** A host start's request, as the library gives it. */
const START = {
  mode: "mcp",
  request: {
    mode: "mcp", dir: "/s", system_prompt: "", model: "haiku", server_name: "bvn",
    relay: { hook: ["/r/bvn_relay", "hook"], mcp: ["/r/bvn_relay", "mcp"] },
    agent_folder: "claude_config/agents", agent_servers_field: "mcpServers", subagents: [],
    mod_files: [{ path: "mod/.claude-plugin/plugin.json", text: "{}" }, { path: "mod/hooks/register.js", text: "REGISTER" }],
  },
};

test("ClaudeCodeOrders.AHostStartHoldsTheModAndSaysWhereItIs", async () => {
  const plan = await answered(`v.cliStart(${JSON.stringify(START)})`);
  const written = plan.files.map((one) => one.path);
  assert.ok(written.includes("mod/hooks/register.js"), `the mod's files are not written: ${written}`);
  const at = plan.args.indexOf("--plugin-dir");
  assert.ok(at >= 0 && plan.args[at + 1] === "/s/mod", JSON.stringify(plan.args));
  const words = JSON.parse(plan.env_set.BVN_HOST_MOD ?? "[]");
  assert.ok(words[0] === "/r/bvn_relay" && words.includes("mod_ready"), `the mod is not told how to say it is loaded: ${JSON.stringify(words)}`);
});

test("ClaudeCodeOrders.AnOrderIsOneLineOfTheHosts", async () => {
  const order = { v: 1, n: 7, do: "start", agent: "bvn_0", title: "chat 7", text: "two\nlines" };
  const plan = await answered(`v.cliSend(${JSON.stringify({ mode: "mcp", state: { mode: "mcp", in_turn: true }, call: "c1", order })})`);
  assert.equal(plan.stdin_lines?.length, 1, `no line was written for the order: ${JSON.stringify(plan)}`);
  const content = JSON.parse(plan.stdin_lines[0]).message.content;
  const text = typeof content === "string" ? content : (content?.[0]?.text ?? "");
  assert.ok(text.startsWith("bvn-order:"), text);
  assert.deepEqual(JSON.parse(text.slice("bvn-order:".length)), order);
});

test("ClaudeCodeOrders.AStopEndsOneSubagentByItsTask", async () => {
  const plan = await answered(`v.cliStop(${JSON.stringify({ state: { mode: "mcp", tasks: { a1: { ended: false }, a2: { ended: false } } }, call: "c1", task: "a1" })})`);
  assert.equal(plan.kill, false);
  assert.equal(plan.stdin_lines.length, 1, `nothing ends the subagent: ${JSON.stringify(plan)}`);
  assert.deepEqual(JSON.parse(plan.stdin_lines[0]).request, { subtype: "stop_task", task_id: "a1" });
});

/** The recorded run @p file read line after line, its orders' outcomes written in the form the mod writes them: each dropped order
 *  takes the next number, and the id of the subagent whose start it made (none for a continue). Answers {events, orders}. */
async function replayed(file) {
  const lines = [];
  const orders = [];
  const seen = new Set();
  let fresh = "";
  for (const raw of readFileSync(join(MOD_RUNS, file), "utf8").split(/\r?\n/)) {
    if (raw === "") continue;
    const record = JSON.parse(raw);
    if (record.d !== "out") continue;
    for (const line of record.l.split("\n")) {
      if (line.trim() === "") continue;
      let read = JSON.parse(line);
      if (read.subtype === "task_started" && !seen.has(read.task_id)) {
        seen.add(read.task_id);
        fresh = read.task_id;
      }
      if (read.prompt_submit_outcome?.reason === "an order") {
        const outcome = { n: orders.length + 1, ...(fresh === "" ? {} : { id: fresh }) };
        fresh = "";
        orders.push(outcome);
        read = { ...read, prompt_submit_outcome: { ...read.prompt_submit_outcome, reason: "bvn-outcome:" + JSON.stringify(outcome) } };
      }
      lines.push(JSON.stringify(read));
    }
  }
  const events = await withPlugin({}, ({ engine }) => runVendor(engine, `let state = { mode: "mcp", server: "stub" };
const events = [];
for (const line of ${JSON.stringify(lines)}) {
  const read = v.cliLine({ line, state });
  state = read.state;
  for (const event of read.events) events.push(event);
}
globalThis.bvnCase = JSON.stringify(events);`));
  return { events, orders };
}

/** The outcomes among @p events, as {n, id?}. */
const outcomes = (events) => events.filter((one) => one.name === "outcome")
  .map((one) => ({ n: one.n, ...(one.id ? { id: one.id } : {}) }));

/** What every line's result says the main conversation spent, and the replies no subagent gave. */
const assertNothingSpentOrSaidByTheMainConversation = (events) => {
  const spent = events.filter((one) => one.name === "usage" && !one.caller);
  assert.ok(spent.length > 0, "no result was read");
  for (const one of spent) assert.equal((one.input ?? 0) + (one.output ?? 0), 0, JSON.stringify(one));
  assert.deepEqual(events.filter((one) => one.name === "reply" && !one.caller), [], "a dropped line was taken for a reply");
};

test("ClaudeCodeOrders.ReplayTwoSubagentsAndFourOrders", async () => {
  const { events, orders } = await replayed("two_helpers.ndjson");
  assert.equal(orders.length, 4);
  assert.deepEqual(outcomes(events), orders);
  const starts = events.filter((one) => one.name === "spawned");
  assert.deepEqual(starts.map((one) => one.title), ["a", "b", "a", "b"], "a start does not say its title");
  for (const id of [starts[0].caller, starts[1].caller]) {
    const bound = events.findIndex((one) => one.name === "spawned" && one.caller === id);
    const words = events.findIndex((one) => one.name === "reply_delta" && one.caller === id);
    assert.ok(bound >= 0 && words > bound, `${id} spoke before it was bound`);
  }
  assertNothingSpentOrSaidByTheMainConversation(events);
});

test("ClaudeCodeOrders.ReplayOneSubagentEndedAlone", async () => {
  const { events, orders } = await replayed("stop_one.ndjson");
  assert.deepEqual(outcomes(events), orders);
  const starts = events.filter((one) => one.name === "spawned");
  const [stopped, other] = [starts[0].caller, starts[1].caller];
  assert.ok(events.some((one) => one.name === "subagent_failed" && one.caller === stopped), "the ended subagent did not fail");
  assert.ok(events.some((one) => one.name === "reply_delta" && one.caller === other), "the other subagent gave no words");
  assert.ok(!events.some((one) => one.name === "subagent_failed" && one.caller === other), "the other subagent was ended with it");
  assertNothingSpentOrSaidByTheMainConversation(events);
});

// The last good version is started by its path with the updater switched off for that one process: the host sets only the names the
// facts list.
test("ClaudeCodeOrders.TheUpdaterCanBeSwitchedOffForOneProcess", async () => {
  const names = facts().env.set_names;
  assert.ok(names.includes("DISABLE_AUTOUPDATER"), `the facts list no such name: ${names}`);
  const plan = await answered(`v.cliStart(${JSON.stringify(START)})`);
  assert.equal(plan.env_set.DISABLE_AUTOUPDATER, undefined, "an ordinary start switches the person's updater off");
});

// The version the program says of itself is the one that runs, whatever was installed since it was last asked.
test("ClaudeCodeOrders.TheInitLineSaysTheProgramsVersion", async () => {
  const line = JSON.stringify({ type: "system", subtype: "init", model: "haiku", tools: [], mcp_servers: [], claude_code_version: "2.1.357" });
  const read = await answered(`v.cliLine({ line: ${JSON.stringify(line)}, state: { mode: "mcp" } })`);
  assert.equal(read.events.find((one) => one.name === "init")?.version, "2.1.357", JSON.stringify(read.events));
});
