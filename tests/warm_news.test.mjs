// A warm is told to the user the way the library tells every other thing about its processes: as news through the host's event capability
// (the line "<plugin>: warming chat's route <route> before its first message" and the bus topic plugin.<id>.route_warming), whichever way the warm
// began: the engine's event, or the answer the plugin asked for at load. (In the owner's run a plugin's own console line of the warm never reached
// the run's log, while the news of the same process did; the news is the channel the user reads.)
// SPDX-License-Identifier: Apache-2.0
//
// The scripted engine sends the event (engine.event) or answers the call at load (the `role_routes` object of the load frame). Nothing is written.

import { test } from "node:test";
import assert from "node:assert/strict";

import { caseEngine } from "./beethoven.mjs";
import { claudeRoutes, withHost } from "./rig.mjs";
import { manifest, pluginDir } from "./harness.mjs";

const TOPIC = "engine.role_routes";
const chatOn = (provider) => ({ routes: [{ role: "chat", route: "cc-low", model: "haiku", provider }] });
const WORDS = "warming chat's route cc-low before its first message";

// The warm the engine's event began is told: its bus topic is told, and its line is in the log at INFO, once.
test("ClaudeCodeCliWarmNews.AWarmTheEventBeganIsToldAsNews", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.logStart("info");
    rig.engine.event(TOPIC, chatOn(rig.id));
    await rig.engine.awaitBus(`plugin.${rig.id}.route_warming`);
    await rig.engine.changed(() => rig.children.length >= 1, "the chat route's process was not started");
    const logs = await rig.engine.logTake();
    const said = logs.filter((line) => line.includes("[INFO ") && line.includes(WORDS));
    assert.equal(said.length, 1, logs.join("\n"));
    assert.ok(said[0].includes("claude_code_cli:"), said[0]);
  }));

// The warm the answer at load began is told the same way.
test("ClaudeCodeCliWarmNews.AWarmTheAnswerAtLoadBeganIsToldAsNews", async () => {
  const engine = await caseEngine();
  try {
    engine.onExit("serve", (frame) => (frame.op === "open_key"
      ? { ok: true, stage_root: `/ram/served/${frame.key}/project`, working_dir: "", server_name: "bvn", served: [{ name: "echo" }] }
      : {}));
    engine.onExit("spawn", () => engine.poke());
    const programs = {};
    for (const program of manifest().capabilities?.process?.programs ?? []) programs[program] = `/ram/bin/${program}`;
    await engine.load({
      folder: pluginDir,
      libraries: { cli_host: engine.library("cli_host") },
      programs,
      settings: claudeRoutes("sonnet"),
      role_routes: chatOn("claude_code_cli"),
    });
    await engine.awaitBus("plugin.claude_code_cli.route_warming");
  } finally {
    engine.stop();
  }
});

// A route of another provider is no warm and is told as none.
test("ClaudeCodeCliWarmNews.AnotherProvidersRouteIsNotToldAsAWarm", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.event(TOPIC, chatOn("some_other_plugin"));
    await rig.settle();
    assert.ok(!rig.engine.bus.some((line) => line.bus === `plugin.${rig.id}.route_warming`), "a route of another provider was told as a warm");
  }));
