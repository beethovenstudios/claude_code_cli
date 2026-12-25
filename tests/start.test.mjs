// The plugin's one-shot text mode and the kept conversation as the library starts them: the arguments, the environment, the two files the
// start writes in the session folder, and what reaches stdin.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin with the host block taken out of its facts (a plain call takes the text mode, a named conversation the
// conversation mode) and posts one call; the made-up Claude is the played child the engine's spawn exit hands over.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, noHost, withClaude } from "./rig.mjs";

const valueAfter = (list, flag) => list[list.indexOf(flag) + 1];
/** The plugin's own config folder for Claude Code: claude_config under the plugin's kept folder. */
// The kept root is <local data>/plugin_kept in the product and the run mode's in-memory kept root under test; the host's own
// cases pin the product's root, so this pattern holds the plugin's subfolder under either.
const CONFIG_FOLDER = /[\\/](plugin_)?kept[\\/]claude_code_cli[\\/]claude_config[\\/]?$/;

/** The settings file of the child's session holds one hook before each tool call and one after it, on every tool, running @p line. */
function expectTheHooks(settings, line) {
  assert.deepEqual(Object.keys(settings.hooks).sort(), ["PostToolUse", "PreToolUse"]);
  for (const event of ["PreToolUse", "PostToolUse"]) {
    const entries = settings.hooks[event];
    assert.equal(entries.length, 1, event);
    assert.equal(entries[0].matcher, "*");
    assert.equal(entries[0].hooks.length, 1);
    assert.equal(entries[0].hooks[0].type, "command");
    if (line !== undefined) assert.equal(entries[0].hooks[0].command, line);
  }
}

/** A plain call on the text mode, its process up; @p body gets the rig and the child. */
const withText = (options, body) =>
  withClaude({ ...options, edit: noHost }, async (rig) => {
    const post = rig.call(options.text ?? "reply with the word ready", options.extra ?? {});
    const child = await rig.process(0);
    await body(rig, child, post);
  });

