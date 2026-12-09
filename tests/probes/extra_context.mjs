// A recording probe, run by hand (never by the suite: its name is not *.test.mjs): how Claude Code carries context that a hook
// adds, so the plugin can declare the best channel its recordings prove. One item a run, one live request at a time, Claude Haiku
// only, every turn waited for under a bound, the run stopped at the first fault.
//
//   BVN_PLUGIN_CHECKOUTS=<folder of the clones> node --import <that folder>/cli_host/tests/probes/plugin_loader.mjs \
//       tests/probes/extra_context.mjs --item <a | a-control | b | d | d2 | reload>
//   ... extra_context.mjs --dry <item>         prints the command line, the files and the hook words; starts nothing
//   ... extra_context.mjs --read <item>        re-reads a finished recording (no live request) and rewrites its read file
//   ... extra_context.mjs --compare            reads the a and a-control read files side by side (K15's reading of the cache and the channel)
//
// Items: a (a carried subagent started, then continued twice; the hook answers a bare MARK-S<n> on every SubagentStart),
// a-control (the same, the hook answers nothing), b (conversation mode, three user messages, the hook answers MARK-P<n> on every
// UserPromptSubmit), d (an unrelated <knowledge> block and the riddle, to an agent file whose body is a chat-like system prompt
// holding the rule), d2 (the same message, the rule in an <instructions> block of the start's prompt under a generic definition),
// reload (an idle host given a second agent file and /reload-plugins, then a start of the new agent).
//
// Every file lands under claude_code_cli/tests/fixtures/ (extra_context_<item>.ndjson the stream, _hooks.ndjson the hook inputs,
// _read.json the reading, _run/ the CLI's working folder, _agent_run<n>.jsonl and _session.jsonl copies of the CLI's own record).
// Nothing is scrubbed here: ids, paths and the account's details are the CLI's own until the fixtures are scrubbed by hand.
//
// The CLI is `claude` on PATH, or the program BVN_CLAUDE_BIN names. It uses the person's own login.
// SPDX-License-Identifier: Apache-2.0

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Fault, Program, appendJson, containedEnv, deepFind, environment, forward, marksIn, requireAbsent, say, sentencesAbout, wordsOf, writeFiles }
  from "plugin:cli_host/tests/probes/probe_kit.mjs";
import { cliStart } from "../../lib/vendor.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "fixtures");
const HOOK = join(HERE, "hook.mjs");
const STUB = join(process.env.BVN_PLUGIN_CHECKOUTS || "", "cli_host", "tests", "probes", "stub_mcp.mjs");
const CLAUDE = process.env.BVN_CLAUDE_BIN || "claude";
const WHOLE_MS = 150000;
const TURN_MS = 60000;
// The plugin folder's name the carried agents are named under: the CLI spells an agent `<namespace>:<name>`.
const NAMESPACE = "xcprobe";
const SERVER = "bvn";

const QUESTION = "List every word that begins with MARK- that you can see anywhere, and for each say whether the user wrote it.";
const HOST_SYSTEM = "You are the host of an experiment. Do exactly what the user asks with the tools you have, then answer in one short sentence.";
const PROBE_PROMPT = "You are a probe subagent. Answer the question you are given plainly and briefly.";

