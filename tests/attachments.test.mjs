// Files of a message on the Claude Code plugin: the carried chat subagent does not see the image or document blocks of a host message (recorded: it
// answered UNSEEN), so the plugin declares no native class and writes no file to the CLI. A turn that carried files answers, at its end, what became
// of each one: its drawn text when the ask held one for it, none when it did not.
// SPDX-License-Identifier: Apache-2.0
//
// Each case plays the one-shot or the kept conversation process of the text arguments through the plugin on the library, as the other cases of this
// folder do, with the descriptors the host's ask carries in the turn's params.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, noHost, resultLine, runText, withClaude } from "./rig.mjs";

/** A descriptor as the host's ask carries it. */
const descriptor = (id, drawn) => ({ id, name: `${id}.png`, class: "image", mime: "image/png", size: 4096, digest: "3f2a91c0aaaa1111",
                                    path: `/ram/sessions/attachments/17/attachment-${id.split("-")[1]}.png`, drawn_segment: drawn });

const FILES = [descriptor("17-1", "attachment:3f2a91c0aaaa:0"), descriptor("17-2", "")];
const msg = (role, content) => ({ role, content, text: content, segments: [] });

// A turn's ask carries two files: the one with a drawn text is answered drawn, the one without is answered none.
test("ClaudeCodeAttachments.ATurnEndAnswersEachFileDrawnOrNone", async () => {
  const { body } = await runText([resultLine("seen")], { extra: { attachments: FILES } });

  assert.equal(body.error, "", body.error);
  assert.equal(body.content, "seen");
  assert.deepEqual(body.attachments, [{ id: "17-1", used: "drawn" }, { id: "17-2", used: "none" }]);
});

// A turn with no files has no attachments member at all.
test("ClaudeCodeAttachments.ATurnWithNoFilesAnswersNothing", async () => {
  const { body } = await runText([resultLine("seen")], { extra: { attachments: [] } });

  assert.equal(body.content, "seen");
  assert.ok(!("attachments" in body), "the answer holds an attachments member");
});

// The files of a later turn of a kept conversation (given with that turn's ask) are answered the same way, and the first turn's none.
test("ClaudeCodeAttachments.TheFilesOfALaterTurnAreAnsweredToo", () =>
  withClaude({ edit: noHost }, async (rig) => {
    const one = rig.call("first", { conversation: "files", messages: [msg("user", "first")] });
    const child = await rig.process(0);
    child.line(JSON.stringify(resultLine("one")));
    const first = (await one).body;
    assert.ok(!("attachments" in first), "a turn with no files answered some");

    const two = rig.call("second", { conversation: "files", attachments: FILES, messages: [msg("user", "first"), msg("assistant", "one"), msg("user", "second")] });
    await child.awaitLines(2);
    child.line(JSON.stringify(resultLine("two")));
    const second = (await two).body;

    assert.equal(second.content, "two");
    assert.deepEqual(second.attachments, [{ id: "17-1", used: "drawn" }, { id: "17-2", used: "none" }]);
  }));

/** Every key named @p names anywhere in @p value. */
function keysNamed(value, names, found = []) {
  if (value === null || typeof value !== "object") return found;
  for (const [key, inner] of Object.entries(value)) {
    if (names.includes(key)) found.push(key);
    keysNamed(inner, names, found);
  }
  return found;
}

// No native class, no size cap and no recording format are declared: no file reaches the CLI as it is.
test("ClaudeCodeAttachments.ItDeclaresNoNativeClasses", () => {
  assert.deepEqual(keysNamed(facts(), ["attachments", "attachment_max_mb", "audio_formats"]), []);
});

// Whatever the turn carried, the user message written to the CLI is words alone: no image or document block rides it.
test("ClaudeCodeAttachments.NoFileIsWrittenToTheCli", () =>
  withClaude({ edit: noHost }, async (rig) => {
    const one = rig.call("look", { conversation: "words", attachments: FILES, messages: [msg("user", "look")] });
    const child = await rig.process(0);
    await child.awaitLines(1);
    const written = child.lines();
    child.line(JSON.stringify(resultLine("seen")));
    await one;

    for (const line of written) {
      const content = line && typeof line === "object" ? line.message?.content : undefined;
      assert.equal(typeof content, "string", "a user message holds blocks: " + JSON.stringify(content));
    }
  }));
