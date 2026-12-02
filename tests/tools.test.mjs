// How this CLI names the tools of Beethoven's server and its own, and how its tool table fills the call each hook input becomes.
// SPDX-License-Identifier: Apache-2.0
//
// The names are the plugin's facts (served_tool, the tools table); the calls are what the plugin's hook function and the library's own table
// fill from a hook input, compared whole, run as modules in the plugin's world.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, findHook, noHost, recordedJson, throughHandler, withClaude, withText } from "./rig.mjs";
import { runVendor, withPlugin } from "./harness.mjs";

/** The name this CLI gives a tool of Beethoven's server: the facts' pattern over the server and the tool. */
const servedName = (tool) => facts().served_tool.name.replace("{server}", facts().mcp_server).replace("{tool}", tool);

// A refusal of a tool the agent does not offer lists the agent's own tools as Claude Code's session writes a tool of Beethoven's server:
// mcp__bvn__<tool>.
test("VendorTool.TheFactsNameAServedToolAsMcpBvnOnClaudeCode", () => {
  assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
  assert.ok(!("wrapper" in facts().served_tool), "Claude Code calls the server's tools directly");
  return Promise.resolve();
});

// A tool gets the name of Beethoven's server's tool only when the asking agent offers it: a tool no tool of the CLI's own serves keeps its own name
// when it is not offered, so no model is told a tool its session does not have.
test("VendorTool.TheFactsGiveNoNativeEntryToAToolNoNativeToolServesOnClaudeCode", () => {
  const { tools } = facts();
  assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
  const served = new Set(Object.values(tools).map((entry) => entry.tool).filter(Boolean));
  assert.ok(!served.has("open_wave") && !served.has("not_a_tool_of_anyone"), "a tool of Beethoven's server that no native tool serves has a native entry");
  assert.ok(!("wrapper" in facts().served_tool));
  return Promise.resolve();
});

// A tool of Beethoven's that one of the CLI's own tools serves is named by that tool, whether or not the agent is offered the tool: a model is told
// Read, never read_file or mcp__bvn__read_file, for the tool its session has. A tool no tool of the CLI's own serves keeps the name of the server's tool.
test("VendorTool.TheFactsNameEachNativeToolByItsToolOnClaudeCode", () => {
  const { tools } = facts();
  for (const [tool, vendorName] of [["read_file", "Read"], ["create_file", "Write"], ["replace_text", "Edit"], ["search", "Grep"], ["list_files", "Glob"]]) {
    assert.equal(tools[vendorName].tool, tool, vendorName);
    const claimed = Object.keys(tools).filter((key) => tools[key].tool === tool);
    assert.deepEqual(claimed, [vendorName], `${tool} is served by more than the one native tool`);
  }
  assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
  return Promise.resolve();
});

// Bash and PowerShell both serve the tool run; the entry that says `names_tool` is the one a model is told, and no other entry says it. WebFetch and
// WebSearch both serve web and neither says it, so web is named by neither.
test("VendorTool.TheFactsMarkOneOfTwoNativeToolsOnClaudeCode", () => {
  const { tools } = facts();
  const marked = Object.keys(tools).filter((key) => tools[key].names_tool === true);
  assert.deepEqual(marked, ["Bash"], "the entries that mark the tool a tool is named by");
  assert.equal(tools.Bash.tool, "run");
  assert.equal(tools.PowerShell.tool, "run");
  assert.equal(tools.WebFetch.tool, "web");
  assert.equal(tools.WebSearch.tool, "web");
  assert.ok(!tools.WebFetch.names_tool && !tools.WebSearch.names_tool, "web is served by two tools and marked on neither");
  return Promise.resolve();
});

