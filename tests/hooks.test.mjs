// The hook's inputs as the generic calls Beethoven decides on, and the decisions as the hook's answers.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin on the text mode (the facts without the host block), posts one call offered to an agent and sends the recorded
// hook inputs on the process's relay key, as the CLI's hook command sends them.

import { test } from "node:test";
import assert from "node:assert/strict";

import { runVendor, withPlugin } from "./harness.mjs";
import { allowedWith, decisionOf, facts, findHook, recordedJson, reasonOf, refusedWith, throughHandler, updatedOf, withText } from "./rig.mjs";

const pathOf = (input) => input.tool_input.file_path;

/** The name this CLI gives a tool of Beethoven's server: the facts' pattern over the server and the tool. */
const servedName = (tool) => facts().served_tool.name.replace("{server}", facts().mcp_server).replace("{tool}", tool);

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

// Each recorded hook input becomes the generic call Beethoven decides on, with its own tool and arguments.
test("ClaudeCodeCli.ServedHookAnswers", () =>
  withText({}, async (rig) => {
    const inputs = recordedJson("text_hooks.ndjson");
    const served = async (input) => {
      const seen = await throughHandler(rig, input);
      assert.ok(seen.served, `the hook input reached no served call: ${JSON.stringify(input)}`);
      return seen.served;
    };
    // Read: the file's path, and the argument the rewrite replaces.
    const read = findHook(inputs, "PreToolUse", "Read");
    let call = await served(read);
    assert.equal(call.vendor_tool, "Read");
    assert.equal(call.served_tool, "read_file");
    assert.deepEqual(call.args, { path: pathOf(read) });
    assert.equal(call.rewrite_key, "file_path");
    assert.equal(call.call_id, read.tool_use_id);
    // A Read with an offset and a limit asks for that window: from the offset to the last line it covers.
    const windowed = findHook(inputs, "PreToolUse", "Read", 2);
    assert.ok("offset" in windowed.tool_input, JSON.stringify(windowed));
    call = await served(windowed);
    assert.deepEqual(call.args, { path: pathOf(windowed), from: "2000", to: "2004" });
    // Edit and Write.
    const edit = findHook(inputs, "PreToolUse", "Edit");
    call = await served(edit);
    assert.equal(call.served_tool, "replace_text");
    assert.deepEqual(call.args, { path: pathOf(edit), old: "alpha", new: "ALPHA", all: false });
    assert.equal(call.rewrite_key, "file_path");
    const write = findHook(inputs, "PreToolUse", "Write");
    call = await served(write);
    assert.equal(call.served_tool, "create_file");
    assert.deepEqual(call.args, { path: pathOf(write), text: write.tool_input.content });
    assert.equal(call.rewrite_key, "file_path");
    // Both shell tools are the one tool: the command, and the argument the rewrite replaces.
    for (const shell of ["Bash", "PowerShell"]) {
      const input = findHook(inputs, "PreToolUse", shell);
      call = await served(input);
      assert.equal(call.form, "command", shell);
      assert.equal(call.served_tool, "run", shell);
      assert.deepEqual(call.args, { line: input.tool_input.command, cwd: "" }, shell);
      assert.equal(call.rewrite_key, "command", shell);
    }
    // A search and a listing are staged trees: the pattern, the root the model named, and the argument the rewrite replaces is that root.
    const grep = findHook(inputs, "PreToolUse", "Grep");
    call = await served(grep);
    assert.equal(call.served_tool, "search");
    assert.deepEqual(call.args, { text: "NEEDLE", path: grep.tool_input.path, glob: "", regex: true });
    assert.equal(call.rewrite_key, "path");
    const glob = findHook(inputs, "PreToolUse", "Glob");
    call = await served(glob);
    assert.equal(call.served_tool, "list_files");
    assert.deepEqual(call.args, { path: glob.tool_input.path, pattern: "*.txt" });
    assert.equal(call.rewrite_key, "path");
    // The web is answered, never rewritten: the url or the query is the input.
    const fetch = findHook(inputs, "PreToolUse", "WebFetch");
    call = await served(fetch);
    assert.equal(call.served_tool, "web");
    assert.deepEqual(call.args, { url: "https://example.com/atlantis" });
    assert.equal(call.rewrite_key, "");
    call = await served({ ...fetch, tool_name: "WebSearch", tool_use_id: "TOOL-USE-SYNTH", tool_input: { query: "made-up question" } });
    assert.equal(call.served_tool, "web");
    assert.deepEqual(call.args, { query: "made-up question" });
    // A subagent's input names it, and that is the caller.
    const subagent = inputs.filter((one) => "agent_id" in one && one.hook_event_name === "PreToolUse").pop();
    assert.ok(subagent);
    call = await served(subagent);
    assert.notEqual(call.caller, "");
    assert.equal(call.caller, subagent.agent_id);
    // The hook after a tool ran is another event of the same call, and no served call: it has nothing to add.
    const after = await throughHandler(rig, findHook(inputs, "PostToolUse", "Read"));
    assert.equal(after.served, undefined);
    assert.ok(Object.keys(after.answer).length === 0 || after.answer === "", JSON.stringify(after.answer));
    {
      // Every tool the table refuses speaks a tell the host holds, in a field of its own, never in a note nobody reads.
      const { tools } = facts();
      let denied = 0;
      for (const [name, tool] of Object.entries(tools)) {
        if (tool.form !== "deny") {
          assert.ok(!tool.tell, `${name} is served and names a refusal`);
          continue;
        }
        denied += 1;
        assert.match(String(tool.tell), /^serve\.[a-z_]+$/, `${name} names the tell '${tool.tell}'`);
      }
      // SendMessage is not refused: it is the host's continue of a subagent it started (process.host.continue_tool).
      assert.equal(denied, 16);
      assert.notEqual(tools.SendMessage.form, "deny", "the host cannot continue a subagent it started");
      assert.equal(tools.NotebookEdit.tell, "serve.no_interactive");
      assert.equal(tools.Monitor.tell, "serve.no_background");
      assert.equal(tools.TaskStop.tell, "serve.no_background");
    }
    {
      // The host names the tool that continues a subagent it started, as the recording of a continue shows it.
      const all = facts();
      assert.equal(all.process.host.continue_tool, "SendMessage");
      assert.ok(!("no_conversation" in all), "the facts say the CLI cannot keep a conversation");
    }
    {
      // Every tool any recording's init lists is a key of the table. The table may name more: the CLI's own channel for a schema answer is listed
      // only by a call that asks for one.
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
    }
    {
      // A refusal of a tool the agent does not offer lists the agent's own tools as Claude Code's session writes a tool of Beethoven's server:
      // mcp__bvn__<tool>.
      assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
      assert.ok(!("wrapper" in facts().served_tool), "Claude Code calls the server's tools directly");
    }
    {
      // A tool gets the name of Beethoven's server's tool only when the asking agent offers it: a tool no tool of the CLI's own serves keeps its own name
      // when it is not offered, so no model is told a tool its session does not have.
      const { tools } = facts();
      assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
      const served = new Set(Object.values(tools).map((entry) => entry.tool).filter(Boolean));
      assert.ok(!served.has("open_wave") && !served.has("not_a_tool_of_anyone"), "a tool of Beethoven's server that no native tool serves has a native entry");
      assert.ok(!("wrapper" in facts().served_tool));
    }
    {
      // A tool of Beethoven's that one of the CLI's own tools serves is named by that tool, whether or not the agent is offered the tool: a model is told
      // Read, never read_file or mcp__bvn__read_file, for the tool its session has. A tool no tool of the CLI's own serves keeps the name of the server's tool.
      const { tools } = facts();
      for (const [tool, vendorName] of [["read_file", "Read"], ["create_file", "Write"], ["replace_text", "Edit"], ["search", "Grep"], ["list_files", "Glob"]]) {
        assert.equal(tools[vendorName].tool, tool, vendorName);
        const claimed = Object.keys(tools).filter((key) => tools[key].tool === tool);
        assert.deepEqual(claimed, [vendorName], `${tool} is served by more than the one native tool`);
      }
      assert.equal(servedName("open_wave"), "mcp__bvn__open_wave");
    }
    {
      // Bash and PowerShell both serve the tool run; the entry that says `names_tool` is the one a model is told, and no other entry says it. WebFetch and
      // WebSearch both serve web and neither says it, so web is named by neither.
      const { tools } = facts();
      const marked = Object.keys(tools).filter((key) => tools[key].names_tool === true);
      assert.deepEqual(marked, ["Bash"], "the entries that mark the tool a tool is named by");
      assert.equal(tools.Bash.tool, "run");
      assert.equal(tools.PowerShell.tool, "run");
      assert.equal(tools.WebFetch.tool, "web");
      assert.equal(tools.WebSearch.tool, "web");
      assert.ok(!tools.WebFetch.names_tool && !tools.WebSearch.names_tool, "web is served by two tools and marked on neither");
    }
    {
      // Every tool of the table that Beethoven serves or follows becomes, through the plugin's own hook, the served call its case holds: the served
      // tool, each served argument, the argument a rewrite replaces and the id of the tool's use, as the serve exit sees them. Every served entry of the
      // table has a case.
      const all = filledCalls();
      const covered = new Set(all.map((one) => one.tool === "Task" ? "Agent" : one.tool));
      for (const [name, entry] of Object.entries(facts().tools)) {
        if (entry.form === "deny" || entry.form === "inert") continue;
        assert.ok(covered.has(name) || covered.has(entry.hook_name), `the tool ${name} has no case`);
      }
      for (const one of all.filter((each) => each.byTable && each.call.served_tool !== "" && !each.call.refusal)) {
        const { served } = await throughHandler(rig, one.input);
        assert.ok(served, `${one.source}: ${one.tool} reached no served call`);
        assert.equal(served.served_tool, one.call.served_tool, `${one.source}: ${one.tool}`);
        assert.deepEqual(served.args, one.call.served_args, `${one.source}: ${one.tool}`);
        assert.equal(served.rewrite_key, one.call.rewrite_key, `${one.source}: ${one.tool}`);
        assert.equal(served.call_id, one.call.call_id, `${one.source}: ${one.tool}`);
      }
    }
  }));