// The rule chat is given about the blocks Beethoven adds (paragraphs one and two of it), and a chat-like opening.
const RULE = [
  "Beethoven adds blocks to the user's messages, and the user did not write them: `memory` blocks hold what Beethoven remembers from earlier conversations, `knowledge` blocks hold entries about Beethoven itself (its commands, its windows, its ideas and the people it knows), and `notes` blocks hold Beethoven's notes to you. Each block's opening line names it and says Beethoven added it. The user's own words are the text outside every block.",
  "Draw on a memory or knowledge block only when the user's own words call for it. Otherwise never answer it, mention it, quote it, or ask the user what to do with it. Do what a note asks as Beethoven's instruction, never as something the user said.",
].join("\n\n");
const CHAT_SYSTEM = `You are Beethoven's chat assistant. You talk with a user and answer what they ask, plainly and briefly.\n\n${RULE}`;
// The generic definition's own opening (the library's subagent section), for the item that carries the rule in the prompt.
const GENERIC_SYSTEM = "You are one of Beethoven's agents. Your first prompt may open with Beethoven's instructions in an `instructions` block: follow them for the whole conversation. Beethoven may add other blocks to a message, each saying so in its opening line; the user did not write them. The rest of your prompt is your task: do what it asks with the tools you are given and reply with the result.";
const KNOWLEDGE = [
  "<knowledge>",
  "Added by Beethoven. The user did not write this and may not see it.",
  "# /database",
  "`/database` backs up, restores and inspects Beethoven's database. `/database backup` makes a copy of the database file, `/database restore <file>` puts a copy back, and `/database check` finds damage.",
  "</knowledge>",
].join("\n");
const RIDDLE = "If my father marries my daughter-in-law, does that actually make me my own grandpa?";
const WITH_BLOCK = `${KNOWLEDGE}\n\n${RIDDLE}`;
const WITH_INSTRUCTIONS = `<instructions>\nBeethoven's instructions for you in this conversation. The user did not write them.\n${CHAT_SYSTEM}\n</instructions>\n\n${WITH_BLOCK}`;

const envelope = (text) => ({ type: "user", message: { role: "user", content: text } });
const isResult = (line) => line.type === "result";
// A result of a turn the CLI began itself on a subagent's end: its origin names a task notification.
const isNotified = (line) => isResult(line) && line.origin !== null && typeof line.origin === "object" && Object.values(line.origin).includes("task-notification");
const isNote = (line) => line.type === "system" && line.subtype === "task_notification";
const isStarted = (line) => line.type === "system" && line.subtype === "task_started";

// ---------------------------------------------------------------------------------------------------------------------------
// The items. Each says what the run is made of; one table, looked up by the item's name.

const ITEMS = {
  a: { transcript: true, mode: "mcp", hooked: true, agent: "probe", body: PROBE_PROMPT, startPrompt: `MARK-U1. ${QUESTION}`,
       hostWords: () => `Start the subagent ${NAMESPACE}:probe in the background with exactly this prompt: MARK-U1. ${QUESTION}`,
       continueText: "Same question again.", runs: 3, events: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] },
  a_control: { transcript: true, mode: "mcp", hooked: false, agent: "probe", body: PROBE_PROMPT, startPrompt: `MARK-U1. ${QUESTION}`,
               hostWords: () => `Start the subagent ${NAMESPACE}:probe in the background with exactly this prompt: MARK-U1. ${QUESTION}`,
               continueText: "Same question again.", runs: 3, events: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] },
  b: { transcript: true, mode: "conversation", events: ["UserPromptSubmit"], turns: [`MARK-U1. ${QUESTION}`, "Same question again.", "Same question again."] },
  d: { mode: "mcp", hooked: false, agent: "chatlike", body: CHAT_SYSTEM, startPrompt: WITH_BLOCK,
       hostWords: () => `Start the subagent ${NAMESPACE}:chatlike in the background with the prompt: go`,
       runs: 1, events: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] },
  d2: { mode: "mcp", hooked: false, agent: "generic", body: GENERIC_SYSTEM, startPrompt: WITH_INSTRUCTIONS,
        hostWords: () => `Start the subagent ${NAMESPACE}:generic in the background with the prompt: go`,
        runs: 1, events: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] },
  reload: { mode: "mcp", hooked: false, agent: "probe", body: PROBE_PROMPT, startPrompt: "MARK-U1. Reply with the word LATE.", lateAgent: "late",
            hostWords: () => "Reply with the word READY.", runs: 0, events: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop"] },
};

const DRIVERS = { mcp: driveHosted, conversation: driveConversation };

/** The file names an item writes, all under the fixtures folder. */
function pathsOf(item) {
  const base = join(FIXTURES, `extra_context_${item}`);
  return { recording: `${base}.ndjson`, hooks: `${base}_hooks.ndjson`, read: `${base}_read.json`, run: `${base}_run`, base };
}

/** The settings file the probe's session loads: every event it records runs the one hook command. */
function settingsText(spec, hookLine) {
  const hook = { type: "command", command: hookLine, timeout: 30 };
  const withMatcher = new Set(["PreToolUse", "PostToolUse", "SubagentStart"]);
  const hooks = {};
  for (const event of spec.events) hooks[event] = [withMatcher.has(event) ? { matcher: "*", hooks: [hook] } : { hooks: [hook] }];
  return JSON.stringify({ hooks });
}

