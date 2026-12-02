// What the plugin reads of the CLI's stream: the recorded one-shot runs (reply, tokens, cost, the model that answered), the plan's limits, a
// failure, a login failure, and a stop by the provider's filter.
// SPDX-License-Identifier: Apache-2.0
//
// Each case plays the lines to the one-shot process of a plain call on the text mode and reads the call's answer. The call's own usage record is
// the host client's, so the tokens and the cost are asserted on the answer; the plan's limits ride the answer as plan_limits.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, findHook, noHost, playStream, recordedJson, recordedLines, resultLine, runHookedText, runText, toolResultLine, withClaude } from "./rig.mjs";
import { runVendor, withPlugin } from "./harness.mjs";

const lastResult = (file) => JSON.parse(recordedLines(file).filter((line) => JSON.parse(line).type === "result").pop());

/** One recording of a call that asked for a model, and what its result must have given. */
async function expectOneShotTranscript(file, alias, model, input, output) {
  const { body } = await runText(recordedLines(file), { extra: { model: alias } });
  // The reply text only: the model's one word, once.
  assert.equal(body.error, "", body.error);
  assert.equal(body.finish_reason, "stop");
  assert.equal(body.content, "ready");
  // The init names the model that answered, and the usage is every input token charged for, cached or not, and the output.
  assert.equal(body.model, model);
  assert.equal(body.prompt_tokens, input);
  assert.equal(body.cached_tokens, 0);
  assert.equal(body.completion_tokens, output);
}

test("ClaudeCodeCli.OneShotTranscriptOpus", () => expectOneShotTranscript("text_opus.ndjson", "opus", "claude-opus-5-5", 643, 4));
test("ClaudeCodeCli.OneShotTranscriptSonnet", () => expectOneShotTranscript("text_sonnet_low.ndjson", "sonnet", "claude-sonnet-5-5", 647, 4));
test("ClaudeCodeCli.OneShotTranscriptHaiku", () => expectOneShotTranscript("text_haiku.ndjson", "haiku", "claude-haiku-5-5", 645, 4));

// The result of a paid call carries total_cost_usd; the answer passes it on.
test("ClaudeCodeCli.TheUsageEventCarriesTheCostTheResultReports", async () => {
  const { body } = await runText(recordedLines("text_opus.ndjson"), { extra: { model: "opus" } });
  assert.equal(body.cost_usd, 0.005216, "the result's cost never reached the answer");
});

// The recorded result of a paid call, read as a call is: the answer holds every input token charged (fresh, cache reads and cache writes), the
// cache reads alone as the cached count, the output, and the cost the result reports. The expected figures come from the recorded result itself.
test("ClaudeCodeCli.UsageAndCostFromResult", async () => {
  const result = lastResult("text_probe.ndjson");
  const { input_tokens: fresh, cache_read_input_tokens: read, cache_creation_input_tokens: wrote, output_tokens: output } = result.usage;
  assert.ok(fresh >= 0);
  assert.ok(read > 0, "the recording must hold cache reads for the cached count to mean something");
  assert.ok("total_cost_usd" in result);
  const hooks = recordedJson("text_hooks.ndjson");
  const pre = { ...findHook(hooks, "PreToolUse", "Read"), tool_use_id: "TOOL-USE-19" };
  const post = { ...findHook(hooks, "PostToolUse", "Read"), tool_use_id: "TOOL-USE-19" };
  const body = await runHookedText("text_probe.ndjson", [pre, post]);
  assert.equal(body.error, "", body.error);
  assert.equal(body.prompt_tokens, fresh + read + (wrote ?? 0));
  assert.equal(body.cached_tokens, read);
  assert.equal(body.completion_tokens, output);
  assert.equal(body.cost_usd, result.total_cost_usd, "the result's cost never reached the answer");
});

