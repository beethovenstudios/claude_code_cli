// The version line and the update command of this vendor: what its recording and its facts say.
// SPDX-License-Identifier: Apache-2.0

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, recorded } from "./rig.mjs";
import { manifest, runVendor, withPlugin } from "./harness.mjs";

const VERSION_LINE = "2.1.328 (Claude Code)";
const VERSION = "2.1.328";
const COMMAND = "claude update";
const UPDATE_ARGS = ["update"];

/** A recording's lines before its output, as name to value. */
function recordedFields(text) {
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    if (line === "--- output") break;
    const colon = line.indexOf(": ");
    if (colon !== -1 && !(line.slice(0, colon) in fields)) fields[line.slice(0, colon)] = line.slice(colon + 2);
  }
  return fields;
}

// The recorded version line reads to the version the plugin keeps as recorded.
test("ClaudeUpdate.TheRecordedVersionLineReadsToItsVersion", () =>
  withPlugin({}, async ({ engine }) => {
    const line = recorded("version.txt");
    assert.notEqual(line.length, 0, "claude_code_cli has no recorded version line");
    const read = await runVendor(engine, `globalThis.bvnCase = JSON.stringify(v.cliVersion({ stdout: ${JSON.stringify(line)} }));`);
    assert.equal(read.version, VERSION);
  }));

// The facts name the version command and the recorded version, each with its source sentence.
test("ClaudeUpdate.TheFactsNameTheVersionCommandAndTheRecordedVersion", () => {
  const all = facts();
  assert.deepEqual(all.version_args, ["--version"]);
  assert.equal(all.recorded_version, VERSION);
  assert.ok(all.sources.version_args, "claude_code_cli gives no source for version_args");
  assert.ok(all.sources.recorded_version, "claude_code_cli gives no source for recorded_version");
  return Promise.resolve();
});

// The update command is exactly the vendor's entry, carries no major-version switch, channel or version, and has its source sentence.
test("ClaudeUpdate.TheUpdateCommandIsExactlyTheVendorsEntry", () => {
  const all = facts();
  assert.deepEqual(all.update_args, UPDATE_ARGS);
  for (const argument of all.update_args) {
    assert.notEqual(argument, "--major");
    assert.notEqual(argument, "--version");
    assert.ok(!argument.includes("channel"), argument);
  }
  assert.ok(all.sources.update_args, "claude_code_cli gives no source for update_args");
  return Promise.resolve();
});

// An automatic update is on exactly where a recording allows it.
test("ClaudeUpdate.AnAutomaticUpdateIsOnExactlyWhereARecordingAllowsIt", () => {
  assert.equal(facts().update_auto ?? false, recorded("update_current.txt").length > 0);
  return Promise.resolve();
});

// The manifest grants the dialog capability, and the installer capability where the vendor needs it.
test("ClaudeUpdate.TheManifestGrantsTheDialogAndWhereNeededTheInstaller", () => {
  const { capabilities } = manifest();
  assert.ok("dialog" in capabilities, "claude_code_cli is not granted the dialog capability");
  assert.equal("installer" in capabilities, true);
  return Promise.resolve();
});

// The recording of the update command on a current program shows what an automatic update needs: it ended with code 0, asked nothing, asked for no
// raised rights, left the program as it was, and printed the recorded version.
test("ClaudeUpdate.TheRecordedUpdateOnACurrentProgramAsksNothingAndChangesNothing", () => {
  const text = recorded("update_current.txt");
  assert.notEqual(text.length, 0, "claude_code_cli has no update_current.txt");
  const fields = recordedFields(text);
  assert.notEqual(fields.recorded ?? "", "");
  assert.notEqual(fields.how ?? "", "");
  assert.equal(fields.command, COMMAND);
  assert.equal(fields.exit_code, "0");
  assert.equal(fields.asked_anything, "no");
  assert.equal(fields.raised_rights, "no");
  assert.equal(fields.program_time_changed, "False");
  assert.equal(fields.version, VERSION_LINE);
  return Promise.resolve();
});

// A vendor with no check of its own names none.
test("ClaudeUpdate.TheVendorNamesNoCheckOfItsOwn", () => {
  assert.ok(!("update_check_args" in facts()));
  return Promise.resolve();
});