// The tools the hook can name with no tool of Beethoven's are named and nothing more: the subagent tool names the type of agent it starts,
// and a tool of the CLI's own that reads no project file is let run on its own input.
test("ClaudeCodeCli.AToolWithNoToolOfBeethovensIsNamedAndNothingMore", () =>
  withText({}, async (rig) => {
    const inputs = recordedJson("text_hooks.ndjson");
    // The subagent tool is named Agent by the hook (its init lists it as Task), and the call names the type of agent it starts.
    const spawn = findHook(inputs, "PreToolUse", "Agent");
    assert.ok(spawn);
    const started = await throughHandler(rig, spawn);
    assert.equal(started.served, undefined, "a start of a subagent was served as a call");
    assert.notEqual(decisionOf(started.answer), "", `the start of a subagent reached no decision: ${JSON.stringify(started.answer)}`);
    // A tool with no tool of Beethoven's is let run on the CLI's own input.
    const tool = { ...findHook(inputs, "PreToolUse", "Read"), tool_name: "ToolSearch", tool_input: { query: "select:Read" }, tool_use_id: "TOOL-USE-SYNTH" };
    const inert = await throughHandler(rig, tool);
    assert.ok(inert.served);
    assert.equal(inert.served.form, "inert");
    assert.equal(inert.served.served_tool, "");
    assert.equal(decisionOf(inert.answer), "allow", JSON.stringify(inert.answer));
    assert.deepEqual(updatedOf(inert.answer), tool.tool_input, "an inert tool did not run on the CLI's own input");
  }));

