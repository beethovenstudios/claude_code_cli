// The chat route is warmed at load too: a plugin that loads after the engine's last announcement asks it once (the host call engine.role_routes) and
// acts on the answer as it acts on the event, so the first message finds the process up whenever the plugin came in.
// SPDX-License-Identifier: Apache-2.0
//
// The scripted engine's answer to the call is the `role_routes` object of the load frame. Nothing here writes a file.

import { test } from "node:test";
import assert from "node:assert/strict";

import { caseEngine } from "./beethoven.mjs";
import { claudeRoutes } from "./rig.mjs";
import { manifest, pluginDir } from "./harness.mjs";

/** Loads the plugin with the engine answering @p roleRoutes to the call, a serve exit that opens keys, and a spawn exit that keeps the children. */
async function loadedWith(roleRoutes) {
  const engine = await caseEngine();
  engine.onExit("serve", (frame) => (frame.op === "open_key"
    ? { ok: true, stage_root: `/ram/served/${frame.key}/project`, working_dir: "", server_name: "bvn", served: [{ name: "echo" }] }
    : {}));
  const children = [];
  engine.onExit("spawn", (child) => { children.push(child); engine.poke(); });
  const programs = {};
  for (const program of manifest().capabilities?.process?.programs ?? []) programs[program] = `/ram/bin/${program}`;
  const started = await engine.load({
    folder: pluginDir,
    libraries: { cli_host: engine.library("cli_host") },
    programs,
    settings: claudeRoutes("sonnet"),
    role_routes: roleRoutes,
  });
  return { engine, children, id: manifest().id, started };
}

const chatOn = (provider) => ({ routes: [{ role: "chat", route: "cc-low", model: "haiku", provider }] });

// The engine says at load that chat's route is this plugin's own: its host process starts with no event sent and no message.
test("ClaudeCodeCliWarm.AChatRouteTheEngineSaysAtLoadIsWarmedWithoutAnyEvent", async () => {
  const { engine, children, id } = await loadedWith(chatOn("claude_code_cli"));
  try {
    assert.equal(id, "claude_code_cli");
    await engine.changed(() => children.length >= 1, "the chat route's process was not started at load");
    assert.equal(children.length, 1);
  } finally {
    engine.stop();
  }
});

// The engine says chat's route is another provider's: nothing starts at load.
test("ClaudeCodeCliWarm.AChatRouteOfAnotherProviderSaidAtLoadStartsNothing", async () => {
  const { engine, children } = await loadedWith(chatOn("some_other_plugin"));
  try {
    await engine.ask("account", "status", {});
    assert.equal(children.length, 0, "a route of another provider started a process at load");
  } finally {
    engine.stop();
  }
});
