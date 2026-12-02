// Thinking tokens in Claude Code's stream stamp a heartbeat onto the watch without entering the response text.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { noHost, resultLine, withClaude } from "./rig.mjs";

test("CliHeartbeat.ClaudeThinkingTokensAreAHeartbeatNotText", () =>
  withClaude({ edit: noHost }, async (rig) => {
    const call = rig.call("reply with the word ready", { watched: true, heartbeat_note_ms: 5000 });
    const child = await rig.process(0);
    const print = (object) => child.line(JSON.stringify(object));
    const notes = () => call.deltas.filter((delta) => delta.heartbeat !== undefined).map((delta) => delta.heartbeat);
    print({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "pondering secretly" } } });
    await rig.engine.changed(() => notes().length >= 1, "a heartbeat note");
    assert.ok(JSON.stringify(notes()).includes("thinking"), `thinking_delta did not stamp a thinking heartbeat: ${JSON.stringify(notes())}`);
    print({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "ready" } } });
    print(resultLine("ready"));
    child.exit(0);
    const answer = (await call).body;
    assert.equal(answer.error, "", answer.error);
    assert.equal(answer.content, "ready");
    assert.ok(!answer.content.includes("pondering secretly"));
  }));