// A Read with one bound is still a window: an offset alone runs to the CLI's own default length, a limit alone starts at the first line, and
// an offset of zero is the first line.
test("ClaudeCodeCli.AReadWithOneBoundIsStillAWindow", () =>
  withText({}, async (rig) => {
    let n = 0;
    const servedArgs = async (options) => {
      const input = { hook_event_name: "PreToolUse", tool_name: "Read", tool_use_id: `TOOL-USE-SYNTH-${n++}`, tool_input: { ...options, file_path: "big.txt" } };
      return (await throughHandler(rig, input)).served?.args;
    };
    assert.deepEqual(await servedArgs({}), { path: "big.txt" });
    assert.deepEqual(await servedArgs({ offset: 10 }), { path: "big.txt", from: "10", to: "2009" });
    assert.deepEqual(await servedArgs({ limit: 5 }), { path: "big.txt", from: "1", to: "5" });
    assert.deepEqual(await servedArgs({ offset: 0, limit: 3 }), { path: "big.txt", from: "1", to: "3" });
  }));

// A search's options reach the served search, so the staged set is the one the model's own options would find: -i as ignore-case and a file
// type as a glob; a glob the model gave stands.
test("ClaudeCodeCli.AGrepsOptionsReachTheServedSearch", () =>
  withText({}, async (rig) => {
    const input = { hook_event_name: "PreToolUse", tool_name: "Grep", tool_use_id: "TOOL-USE-SYNTH", tool_input: { pattern: "readme", "-i": true, type: "md" } };
    const first = (await throughHandler(rig, input)).served;
    assert.ok(first);
    assert.deepEqual(first.args, { text: "readme", path: "", glob: "*.md", regex: true, ignore_case: true });
    assert.equal(first.refusal, "");
    const globbed = (await throughHandler(rig, { ...input, tool_use_id: "TOOL-USE-SYNTH-2", tool_input: { ...input.tool_input, glob: "docs/*" } })).served;
    assert.ok(globbed);
    assert.equal(globbed.args.glob, "docs/*");
  }));

// The multiline option cannot be carried by the served search: the call is refused with the tell that names it.
test("ClaudeCodeCli.AMultilineGrepIsRefusedWithATellNamingIt", () =>
  withText({}, async (rig) => {
    const input = { hook_event_name: "PreToolUse", tool_name: "Grep", tool_use_id: "TOOL-USE-SYNTH", tool_input: { pattern: "a.*b", multiline: true } };
    const seen = await throughHandler(rig, input);
    assert.ok(seen.served);
    assert.equal(seen.served.refusal, "serve.no_multiline");
  }));

