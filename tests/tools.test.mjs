// How this CLI reads the tools of Beethoven's server and its own from the hook's inputs. The names and the calls the tool table fills are
// asserted in the served-hook case (hooks.test.mjs).
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, findHook, noHost, recordedJson, throughHandler, withClaude, withText } from "./rig.mjs";

// Each tool the hook reads as one of Beethoven's tools reads it as the tool its own entry in the facts says, so the names a model is told and the
// calls the hook forms are one fact.
test("VendorTool.EveryHandlersToolIsItsEntrysToolOnClaudeCode", () =>
  withText({}, async (rig) => {
    const { tools } = facts();
    const inputs = recordedJson("text_hooks.ndjson");
    for (const vendorTool of ["Read", "Edit", "Write", "Bash", "PowerShell", "Grep", "Glob", "WebFetch"]) {
      assert.ok(vendorTool in tools, vendorTool);
      const tool = tools[vendorTool].tool;
      assert.ok(tool, `${vendorTool}: the entry says no tool`);
      const { served } = await throughHandler(rig, findHook(inputs, "PreToolUse", vendorTool));
      assert.ok(served, vendorTool);
      assert.equal(served.served_tool, tool, `${vendorTool}: the hook reads the tool as another tool than its entry says`);
    }
  }));

// A tool of Beethoven's server is formed from the server's name alone: the hook reads mcp__<server>__<tool> as a call of that server whether or not
// the tools table lists it. Pinned before the hand entries go: it passes with them removed.
test("VendorTool.ALanesToolIsFormedWithNoHandEntryOnClaudeCode", () =>
  withClaude({ edit: (edited) => { noHost(edited); for (const key of Object.keys(edited.tools)) if (key.startsWith("mcp__bvn__")) delete edited.tools[key]; } }, async (rig) => {
    rig.call("hi", { agent: "x" });
    await rig.process(0);
    const input = { hook_event_name: "PreToolUse", tool_name: "mcp__bvn__open_wave", tool_use_id: "TOOL-USE-SYNTH", tool_input: {} };
    const { served } = await throughHandler(rig, input);
    assert.ok(served);
    assert.equal(served.form, "mcp");
    assert.equal(served.mcp_server, "bvn");
    assert.equal(served.served_tool, "open_wave");
  }));