// Each tool the hook reads as one of Beethoven's tools reads it as the tool its own entry in the facts says, so the names a model is told and the
// calls the hook forms are one fact.
test("VendorTool.EveryHandlersToolIsItsEntrysToolOnClaudeCode", () =>
  withText({}, async (rig) => {
    const { tools } = facts();
    const inputs = recordedJson("text_hooks.ndjson");
    for (const vendorTool of ["Read", "Edit", "Write", "Bash", "PowerShell", "Grep", "Glob", "WebFetch"]) {
      assert.ok(vendorTool in tools, vendorTool);
      const tool = tools[vendorTool].tool;
      assert.ok(tool, `${vendorTool}: the entry says no tool`);
      const { served } = await throughHandler(rig, findHook(inputs, "PreToolUse", vendorTool));
      assert.ok(served, vendorTool);
      assert.equal(served.served_tool, tool, `${vendorTool}: the hook reads the tool as another tool than its entry says`);
    }
  }));

// A tool of Beethoven's server is formed from the server's name alone: the hook reads mcp__<server>__<tool> as a call of that server whether or not
// the tools table lists it. Pinned before the hand entries go: it passes with them removed.
test("VendorTool.ALanesToolIsFormedWithNoHandEntryOnClaudeCode", () =>
  withClaude({ edit: (edited) => { noHost(edited); for (const key of Object.keys(edited.tools)) if (key.startsWith("mcp__bvn__")) delete edited.tools[key]; } }, async (rig) => {
    rig.call("hi", { agent: "x" });
    await rig.process(0);
    const input = { hook_event_name: "PreToolUse", tool_name: "mcp__bvn__open_wave", tool_use_id: "TOOL-USE-SYNTH", tool_input: {} };
    const { served } = await throughHandler(rig, input);
    assert.ok(served);
    assert.equal(served.form, "mcp");
    assert.equal(served.mcp_server, "bvn");
    assert.equal(served.served_tool, "open_wave");
  }));

// ---- the tool table fills the calls ------------------------------------------------------------------------------------------------

const WRITTEN = "written from the rule that fills the tool's call";

/** The whole call the hook before a tool answers for @p input: the tool's own arguments under their own names, the id of the tool's use, and the
 *  subagent that made the call as its caller. */
const claudeCall = (input, servedTool, servedArgs, rewriteKey) => ({ hook: "tool", tool: input.tool_name, mcp_server: "", served_tool: servedTool, served_args: servedArgs,
  rewrite_key: rewriteKey, args: input.tool_input ?? {}, spawn: "", call_id: input.tool_use_id, caller: input.agent_id ?? "" });
const writtenHook = (tool, args) => ({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: args, tool_use_id: "TOOL-USE-WRITTEN" });
/** The @p nth hook input before @p tool in a capture of a whole process run, whose lines hold each input beside the time it was taken at. */
const capturedHook = (file, tool, nth = 0) => findHook(recordedJson(file).map((one) => one.input), "PreToolUse", tool, nth);

/** Every tool of the table that Beethoven serves or follows, as hook inputs and the calls they become: one from a recording for each tool a recording
 *  holds, and one written for each rule no recording reaches. */
