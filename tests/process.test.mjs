// The process the plugin starts for a call, as the host reads it: the hook's clock, the relay's conf, the working folder, the refusal of a call that
// names no role, the arguments no start may carry, and the hook's answers for the tools the plugin refuses or hands a shell.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { facts, decisionOf, findHook, noHost, recordedJson, throughHandler, withClaude, withHost, withText, reasonOf } from "./rig.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** The timeout the hook before each tool of process @p index's settings file is given; -1 when it names none. */
async function hookTimeoutOf(rig, index) {
  const settings = await rig.jsonFile(index, "settings.json");
  return settings.hooks?.PreToolUse?.[0]?.hooks?.[0]?.timeout ?? -1;
}

// A plain call's start holds no argument that drops the hook or turns the CLI's own approvals off.
test("ClaudeCodeCli.NoStartArgumentDropsTheHookOnAPlainCallsStart", () =>
  withHost({ settings: {} }, async (rig) => {
    const forbidden = new Set(readFileSync(join(here, "fixtures", "forbidden_args.txt"), "utf8").split(/\r?\n/).filter((one) => one !== "" && !one.startsWith("#")));
    assert.ok(forbidden.size > 0, "no forbidden argument was read");
    const forbids = (argument) => {
      if (forbidden.has(argument)) return true;
      const equals = argument.indexOf("=");
      return equals !== -1 && (forbidden.has(argument.slice(0, equals)) || forbidden.has(argument.slice(equals + 1)));
    };
    rig.call("hello", { agent: "x" });
    const child = await rig.process(0);
    assert.ok(child.argv.length > 0);
    for (const argument of child.argv) assert.ok(!forbids(argument), `${argument} is an argument no CLI start may carry`);
  }));

// A process that hosts the agents Beethoven carries may be joined by a coordinator, so its hook is given the ceiling the relay wrote for the key,
// not the hook clock: the CLI's clock must outlast a call held for the coordinator.
test("ClaudeCodeCli.AHostsHookIsGivenTheCeilingAsItsTimeout", () =>
  withHost({ settings: {} }, async (rig) => {
    rig.call("hello", { agent: "x" });
    await rig.process(0);
    const conf = await rig.jsonFile(0, "bvn_relay.json");
    assert.equal(conf.held_ceiling_s, 600);
    assert.equal(await hookTimeoutOf(rig, 0), conf.held_ceiling_s, "the hook's timeout is not the key's ceiling");
    assert.ok(await hookTimeoutOf(rig, 0) > conf.hook_timeout_s);
    {
      // The longest hook timeout the CLI takes is named, as a placeholder the user's recording session replaces: it is not a recording, and the sources say so.
      const all = facts();
      assert.ok("hook_timeout_max_s" in all.mcp, "the mcp block names no longest hook timeout");
      assert.equal(all.mcp.hook_timeout_max_s, 600);
      assert.ok(all.sources["mcp.hook_timeout_max_s"], "no source says where the longest hook timeout comes from");
    }
  }));

// Pin: a process that carries no coordinator (the one-shot text mode with no host block) keeps the hook clock as the CLI's own hook timeout.
test("ClaudeCodeCli.AKeyThatCarriesNoCoordinatorKeepsTheHookClockAsItsTimeout", () =>
  withText({}, async (rig) => {
    const conf = await rig.jsonFile(0, "bvn_relay.json");
    assert.equal(conf.held_ceiling_s, conf.hook_timeout_s);
    assert.equal(await hookTimeoutOf(rig, 0), conf.hook_timeout_s);
  }));

// The CLI starts in the stage root of its key, so the paths it prints are that folder and the project's own relative path.
test("ClaudeCodeCli.ItStartsInTheStageRootOfItsKey", () =>
  withText({}, async (_rig, child) => {
    assert.ok(child.folder, "the process starts in no folder");
    assert.ok(!child.folder.includes(".bvn"), child.folder);
    assert.ok(!child.folder.includes("/stage"), child.folder);
  }));