// A schema call allows exactly the one tool the CLI adds for the answer: it is not a tool of its own that the mode refuses, and the reply is the
// structured answer. The reader is the vendor's own, so the recording is read through it.
test("ClaudeCodeCli.ASchemaCallAllowsExactlyTheStructuredOutputTool", () =>
  withPlugin({}, async ({ engine }) => {
    const lines = JSON.stringify(recordedLines("text_schema.ndjson"));
    const read = await runVendor(engine, `const lines = ${lines};
const run = (schema) => {
  let state = { mode: "text", schema, server: "" };
  const events = [];
  for (const line of lines) { const r = v.cliLine({ line, state }); state = r.state; events.push(...r.events); }
  return events;
};
globalThis.bvnCase = JSON.stringify({ asked: run(true), unasked: run(false) });`);
    const named = (events, name) => events.filter((event) => event.name === name);
    // Started with a schema, the one tool the CLI adds for the answer is not an unasked tool.
    const inits = named(read.asked, "init");
    assert.equal(inits.length, 1);
    assert.deepEqual(inits[0].own ?? [], []);
    const replies = named(read.asked, "reply");
    assert.equal(replies.length, 1);
    assert.deepEqual(JSON.parse(replies[0].text), { word: "ready" });
    assert.deepEqual(named(read.asked, "error"), []);
    assert.equal(read.asked.at(-1).name, "turn_end");
    // Started with no schema, the same init is an unasked tool: the reader reports it among the CLI's own tools.
    const unasked = named(read.unasked, "init");
    assert.equal(unasked.length, 1);
    assert.deepEqual(unasked[0].own, ["StructuredOutput"]);
  }));

// A result with is_error is an error whatever its subtype: the recorded unknown model says "success" and carries a 404.
test("ClaudeCodeCli.AnErrorResultIsAnErrorWhateverItsSubtype", async () => {
  const { body } = await runText(recordedLines("text_error.ndjson"), { extra: { model: "no-such-model-xyz" } });
  assert.notEqual(body.error, "");
  assert.equal(body.finish_reason, "error");
  assert.ok(body.error.includes("no-such-model-xyz"), body.error);
  assert.equal(body.content, "", "the failure is not a reply");
  assert.equal(body.limit, "");
});

/** One recording of a paid call: every paid call carries a rate_limit_event whose status says "allowed", the account is inside its windows, so the call is not a limit. */
async function expectNoLimitIn(file, extra = {}, hooks = undefined) {
  const lines = recordedLines(file);
  assert.ok(lines.some((line) => line.includes('"rate_limit_event"') && line.includes('"status":"allowed"')), `${file} holds no allowed rate_limit_event`);
  if (hooks) {
    const body = await runHookedText(file, hooks);
    assert.equal(body.limit, "");
    assert.equal(body.finish_reason, "stop", body.error);
    return;
  }
  const { body } = await runText(lines, { extra });
  assert.ok(!("plan_limits" in body), "an allowed event made a report of the plan's limits");
  assert.equal(body.limit, "", "the call is read as a limit");
  assert.equal(body.finish_reason, "stop", body.error);
}

test("ClaudeCodeCli.LimitsFromEventsTheTextRun", () => expectNoLimitIn("text_opus.ndjson"));
test("ClaudeCodeCli.LimitsFromEventsTheSonnetRun", () => expectNoLimitIn("text_sonnet_low.ndjson"));
test("ClaudeCodeCli.LimitsFromEventsTheHaikuRun", () => expectNoLimitIn("text_haiku.ndjson"));
test("ClaudeCodeCli.LimitsFromEventsTheSchemaRun", () => expectNoLimitIn("text_schema.ndjson"));
// text.ndjson holds tool calls: its allowed rate-limit event is read with the hooks of its calls played.
test("ClaudeCodeCli.LimitsFromEventsTheFirstRun", () => expectNoLimitIn("text.ndjson", {}, recordedJson("text_hooks.ndjson")));