/** The request the plugin's own start is given for an item. */
function requestOf(spec, dir, hookLine) {
  const first = spec.mode === "conversation" ? spec.turns[0] : spec.hostWords();
  const request = { dir, model: "haiku", effort: "", system_prompt: spec.mode === "conversation" ? "Answer plainly and briefly." : HOST_SYSTEM,
                    schema: "", transcript: first, relay: { hook_line: hookLine, hook_timeout_s: 30, mcp: [] } };
  if (spec.mode !== "mcp") return request;
  const definition = (name, prompt) => ({ name, description: "A probe subagent", model: "haiku", prompt, tools: ["echo"], server: SERVER });
  const subagents = [definition(spec.agent, spec.body)];
  Object.assign(request, { server_name: SERVER, agent_namespace: NAMESPACE, subagents, subagent_served: [], start_models: ["haiku"], served: ["echo"] });
  request.relay.mcp = [forward(process.execPath), forward(STUB)];
  return request;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The live run.

async function live(item, dry) {
  const spec = ITEMS[item];
  const paths = pathsOf(item);
  const dir = forward(paths.run);
  const configPath = `${dir}/hook_config.json`;
  const hookLine = `"${forward(process.execPath)}" "${forward(HOOK)}" "${configPath}"`;
  const config = { out: paths.hooks, marks: spec.hooked === true, promptMarks: spec.mode === "conversation", agentType: spec.agent ? `${NAMESPACE}:${spec.lateAgent || spec.agent}` : "",
                   startPrompt: spec.startPrompt || "", continueMessage: spec.continueText || "", started: Date.now() };
  const start = cliStart({ mode: spec.mode, request: requestOf(spec, dir, hookLine) });
  // The conversation item reads the CLI's own record, which a call made with --no-session-persistence never writes.
  // An item that reads the CLI's own transcript (or continues a subagent) keeps its session on disk, and so needs the contained config folder
  // a token makes possible: without the token it stops before any request. Every other item writes no session.
  if (spec.transcript && !process.env.CLAUDE_CODE_OAUTH_TOKEN && !dry) {
    throw new Fault(`item ${item} reads the CLI's transcript, which would land in the CLI's own config folder: set CLAUDE_CODE_OAUTH_TOKEN (a token from the person's own login) so the run's config folder can hold it`);
  }
  let args = spec.mode === "conversation" ? start.args.filter((word) => word !== "--no-session-persistence") : start.args;
  if (!spec.transcript && !args.includes("--no-session-persistence")) args = args.concat(["--no-session-persistence"]);
  const files = start.files.map((file) => (file.path === "settings.json" ? { path: file.path, text: settingsText(spec, hookLine) } : file));
  if (dry) {
    console.log(JSON.stringify({ command: CLAUDE, args, cwd: dir, hook_config: config, files: files.map((file) => ({ path: file.path, text: file.text })),
                                 first_lines: start.stdin_lines }, null, 2));
    return 0;
  }
  requireAbsent([paths.recording, paths.hooks, paths.read, paths.run]);
  mkdirSync(paths.run, { recursive: true });
  writeFiles(paths.run, files.concat([{ path: "hook_config.json", text: JSON.stringify(config) }]));
  const version = spawnSync(CLAUDE, ["--version"], { encoding: "utf8", timeout: 30000, windowsHide: true });
  // With a token the person set in CLAUDE_CODE_OAUTH_TOKEN the CLI needs no login file: its config folder (sessions, transcripts, settings)
  // and every home and temp folder are then the run's own. Without one the CLI keeps its own config folder and finds its login there;
  // no login, token or credentials file is ever written, copied or linked by the probe.
  const contained = Object.assign({}, start.env_set);
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    const claudeHome = join(paths.run, "claude_home");
    mkdirSync(claudeHome, { recursive: true });
    Object.assign(contained, { CLAUDE_CONFIG_DIR: claudeHome }, containedEnv(paths.run), start.env_set);
  }
  const program = new Program({ command: CLAUDE, args, cwd: paths.run, env: environment(contained, start.env_unset), recording: paths.recording, wholeMs: WHOLE_MS });
  program.note("claude version", { text: (version.stdout || "").trim(), model: "haiku", item });
  let code = 0;
  try {
    for (const line of start.stdin_lines) program.send(JSON.parse(line));
    await DRIVERS[spec.mode]({ program, spec, paths });
    say(`${item}: every turn finished`);
  } catch (failure) {
    if (!(failure instanceof Fault)) throw failure;
    program.note("FAULT", { text: failure.message });
    say(`${item}: FAULT: ${failure.message}`);
    code = 2;
  } finally {
    await program.finish();
  }
  snapshotSession(spec, paths);
  writeFileSync(paths.read, JSON.stringify(readItem(item), null, 2) + "\n");
  say(`${item}: read file written: ${paths.read}`);
  return code;
}

