// The Claude Code plugin on the cli_host library: its manifest and facts as committed, its account, its models, its install command.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin into the engine's run mode (tests/harness.mjs) and asks it as the registrar and the panels do.

import { test } from "node:test";
import assert from "node:assert/strict";

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { facts, loadPlugin, manifest, pluginDir, pluginFile, runVendor, withPlugin } from "./harness.mjs";

const ID = "claude_code_cli";

/** Every language folder of the plugin's packs, each with what its web.json holds under the key (undefined: the key is missing). */
const packWords = (key) => readdirSync(join(pluginDir, "localization")).map((lang) => [lang, JSON.parse(pluginFile(`localization/${lang}/web.json`)).web?.[key]]);

// The plugin requires the library, provides the three slots (and not the retired one), is granted what it uses and no loopback, and
// starts.
test("ClaudeCodeCli.TheProductPluginStartsOnTheLibraryAndProvidesEverySlot", () =>
  withPlugin({}, async ({ started }) => {
    const m = manifest();
    assert.deepEqual(m.requires, ["cli_host"]);
    assert.equal(m.memory_mb, 64);
    for (const slot of ["llm_style", "route_source", "account"]) assert.ok(slot in (m.provides ?? {}), `${ID} does not provide ${slot}`);
    assert.ok(!("outside_coordinator" in m.provides), "claude_code_cli still provides the retired slot");
    assert.deepEqual(m.provides.llm_style.styles, ["cli"]);
    for (const grant of ["process", "folder", "relay", "serve", "clock", "usage", "config", "prompts", "installer", "console", "locale"]) {
      assert.ok(grant in m.capabilities, `${ID} is not granted ${grant}`);
    }
    assert.ok(!("loopback" in m.capabilities), "claude_code_cli has no use for the loopback grant");
    assert.deepEqual(m.capabilities.process.programs, ["claude"]);
    assert.equal(m.capabilities.process.max_live, 1);
    assert.equal(m.capabilities.process.per, "plugin");
    assert.equal(m.capabilities.locale.prefix, "web_claude_code_cli__");
    assert.equal(started.id, ID);
    assert.ok(started.libraries.includes("cli_host"), "the plugin did not load on the library");
  }));

// The folder is the library's alone: it holds the vendor's files and brings no route with an address of its own to import.
test("ClaudeCodeCli.ItRunsOnThePluginEngineAlone", () => {
  for (const file of ["cli.json", "config.json", "lib/vendor.js"]) assert.ok(pluginFile(file).length > 0, `${ID} has no ${file}`);
  const config = JSON.parse(pluginFile("config.json"));
  assert.ok("program" in config);
  assert.ok(!("native_endpoints" in config), "the plugin brings no route with an address of its own to import");
  assert.ok(!("install" in facts()), "the install command is the translator's own (installArgv), not a block of the facts");
  assert.ok("routes" in config);
  assert.deepEqual(config.routes.value, [], "the default routes list is not empty");
  return Promise.resolve();
});

