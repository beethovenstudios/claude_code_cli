// The facts and the committed recordings read as data: what the facts cite, what the recordings hold and what they must not hold, and the
// pairing of the hook inputs with the stream.
// SPDX-License-Identifier: Apache-2.0
//
// Nothing starts here but one plain call for the stream cases; the rest reads the plugin's own facts and the files of tests/fixtures.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, findHook, noHost, playStream, recorded, recordedJson, recordedLines, runHookedText, withClaude } from "./rig.mjs";

const has = (whole, part) => whole.includes(part);

// Every tool any recording's init lists is a key of the table. The table may name more: the CLI's own channel for a schema answer is listed
// only by a call that asks for one.
test("ClaudeCodeCli.TableCoversTheInit", () => {
  const { tools, modes } = facts();
  let listed = 0;
  for (const file of ["text.ndjson", "text_probe.ndjson", "text_files.ndjson", "text_subagent.ndjson"]) {
    const init = recordedJson(file).find((line) => line.type === "system" && line.subtype === "init");
    assert.ok(init, file);
    if (file === "text.ndjson") assert.equal(init.tools.length, 28);
    for (const tool of init.tools) {
      listed += 1;
      assert.ok(tool in tools, `${file}: the init lists ${tool}, which the tool table does not name`);
    }
  }
  assert.ok(listed > 0);
  assert.equal(tools.StructuredOutput.form, "inert");
  const forms = { Read: "read", Write: "write", Edit: "edit", Bash: "command", PowerShell: "command", Grep: "stage_tree", Glob: "stage_tree",
    WebFetch: "answer", WebSearch: "answer", Task: "spawn", ToolSearch: "inert", NotebookEdit: "deny" };
  for (const [tool, form] of Object.entries(forms)) assert.equal(tools[tool]?.form, form, tool);
  // The hook names the subagent tool otherwise than the init does; the shells are the two the recording ran under.
  assert.equal(tools.Task.hook_name, "Agent");
  assert.equal(tools.Bash.shell, "posix_sh");
  assert.equal(tools.PowerShell.shell, "powershell");
  // What the mode may do after a call: its hook can add context for the next step, and a recording proves it.
  assert.equal(modes.text.after_tool, true);
  assert.equal(modes.text.served, "proven");
});

// The MCP request carries the hook's call id, the hook runs under the shell the CLI's own Bash tool uses, the session is one process that takes many
// turns as stream-json lines, and a message written mid-turn joins the running turn.
test("ClaudeCodeCli.McpBlockCarriesWhatTheCaptureProved", () => {
  const { mcp } = facts();
  assert.equal(mcp.pairing, "call-id");
  assert.equal(mcp.hook_shell, "posix_sh");
  assert.equal(mcp.process, "kept");
  assert.equal(mcp.framing, "lines");
  assert.equal(mcp.prompt_via, "stdin");
  assert.equal(mcp.mid_turn_messages, false);
  assert.equal(mcp.hook_fail.exit_code, 2);
});

// The capture's note says the MCP request carries the hook's call id in its _meta as claudecode/toolUseId: the block names that member.
test("ClaudeCodeCli.McpNamesTheMetadataMemberItsCallIdRidesIn", () => {
  const { mcp } = facts();
  assert.equal(mcp.pairing, "call-id");
  assert.equal(mcp.pairing_meta, "claudecode/toolUseId");
});

// The facts name the leading recordings and say they were edited by hand, in plain words; neither holds the account's home, a machine path or a
// vendor id.
test("ClaudeCodeCli.McpRecordingsAreNamedAndScrubbed", () => {
  const { sources } = facts();
  assert.ok("mcp.served" in sources, "sources has no 'mcp.served'");
  assert.ok("fixtures.hand_edited" in sources);
  const machine = /Users[\\/]|[A-Za-z]:[\\/]projects/;
  const vendorId = /(toolu|msg|req)_(?!lifecycle)[0-9A-Za-z]{6,}/;
  for (const file of ["mcp.ndjson", "mcp_hooks.ndjson"]) {
    assert.ok(has(sources["mcp.served"], file), `mcp.served does not name ${file}`);
    assert.ok(has(sources["fixtures.hand_edited"], file), `fixtures.hand_edited does not name ${file}`);
    const text = recorded(file);
    assert.ok(text.length > 0);
    assert.ok(!machine.test(text), file);
    assert.ok(!vendorId.test(text), file);
  }
});