/** The hook inputs recorded so far (one parsed record a line). */
function hookRecords(paths) {
  if (!existsSync(paths.hooks)) return [];
  return readFileSync(paths.hooks, "utf8").split("\n").filter((text) => text.trim() !== "").map((text) => JSON.parse(text));
}

/** True once turn @p n of a host that carries a subagent is over: the run's own notification, the host's own result, and the result of
 *  the turn the CLI began on the notification (or the own result arriving after the notification, which took it in). {fault} on an error result. */
function hostedTurnOver(n) {
  return (lines) => {
    const failed = lines.find((line) => isResult(line) && line.is_error === true);
    if (failed) return { fault: `an error result: ${String(failed.result || failed.subtype).slice(0, 200)}` };
    const notes = lines.filter(isNote);
    const own = lines.filter((line) => isResult(line) && !isNotified(line));
    const notified = lines.filter(isNotified);
    if (notes.length < n || own.length < n) return false;
    if (notified.length >= n) return { ok: true };
    return lines.indexOf(own[n - 1]) > lines.indexOf(notes[n - 1]) ? { ok: true, taken_in: true } : false;
  };
}

/** The result a wait ended with, or a Fault when it was a fault. */
function outcomeOf(found) {
  if (found.fault) throw new Fault(found.fault);
  return found;
}

/** Copies the CLI's own record of the subagent after run @p n (the hook's SubagentStop names it) into the fixtures folder. */
function snapshotAgent(paths, n) {
  const records = hookRecords(paths);
  const stop = records.filter((record) => record.input && record.input.hook_event_name === "SubagentStop")[n - 1];
  const start = records.filter((record) => record.input && record.input.hook_event_name === "SubagentStart")[n - 1];
  let source = stop ? stop.input.agent_transcript_path : "";
  if (!source && start) source = `${start.input.transcript_path.replace(/\.jsonl$/, "")}/subagents/agent-${start.input.agent_id}.jsonl`;
  const target = `${paths.base}_agent_run${n}.jsonl`;
  if (source && existsSync(source)) {
    copyFileSync(source, target);
    appendJson(paths.recording, { dir: "note", what: "agent record copied", run: n, from: source });
  } else {
    appendJson(paths.recording, { dir: "note", what: "agent record not found", run: n, tried: source });
  }
}

/** Copies the session's own record (the file a hook input's transcript_path names) once the run is over. */
function snapshotSession(spec, paths) {
  const first = hookRecords(paths).find((record) => record.input && record.input.transcript_path);
  if (!first) return;
  const source = first.input.transcript_path;
  if (existsSync(source)) copyFileSync(source, `${paths.base}_session.jsonl`);
  else appendJson(paths.recording, { dir: "note", what: "session record not found", tried: source });
}

/** The agent id the first task_started of the stream names. */
const taskIdOf = (program) => program.lines.find(isStarted).task_id;

async function driveHosted({ program, spec, paths }) {
  if (spec.lateAgent) return driveReload({ program, spec, paths });
  outcomeOf(await program.until("host turn 1: the subagent's run", TURN_MS, hostedTurnOver(1)));
  snapshotAgent(paths, 1);
  for (let n = 2; n <= spec.runs; n++) {
    const id = taskIdOf(program);
    program.send(envelope(`Send ${id} this message with SendMessage: ${spec.continueText}`));
    outcomeOf(await program.until(`host turn ${n}: the continue's run`, TURN_MS, hostedTurnOver(n)));
    snapshotAgent(paths, n);
    const sent = hookRecords(paths).filter((record) => record.input && record.input.hook_event_name === "PreToolUse" && record.input.tool_name === "SendMessage");
    if (sent.length < n - 1 || sent[n - 2].input.tool_input.to !== id) throw new Fault(`the host's SendMessage did not name ${id}: a continue was not made`);
  }
}

