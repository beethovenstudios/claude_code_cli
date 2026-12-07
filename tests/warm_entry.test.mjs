// The chat route is warmed again whenever chat's whole entry changes (its route, model, effort, tools or cache lifetime), and not for the same entry.
// SPDX-License-Identifier: Apache-2.0
//
// The scripted engine sends the event `engine.role_routes` (engine.event); each warm is told as news on the bus topic plugin.<id>.route_warming.
// Nothing is written but what the plugin writes in its own session folder, which the scripted engine keeps in memory.

import { test } from "node:test";
import assert from "node:assert/strict";

import { withHost } from "./rig.mjs";

const TOPIC = "engine.role_routes";

test("ClaudeCodeWarmEntry.AChangeOfChatsEffortToolsOrLifetimeWarmsAgain", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    const topic = `plugin.${rig.id}.route_warming`;
    const warms = () => rig.engine.bus.filter((one) => one.bus === topic).length;
    const chat = (over = {}) => ({ routes: [{ role: "chat", route: "cc-low", model: "haiku", provider: rig.id, effort: "low", tools: ["echo"], cache_lifetime_s: 3600, ...over }] });
    const send = async (payload, count, why) => {
      rig.engine.event(TOPIC, payload);
      await rig.settle();
      await rig.engine.changed(() => warms() >= count, why);
      assert.equal(warms(), count, why);
    };
    await send(chat(), 1, "the first entry was not warmed");
    await send(chat(), 1, "the same entry was warmed again");
    await send(chat({ effort: "medium" }), 2, "another effort was not warmed");
    await send(chat({ effort: "medium", tools: ["echo", "read_file"] }), 3, "another tool list was not warmed");
    await send(chat({ effort: "medium", tools: ["echo", "read_file"], cache_lifetime_s: 300 }), 4, "another lifetime was not warmed");
  }));