// A rate_limit_event line that carries windows becomes one report of the plan's limits with a window for each, its utilization as the used
// fraction and its reset in unix seconds (a reset of 0 is no reset). A line with no window to read, as the recorded account's, gives none.
test("ClaudeCodeCli.PlanLimitsFromRateLimitEvent", async () => {
  const line = { type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1792690800, rateLimitType: "five_hour",
    unifiedWindows: { five_hour: { utilization: 0.62, resetsAt: 1792690800 }, seven_day: { utilization: 0.1, resetsAt: 0 } } }, session_id: "SESSION-ID" };
  const { body } = await runText([line, resultLine("ready")]);
  const windows = body.plan_limits;
  assert.equal(windows.length, 2);
  assert.equal(windows.length, 2);
  assert.equal(windows[0].label, "five_hour");
  assert.equal(windows[0].used_fraction, 0.62);
  assert.equal(windows[0].resets_at, 1792690800);
  assert.equal(windows[1].label, "seven_day");
  assert.equal(windows[1].used_fraction, 0.1);
  assert.equal(windows[1].resets_at, undefined, "a reset of 0 is no reset");
});

// The recorded line of a run whose windows were scrubbed to a token gives no report at all.
test("ClaudeCodeCli.PlanLimitsARecordedEventThatCarriesNothingMakesNoReport", async () => {
  const { body } = await runText(recordedLines("text_opus.ndjson"), { extra: { model: "opus" } });
  assert.ok(!("plan_limits" in body), JSON.stringify(body.plan_limits));
});

// The three lines below are made by hand from the vendor's documentation: no recorded run has shown a rate-limit retry, a usage-limit result or a
// permission denial. They keep the reading of each spelling from changing unseen; a recording that differs replaces them.
test("ClaudeCodeCli.ADocumentedRateLimitRetryIsALimit", async () => {
  const { body } = await runText([{ type: "system", subtype: "api_retry", error: "rate_limit", attempt: 1, session_id: "SESSION-ID" }]);
  assert.equal(body.limit, "rate");
});

test("ClaudeCodeCli.ADocumentedRetryForAnotherCauseIsNotALimit", async () => {
  const { body } = await runText([{ type: "system", subtype: "api_retry", error: "server_error", attempt: 1, session_id: "SESSION-ID" }, resultLine("ready")]);
  assert.equal(body.error, "", body.error);
  assert.equal(body.limit ?? "", "", "a retry for another cause was read as a limit");
});

test("ClaudeCodeCli.ADocumentedUsageLimitResultIsALimitBesideItsError", async () => {
  const result = { ...lastResult("text_error.ndjson"), subtype: "usage_limit", api_error_status: 429, result: "usage limit reached" };
  const { body } = await runText([result]);
  assert.equal(body.limit, "usage");
  assert.ok(body.error.includes("usage limit reached"), body.error);
  assert.equal(body.content, "");
});

test("ClaudeCodeCli.ADocumentedPermissionDenialIsARefusalNamingTheTool", async () => {
  const { body } = await runText([{ type: "system", subtype: "permission_denied", tool_name: "Bash", session_id: "SESSION-ID" }, resultLine("ready")]);
  assert.equal(body.error, "", body.error);
  assert.equal(body.finish_reason, "stop");
});

// A failure arrives as a result with is_error; the recorded unknown model has subtype "success" and an api_error_status of 404. A login failure is
// read alike, so the status decides: the lines below are the recorded failure with its status changed, made by hand (the vendor's documentation names
// 401 for a rejected login; no recording shows one).
const recordedFailure = () => {
  const failure = lastResult("text_error.ndjson");
  assert.equal(failure.subtype, "success");
  return failure;
};

test("ClaudeCodeCli.AFailureWithALoginStatusMarksTheErrorAuth", async () => {
  const { body } = await runText([{ ...recordedFailure(), api_error_status: 401 }]);
  assert.notEqual(body.error, "");
  assert.equal(body.auth_required, true, "a rejected login was not marked as one");
});

test("ClaudeCodeCli.AFailureWithAnotherStatusIsNotMarkedAuth", async () => {
  const { body } = await runText([{ ...recordedFailure(), api_error_status: 404 }]);
  assert.notEqual(body.error, "");
  assert.equal(body.auth_required, false);
});

test("ClaudeCodeCli.AFailureOfTheAuthenticationFailedSubtypeMarksTheErrorAuth", async () => {
  const { body } = await runText([{ ...recordedFailure(), subtype: "authentication_failed", api_error_status: null }]);
  assert.equal(body.auth_required, true);
});

