// The net under every change of this plugin's reader: each recorded stream is read, line after line, by the vendor's own cliLine, and the whole
// ordered list of events (with the final state) is compared with the expectation stored beside the recording.
// SPDX-License-Identifier: Apache-2.0
//
// A recording of the CLI's own output stream (one JSON object per line) is read purely: every line goes through the vendor's cliLine with the state
// carried, in the plugin's own module world, and the events are gathered. The hook recordings are replayed through cliHook with the vendor's facts, what
// the hooks learned being kept. The expectation is tests/fixtures/expected/<recording>.events.json. The recordings that need the plugin's own start (the
// host's and the conversation's streams, a whole process run) are played by the cases of the other files, and each fixture is either replayed here or
// has a reason it is not. This file writes nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { facts } from "./rig.mjs";
import { runVendor, withPlugin } from "./harness.mjs";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const seed = (schema) => ({ mode: "text", schema, server: "" });

/** The recordings replayed: a stream through cliLine from a seed state, or a hook recording (the lines are the hook's input, or a capture of a whole
 *  process run whose lines hold each input beside the time it was taken at). */
const RECORDINGS = [
  ...["text.ndjson", "text_probe.ndjson", "text_files.ndjson", "text_subagent.ndjson", "text_error.ndjson", "text_haiku.ndjson", "text_opus.ndjson", "text_sonnet_low.ndjson"]
    .map((file) => ({ file, seed: seed(false) })),
  { file: "text_schema.ndjson", seed: seed(true) },
  { file: "text_hooks.ndjson", seed: seed(false), hook: "line" },
  { file: "conversation_hooks.ndjson", seed: seed(false), hook: "line" },
  { file: "mcp_hooks.ndjson", seed: seed(false), hook: "line" },
  ...["process_c4a_two_at_once", "process_c4b_rewrite", "process_c4c_background", "process_c4d_forwarded_text", "process_c4e_continue", "process_c4e_continue_no_persistence"]
    .map((stem) => ({ file: `${stem}_hooks.ndjson`, seed: seed(false), hook: "line.input" })),
];

/** The census names of the 18 replay cases (a case is named for its recording). */
const NAMES = ["claude_code_cli_text_ndjson","claude_code_cli_text_probe_ndjson","claude_code_cli_text_files_ndjson","claude_code_cli_text_subagent_ndjson","claude_code_cli_text_error_ndjson","claude_code_cli_text_haiku_ndjson","claude_code_cli_text_opus_ndjson","claude_code_cli_text_sonnet_low_ndjson","claude_code_cli_text_schema_ndjson","claude_code_cli_text_hooks_ndjson","claude_code_cli_conversation_hooks_ndjson","claude_code_cli_mcp_hooks_ndjson","claude_code_cli_process_c4a_two_at_once_hooks_ndjson","claude_code_cli_process_c4b_rewrite_hooks_ndjson","claude_code_cli_process_c4c_background_hooks_ndjson","claude_code_cli_process_c4d_forwarded_text_hooks_ndjson","claude_code_cli_process_c4e_continue_hooks_ndjson","claude_code_cli_process_c4e_continue_no_persistence_hooks_ndjson"];

const linesOf = (file) => readFileSync(join(FIXTURES, file), "utf8").split(/\r?\n/).filter((line) => line !== "");
const expectedOf = (file) => JSON.parse(readFileSync(join(FIXTURES, "expected", `${file}.events.json`), "utf8"));

/** Why a fixture that is not replayed here is not; empty when no reason is known. */
function reasonNotReplayed(file) {
  if (file.startsWith("process_") && file.endsWith(".ndjson")) return "a recorded process stream of a coordinator's run: played by the host cases";
  if (file === "mcp.ndjson" || file.startsWith("conversation")) return "a stream of the host's or the conversation's process: its reader state is made by the start on that mode";
  if (file.startsWith("text_") || file === "text.ndjson") return "a stream whose reader state is made by the vendor's own start and open";
  if (file.endsWith(".json")) return "a recorded answer of one command (a status): read by the vendor's case";
  if (file.endsWith(".txt")) return "the one-line output of a command (a version, an update): read by the vendor's case";
  return "";
}