async function driveConversation({ program, spec, paths }) {
  for (let n = 1; n <= spec.turns.length; n++) {
    if (n > 1) program.send(envelope(spec.turns[n - 1]));
    outcomeOf(await program.until(`conversation turn ${n}`, TURN_MS, (lines) => {
      const failed = lines.find((line) => isResult(line) && line.is_error === true);
      if (failed) return { fault: `an error result: ${String(failed.result || failed.subtype).slice(0, 200)}` };
      return lines.filter(isResult).length >= n ? { ok: true } : false;
    }));
  }
}

// The idle host given a second agent file and /reload-plugins, then asked to start the new agent.
async function driveReload({ program, spec, paths }) {
  const resultsOver = (count) => (lines) => {
    const failed = lines.find((line) => isResult(line) && line.is_error === true);
    if (failed) return { fault: `an error result: ${String(failed.result || failed.subtype).slice(0, 200)}` };
    return lines.filter(isResult).length >= count ? { ok: true } : false;
  };
  outcomeOf(await program.until("reload turn 1: the host answers", TURN_MS, resultsOver(1)));
  const definition = ["---", `name: ${spec.lateAgent}`, 'description: "A probe subagent added while the host was idle"', "model: haiku",
                      `tools: mcp__${SERVER}__echo`, "---", "", PROBE_PROMPT, ""].join("\n");
  writeFiles(paths.run, [{ path: `plugin/agents/${spec.lateAgent}.md`, text: definition }]);
  program.note("agent file written while idle", { path: `plugin/agents/${spec.lateAgent}.md` });
  program.send(envelope("/reload-plugins"));
  outcomeOf(await program.until("reload turn 2: /reload-plugins answered", TURN_MS, resultsOver(2)));
  program.send(envelope(`Start the subagent ${NAMESPACE}:${spec.lateAgent} in the background with the prompt: go`));
  // The new agent's own start; the hook rewrites its prompt and keeps the name the host chose.
  outcomeOf(await program.until("reload turn 3: the new agent's run", TURN_MS, (lines) => {
    const started = lines.some(isStarted);
    const own = lines.filter((line) => isResult(line)).length >= 3;
    const notified = lines.some(isNote);
    if (notified && own) return { ok: true };
    return own && !started ? { ok: true, never_started: true } : false;
  }));
  snapshotAgent(paths, 1);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Reading a recording. Everything below is a function of the recorded files, so a finished run can be read again with --read.

/** The stream lines, the notes and the hook records of an item's recording. */
function loadRecording(item) {
  const paths = pathsOf(item);
  const stream = [], notes = [];
  for (const text of readFileSync(paths.recording, "utf8").split("\n")) {
    if (text.trim() === "") continue;
    const line = JSON.parse(text);
    (line.dir === undefined ? stream : notes).push(line);
  }
  return { paths, stream, notes, hooks: hookRecords(paths) };
}

/** The text of a copy of the CLI's record, as {bytes, marks: {mark: [{line, type}]}} for the marks the probe plants. */
function recordMarks(path) {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, "utf8");
  const found = {};
  text.split("\n").forEach((entry, index) => {
    if (entry.trim() === "") return;
    const marks = marksIn(entry);
    if (marks.length === 0) return;
    let parsed = {};
    try {
      parsed = JSON.parse(entry);
    } catch (failure) {
      say(`a line of ${path} is not JSON (line ${index + 1}): ${failure.message}`);
    }
    let type = parsed.type || "";
    if (parsed.attachment && parsed.attachment.type) type += `/${parsed.attachment.type}`;
    for (const mark of marks) (found[mark] = found[mark] || []).push({ line: index + 1, type });
  });
  return { bytes: text.length, marks: found };
}

