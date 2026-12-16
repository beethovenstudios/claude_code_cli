// The chat route is warmed before the first message: the library listens for the engine's fact about which route each role would use first, and
// when chat's is this plugin's own it starts the host process for that route (its model and effort, its tools named) so the first message joins a
// process that is already up, instead of waiting for the CLI to start and its tools to connect.
// SPDX-License-Identifier: Apache-2.0
//
// The engine's event `engine.role_routes` is sent by the scripted engine (engine.event) and carries {routes: [{role, route, model, provider}]}; the
// provider names the plugin that serves the route, "" for an API endpoint. Nothing here writes a file.

import { test } from "node:test";
import assert from "node:assert/strict";

import { carriedTurn, withHost } from "./rig.mjs";

const TOPIC = "engine.role_routes";

/** The event's payload with chat's route on @p provider, and one more role's route on another provider (only chat is warmed). */
const routesOf = (provider, route = "cc-low", model = "haiku") => ({
  routes: [{ role: "chat", route, model, provider }, { role: "coordinator", route: "cc-high", model: "sonnet", provider }],
});

/** The lines of @p logs at @p level holding @p text. */
const logged = (logs, level, text) => logs.filter((line) => line.includes(`[${level}`) && line.includes(text));

// Chat's route is this plugin's own: its host process starts with no message sent, the log says so (INFO when it is warmed, TRACE when the event is
// read), only chat's route is warmed (the other role's is on a route of the same plugin and starts nothing more), and when chat moves to another
// provider the warm process is left to the idle rules, never killed.
test("ClaudeCodeCliWarm.TheChatRouteIsWarmedWhenItIsThePluginsOwn", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.logStart("trace");
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.engine.changed(() => rig.children.length >= 1, "the chat route's process was not started before any message");
    await rig.settle();
    assert.equal(rig.children.length, 1, "more than chat's route was warmed");
    const logs = await rig.engine.logTake();
    assert.equal(logged(logs, "INFO", "warming chat's route cc-low before its first message").length, 1, logs.join("\n"));
    assert.ok(logged(logs, "TRACE", TOPIC).length >= 1, "the event was not logged when it was read");
    rig.engine.event(TOPIC, routesOf("some_other_plugin"));
    await rig.settle();
    assert.equal(rig.children[0].killed, false, "the warm process was killed when chat moved to another provider");
  }));

// Chat's route is another provider's: nothing is started. And a second event for the same route (the engine says it again after a reload that moved
// another role) starts nothing more.
test("ClaudeCodeCliWarm.AnotherProvidersRouteIsNotWarmedAndTheSameRouteIsNotWarmedTwice", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.event(TOPIC, routesOf("some_other_plugin"));
    await rig.settle();
    assert.equal(rig.children.length, 0, "a route of another provider started a process");
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.engine.changed(() => rig.children.length >= 1, "the chat route's process was not started");
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.settle();
    await rig.settle();
    assert.equal(rig.children.length, 1, "the same route was warmed twice");
  }));

// The first message after the warm joins the warm process: one process start, not two, and its request is the first line the process is written.
test("ClaudeCodeCliWarm.TheFirstMessageAfterTheWarmJoinsTheWarmProcess", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.engine.changed(() => rig.children.length >= 1, "the chat route's process was not started before any message");
    const child = rig.children[0];
    assert.equal(child.lines().length, 0, "the warm start wrote a message into the process");
    rig.call("THE-FIRST-WORDS", carriedTurn("cc-low", "haiku", "low", "THE-FIRST-WORDS"));
    await child.awaitLines(1);
    assert.equal(rig.children.length, 1, "the first message started a process of its own");
  }));

// A warm start that fails (here the serve handler refuses the process's key) is said at WARN with its reason and leaves no process; nothing waits on
// it, so the real message that comes later starts its own process as it always did.
test("ClaudeCodeCliWarm.AWarmStartThatFailsIsWarnedWithItsReasonAndLeavesNoProcess", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.engine.logStart();
    let refused = 0;
    rig.engine.onExit("serve", (frame) => {
      if (frame.op !== "open_key") return {};
      refused += 1;
      rig.engine.poke();
      return { ok: false, refusal: "REFUSED-FOR-THE-CASE" };
    });
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.engine.changed(() => refused >= 1, "the warm start was not tried");
    await rig.settle();
    const logs = await rig.engine.logTake();
    const warned = logged(logs, "WARN", "chat's route cc-low could not be warmed");
    assert.equal(warned.length, 1, logs.join("\n"));
    assert.ok(warned[0].includes("REFUSED-FOR-THE-CASE"), warned[0]);
    assert.equal(rig.children.length, 0, "a refused warm start left a process");
  }));

// An event that comes while the plugin is held (a login window is open) is read at once: its handler returns with the warm still waiting on the hold, so
// the plugin host sees no promise that never settles, and the warm goes on when the hold ends.
test("ClaudeCodeCliWarm.AnEventWhileThePluginIsHeldIsReadAtOnceAndWarmsWhenTheHoldEnds", () =>
  withHost({ second: "sonnet", edit: (edited) => { edited.status_args = []; } }, async (rig) => {
    rig.engine.logStart("warn");
    const opened = [];
    const windows = [];
    rig.engine.onExit("console", (frame) => {
      if (frame.op === "start") {
        opened.push(frame);
        rig.engine.poke();
        return { ok: true };
      }
      return new Promise((resolve) => { windows.push(resolve); });
    });
    await rig.engine.ask("account", "status", {});
    await rig.engine.press("login", "login");
    await rig.engine.changed(() => opened.length >= 1 && windows.length >= 1, "the login console never opened");
    rig.engine.event(TOPIC, routesOf(rig.id));
    await rig.settle();
    const logs = await rig.engine.logTake();
    const refused = logs.filter((line) => line.includes("never settled"));
    assert.deepEqual(refused, [], logs.join("\n"));
    assert.equal(rig.children.length, 0, "the warm started a process while the plugin was held");
    for (const closeWindow of windows.splice(0)) closeWindow({ ended: "exited", code: 0 });
    await rig.engine.awaitRoutesChanged(1);
    await rig.engine.changed(() => rig.children.length >= 1, "the warm did not go on when the hold ended");
  }));