// The facts' citations name the recording that shows a thing by its file, never by a capture id of the notes it came from, and say which model ids no
// recording reached.
test("ClaudeCodeCli.TheManifestSourcesNameTheServedProof", () => {
  const { sources } = facts();
  for (const [key, cited] of Object.entries(sources)) {
    assert.equal(typeof cited, "string", key);
    assert.ok(!/\bC[0-9]+[a-z]?\b/.test(cited), `${key} names a capture id: ${cited}`);
    assert.ok(!/[Cc]apture/.test(cited), `${key} names a capture: ${cited}`);
  }
  for (const proof of ["text.ndjson", "text_hooks.ndjson", "text_probe.ndjson"]) assert.ok(has(sources["modes.text.served"], proof), `modes.text.served does not name ${proof}`);
  assert.ok(!has(sources["modes.text.served"], "text_parent_files.ndjson"), "the old mode's probe proves nothing here");
  assert.ok(!("modes.text.isolation" in sources), "the old key's citation moved to modes.text.served");
  assert.ok("modes.text" in sources);
  for (const gone of ["--safe-mode", "--tools", "--disallowedTools"]) assert.ok(!has(sources["modes.text"], gone), `modes.text still cites ${gone}`);
  assert.ok(has(sources["modes.text"], "--setting-sources"));
  assert.ok(has(sources.models, "by hand"), sources.models);
  for (const unreached of ["best", "fable", "opusplan", "sonnet[1m]", "opus[1m]"]) assert.ok(has(sources.models, unreached), `sources.models does not name ${unreached}`);
});

// The conversation mode is served and proven by its recordings: the mark is set, the mode takes context after a tool ran as the text mode does, and
// the facts cite the recordings.
test("ClaudeCodeCli.TheConversationModeIsProvenByItsRecordings", () => {
  const { modes, sources } = facts();
  const mode = modes.conversation;
  assert.equal(mode.served, "proven");
  assert.equal(mode.after_tool, true);
  assert.notEqual(mode.hook_shell ?? "", "");
  const served = sources["modes.conversation.served"];
  assert.ok(served);
  for (const proof of ["conversation.ndjson", "conversation_input.ndjson", "conversation_tools.ndjson", "conversation_hooks.ndjson"]) assert.ok(has(served, proof), `modes.conversation.served does not name ${proof}`);
  assert.ok(!has(served, "Unproven"), served);
  assert.ok(!has(served, "no two-turn run is recorded"), served);
  for (const edited of ["conversation_tools.ndjson", "conversation_hooks.ndjson"]) assert.ok(has(sources["fixtures.hand_edited"], edited), `fixtures.hand_edited does not name ${edited}`);
});

// The product's block carries every field two agents of its one process can differ in, each by a subagent's definition: the model of each route,
// the effort where a mode the process runs takes one and the plugin names its levels, and each role's own prompt.
test("ClaudeCodeCli.ProductBlockCoversWhatRoutesVary", () => {
  const all = facts();
  const block = all.process;
  assert.ok(block, "claude_code_cli has no process block");
  const fields = block.host.subagent_fields ?? [];
  assert.notEqual(block.one_model_per_process, true);
  assert.ok(fields.includes("model"), "two agents can differ in model, which no subagent's definition carries");
  assert.ok(fields.includes("system_prompt"), "two agents can differ in system_prompt, which no definition carries");
  if (all.mcp.takes_effort || all.modes.conversation.takes_effort) {
    assert.ok((all.effort.values ?? []).length > 0);
    assert.ok(fields.includes("effort"), "two agents can differ in effort, which no subagent's definition carries");
  }
});

// The init's capability list holds the vendor's own names: a name that reads like an id is still the vendor's.
test("ClaudeCodeCli.TheInitKeepsTheVendorsOwnCapabilityNames", () => {
  const text = recorded("text.ndjson");
  assert.ok(has(text, '"msg_lifecycle_v1"'));
  assert.ok(!has(text, "MESSAGE-ID_v1"));
});