// The served mode: the CLI keeps its own tools, so no argument switches them off, and the hook that catches every call rides in a
// settings file of the session that only the user's own settings sources could displace.
test("ClaudeCodeCli.ServedStartArgs", () =>
  withText({ extra: { model: "opus", effort: "high", messages: [
    { role: "system", content: "be brief", text: "be brief", segments: [] },
    { role: "user", content: "reply with the word ready", text: "reply with the word ready", segments: [] }] } }, async (rig, child) => {
    const dir = (await rig.file(0, "settings.json")) === null ? "" : child.argv[child.argv.indexOf("--settings") + 1].replace(/\/settings\.json$/, "");
    assert.deepEqual(child.argv, ["-p", "--verbose", "--output-format", "stream-json", "--settings", `${dir}/settings.json`, "--setting-sources",
      "user", "--no-session-persistence", "--model", "opus", "--effort", "high", "--system-prompt-file", `${dir}/system.md`]);
    for (const gone of ["--safe-mode", "--tools", "--disallowedTools", "--bare", "--pure"]) assert.ok(!child.argv.includes(gone), gone);
    // The system prompt rides a file of the session, the prompt rides stdin, and stdin closes: a one-shot call.
    assert.ok((await rig.file(0, "system.md")).includes("be brief"));
    await child.awaitStdin((one) => one.stdinClosed);
    assert.ok(child.stdin.includes("reply with the word ready"), child.stdin);
    // The settings hold one hook before each tool call and one after it, running one and the same line.
    const settings = await rig.jsonFile(0, "settings.json");
    expectTheHooks(settings);
    const line = settings.hooks.PreToolUse[0].hooks[0].command;
    assert.ok(line.includes("bvn_relay"), line);
    assert.equal(settings.hooks.PostToolUse[0].hooks[0].command, line);
    // Colour off, a dumb terminal, the user's instruction files and memory off, no built-in subagents at depth more than one, and the CLI's tool
    // search off: Claude Code 2.1.337 defers a connected server's tools to a search the model must run, so a subagent's definition naming them
    // resolved to nothing and its start was refused ("would be spawned with zero tools").
    const { BVN_RELAY_SESSION, CLAUDE_CONFIG_DIR, ...own } = child.env;
    assert.ok(BVN_RELAY_SESSION, "the start sets no relay session");
    assert.match(CLAUDE_CONFIG_DIR ?? "", CONFIG_FOLDER, "the start does not run Claude Code in its own config folder");
    assert.deepEqual(own, { NO_COLOR: "1", TERM: "dumb", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1", CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1", ENABLE_TOOL_SEARCH: "false", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" });
  }));

const system = (text) => ({ role: "system", content: text, text, segments: [] });
const user = (text) => ({ role: "user", content: text, text, segments: [] });

// With no model and no effort asked for, neither flag is sent, and no schema is asked for either.
test("ClaudeCodeCli.ServedStartArgsWithNoModelAndNoEffortSendNeither", () =>
  withText({ extra: { model: "" } }, async (_rig, child) => {
    for (const flag of ["--model", "--effort", "--json-schema"]) assert.ok(!child.argv.includes(flag), flag);
  }));

// The prompt reaches stdin byte for byte, the system prompt its file byte for byte, and no argument carries a placeholder or a word of the prompt.
test("ClaudeCodeCli.SubstitutionNeverTouchesThePrompt", () => {
  const systemText = "system {model} {id} {raw_prompt}";
  const text = "user: {model} {id} {raw_prompt} %s ${model} \n";
  return withText({ text, extra: { model: "opus", messages: [system(systemText), user(text)] } }, async (rig, child) => {
    await child.awaitStdin((one) => one.stdinClosed);
    assert.ok(child.stdin.includes(text), child.stdin);
    assert.ok((await rig.file(0, "system.md")).includes(systemText));
    assert.ok(!(await rig.file(0, "settings.json")).includes("{raw_prompt}"), "the settings carry a placeholder");
    for (const arg of child.argv) {
      assert.ok(!arg.includes("{raw_prompt}"), arg);
      assert.ok(!arg.includes("{id}"), arg);
      assert.ok(!arg.includes("user:"), arg);
    }
  });
});

// The product's mode reaches a real hook line through the host, with nothing injected by the test: the plugin names the shell its hook command runs
// under, the host quotes the relay's words for it, and a start made from that request writes the line into the settings file the CLI loads.
test("ClaudeCodeCli.TheTextModeGetsAHookLineFromTheHost", () => {
  const mode = facts().modes.text;
  assert.notEqual(mode.hook_shell ?? "", "", "the text mode names no hook shell");
  assert.notEqual(mode.hook_shell, "argv", "a settings file holds one command string, so the shell quotes a line");
  return withText({}, async (rig) => {
    const settings = await rig.jsonFile(0, "settings.json");
    expectTheHooks(settings);
    const line = settings.hooks.PreToolUse[0].hooks[0].command;
    assert.notEqual(line, "", "the product's mode would start behind an empty hook");
    assert.ok(line.includes("bvn_relay"), line);
    assert.ok(line.includes("hook"), line);
    assert.ok(line.includes("bvn_relay.json"), `the hook line names no conf: ${line}`);
  });
});

// The recordings were made with the CLI's own session variables unset; the start removes both, so the child runs in the environment the recordings
// saw even when Beethoven was itself started from one of the CLI's sessions.
test("ClaudeCodeCli.TheStartRemovesTheSessionVariablesTheRecordingsRanWithout", () =>
  withText({}, async (_rig, child) => {
    assert.ok(child.envUnset.includes("CLAUDECODE"));
    assert.ok(child.envUnset.includes("CLAUDE_CODE_ENTRYPOINT"));
    const { env } = facts();
    assert.ok(env.unset.includes("CLAUDECODE"));
    assert.ok(env.unset.includes("CLAUDE_CODE_ENTRYPOINT"));
    assert.ok(env.keep.includes("CLAUDE_CODE_OAUTH_TOKEN"));
  }));

// The same on the kept conversation's start.
test("ClaudeCodeCli.TheStartRemovesTheSessionVariablesTheRecordingsRanWithoutOnTheConversationMode", () =>
  withText({ extra: { conversation: "conv-env" } }, async (_rig, child) => {
    assert.equal(valueAfter(child.argv, "--input-format"), "stream-json", "the start is not the conversation mode's");
    assert.ok(child.envUnset.includes("CLAUDECODE"));
    assert.ok(child.envUnset.includes("CLAUDE_CODE_ENTRYPOINT"));
  }));
