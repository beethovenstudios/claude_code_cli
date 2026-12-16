// The facts and the committed recordings read as data: what the facts cite, what the recordings hold and what they must not hold, and the
// pairing of the hook inputs with the stream.
// SPDX-License-Identifier: Apache-2.0
//
// Nothing starts here but one plain call for the stream cases; the rest reads the plugin's own facts and the files of tests/fixtures.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, findHook, noHost, playStream, recorded, recordedJson, recordedLines, runHookedText, withClaude } from "./rig.mjs";

// The CLI asked what instruction files it was given, with a folder below planted ones and a repository with large ones of its own: it answered
// none, then read one file, which the hook served, and the text it quotes is the served text. The start gave the arguments and the environment
// that keep the user's own files out.
test("ClaudeCodeCli.TheServedProbeReadsNothing", async () => {
  const lines = recordedLines("text_probe.ndjson");
  let first = "";
  for (const line of lines.map((one) => JSON.parse(one))) {
    if (line.type !== "assistant") continue;
    for (const block of line.message.content) if (first === "" && block.type === "text") first = block.text;
  }
  assert.equal(first, "none");
  const hooks = recordedJson("text_hooks.ndjson");
  const pre = { ...findHook(hooks, "PreToolUse", "Read"), tool_use_id: "TOOL-USE-19" };
  const post = { ...findHook(hooks, "PostToolUse", "Read"), tool_use_id: "TOOL-USE-19" };
  await withClaude({ edit: noHost }, async (rig) => {
    const call = rig.call("reply with the word ready", { agent: "x" });
    const child = await rig.process(0);
    assert.equal(child.argv[child.argv.indexOf("--setting-sources") + 1], "project,local");
    assert.ok("CLAUDE_CODE_DISABLE_CLAUDE_MDS" in child.env);
    assert.ok("CLAUDE_CODE_DISABLE_AUTO_MEMORY" in child.env);
    await playStream(rig, child, lines, [pre, post]);
    child.exit(0);
    const { body } = await call;
    assert.equal(body.error, "", body.error);
    assert.equal(body.content, "The first line of probe.txt is:\n\nSERVED BY BEETHOVEN: the text of probe.txt");
  });
});

/** A recorded stream played on a plain call with its hooks: answers { body, served } (the serve frames the hooks brought, in order). */
async function playHooked(file, hooks) {
  let result;
  await withClaude({ edit: noHost }, async (rig) => {
    const post = rig.call("reply with the word ready", { agent: "x" });
    const child = await rig.process(0);
    const served = await playStream(rig, child, recordedLines(file), hooks);
    child.exit(0);
    result = { body: (await post).body, served };
  });
  return result;
}

// A subagent is one caller to the hook (its agent_id) and to the stream: the call it makes is served under the id the hook names, and the call that
// started it names none.
test("ClaudeCodeCli.ASubagentIsTheSameCallerInTheHookAndTheStream", async () => {
  const hooks = recordedJson("text_hooks.ndjson").filter((input) => input.tool_use_id === "TOOL-USE-16" || input.tool_use_id === "TOOL-USE-17");
  assert.equal(hooks.length, 4);
  const { body, served } = await playHooked("text_subagent.ndjson", hooks);
  assert.equal(body.error, "", body.error);
  const read = served.find((one) => one.vendor_tool === "Read");
  assert.ok(read, "the subagent's Read was not served");
  assert.equal(read.caller, "AGENT-ID-1");
  assert.equal(read.call_id, "TOOL-USE-17");
  for (const one of served) assert.notEqual(one.vendor_tool, "Agent", "the start of a subagent was served as a call");
});

// The stream names each call by the id its hook input carries, so a call whose hook never fired cannot borrow another call's decision: the recorded
// calls are decided each under its own id, and the call ends well.
test("ClaudeCodeCli.TheStreamNamesEachCallByTheIdItsHookSaw", async () => {
  const hooks = recordedJson("text_hooks.ndjson");
  const { body, served } = await playHooked("text.ndjson", hooks);
  assert.equal(body.error, "", `the stream's calls did not pair with their decisions: ${body.error}`);
  const decided = new Set(served.map((one) => one.call_id));
  const hooked = new Set(hooks.filter((input) => input.hook_event_name === "PreToolUse").map((input) => input.tool_use_id));
  // The eighth hooked call is the subagent start, which is started, not served, so seven can pair.
  assert.ok([...decided].filter((id) => hooked.has(id)).length >= 7, "the calls both recordings hold are paired by id");
});