// The recordings were made in the capture's own per-caller stage folder. The mode, as the product has it, has the stage root as its working
// directory and one stage for every caller, so no recorded path or word names the old folders.
test("ClaudeCodeCli.TheRecordingsNameTheProductStageRoot", () => {
  for (const file of ["text.ndjson", "text_hooks.ndjson", "text_probe.ndjson", "text_files.ndjson", "text_subagent.ndjson", "conversation.ndjson", "conversation_tools.ndjson", "conversation_hooks.ndjson"]) {
    const text = recorded(file);
    assert.ok(text.length > 0, file);
    assert.ok(!has(text, "stage\\\\main"), file);
    assert.ok(!has(text, "stage/main"), file);
    assert.ok(!has(text, "stage\\\\AGENT"), `${file}: a subagent has no stage folder of its own`);
    assert.ok(!has(text, "stage/AGENT"), file);
  }
  assert.ok(has(recorded("text_hooks.ndjson"), '"cwd":"<session>\\\\.bvn\\\\stage"'));
});

// Every call the model made in the recordings was caught by a hook, and the two name it alike: each hook input of the calls recorded has its
// tool-use block in one of the streams, with the very id.
test("ClaudeCodeCli.EveryHookIdHasItsStreamCounterpart", () => {
  const inStreams = new Set();
  for (const file of ["text.ndjson", "text_files.ndjson", "text_subagent.ndjson"]) {
    for (const line of recordedJson(file)) {
      if (line.type !== "assistant") continue;
      for (const block of line.message.content) if (block.type === "tool_use") inStreams.add(block.id);
    }
  }
  let before = 0;
  for (const input of recordedJson("text_hooks.ndjson")) {
    if (input.hook_event_name !== "PreToolUse") continue;
    before += 1;
    assert.ok(inStreams.has(input.tool_use_id), `${input.tool_name} has no tool-use block in the streams`);
  }
  assert.ok(before >= 15);
});

// The recordings carry no part of the account's plan: not its tier, not how much of a window is used or when it resets, not why overage is off,
// and a thinking signature is a short fixed token; the served recordings carry nothing of the account or the machine either.
test("ClaudeCodeCli.TheRecordingsHoldNoPlanStateOfTheAccount", () => {
  const served = ["text.ndjson", "text_hooks.ndjson", "text_probe.ndjson", "text_files.ndjson", "text_subagent.ndjson", "conversation.ndjson",
    "conversation_input.ndjson", "conversation_tools.ndjson", "conversation_hooks.ndjson"];
  const files = ["status.json", "text_opus.ndjson", "text_error.ndjson", "text_haiku.ndjson", "text_schema.ndjson", "text_sonnet_low.ndjson", ...served];
  for (const file of files) {
    const text = recorded(file);
    assert.ok(text.length > 0, file);
    assert.ok(!has(text, '"subscriptionType":"max"'), file);
    assert.ok(!has(text, "org_level_disabled"), file);
    assert.ok(!/"utilization":0\.[0-9]*[1-9]/.test(text), file);
    assert.ok(!/"resetsAt":[0-9]{6,}/.test(text), file);
    for (const state of ['"overageStatus":"rejected"', '"overageStatus":"allowed"', '"isUsingOverage":false', '"isUsingOverage":true', '"rateLimitType":"five_hour"', '"rateLimitType":"seven_day"']) {
      assert.ok(!has(text, state), `${file}: ${state}`);
    }
    for (const match of text.matchAll(/"signature":"([^"]*)"/g)) assert.ok(match[1].length < 40, `${file}: a thinking signature is not a fixed token`);
  }
  const machine = /Users[\\/]|[A-Za-z]:[\\/]projects|[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[a-z]{2,}/;
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
  const vendorId = /(toolu|msg|req)_(?!lifecycle)[0-9A-Za-z]{6,}/;
  for (const file of served) {
    const text = recorded(file);
    assert.ok(!machine.test(text), file);
    assert.ok(!uuid.test(text), file);
    assert.ok(!vendorId.test(text), file);
    assert.ok(!has(text, '"five_hour"') && !has(text, '"seven_day"'), file);
    assert.ok(!has(text, '"timestamp":"20'), file);
    for (const skill of ["deep-research", "design-sync", "dataviz", "update-config", "fewer-permission-prompts"]) assert.ok(!has(text, skill), `${file}: the account's own skill ${skill}`);
    if (!["text_hooks.ndjson", "conversation_input.ndjson", "conversation_hooks.ndjson"].includes(file)) assert.ok(has(text, '"slash_commands":["SCRUBBED-COMMAND"]'), file);
  }
});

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
    assert.equal(child.argv[child.argv.indexOf("--setting-sources") + 1], "local");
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