// A call of a tool of Beethoven's server is named mcp__<server>__<tool> by the hook: it reaches the serve handler as a call of that server,
// and the tool the serve handler is told is the server's own name for the tool, the part after the server.
test("ClaudeCodeCli.AServerCallsToolReachesTheHandlerAsTheServersToolName", () =>
  withText({}, async (rig) => {
    const input = { hook_event_name: "PreToolUse", tool_name: "mcp__bvn__list_files", tool_use_id: "TOOL-USE-SYNTH", tool_input: { path: "." } };
    const { served } = await throughHandler(rig, input);
    assert.ok(served);
    assert.equal(served.form, "mcp");
    assert.equal(served.mcp_server, "bvn");
    assert.equal(served.vendor_tool, "mcp__bvn__list_files");
    assert.equal(served.served_tool, "list_files");
  }));

// Each decision becomes the answer the CLI's hook contract reads: an allowed call is accepted with the input the native tool must run on, a
// command runs in the foreground, a refusal denies with the tell as the reason, and Beethoven's own result is the reason of a refused web call.
test("ClaudeCodeCli.TheDecisionsBecomeTheHooksAnswers", () =>
  withText({}, async (rig) => {
    const inputs = recordedJson("text_hooks.ndjson");
    // An allowed call is accepted with the one argument the native tool must run on.
    const read = findHook(inputs, "PreToolUse", "Read");
    rig.state.verdict = allowedWith({ file_path: "C:/bvn_served/s1/.bvn/stage/notes.txt" }, "file_path");
    const staged = await rig.hook(0, read);
    assert.equal(decisionOf(staged), "allow", JSON.stringify(staged));
    assert.equal(staged.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.deepEqual(updatedOf(staged), { file_path: "C:/bvn_served/s1/.bvn/stage/notes.txt" });
    // A command runs in the foreground: a background run the model asked for is turned off in the rewritten input, and an input that asked
    // for none is not given the member.
    const shell = findHook(inputs, "PreToolUse", "Bash");
    rig.state.verdict = allowedWith({ command: "RELAY-LINE", description: "d", run_in_background: true }, "command");
    const foreground = await rig.hook(0, shell);
    assert.equal(updatedOf(foreground).command, "RELAY-LINE");
    assert.equal(updatedOf(foreground).description, "d");
    assert.equal(updatedOf(foreground).run_in_background, false);
    rig.state.verdict = allowedWith({ command: "RELAY-LINE" }, "command");
    assert.ok(!("run_in_background" in updatedOf(await rig.hook(0, shell))));
    // A refusal denies the call with the tell as the reason, and carries no input.
    rig.state.verdict = refusedWith("[serve.read_again]");
    const denied = await rig.hook(0, read);
    assert.equal(decisionOf(denied), "deny", JSON.stringify(denied));
    assert.equal(reasonOf(denied), "[serve.read_again]");
    assert.ok(!("updatedInput" in denied.hookSpecificOutput));
    // Beethoven's own result, as the reason of a refused web call, reaches the model whole.
    rig.state.verdict = refusedWith("[serve.answer]\nTHE PAGE SAYS HELLO");
    const answered = await rig.hook(0, findHook(inputs, "PreToolUse", "WebFetch"));
    assert.equal(decisionOf(answered), "deny");
    assert.equal(reasonOf(answered), "[serve.answer]\nTHE PAGE SAYS HELLO");
  }));

// ---- a tool of Beethoven's own that names an agent ---------------------------------------------------------------------------------

test("a call of Beethoven's own that names an agent keeps every argument; a start and a continue are still written in the CLI's words", async () => {
  const asked = { agent: "visualize", question: "Draw the kitchen window with its curtains.", own_idea: true };
  const passed = { agent: "job-43/coordinator", message: "use the blue one" };
  const start = { agent: "writer", prompt: "T-1", description: "chat", background: true };
  const goOn = { resume: "AGENT-01", prompt: "T-2", description: "chat", background: true };
  const read = await withPlugin({}, ({ engine }) => runVendor(engine, `const input = (args) => JSON.parse(v.cliHookReply({ state: {}, decision: { allow: true, args } }).stdout).hookSpecificOutput.updatedInput;
globalThis.bvnCase = JSON.stringify(${JSON.stringify([asked, passed, start, goOn])}.map(input));`));
  assert.deepEqual(read[0], asked);
  assert.deepEqual(read[1], passed);
  assert.deepEqual(read[2], { subagent_type: "writer", prompt: "T-1", description: "chat", run_in_background: true });
  assert.deepEqual(read[3], { to: "AGENT-01", message: "T-2", summary: "chat" });
});