// The relay answers with the session's fail answer whenever it cannot reach a decision; the conf the host writes for a session of this CLI holds the
// exit code 2 with an empty stdout, which the CLI reads as a blocked call.
test("ClaudeCodeServed.TheRelaysFailAnswerIsExitTwoWithNothingPrinted", () =>
  withHost({ settings: {} }, async (rig) => {
    rig.call("hello", { agent: "x" });
    await rig.process(0);
    const conf = await rig.jsonFile(0, "bvn_relay.json");
    assert.ok(conf, "the host wrote no relay conf for the session");
    assert.equal(conf.fail_exit_code, 2);
    assert.equal(conf.fail_stdout, "", `the fail answer prints something: '${conf.fail_stdout}'`);
    {
      // The answer a failed hook prints is named by the plugin, not left to the default: a blocking exit code for the hook before a call.
      const { mcp, sources } = facts();
      assert.ok("hook_fail" in mcp, "mcp names no hook_fail");
      assert.equal(mcp.hook_fail.exit_code, 2);
      assert.ok("mcp.hook_fail" in sources);
    }
  }));

// A denied tool is told its own entry's tell: the serve handler is handed the refusal of that tool and not another's, with the CLI's own name for the
// tool, and the answer the hook prints carries the reason the serve handler gave.
test("ClaudeCodeServed.ADeniedToolIsServedItsOwnTellAndTheReasonIsHanded", () =>
  withText({}, async (rig) => {
    const base = findHook(recordedJson("text_hooks.ndjson"), "PreToolUse", "Read");
    let count = 0;
    for (const [tool, tell] of [["NotebookEdit", "serve.no_interactive"], ["Monitor", "serve.no_background"], ["TaskStop", "serve.no_background"], ["Skill", "serve.denied"]]) {
      rig.state.verdict = { allow: false, reason: `[${tell}] ${tool}` };
      const input = { ...base, tool_name: tool, tool_input: {}, tool_use_id: `TOOL-USE-D${++count}` };
      const { served, answer } = await throughHandler(rig, input);
      assert.ok(served, tool);
      assert.equal(served.refusal, tell, `${tool}: the refusal is not the tool's own tell`);
      assert.equal(served.vendor_tool, tool);
      assert.equal(decisionOf(answer), "deny", JSON.stringify(answer));
      assert.ok(reasonOf(answer).includes(tell) && reasonOf(answer).includes(tool), reasonOf(answer));
    }
  }));

// A Bash call is served as a command, and the serve handler is offered the form with the shell its declaration names, Git Bash; a PowerShell call is
// offered the same form with PowerShell: the host quotes the relay's run line for the shell the form names, and the hook hands the CLI that line in
// place of the command, which is never in it.
test("ClaudeCodeServed.ABashCallIsOfferedItsShellAndTheVerdictsLineIsHanded", () =>
  withText({}, async (rig) => {
    assert.equal(facts().tools.Bash.shell, "posix_sh");
    rig.state.verdict = { allow: true, ticket: "T-1", run_line: "'/opt/bvn/bvn_relay' 'run' 'T-1'", rewrite_key: "command", args: { command: "'/opt/bvn/bvn_relay' 'run' 'T-1'", description: "d" } };
    const printed = await rig.hook(0, findHook(recordedJson("text_hooks.ndjson"), "PreToolUse", "Bash"));
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    const line = printed.hookSpecificOutput.updatedInput.command;
    assert.ok(line.startsWith("'"), `the line is not quoted for a POSIX shell: ${line}`);
    assert.ok(line.includes("bvn_relay"), line);
    assert.ok(!line.includes("Set-Content"), `the command itself rides the CLI's line: ${line}`);
  }));

test("ClaudeCodeServed.APowerShellCallIsOfferedItsShellAndTheVerdictsLineIsHanded", () =>
  withText({}, async (rig) => {
    const served = (await throughHandler(rig, findHook(recordedJson("text_hooks.ndjson"), "PreToolUse", "PowerShell"))).served;
    assert.equal(served.form, "command");
    assert.equal(served.vendor_tool, "PowerShell");
    assert.equal(facts().tools.PowerShell.shell, "powershell");
    rig.state.verdict = { allow: true, ticket: "T-2", run_line: "& '/opt/bvn/bvn_relay' 'run' 'T-2'", rewrite_key: "command", args: { command: "& '/opt/bvn/bvn_relay' 'run' 'T-2'" } };
    const printed = await rig.hook(0, findHook(recordedJson("text_hooks.ndjson"), "PreToolUse", "PowerShell"));
    assert.ok(printed.hookSpecificOutput.updatedInput.command.startsWith("& "), JSON.stringify(printed));
  }));