// The table holds the twelve models the CLI accepts, each on, in the order the old manifest listed them.
test("ClaudeCodeCli.ItsTableIsItsOwnModelsOn", () => {
  const table = facts().models;
  const ids = ["default", "best", "fable", "sonnet", "opus", "haiku", "sonnet[1m]", "opus[1m]", "opusplan", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
  assert.deepEqual(table.map((one) => one.id), ids);
  for (const one of table) assert.equal(one.on, true, `${one.id} does not start on`);
  assert.ok(!("model_names" in facts()), "the table holds the names; a second list would hold each id twice");
  return Promise.resolve();
});

// The routes the plugin brings are the table's models, one route each, keyed plugin:claude_code_cli/<id>.
test("ClaudeCodeCli.ItsTableIsItsOwnModelsOnRoutes", () =>
  withPlugin({ edit: (edited) => { edited.status_args = []; edited.list_models_args = []; } }, async ({ engine }) => {
    const routes = (await engine.routes(5000)).body.routes;
    assert.equal(routes.length, 12, routes.map((route) => route.key).join(", "));
    for (const route of routes) assert.ok(route.key.startsWith(`plugin:${ID}/`), route.key);
  }));

// The account offers a login and an install and no refresh; its install command is the translator's, and the facts hold the notice.
test("ClaudeCodeCli.ItsAccountOffersLoginAndInstallAndNoRefresh", () =>
  withPlugin({}, async ({ engine }) => {
    const status = (await engine.ask("account", "status", {})).body;
    assert.equal(status.login, true, "the account offers no login");
    assert.equal(status.install, true, "the account offers no install");
    assert.equal(status.refresh, false, "the account offers a refresh, which Claude Code has no model-list command for");
    assert.equal(status.display_name, `web_${ID}__display_name`);
    assert.equal(status.notice[0].key, `web_${ID}__notice`);
    const question = (await engine.ask("account", "install_argv", {})).body;
    assert.ok(Array.isArray(question.argv) && question.argv.length > 0, "the plugin gave no install command");
  }));

// The install command is the old engine's on Windows: the system PowerShell, no profile, its execution policy bypassed, and the vendor's
// installer script piped to its expression evaluator.
test("ClaudeCodeCli.ItsInstallCommandIsTheOldEnginesOnWindows", () =>
  withPlugin({}, async ({ engine }) => {
    const said = await runVendor(engine, 'globalThis.bvnCase = JSON.stringify(v.installArgv({ platform: "windows" }));');
    assert.deepEqual(said.argv, ["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"]);
  }));

// And on any other platform it is the shell running the vendor's installer script through bash.
test("ClaudeCodeCli.ItsInstallCommandIsTheOldEnginesOnPosix", () =>
  withPlugin({}, async ({ engine }) => {
    const said = await runVendor(engine, 'globalThis.bvnCase = JSON.stringify(v.installArgv({ platform: "posix" }));');
    assert.deepEqual(said.argv, ["/bin/sh", "-c", "curl -fsSL https://claude.ai/install.sh | bash"]);
  }));

// The facts declare that a notice exists; its words are a key of the plugin's own packs, in every language the packs hold.
test("ClaudeCodeCli.ItsFactsDeclareTheirNoticeAndThePacksHoldItsWords", () => {
  assert.equal(facts().notice, true);
  for (const [lang, text] of packWords(`web_${ID}__notice`)) {
    assert.ok(typeof text === "string" && text.includes("~/.claude/projects/"), `${lang} pack holds no notice: ${text}`);
  }
  for (const [lang, text] of packWords(`web_${ID}__display_name`)) assert.ok(typeof text === "string" && text.length > 0, `${lang} pack holds no display name`);
  assert.equal(packWords(`web_${ID}__display_name`).find(([lang]) => lang === "en")[1], "Claude Code");
  return Promise.resolve();
});

// The answer a failed hook prints is named by the plugin, not left to the default: a blocking exit code for the hook before a call.
test("ClaudeCodeCli.TheHookFailAnswerIsNamed", () => {
  const { mcp, sources } = facts();
  assert.ok("hook_fail" in mcp, "mcp names no hook_fail");
  assert.equal(mcp.hook_fail.exit_code, 2);
  assert.ok("mcp.hook_fail" in sources);
  return Promise.resolve();
});

// Every tool the table refuses speaks a tell the host holds, in a field of its own, never in a note nobody reads.
test("ClaudeCodeCli.EveryDenyEntrySpeaksATellTheHostHolds", () => {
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
  return Promise.resolve();
});

// ---- what every CLI plugin shares ---------------------------------------------------------------------------------------------------------------

// The mode in which a CLI runs with Beethoven's MCP server as the source of its tools is named `mcp`: no product plugin's facts hold the old name as a
// block, as the process block's mode, as a word the process carries, or anywhere in the file. The old name is joined from two parts so this case does
// not itself name it.
test("CliPlugins.NoVendorNamesTheOldMode", () => {
  const oldMode = `${"cli_"}${"runner"}`;
  const text = pluginFile("cli.json");
  const all = JSON.parse(text);
  assert.ok(!(oldMode in all), `${ID} still has a block named ${oldMode}`);
  assert.notEqual(all.process?.mode, oldMode, `${ID} runs its process on the old mode`);
  for (const word of all.process?.carries ?? []) assert.notEqual(word, oldMode, `${ID} carries the old mode`);
  assert.ok(!text.includes(oldMode), `${ID} names the old mode somewhere in its facts`);
  return Promise.resolve();
});

const config = () => JSON.parse(pluginFile("config.json"));

// The setting that lets a model be used when the account's plan has lapsed is off by default: one checkbox, with its label and its help, so the user
// chooses to be billed per use and the plugin never does it unasked.
test("Vendors/VendorConfig.PayAsYouGoIsOffByDefault/claude_code_cli", () => {
  const setting = config().allow_pay_as_you_go;
  assert.ok(setting, `${ID} describes no allow_pay_as_you_go setting`);
  assert.ok("value" in setting);
  assert.equal(setting.value, false, `allow_pay_as_you_go is not off by default: ${JSON.stringify(setting.value)}`);
  assert.equal(setting.label_key, `web_${ID}__allow_pay_as_you_go`);
  assert.equal(setting.help_key, `web_${ID}__allow_pay_as_you_go_help`);
  return Promise.resolve();
});

// The setting that turns models on has no default choice (null), so the table's starting ticks are in force until the user changes one.
test("Vendors/VendorModelsOn.ModelsOnHasNoDefaultChoice/claude_code_cli", () => {
  const modelsOn = config().models_on;
  assert.ok(modelsOn && "value" in modelsOn, `${ID} describes no models_on setting`);
  assert.equal(modelsOn.value, null, `models_on has a default choice: ${JSON.stringify(modelsOn.value)}`);
  assert.equal(modelsOn.choices_of, "models");
  assert.equal(modelsOn.label_key, `web_${ID}__models_on`);
  return Promise.resolve();
});

// The longest hook timeout the CLI takes is named, as a placeholder the user's recording session replaces: it is not a recording, and the sources say so.
test("Vendors/VendorHookTimeout.TheFactsNameTheLongestHookTimeoutTheCliTakes/claude_code_cli", () => {
  const all = facts();
  assert.ok("hook_timeout_max_s" in all.mcp, "the mcp block names no longest hook timeout");
  assert.equal(all.mcp.hook_timeout_max_s, 600);
  assert.ok(all.sources["mcp.hook_timeout_max_s"], "no source says where the longest hook timeout comes from");
  return Promise.resolve();
});