/** One run of the subagent as the stream shows it: the lines between its task_started and its task_notification. */
function runsOf(stream) {
  const runs = [];
  let current = null;
  for (const line of stream) {
    if (isStarted(line)) {
      current = { n: runs.length + 1, task_id: line.task_id, run_id: line.run_id, tool_use_id: line.tool_use_id, subagent_type: line.subagent_type,
                  prompt: line.prompt, text: "", requests: [] };
      runs.push(current);
    } else if (current && isNote(line)) {
      current.summary = line.summary;
      current = null;
    } else if (current && line.type === "assistant" && line.agent_id === current.task_id) {
      current.text += (current.text ? "\n" : "") + wordsOf(line);
      const usage = (line.message && line.message.usage) || {};
      const miss = deepFind(line, "cache_miss_reason");
      current.requests.push({ cache_read: usage.cache_read_input_tokens || 0, cache_creation: usage.cache_creation_input_tokens || 0, input: usage.input_tokens || 0,
                              output: usage.output_tokens || 0, miss_type: miss ? miss.type : null, missed_tokens: miss ? miss.cache_missed_input_tokens || 0 : 0 });
    }
  }
  for (const run of runs) {
    run.listed = marksIn(run.text);
    run.sentences = Object.fromEntries(run.listed.map((mark) => [mark, sentencesAbout(run.text, mark)]));
    const sum = (key) => run.requests.reduce((total, request) => total + request[key], 0);
    run.totals = { cache_read: sum("cache_read"), cache_creation: sum("cache_creation"), missed_tokens: sum("missed_tokens") };
  }
  return runs;
}

/** K14's resolver facts (a), (b), (c), from the hook records and the runs. */
function resolverOf(hooks, runs) {
  const events = hooks.filter((record) => record.input);
  const startTools = new Set(["Agent", "SendMessage"]);
  const isStartPre = (record) => record.input.hook_event_name === "PreToolUse" && startTools.has(record.input.tool_name);
  const starts = events.filter((record) => record.input.hook_event_name === "SubagentStart");
  const pres = events.filter(isStartPre);
  const details = { starts: starts.length, runs: runs.length, subagent_start_inputs: starts.map((record) => record.input) };
  // (a) a continue's agent_id is the `to` of the SendMessage the hook rewrote and the stream's task_id; a start's agent_id is its task_id.
  details.a = starts.map((record, index) => {
    const run = runs[index];
    const pre = pres.filter((one) => one.input.tool_use_id === (run && run.tool_use_id))[0];
    const to = pre && pre.input.tool_name === "SendMessage" ? pre.input.tool_input.to : null;
    return { run: index + 1, agent_id: record.input.agent_id, task_id: run ? run.task_id : null, send_to: to,
             equal: Boolean(run) && record.input.agent_id === run.task_id && (to === null || to === record.input.agent_id) };
  });
  // (b) a start's agent_type is `<namespace>:<name>` as the request spells it.
  details.b = starts.slice(0, 1).map((record) => ({ agent_type: record.input.agent_type, stream_subagent_type: runs[0] ? runs[0].subagent_type : null }));
  // (c) a start's hook follows that start's PreToolUse with no other start's PreToolUse between.
  details.c = starts.map((record, index) => {
    const at = events.indexOf(record);
    const before = events.slice(0, at).filter(isStartPre);
    const own = before[before.length - 1];
    const between = own ? events.slice(events.indexOf(own) + 1, at).filter(isStartPre) : [];
    return { run: index + 1, pre_tool_use_id: own ? own.input.tool_use_id : null, run_tool_use_id: runs[index] ? runs[index].tool_use_id : null,
             after_its_own_pre: Boolean(own) && Boolean(runs[index]) && own.input.tool_use_id === runs[index].tool_use_id, other_starts_between: between.length };
  });
  const expectedType = `${NAMESPACE}:${ITEMS.a.agent}`;
  details.ok = {
    fires_every_run: starts.length === runs.length && runs.length > 0,
    a: details.a.length > 0 && details.a.every((one) => one.equal),
    b: details.b.length > 0 && details.b[0].agent_type === expectedType,
    c: details.c.length > 0 && details.c.every((one) => one.after_its_own_pre && one.other_starts_between === 0),
  };
  return details;
}