function filledCalls() {
  const cases = [];
  const add = (source, input, servedTool, servedArgs, rewriteKey, change = (call) => call) => {
    assert.ok(input && typeof input === "object", `${source} holds no such hook input`);
    cases.push({ source, tool: input.tool_name, args: input.tool_input ?? {}, input, call: change(claudeCall(input, servedTool, servedArgs, rewriteKey)), byTable: true });
    return cases.at(-1);
  };
  const file = "text_hooks.ndjson";
  const hooks = recordedJson(file);
  const arg = (input, name) => (input.tool_input ?? {})[name] ?? "";
  const plainRead = findHook(hooks, "PreToolUse", "Read");
  add(file, plainRead, "read_file", { path: arg(plainRead, "file_path") }, "file_path");
  // The third recorded read names a window: 5 lines from line 2000.
  const rangedRead = findHook(hooks, "PreToolUse", "Read", 2);
  add(file, rangedRead, "read_file", { path: arg(rangedRead, "file_path"), from: "2000", to: "2004" }, "file_path");
  // The fourth is a subagent's, which the call names as its caller.
  const bySubagent = findHook(hooks, "PreToolUse", "Read", 3);
  assert.equal(bySubagent.agent_id, "AGENT-ID-1");
  add(file, bySubagent, "read_file", { path: arg(bySubagent, "file_path") }, "file_path");
  const edit = findHook(hooks, "PreToolUse", "Edit");
  add(file, edit, "replace_text", { path: arg(edit, "file_path"), old: "alpha", new: "ALPHA", all: false }, "file_path");
  const write = findHook(hooks, "PreToolUse", "Write");
  add(file, write, "create_file", { path: arg(write, "file_path"), text: arg(write, "content") }, "file_path");
  add(file, findHook(hooks, "PreToolUse", "Bash"), "run", { line: "echo hi", cwd: "" }, "command");
  add(file, findHook(hooks, "PreToolUse", "PowerShell"), "run", { line: "Get-Date", cwd: "" }, "command");
  const search = findHook(hooks, "PreToolUse", "Grep");
  add(file, search, "search", { text: "NEEDLE", path: arg(search, "path"), glob: "", regex: true }, "path");
  const glob = findHook(hooks, "PreToolUse", "Glob");
  add(file, glob, "list_files", { path: arg(glob, "path"), pattern: "*.txt" }, "path");
  add(file, findHook(hooks, "PreToolUse", "WebFetch"), "web", { url: "https://example.com/atlantis" }, "");
  // The start of a subagent serves no tool: the call names the definition asked for and the prompt the start was given.
  const agent = findHook(hooks, "PreToolUse", "Agent");
  add(file, agent, "", {}, "", (call) => ({ ...call, spawn: "general-purpose", spawn_prompt: arg(agent, "prompt") }));
  // A continue of a subagent the host started names the subagent and the message it is sent.
  const continueFile = "process_c4e_continue_hooks.ndjson";
  add(continueFile, capturedHook(continueFile, "SendMessage"), "", {}, "", (call) => ({ ...call, spawn: "AGENT-01", spawn_prompt: "T-c4e00002" }));
  // A tool of an MCP server is named by the server, so no entry of the table fills it: the hook reads the name.
  const serverFile = "mcp_hooks.ndjson";
  const echo = findHook(recordedJson(serverFile).map((one) => one.input ?? one), "PreToolUse", "mcp__bvn__echo");
  add(serverFile, echo, "", {}, "", (call) => ({ ...call, mcp_server: "bvn", served: "echo" })).byTable = false;

  // A first line alone runs on for the CLI's own read length, 2000 lines.
  add(WRITTEN, writtenHook("Read", { file_path: "notes.txt", offset: 10 }), "read_file", { path: "notes.txt", from: "10", to: "2009" }, "file_path");
  // A length alone starts at the first line, and so does a first line of zero.
  add(WRITTEN, writtenHook("Read", { file_path: "notes.txt", limit: 5 }), "read_file", { path: "notes.txt", from: "1", to: "5" }, "file_path");
  add(WRITTEN, writtenHook("Read", { file_path: "notes.txt", offset: 0, limit: 3 }), "read_file", { path: "notes.txt", from: "1", to: "3" }, "file_path");
  add(WRITTEN, writtenHook("Edit", { file_path: "notes.txt", old_string: "a", new_string: "b", replace_all: true }), "replace_text", { path: "notes.txt", old: "a", new: "b", all: true }, "file_path");
  add(WRITTEN, writtenHook("Grep", { pattern: "needle", path: "src", "-i": true }), "search", { text: "needle", path: "src", glob: "", regex: true, ignore_case: true }, "path");
  // A file type is a glob when the search names none, and the glob wins when it names both.
  add(WRITTEN, writtenHook("Grep", { pattern: "needle", type: "ts" }), "search", { text: "needle", path: "", glob: "*.ts", regex: true }, "path");
  add(WRITTEN, writtenHook("Grep", { pattern: "needle", glob: "*.md", type: "ts" }), "search", { text: "needle", path: "", glob: "*.md", regex: true }, "path");
  // A search over several lines cannot be carried by the served search: the call is refused with the tell that says so.
  add(WRITTEN, writtenHook("Grep", { pattern: "needle", multiline: true }), "search", { text: "needle", path: "", glob: "", regex: true }, "path", (call) => ({ ...call, refusal: "serve.no_multiline" }));
  add(WRITTEN, writtenHook("WebSearch", { query: "harbour code" }), "web", { query: "harbour code" }, "");
  // A web search with no query is not refused here: the served tool answers for it.
  add(WRITTEN, writtenHook("WebSearch", {}), "web", { query: "" }, "");
  // The CLI lists its subagent tool as Task and its hook names it Agent: either name starts a subagent.
  add(WRITTEN, writtenHook("Task", { subagent_type: "writer", prompt: "T-1" }), "", {}, "", (call) => ({ ...call, spawn: "writer", spawn_prompt: "T-1" }));
  return cases;
}

