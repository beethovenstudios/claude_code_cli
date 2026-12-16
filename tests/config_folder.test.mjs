// Claude Code runs in a config folder of its own, under the plugin's kept folder: every program the plugin starts (a carried session, the status
// check, the sign-in console) carries CLAUDE_CONFIG_DIR at it, so the person's own Claude Code settings, servers and login are never read, and
// the project agent files of a carried session connect their own inline server (nothing of the user's is there to let in).
// SPDX-License-Identifier: Apache-2.0
//
// The folder is claude_config under <local data>/plugin_kept/claude_code_cli/, made by the host when it is missing and removed with the plugin; the plugin names it by
// its manifest (capabilities.process.env_folders: variable to folder name), never by a path of its own, and never reads what Claude Code keeps in it.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, manifest, loadPlugin, withPlugin } from "./harness.mjs";
import { carriedTurn, noHost, withClaude, withHost } from "./rig.mjs";

/** The folder claude_config of the plugin's kept folder, as the variable's value ends. */
// The kept root is <local data>/plugin_kept in the product and the run mode's in-memory kept root under test; the host's own
// cases pin the product's root, so this pattern holds the plugin's subfolder under either.
const CONFIG_FOLDER = /[\\/](plugin_)?kept[\\/]claude_code_cli[\\/]claude_config[\\/]?$/;
const valueAfter = (list, flag) => list[list.indexOf(flag) + 1];

// The manifest names the variable and the folder for the host, which sets it in the environment of every program of the plugin.
test("ClaudeCodeConfigFolder.TheManifestNamesTheConfigFolderForEveryProgram", () => {
  assert.deepEqual(manifest().capabilities.process.env_folders, { CLAUDE_CONFIG_DIR: "claude_config" });
});

// A plain call's process runs in it.
test("ClaudeCodeConfigFolder.AStartCarriesIt", () =>
  withClaude({ edit: noHost }, async (rig) => {
    rig.call("reply with the word ready", {});
    const child = await rig.process(0);
    assert.match(child.env.CLAUDE_CONFIG_DIR ?? "", CONFIG_FOLDER);
  }));

// The carried session (the host of chat's subagent) runs in it too, on the arguments that let a project agent file and its inline server connect.
test("ClaudeCodeConfigFolder.TheCarriedSessionRunsInItOnProjectAndLocalSettings", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-low", "haiku", "low", "THE-WORDS"), role: "orchestrator" });
    const child = await rig.process(0);
    assert.match(child.env.CLAUDE_CONFIG_DIR ?? "", CONFIG_FOLDER);
    assert.equal(valueAfter(child.argv, "--setting-sources"), "project,local");
    assert.ok(!child.argv.includes("--strict-mcp-config"), "the agents' inline servers are refused");
    assert.equal(valueAfter(child.argv, "--tools"), "Agent,SendMessage");
  }));

// The status check is a child of the same folder, so it reads the login the person made through Beethoven and nothing else.
test("ClaudeCodeConfigFolder.TheStatusCheckCarriesIt", async () => {
  const { engine } = await loadPlugin({});
  try {
    const asked = engine.routes(5000);
    const child = await engine.nextSpawn();
    assert.ok(child.argv.includes("status"), `the probe ran no status command: ${JSON.stringify(child.argv)}`);
    assert.match(child.env.CLAUDE_CONFIG_DIR ?? "", CONFIG_FOLDER);
    child.exit(0);
    await asked;
  } finally {
    engine.stop();
  }
});

// The sign-in console runs Claude Code's own subscription login in the same folder: the person clicks Login and approves in the browser.
test("ClaudeCodeConfigFolder.TheLoginConsoleCarriesIt", () =>
  withPlugin({ edit: (edited) => { edited.status_args = []; } }, async ({ engine }) => {
    const opened = [];
    const windows = [];
    engine.onExit("console", (frame) => {
      if (frame.op === "start") { opened.push(frame); engine.poke(); return { ok: true }; }
      return new Promise((resolve) => windows.push(resolve));
    });
    await engine.ask("account", "status", {});
    await engine.press("login", "login");
    await engine.changed(() => opened.length >= 1 && windows.length >= 1, "the login console never opened");
    assert.deepEqual(opened[0].args, ["auth", "login"]);
    const env = opened[0].env_set ?? opened[0].env ?? {};
    assert.match(env.CLAUDE_CONFIG_DIR ?? "", CONFIG_FOLDER);
    windows[0]({ ended: "exited", code: 0 });
    await engine.awaitRoutesChanged(1);
  }));

// The login is the subscription sign-in: no console login (an API account), no token to paste.
test("ClaudeCodeConfigFolder.TheLoginIsTheSubscriptionSignIn", () => {
  const login = manifest().targets.login;
  assert.deepEqual(login.args, ["auth", "login"]);
  assert.ok(!login.args.some((word) => /console|api|token|setup/i.test(word)), JSON.stringify(login.args));
});

// A token a person sets in their environment still reaches Claude Code (it is not required), and the note says where the login is kept.
test("ClaudeCodeConfigFolder.TheFactsKeepAnOptionalTokenAndSayWhereTheLoginLives", () => {
  assert.ok(facts().env.keep.includes("CLAUDE_CODE_OAUTH_TOKEN"));
  assert.match(facts().note, /never reads, stores or relays its credentials/);
  assert.match(facts().note, /keeps its own login in the plugin's config folder/);
});