/** The JSON the vendor's reader gives for @p recording: { events, state, failure } (a hook recording also learned and then). */
async function replay(engine, recording) {
  const lines = linesOf(recording.file);
  if (recording.hook) {
    return runVendor(engine, `import * as hostFacts from "plugin:cli_host/lib/facts.js";
hostFacts.bindVendor(v);
const recorded = ${JSON.stringify(lines.map((line) => JSON.parse(line)))};
const facts = ${JSON.stringify(facts())};
let state = ${JSON.stringify(recording.seed)};
let learned = {};
const events = [];
let failure = "";
try {
  const inputs = recorded.map((line) => (${recording.hook}));
  for (const input of inputs) {
    const known = Object.assign({}, state, learned);
    const read = v.cliHook({ input, state: known, facts, shell: "" });
    const { state: kept, ...shown } = read;
    events.push(shown);
    for (const name of Object.keys(kept || {})) if (JSON.stringify(kept[name]) !== JSON.stringify(known[name])) learned[name] = kept[name];
  }
} catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify({ events, learned, then: null, state, failure });`);
  }
  return runVendor(engine, `const lines = ${JSON.stringify(lines)};
let state = ${JSON.stringify(recording.seed)};
const events = [];
let failure = "";
try {
  for (const line of lines) {
    const read = v.cliLine({ line, state });
    state = read.state;
    for (const event of read.events) events.push(event);
  }
} catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify({ events, state, failure });`);
}

/** The first difference between the stored events and the replayed ones, as words. */
function difference(recording, stored, now) {
  const want = stored.events ?? [];
  const got = now.events ?? [];
  let at = 0;
  while (at < want.length && at < got.length && JSON.stringify(want[at]) === JSON.stringify(got[at])) at += 1;
  if (want.length !== got.length || at < want.length) {
    return `${recording.file} no longer replays to its stored expectation: the events differ at index ${at} (stored ${want.length}, replayed ${got.length})\n  stored:   ${at < want.length ? JSON.stringify(want[at]) : "(none)"}\n  replayed: ${at < got.length ? JSON.stringify(got[at]) : "(none)"}`;
  }
  return `${recording.file} no longer replays to its stored expectation: the events are the same, the final state or the failure differs`;
}

// Every recording this file replays has its stored expectation: a recording added to the list with no expectation fails here, not only in its own case.
test("CliPluginReplayInventory.EveryRecordingHasAnExpectation", () => {
  for (const recording of RECORDINGS) assert.ok(existsSync(join(FIXTURES, "expected", `${recording.file}.events.json`)), `${recording.file} has no stored expectation`);
  return Promise.resolve();
});

// Every fixture is either replayed here or has a reason it is not: a new fixture file must be accounted for, and an entry of the list must name a file
// that exists.
test("CliPluginReplayInventory.EveryFixtureIsReplayedOrHasAReasonItIsNot", () => {
  const replayed = new Set(RECORDINGS.map((recording) => recording.file));
  for (const file of readdirSync(FIXTURES)) {
    if (!statSync(join(FIXTURES, file)).isFile() || file === "forbidden_args.txt") continue;
    assert.ok(replayed.has(file) || reasonNotReplayed(file) !== "", `${file} is neither replayed by replay.test.mjs nor given a reason it is not`);
  }
  for (const recording of RECORDINGS) assert.ok(existsSync(join(FIXTURES, recording.file)), `${recording.file} is listed as replayed and does not exist`);
  return Promise.resolve();
});

for (const recording of RECORDINGS) {
  const name = `claude_code_cli_${recording.file}`.replace(/[^A-Za-z0-9]/g, "_");
  assert.ok(NAMES.includes(name), `${recording.file} has no census name`);
  // The recording is read by the vendor's reader line after line and gives exactly the events (and final state) stored beside it. A change of a
  // reader that moves an event, drops one or adds one shows here, whatever the per-case tests pin.
  test(`Recordings/CliPluginReplay.ReplaysToItsStoredExpectation/${name}`, () =>
    withPlugin({}, async ({ engine }) => {
      const now = await replay(engine, recording);
      assert.equal(now.failure ?? "", "", `the reader threw while replaying ${recording.file}`);
      const stored = expectedOf(recording.file);
      const same = JSON.stringify(stored.events) === JSON.stringify(now.events) && JSON.stringify(stored.state) === JSON.stringify(now.state)
        && (stored.failure ?? "") === (now.failure ?? "") && (!("learned" in stored) || JSON.stringify(stored.learned) === JSON.stringify(now.learned))
        && (!("then" in stored) || JSON.stringify(stored.then) === JSON.stringify(now.then));
      assert.ok(same, difference(recording, stored, now));
    }));
}