// Every tool of the table that Beethoven serves or follows becomes, through the plugin's own hook, exactly the call its case holds: the served tool,
// each served argument, the argument a rewrite replaces, the agent a subagent is started as with its prompt, a refusal, and for a tool of an MCP server
// the server and its tool. The whole call is compared, so a member the hook adds or drops fails. Every served entry of the table has a case.
test("ClaudeCodeCli.EveryServedToolFillsTheCallItsFunctionFilled", () =>
  withPlugin({}, async ({ engine }) => {
    const all = filledCalls();
    const covered = new Set(all.map((one) => one.tool === "Task" ? "Agent" : one.tool));
    for (const [name, entry] of Object.entries(facts().tools)) {
      if (entry.form === "deny" || entry.form === "inert") continue;
      assert.ok(covered.has(name) || covered.has(entry.hook_name), `the tool ${name} has no case`);
    }
    const said = await runVendor(engine, `const facts = ${JSON.stringify(facts())}; const inputs = ${JSON.stringify(all.map((one) => one.input))};
globalThis.bvnCase = JSON.stringify(inputs.map((input) => v.cliHook({ input, facts }).call));`);
    all.forEach((one, at) => assert.deepEqual(said[at], one.call, `${one.source}: ${one.tool}`));
  }));

// The committed tool table says the same by itself: the shared library, given a tool, its arguments and the table, fills the served tool, the served
// arguments, the rewrite member, the subagent and the refusal of every case, with nothing of the plugin's hook between them.
test("ClaudeCodeCli.TheTableAloneFillsEveryServedTool", () =>
  withPlugin({}, async ({ engine }) => {
    const all = filledCalls().filter((one) => one.byTable);
    const said = await runVendor(engine, `import { callOf } from "plugin:cli_host/lib/tools.js";
const facts = ${JSON.stringify(facts())}; const cases = ${JSON.stringify(all.map((one) => ({ tool: one.tool === "Task" ? "Task" : one.tool, args: one.args })))};
globalThis.bvnCase = JSON.stringify(cases.map((one) => callOf(one.tool, one.args, facts)));`);
    all.forEach((one, at) => {
      const filled = said[at];
      assert.ok(filled, `${one.source}: ${one.tool} is no call of the table`);
      assert.equal(filled.served_tool, one.call.served_tool, `${one.source}: ${one.tool}`);
      assert.deepEqual(filled.served_args, one.call.served_args, `${one.source}: ${one.tool}`);
      assert.equal(filled.rewrite_key, one.call.rewrite_key, `${one.source}: ${one.tool}`);
      assert.equal(filled.spawn, one.call.spawn ?? "", `${one.source}: ${one.tool}`);
      assert.equal(filled.spawn_prompt ?? "", one.call.spawn_prompt ?? "", `${one.source}: ${one.tool}`);
      assert.equal(filled.refusal ?? "", one.call.refusal ?? "", `${one.source}: ${one.tool}`);
    });
  }));
