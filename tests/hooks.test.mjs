// The hook's inputs as the generic calls Beethoven decides on, and the decisions as the hook's answers.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin on the text mode (the facts without the host block), posts one call offered to an agent and sends the recorded
// hook inputs on the process's relay key, as the CLI's hook command sends them.

import { test } from "node:test";
import assert from "node:assert/strict";

import { allowedWith, decisionOf, findHook, recordedJson, reasonOf, refusedWith, throughHandler, updatedOf, withText } from "./rig.mjs";

const pathOf = (input) => input.tool_input.file_path;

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