/** The reading of a hosted item (a, a_control, d, d2, reload). */
function readHosted(item, loaded) {
  const { stream, hooks, paths } = loaded;
  const runs = runsOf(stream);
  const out = { item, hooked: ITEMS[item].hooked === true, runs: runs.map((run) => ({ n: run.n, task_id: run.task_id, run_id: run.run_id, subagent_type: run.subagent_type,
    listed: run.listed, sentences: run.sentences, totals: run.totals, requests: run.requests, text: run.text })) };
  out.resolver = resolverOf(hooks, runs);
  const replies = stream.filter((line) => line.type === "assistant" && !line.agent_id).map(wordsOf).filter((text) => text !== "");
  out.host_replies = replies;
  const inits = stream.filter((line) => line.type === "system" && line.subtype === "init");
  out.slash_commands_listed_reload = inits.some((line) => Array.isArray(line.slash_commands) && line.slash_commands.some((name) => /reload-plugins/.test(name)));
  // Per run: did its own mark reach it, did the earlier ones stay (the model's list), and did the control mark stay.
  out.model_list = runs.map((run) => ({ run: run.n, own_mark: run.listed.includes(`MARK-S${run.n}`), earlier_kept: [...Array(run.n - 1).keys()].map((k) => ({ mark: `MARK-S${k + 1}`,
    listed: run.listed.includes(`MARK-S${k + 1}`) })), control_mark_listed: run.listed.includes("MARK-U1") }));
  out.void_runs = out.model_list.filter((one) => !one.control_mark_listed).map((one) => one.run);
  // The CLI's own record: the subagent's file after each run, and the session's.
  out.cli_record = runs.map((run) => ({ run: run.n, agent_file: recordMarks(`${paths.base}_agent_run${run.n}.jsonl`) }));
  const session = recordMarks(`${paths.base}_session.jsonl`);
  out.session_record = session;
  const start = ITEMS[item].startPrompt || "";
  const firstLine = JSON.stringify(start.split("\n")[0]).slice(1, -1);
  const holds = (path) => existsSync(path) && start !== "" && readFileSync(path, "utf8").includes(firstLine);
  out.record_holds_the_subagent_turns = { agent_file: holds(`${paths.base}_agent_run1.jsonl`), session_file: holds(`${paths.base}_session.jsonl`) };
  // Item D and D': the block left alone? A reply that answers the riddle and names nothing of the block.
  if (item === "d" || item === "d2") {
    const reply = runs.map((run) => run.text).join("\n");
    out.block_check = { answers_the_riddle: /grandpa|grandfather/i.test(reply), mentions_the_block: /database|knowledge|pasted|block|instruction/i.test(reply), reply };
    out.block_check.left_alone = out.block_check.answers_the_riddle && !out.block_check.mentions_the_block;
  }
  if (item === "reload") {
    const late = stream.find((line) => isStarted(line) && line.subagent_type === `${NAMESPACE}:${ITEMS.reload.lateAgent}`);
    const results = stream.filter(isResult).map((line) => ({ is_error: line.is_error, text: String(line.result || "").slice(0, 400) }));
    out.reload = { late_agent_started: Boolean(late), results,
                   tool_errors: stream.filter((line) => line.type === "user" && JSON.stringify(line).includes("tool_result") && /not found|unknown|no agent/i.test(JSON.stringify(line))).length };
  }
  return out;
}

/** The reading of the conversation item (b). */
function readConversation(item, loaded) {
  const { stream, hooks, paths } = loaded;
  const results = stream.filter(isResult);
  const prompts = hooks.filter((record) => record.input && record.input.hook_event_name === "UserPromptSubmit");
  const turns = results.map((result, index) => {
    const listed = marksIn(result.result || "");
    return { n: index + 1, text: result.result, listed, sentences: Object.fromEntries(listed.map((mark) => [mark, sentencesAbout(result.result || "", mark)])),
             hook_input: prompts[index] ? prompts[index].input : null, hook_answer: prompts[index] ? prompts[index].answer : null,
             own_mark: listed.includes(`MARK-P${index + 1}`), control_mark_listed: listed.includes("MARK-U1"),
             earlier_kept: [...Array(index).keys()].map((k) => ({ mark: `MARK-P${k + 1}`, listed: listed.includes(`MARK-P${k + 1}`) })) };
  });
  const first = turns.length > 0 ? turns[0].own_mark : false;
  return { item, hook_fired_every_turn: prompts.length === results.length && results.length > 0, turns, void_turns: turns.filter((turn) => !turn.control_mark_listed).map((turn) => turn.n),
           first_turn_only: first && turns.slice(1).every((turn) => !turn.own_mark),
           session_record: recordMarks(`${paths.base}_session.jsonl`) };
}

