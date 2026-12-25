// The library owns the config folder's agents folder: a start removes every definition file it no longer names, because Claude Code lists each agent
// file of that folder in the host's Agent tool (paid prompt).
// SPDX-License-Identifier: Apache-2.0
//
// Each case starts the host twice on the engine's fact of which routes the plugin's roles use (engine.role_routes), the second time with fewer
// roles, and reads the run mode's folder log for the kept folder's agents folder: a removal (folder.remove with the folder "kept" and the path), or
// a file that reads as gone.

import { test } from "node:test";
import assert from "node:assert/strict";

import { carriedTurn, withHost } from "./rig.mjs";

const PLUGIN = "claude_code_cli";
const role = (name, model, effort, tools, seconds) => ({ role: name, route: model === "haiku" ? "cc-low" : "cc-high", model, provider: PLUGIN, effort, tools, cache_lifetime_s: seconds });

/** Three roles whose definitions differ, then one of them. */
const THREE = { routes: [role("coordinator", "sonnet", "high", ["echo"], 3600), role("orchestrator", "haiku", "low", ["echo"], 3600), role("file_worker", "sonnet", "medium", ["echo", "read_file"], 300)] };
const ONE = { routes: [role("orchestrator", "haiku", "low", ["echo"], 3600)] };

const AGENT_PATH = /\/claude_config\/agents\/(?:[^/]+\/)?[^/]+\.md$/;

/** The agent files written so far, in order: [path]. */
async function written(rig) {
  return (await rig.engine.folderLog()).writes.filter((one) => AGENT_PATH.test(one));
}

/** Whether the run mode's log shows the file at @p path removed, or reads it as gone. */
async function removed(rig, path) {
  const log = await rig.engine.folderLog();
  const marks = [...(log.removes ?? []), ...(log.removed ?? [])].map((one) => (typeof one === "string" ? one : JSON.stringify(one)));
  if (marks.some((one) => one.includes(path))) return true;
  const read = await rig.engine.folderRead(path);
  return read.text === undefined || read.text === null;
}

// A second start with fewer definitions removes the files of the ones it dropped and keeps the ones it names.
test("ClaudeCodeAgentHome.AStartRemovesTheDefinitionsItNoLongerNames", () =>
  withHost({ second: "sonnet", roleRoutes: THREE }, async (rig) => {
    rig.call("ONE", { ...carriedTurn("cc-low", "haiku", "low", "ONE"), role: "orchestrator" });
    const first = await rig.process(0);
    const before = [...new Set(await written(rig))];
    assert.equal(before.length, 3, JSON.stringify(before));
    first.exit(0);
    // The next call must find the process gone: wait for the plugin to have read its exit (its news on the bus), not only for its queue to be idle.
    await rig.engine.awaitBus(`plugin.${rig.id}.process_ended`);
    await rig.settle();

    const seen = (await written(rig)).length;
    rig.engine.event("engine.role_routes", ONE);
    await rig.settle();
    rig.call("TWO", { ...carriedTurn("cc-low", "haiku", "low", "TWO"), role: "orchestrator" });
    await rig.process(1);
    const named = [...new Set((await written(rig)).slice(seen))];
    assert.equal(named.length, 1, `the second start names ${JSON.stringify(named)}`);
    for (const path of before.filter((one) => !named.includes(one))) {
      assert.ok(await removed(rig, path), `the definition ${path} the start no longer names was not removed`);
    }
    for (const path of named) {
      assert.equal(await removed(rig, path), false, `the definition ${path} the start names was removed`);
    }
  }));
