// The Claude Code plugin on the cli_host library: its manifest and facts as committed, its account, its models, its install command.
// SPDX-License-Identifier: Apache-2.0
//
// Each case loads the plugin into the engine's run mode (tests/harness.mjs) and asks it as the registrar and the panels do.

import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { facts, loadPlugin, manifest, pluginDir, pluginFile, withPlugin } from "./harness.mjs";
import { recorded, recordedJson } from "./rig.mjs";

const ID = "claude_code_cli";

const VERSION_LINE = "2.1.328 (Claude Code)";
const VERSION = "2.1.328";
const COMMAND = "claude update";
const UPDATE_ARGS = ["update"];

/** A recording's lines before its output, as name to value. */
function recordedFields(text) {
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    if (line === "--- output") break;
    const colon = line.indexOf(": ");
    if (colon !== -1 && !(line.slice(0, colon) in fields)) fields[line.slice(0, colon)] = line.slice(colon + 2);
  }
  return fields;
}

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

// The routes the plugin brings are the table's models, one route each, keyed plugin:claude_code_cli/<id>.
test("ClaudeCodeCli.ItsTableIsItsOwnModelsOnRoutes", () =>
  withPlugin({ edit: (edited) => { edited.status_args = []; edited.list_models_args = []; } }, async ({ engine }) => {
    const routes = (await engine.routes(5000)).body.routes;
    assert.equal(routes.length, 12, routes.map((route) => route.key).join(", "));
    for (const route of routes) assert.ok(route.key.startsWith(`plugin:${ID}/`), route.key);
    {
      // Every shared name the table gives is a name of the product's models.ini (read from the installed Beethoven's own config folder): a name that
      // follows a moving alias carries no fitness, the versioned name a model reached carries one; and the full model each recorded run reached is a table
      // model whose name is the versioned one.
      const ROLES = ["coordinator", "orchestrator", "file_worker", "chat", "triage", "planner", "designer", "sysop", "web", "memorize", "redact", "reviewer", "live_watch", "general"];

      /** The product's models.ini as { name: { moves, fitness: { role: score } } }. */
      function sharedNames() {
        const installed = process.env.BVN_BEETHOVEN ?? "";
        const text = readFileSync(`${installed.replaceAll("\\", "/").replace(/\/[^/]*$/, "")}/config/models.ini`, "utf8");
        const names = {};
        let current = null;
        for (const raw of text.split(/\r?\n/)) {
          const line = raw.trim();
          const section = /^\[(.+)\]$/.exec(line);
          if (section) { current = { moves: false, fitness: {} }; names[section[1]] = current; continue; }
          if (!current || line.startsWith("#") || line === "") continue;
          const [key, ...rest] = line.split("=");
          const value = rest.join("=").trim();
          if (key.trim() === "moves") current.moves = value === "1";
          if (key.trim() === "fitness") for (const part of value.split(",")) { const [role, score] = part.split(":"); current.fitness[role.trim()] = Number(score); }
        }
        return names;
      }
      const names = sharedNames();
      assert.ok(Object.keys(names).length > 0, "no shared model name was read from the installed models.ini");
      for (const [name, entry] of Object.entries(names)) {
        if (entry.moves) assert.deepEqual(entry.fitness, {}, `${name} moves and must carry no fitness`);
        for (const [role, score] of Object.entries(entry.fitness)) {
          assert.ok(ROLES.includes(role), `${name} names the unknown role ${role}`);
          assert.ok(score >= 1 && score <= 100, `${name}:${role}`);
        }
      }
      const sharedById = {};
      for (const entry of facts().models) {
        if (!entry.name) continue;
        sharedById[entry.id] = entry.name;
        assert.ok(entry.name in names, `${entry.id} names '${entry.name}', which models.ini does not hold`);
      }
      for (const [alias, file, full, moving, versioned] of [
        ["opus", "text_opus.ndjson", "claude-opus-5-5", "claude-opus", "claude-opus-5.5"],
        ["sonnet", "text_sonnet_low.ndjson", "claude-sonnet-5-5", "claude-sonnet", "claude-sonnet-5.5"],
        ["haiku", "text_haiku.ndjson", "claude-haiku-5-5", "claude-haiku", "claude-haiku-5.5"],
      ]) {
        const init = recordedJson(file).find((line) => line.type === "system" && line.subtype === "init");
        assert.equal(init.model, full);
        assert.equal(sharedById[alias], moving);
        assert.equal(sharedById[full], versioned);
        assert.equal(names[moving].moves, true);
        assert.equal(names[versioned].moves, false);
        assert.notDeepEqual(names[versioned].fitness, {}, "a versioned name is one Beethoven can pick for a role");
      }
    }
    {
      // The table holds the twelve models the CLI accepts, each on, in the order the old manifest listed them.
      const table = facts().models;
      const ids = ["default", "best", "fable", "sonnet", "opus", "haiku", "sonnet[1m]", "opus[1m]", "opusplan", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
      assert.deepEqual(table.map((one) => one.id), ids);
      for (const one of table) assert.equal(one.on, true, `${one.id} does not start on`);
      assert.ok(!("model_names" in facts()), "the table holds the names; a second list would hold each id twice");
    }
    {
      // The setting that lets a model be used when the account's plan has lapsed is off by default: one checkbox, with its label and its help, so the user
      // chooses to be billed per use and the plugin never does it unasked.
      const setting = config().allow_pay_as_you_go;
      assert.ok(setting, `${ID} describes no allow_pay_as_you_go setting`);
      assert.ok("value" in setting);
      assert.equal(setting.value, false, `allow_pay_as_you_go is not off by default: ${JSON.stringify(setting.value)}`);
      assert.equal(setting.label_key, `web_${ID}__allow_pay_as_you_go`);
      assert.equal(setting.help_key, `web_${ID}__allow_pay_as_you_go_help`);
    }
    {
      // The setting that turns models on has no default choice (null), so the table's starting ticks are in force until the user changes one.
      const modelsOn = config().models_on;
      assert.ok(modelsOn && "value" in modelsOn, `${ID} describes no models_on setting`);
      assert.equal(modelsOn.value, null, `models_on has a default choice: ${JSON.stringify(modelsOn.value)}`);
      assert.equal(modelsOn.choices_of, "models");
      assert.equal(modelsOn.label_key, `web_${ID}__models_on`);
    }
    {
      // The product's block carries every field two agents of its one process can differ in, each by a subagent's definition: the model of each route,
      // the effort where a mode the process runs takes one and the plugin names its levels, and each role's own prompt.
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
    }
  }));

// The account offers a login and an install and no refresh; its install command is the translator's, and the facts hold the notice.
test("ClaudeCodeCli.ItsAccountOffersLoginAndInstallAndNoRefresh", () =>
  withPlugin({ edit: (edited) => { edited.status_args = []; edited.list_models_args = []; } }, async ({ engine }) => {
    const status = (await engine.ask("account", "status", {})).body;
    assert.equal(status.login, true, "the account offers no login");
    assert.equal(status.install, true, "the account offers no install");
    assert.equal(status.refresh, false, "the account offers a refresh, which Claude Code has no model-list command for");
    assert.equal(status.display_name, `web_${ID}__display_name`);
    assert.equal(status.notice[0].key, `web_${ID}__notice`);
    const question = (await engine.ask("account", "install_argv", {})).body;
    assert.ok(Array.isArray(question.argv) && question.argv.length > 0, "the plugin gave no install command");
    {
      // The install command the account's install ask shows is the old engine's: on Windows the system PowerShell, no profile, its execution
      // policy bypassed, and the vendor's installer script piped to its expression evaluator; on any other system the shell running the vendor's
      // installer script through bash.
      const want = process.platform === "win32"
        ? ["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"]
        : ["/bin/sh", "-c", "curl -fsSL https://claude.ai/install.sh | bash"];
      assert.deepEqual(question.argv, want);
    }
    {
      // The facts declare that a notice exists; its words are a key of the plugin's own packs, in every language the packs hold.
      assert.equal(facts().notice, true);
      for (const [lang, text] of packWords(`web_${ID}__notice`)) {
        assert.ok(typeof text === "string" && text.includes("~/.claude/projects/"), `${lang} pack holds no notice: ${text}`);
      }
      for (const [lang, text] of packWords(`web_${ID}__display_name`)) assert.ok(typeof text === "string" && text.length > 0, `${lang} pack holds no display name`);
      assert.equal(packWords(`web_${ID}__display_name`).find(([lang]) => lang === "en")[1], "Claude Code");
    }
    {
      // The version the plugin keeps as recorded: the routes ask runs the version command, the recorded version line it prints is read, and the
      // account's status shows the version.
      const line = recorded("version.txt");
      assert.notEqual(line.length, 0, "claude_code_cli has no recorded version line");
      const asked = engine.routes(5000);
      const child = await engine.nextSpawn();
      assert.deepEqual(child.argv, facts().version_args);
      child.line(line);
      const told = engine.told.length + 1;
      child.exit(0);
      await engine.awaitTold(told);
      await asked;
      assert.equal((await engine.ask("account", "status", {})).body.version, VERSION);
    }
    {
      // The facts name the version command and the recorded version, each with its source sentence.
      const all = facts();
      assert.deepEqual(all.version_args, ["--version"]);
      assert.equal(all.recorded_version, VERSION);
      assert.ok(all.sources.version_args, "claude_code_cli gives no source for version_args");
      assert.ok(all.sources.recorded_version, "claude_code_cli gives no source for recorded_version");
    }
    {
      // The update command is exactly the vendor's entry, carries no major-version switch, channel or version, and has its source sentence.
      const all = facts();
      assert.deepEqual(all.update_args, UPDATE_ARGS);
      for (const argument of all.update_args) {
        assert.notEqual(argument, "--major");
        assert.notEqual(argument, "--version");
        assert.ok(!argument.includes("channel"), argument);
      }
      assert.ok(all.sources.update_args, "claude_code_cli gives no source for update_args");
    }
    {
      // An automatic update is on exactly where a recording allows it.
      assert.equal(facts().update_auto ?? false, recorded("update_current.txt").length > 0);
    }
    {
      // The manifest grants the dialog capability, and the installer capability where the vendor needs it.
      const { capabilities } = manifest();
      assert.ok("dialog" in capabilities, "claude_code_cli is not granted the dialog capability");
      assert.equal("installer" in capabilities, true);
    }
    {
      // The recording of the update command on a current program shows what an automatic update needs: it ended with code 0, asked nothing, asked for no
      // raised rights, left the program as it was, and printed the recorded version.
      const text = recorded("update_current.txt");
      assert.notEqual(text.length, 0, "claude_code_cli has no update_current.txt");
      const fields = recordedFields(text);
      assert.notEqual(fields.recorded ?? "", "");
      assert.notEqual(fields.how ?? "", "");
      assert.equal(fields.command, COMMAND);
      assert.equal(fields.exit_code, "0");
      assert.equal(fields.asked_anything, "no");
      assert.equal(fields.raised_rights, "no");
      assert.equal(fields.program_time_changed, "False");
      assert.equal(fields.version, VERSION_LINE);
    }
    {
      // A vendor with no check of its own names none.
      assert.ok(!("update_check_args" in facts()));
    }
  }));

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