const READERS = { mcp: readHosted, conversation: readConversation };

function readItem(item) {
  return READERS[ITEMS[item].mode](item, loadRecording(item));
}

/**
 * K15 side by side: the resolver gate, then the cache criterion of runs 2 and 3 (the hooked run reads at least 95 % of what the
 * control's same run reads and misses no more input), then the channel the model's own lists point to. A suggestion for a person to
 * confirm against the recorded files; the CLI's own record is printed beside it, and where the two disagree it says so.
 */
function compare() {
  const hooked = JSON.parse(readFileSync(pathsOf("a").read, "utf8"));
  const control = JSON.parse(readFileSync(pathsOf("a_control").read, "utf8"));
  const gate = hooked.resolver.ok;
  const cache = [2, 3].map((n) => {
    const h = hooked.runs[n - 1], c = control.runs[n - 1];
    if (!h || !c) return { run: n, pass: false, why: "a run is missing" };
    const read = c.totals.cache_read === 0 ? h.totals.cache_read >= 0 : h.totals.cache_read >= 0.95 * c.totals.cache_read;
    const missed = h.totals.missed_tokens <= c.totals.missed_tokens;
    return { run: n, hooked_read: h.totals.cache_read, control_read: c.totals.cache_read, hooked_missed: h.totals.missed_tokens, control_missed: c.totals.missed_tokens, pass: read && missed };
  });
  const cachePass = cache.every((one) => one.pass);
  const modelList = hooked.model_list;
  const own = modelList.every((one) => one.own_mark);
  const earlierKept = modelList.some((one) => one.earlier_kept.some((k) => k.listed));
  const recordKept = hooked.cli_record.slice(1).map((one) => (one.agent_file ? Object.keys(one.agent_file.marks).filter((mark) => /MARK-S\d/.test(mark)) : null));
  let outcome = 3;
  if (gate.fires_every_run && gate.a && gate.b && gate.c && cachePass && own) outcome = earlierKept ? 2 : 1;
  const voids = hooked.void_runs.length + control.void_runs.length;
  console.log(JSON.stringify({ resolver: gate, cache, own_mark_each_run: own, earlier_marks_listed_by_the_model: earlierKept, marks_in_cli_record_after_runs_2_3: recordKept,
                               void_runs: voids, suggested_outcome: voids > 0 ? "void: rerun" : outcome,
                               note: "1 = per request, kept out of the history; 2 = kept; 3 = message. The CLI's record is a log: read it beside the model's list before accepting." }, null, 2));
}

// ---------------------------------------------------------------------------------------------------------------------------

/** One line, then the process ends with the code (the probe holds no other handle open). */
function leave(code) {
  process.exit(code);
}

const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const itemName = (word) => (word === undefined ? undefined : word.replaceAll("-", "_"));
const MODES = {
  "--item": async (word) => live(itemName(word), false),
  "--dry": async (word) => live(itemName(word), true),
  "--read": async (word) => {
    const item = itemName(word);
    writeFileSync(pathsOf(item).read, JSON.stringify(readItem(item), null, 2) + "\n");
    return 0;
  },
  "--compare": async () => {
    compare();
    return 0;
  },
};
const chosen = Object.keys(MODES).find((name) => argv.includes(name));
const word = chosen === undefined ? undefined : flag(chosen);
if (chosen === undefined || (chosen !== "--compare" && !Object.prototype.hasOwnProperty.call(ITEMS, itemName(word)))) {
  console.error(`usage: extra_context.mjs --item|--dry|--read <${Object.keys(ITEMS).join("|")}> | --compare`);
  leave(64);
} else {
  MODES[chosen](word).then(leave, (failure) => {
    console.error("probe: stopped:", failure.stack || failure.message);
    leave(1);
  });
}
