// Two engines of one account share the plugin's kept folder, and with it the config folder the CLI runs in: the agent files each
// writes are in a folder of its own and named for it, and neither removes the other's.
// SPDX-License-Identifier: Apache-2.0
//
// Each case starts the host as tests/rig.mjs does and reads the run mode's folder log. The engine's own name is what folder.instance
// answers; nothing is written to disk.

import { test } from "node:test";
import assert from "node:assert/strict";

import { agentOf, carriedTurn, messagesWritten, withHost } from "./rig.mjs";

const AGENTS = /\/claude_config\/agents\//;
const OTHER = "claude_config/agents/7-7/bvn_0_7-7.md";

test("ClaudeCodeTwoEngines.TheAgentFilesStandInThisEnginesFolderAndBearItsName", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    rig.call("THE-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-WORDS"));
    const child = await rig.process(0);
    await child.awaitLines(1);
    const written = (await rig.engine.folderLog()).writes.filter((one) => AGENTS.test(one));
    assert.ok(written.length > 0, "no agent file was written");
    for (const path of written) {
      const found = /\/claude_config\/agents\/([^/]+)\/([^/]+)\.md$/.exec(path);
      assert.ok(found, `an agent file stands in the folder every engine shares: ${path}`);
      assert.ok(found[2].endsWith(found[1]), `the agent's name is not this engine's own: ${path}`);
      assert.ok((await rig.engine.folderRead(path)).text.includes(`name: ${found[2]}`), path);
    }
    const asked = agentOf(messagesWritten(child)[0]);
    assert.ok(written.some((path) => path.endsWith(`/${asked}.md`)), `the order names no agent of this engine's: ${asked}`);
  }));

test("ClaudeCodeTwoEngines.AStartRemovesNoAgentFileOfAnotherEngine", () =>
  withHost({ second: "sonnet" }, async (rig) => {
    // What the other engine's start kept of its own files, in the state both read.
    const theirs = `mem:/kept/${rig.id}/${OTHER}`;
    rig.engine.folderSeed(theirs, "THEIRS");
    rig.engine.stateSeed(rig.id, "kept_files", { live: [OTHER] });
    rig.call("THE-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-WORDS"));
    const child = await rig.process(0);
    await child.awaitLines(1);
    assert.equal((await rig.engine.folderRead(theirs)).text, "THEIRS", "another engine's agent file was removed");
  }));