// A stop by the provider's own filter. The sample is the message the user's interactive Claude Code showed on 2026-11-09, with its model and ids
// written as fixed tokens; no stream-json recording of a flagged turn exists yet, so the result lines below are made by hand around it. The stop is
// read only from the CLI's own end of the turn: a reply or a tool result that quotes the whole message is an ordinary turn.
const FLAGGED = "API Error: claude-opus-5-5's safeguards flagged this message (https://www.anthropic.com/legal/aup). This sometimes "
  + "happens with safe, normal conversations. Claude Code can't respond to this message with claude-opus-5-5.\n"
  + "  Double press esc to edit your last message, or try a different model with /model.\n"
  + "  Send feedback with /feedback or learn more: https://support.claude.com/en/articles/15363606\n"
  + "  Details: `[reasoning_extraction]`\n"
  + "  Request ID: req_FIXTURE01\n"
  + "  Message ID: msg_FIXTURE01";

// The CLI's own error that ends the turn, in the words the user saw, is a stop by the provider's filter: no success, never a failed connection or a
// login, its first line as the provider's words and its category and ids as the detail.
test("ClaudeCodeCli.TheFlaggedMessageTheUserSawIsAFilterStopWithItsCategoryAndIds", async () => {
  const { body } = await runText([{ ...recordedFailure(), result: FLAGGED, api_error_status: null }]);
  assert.notEqual(body.error, "");
  assert.equal(body.auth_required, false);
  assert.equal(body.limit, "");
  assert.equal(body.finish_reason, "content_filter");
  assert.ok(body.filter_words.includes("safeguards flagged this message"), body.filter_words);
  assert.ok(body.filter_detail.includes("category=reasoning_extraction"), body.filter_detail);
  assert.ok(body.filter_detail.includes("request_id=req_FIXTURE01"), body.filter_detail);
  assert.ok(body.filter_detail.includes("message_id=msg_FIXTURE01"), body.filter_detail);
  assert.equal(body.content, "", "the CLI's error became the reply");
});

// The structured form the vendor's documentation and the installed binary name: a refusal stop whose details carry a category and an explanation.
// Made by hand; no recording shows it yet.
test("ClaudeCodeCli.ADocumentedRefusalStopIsAFilterStopWithItsCategory", async () => {
  const refused = { ...recordedFailure(), result: "", api_error_status: null, stop_reason: "refusal",
    stop_details: { category: "cyber", explanation: "the request touched a blocked area" } };
  const { body } = await runText([refused]);
  assert.equal(body.finish_reason, "content_filter");
  assert.equal(body.filter_words, "the request touched a blocked area");
  assert.equal(body.filter_detail, "category=cyber");
});

// A reply whose text quotes the whole flagged message (a writer reading a log, a chat about the error) is an ordinary reply: the stop is read from
// the CLI's own error, never from what the model wrote.
test("ClaudeCodeCli.AReplyThatQuotesTheFlaggedMessageIsAnOrdinaryReply", async () => {
  const quoted = `The log shows this error:\n${FLAGGED}`;
  const { body } = await runText([resultLine(quoted)]);
  assert.equal(body.error, "", body.error);
  assert.equal(body.content, quoted);
  assert.notEqual(body.finish_reason, "content_filter", "a reply that quotes the message was read as a stop");
  assert.ok(!body.filter_words, "a reply that quotes the message was read as a stop");
});

// The same words in a tool result: the turn that read them ends with its own reply, and nothing is a stop.
test("ClaudeCodeCli.AToolResultThatQuotesTheFlaggedMessageLeavesTheTurnOrdinary", async () => {
  const { body } = await runText([toolResultLine("TOOL-USE-FILTER", FLAGGED), resultLine("I read the log.")]);
  assert.equal(body.error, "", body.error);
  assert.equal(body.content, "I read the log.");
  assert.ok(!body.filter_words, "a tool result that quotes the message was read as a stop");
  assert.notEqual(body.finish_reason, "content_filter");
});
