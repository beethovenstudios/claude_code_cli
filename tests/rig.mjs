// What the cases that start a process share: the plugin loaded on the library with the serve and spawn exits answered, a call posted as the
// registrar's client posts it, the made-up Claude behind a spawn (its stdout lines printed, its stdin lines read) and the hook's inputs.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { facts, loadPlugin } from "./harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "fixtures");

/** The text of the recording @p file under tests/fixtures. */
export const recorded = (file) => readFileSync(join(FIXTURES, file), "utf8");
/** The recording's lines, each as text, empty ones left out. */
export const recordedLines = (file) => recorded(file).split(/\r?\n/).filter((line) => line.trim() !== "");
/** The recording's lines parsed; a line that is not JSON is skipped (a recording's driver lines are JSON too). */
export const recordedJson = (file) => recordedLines(file).map((line) => JSON.parse(line));

/** The facts with the one-shot text mode and the kept conversation proven and no host block (a plain call takes the text mode). */
export const noHost = (edited) => {
  edited.modes.text.served = "proven";
  edited.modes.conversation.served = "proven";
  delete edited.process;
};

/** The words a hook line's input becomes: the JSON text the relay hands the plugin. */
const hookText = (input) => JSON.stringify(input);

/** The ask params of one turn on the plugin's route, as the registrar's client posts them. */
export function turnParams(id, text, extra = {}) {
  return {
    provider: id, route: "slice_route", model: "sonnet", base_url: "", api_key_env: "", has_key: false, key_stamp: "",
    route_key: "slice_route.ini", job_id: "", role: "file_worker", effort: "", json_mode: false, served_tools: [], use: "call", watched: false,
    heartbeat_note_ms: 0, conversation: "",
    messages: [{ role: "user", content: text, text, segments: [] }],
    ...extra,
  };
}

/**
 * What the engine says of the routes each role uses, unless a case says its own: the plugin's registered routes (the settings' `routes`) for the file worker,
 * with the tools the serve exit lists and the five-minute lifetime the product gives it.
 * Chat is left out, so nothing is warmed at load.
 */
function defaultRoleRoutes(options) {
  const served = (options.served ?? [{ name: "echo" }]).map((one) => one.name);
  const routes = [];
  for (const entry of Array.isArray(options.settings?.routes) ? options.settings.routes : []) {
    // The route's own effort, and none (a call that names no effort): the calls of these cases are the file worker's, whose lifetime is five minutes.
    for (const effort of new Set([entry.effort ?? "", ""])) {
      routes.push({ role: "file_worker", route: entry.register, model: entry.model, provider: "claude_code_cli", effort, tools: served, cache_lifetime_s: 300 });
    }
  }
  return { routes };
}

/**
 * The plugin loaded and its exits answered; @p body gets the rig. options: edit (facts), settings, librarySettings, agents (names declared
 * before any call), serve (a function answering a serve frame, default: allow).
 *   call(text, extra)      posts a call; the promise of the post
 *   process(i)             the i-th spawned child, once it exists
 *   hook(i, input)         the CLI's hook on the key of process i: what the plugin printed, parsed ({} when nothing)
 *   hookRaw(i, input)      the answer as the engine gave it ({out, code ...})
 *   file(i, name)          the text of the file the i-th start wrote in its session folder (null when none)
 *   state                  { opens, serves, spawns, dones, ended } the serve exit saw
 */
export async function withClaude(options, body) {
  const { engine, started, id } = await loadPlugin({ edit: options.edit, settings: options.settings, librarySettings: options.librarySettings, searchFolders: options.searchFolders, roleRoutes: options.roleRoutes ?? defaultRoleRoutes(options) });
  const state = { opens: [], serves: [], spawns: [], dones: [], ended: [], bound: [], verdict: { allow: true } };
  engine.onExit("serve", (frame) => {
    switch (frame.op) {
      case "open_key":
        state.opens.push(frame);
        return { ok: true, stage_root: `/ram/served/${frame.key}/project`, working_dir: "Your project is your working directory.", server_name: "bvn", served: options.served ?? [{ name: "echo" }] };
      case "serve":
        state.serves.push(frame);
        engine.poke();
        return typeof state.verdict === "function" ? state.verdict(frame) : state.verdict;
      case "spawn":
        state.spawns.push(frame);
        engine.poke();
        return options.spawnVerdict ?? { allow: true };
      case "done":
        state.dones.push(frame);
        engine.poke();
        return {};
      case "end_calls":
        state.ended.push(frame.agent_name);
        engine.poke();
        return {};
      case "bind":
        state.bound.push(frame);
        return { ok: true };
      default:
        return {};
    }
  });
  const children = [];
  engine.onExit("spawn", (child) => { children.push(child); engine.poke(); });
  const tokens = new Map();
  for (const name of options.agents ?? ["x", "y"]) tokens.set(name, (await engine.agent(name)).token);
  const posts = [];
  const rig = {
    engine, id, started, state, children,
    call(text, extra = {}) {
      const { agent, apiKey, ...params } = extra;
      const token = agent ? tokens.get(agent) : undefined;
      if (agent && token === undefined) throw new Error(`the agent ${agent} was not declared`);
      const post = engine.post(turnParams(id, text, params), token, apiKey);
      post.catch(() => {});
      posts.push(post);
      return post;
    },
    async process(index = 0) {
      await engine.changed(() => children.length > index, `process ${index} never started`);
      return children[index];
    },
    async hookRaw(index, input) { return engine.hook(`run-key-${index + 1}`, hookText(input)); },
    async hook(index, input) {
      const answer = await rig.hookRaw(index, input);
      try { return JSON.parse(answer.out); } catch { return answer.out ? { text: answer.out } : {}; }
    },
    async file(index, name) {
      const log = await engine.folderLog();
      const path = log.writes.filter((one) => one.endsWith(`/${name}`))[index];
      return path ? (await engine.folderRead(path)).text : null;
    },
    async jsonFile(index, name) {
      const text = await rig.file(index, name);
      return text === null || text === undefined ? null : JSON.parse(text);
    },
    /** A round trip through the plugin's VM: everything queued for it before the call is done when it returns. */
    settle: async () => { await engine.call("onCapability", { event: "process.line", process: "settle", stream: "out", line: "" }); },
  };
  try {
    await body(rig);
  } finally {
    engine.stop();
  }
}

/** Prints @p object as one stream-json line on @p child's stdout. */
export const print = (child, object) => child.line(JSON.stringify(object));
/** The lines the plugin wrote to @p child's stdin, parsed where they are JSON, the text otherwise. */
export const written = (child) => child.lines();
export { facts };

/** The @p nth (0-based) recorded hook input of @p event for @p tool (any tool when empty), or undefined. */
export function findHook(inputs, event, tool, nth = 0) {
  return inputs.filter((one) => one.hook_event_name === event && (tool === "" || tool === undefined || one.tool_name === tool))[nth];
}
/** The decision a hook's printed answer carries. */
export const decisionOf = (printed) => printed?.hookSpecificOutput?.permissionDecision ?? "";
/** The input a hook's answer tells the tool to run on. */
export const updatedOf = (printed) => printed?.hookSpecificOutput?.updatedInput ?? {};
/** The reason a hook's deny carried. */
export const reasonOf = (printed) => printed?.hookSpecificOutput?.permissionDecisionReason ?? "";

/**
 * Sends the hook input @p input on process @p index and answers { served, answer }: the serve frame it brought to the serve exit (undefined when it
 * brought none) and what the hook printed.
 */
export async function throughHandler(rig, input, index = 0) {
  const before = rig.state.serves.length;
  const answer = await rig.hook(index, input);
  return { served: rig.state.serves.length > before ? rig.state.serves[before] : undefined, answer };
}

/** A plain call offered to agent "x" on the text mode (the facts without the host block), its process up; @p body gets the rig and the child. */
export function withText(options, body) {
  return withClaude({ ...options, edit: options.edit ?? noHost }, async (rig) => {
    const post = rig.call(options.text ?? "reply with the word ready", { agent: "x", ...(options.extra ?? {}) });
    const child = await rig.process(0);
    await body(rig, child, post);
  });
}

/** The verdict that allows a call and rewrites it to @p args, the rewrite replacing @p rewriteKey. */
export const allowedWith = (args, rewriteKey) => ({ allow: true, args, rewrite_key: rewriteKey });
/** The verdict that refuses a call with @p reason. */
export const refusedWith = (reason) => ({ allow: false, reason });

/** The lines of a stream-json result that ends a turn with the model's words @p text. */
export const resultLine = (text, input = 10, output = 4, isError = false) =>
  ({ type: "result", subtype: "success", is_error: isError, result: text, usage: { input_tokens: input, output_tokens: output } });
/** The line that answers the call @p id with @p text. */
export const toolResultLine = (id, text, isError = false) =>
  ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: isError }] } });

const asText = (line) => (typeof line === "string" ? line : JSON.stringify(line));

/**
 * Plays @p lines to the one-shot process of a plain call on the text mode, ends the process with code 0 and answers the call's end:
 * { body, answer }: the call's answer (the plan limits ride it as plan_limits). @p options: extra (the turn's
 * params).
 */
export async function runText(lines, options = {}) {
  let result;
  await withClaude({ edit: noHost, agents: ["x"] }, async (rig) => {
    const post = rig.call("reply with the word ready", { ...(options.extra ?? {}) });
    const child = await rig.process(0);
    for (const line of lines) child.line(asText(line));
    child.exit(0);
    const answer = await post;
    // The call's own usage record is the host client's: the body carries its tokens and cost.
    result = { body: answer.body ?? answer, answer };
  });
  return result;
}

/** The tool calls a stream line shows: [event, tool_use_id] pairs the hook is due for (before a tool an assistant line starts, after a tool a user line answers). */
function callsShown(line) {
  const due = [];
  const content = line?.message?.content;
  if (!Array.isArray(content)) return due;
  for (const block of content) {
    if (line.type === "assistant" && block.type === "tool_use") due.push(["PreToolUse", block.id]);
    if (line.type === "user" && block.type === "tool_result") due.push(["PostToolUse", block.tool_use_id]);
  }
  return due;
}

/**
 * Plays @p lines to @p child, sending the recorded hook input of @p hooks that belongs to each tool call at its moment (every line before it is
 * read first: the settle). Answers the serve frames the hooks brought, in order.
 */
export async function playStream(rig, child, lines, hooks) {
  const served = [];
  for (const text of lines) {
    child.line(typeof text === "string" ? text : JSON.stringify(text));
    await rig.settle();
    let parsed = {};
    try { parsed = typeof text === "string" ? JSON.parse(text) : text; } catch { parsed = {}; }
    for (const [event, use] of callsShown(parsed)) {
      const input = hooks.find((one) => one.hook_event_name === event && one.tool_use_id === use);
      if (!input) continue;
      const before = rig.state.serves.length;
      await rig.hookRaw(0, input);
      if (rig.state.serves.length > before) served.push(rig.state.serves[before]);
    }
  }
  return served;
}

/** Runs a recorded text-mode stream with its hooks played on the plain call of agent "x"; answers the call's body. */
export async function runHookedText(file, hooks, extra = {}) {
  let body;
  await withClaude({ edit: noHost }, async (rig) => {
    const post = rig.call("reply with the word ready", { agent: "x", ...extra });
    const child = await rig.process(0);
    await playStream(rig, child, recordedLines(file), hooks);
    child.exit(0);
    body = (await post).body;
  });
  return body;
}

// ---- the host conversation: one process that carries every agent as a subagent ----------------------------------------------------

/** The route entries the recorded runs carried: one on haiku at low effort, and one on @p second at high effort. */
export const claudeRoutes = (second) => ({ routes: [{ register: "cc-low", model: "haiku", effort: "low" }, { register: "cc-high", model: second, effort: "high" }] });

/** The model words of the host's list of tools on its init. */
export const hostTools = () => ["Task", "mcp__bvn__echo", "mcp__bvn__slow"];
/** The words of the call the recorded runs gave their subagent. */
export const CARRIED_PROMPT = "Call the tool mcp__bvn__echo with text CC1-SUB-ECHO. Then reply with the word CC1-DONE followed by the tool's result.";
export const COORDINATOR_AGENT = "AGENT-LEAD";
export const COORDINATOR_START = "TOOL-USE-LEAD";

/** The subagent a host's request line asks for, or "" when the line is not such a request. */
export function agentOf(line) {
  const at = line.indexOf("Start the subagent ");
  const end = line.indexOf(" with the prompt ");
  if (at < 0 || end < 0 || end <= at + "Start the subagent ".length) return "";
  return line.slice(at + "Start the subagent ".length, end);
}
/** The ticket of a host's request line: the text after "with the prompt " up to the full stop that ends the line. */
export function ticketOf(line) {
  const at = line.indexOf("with the prompt ");
  if (at < 0) return "";
  const from = at + "with the prompt ".length;
  const end = line.lastIndexOf(".");
  return line.slice(from, end < 0 || end <= from ? undefined : end);
}
/** The first run of 32 hexadecimal digits in @p line (a ticket the library minted), or "". */
export const mintedTicketOf = (line) => (/[0-9a-fA-F]{32}/.exec(line) ?? [""])[0];

/** The init line of a session. */
export const initLine = (model, tools, server = "bvn") => ({ type: "system", subtype: "init", model, tools, mcp_servers: server ? [{ name: server, status: "connected" }] : [] });
/** The line in which the model calls the tool @p name with @p input under the call id @p id (a subagent's names its agent_id). */
export function toolUseLine(id, name, input, agent = "") {
  const line = { type: "assistant", message: { model: "claude-haiku-5-5", role: "assistant", content: [{ type: "tool_use", id, name, input }] } };
  if (agent) line.agent_id = agent;
  return line;
}
/** An assistant text line of a subagent. */
export const subagentSays = (agent, model, text) => ({ type: "assistant", agent_id: agent, message: { model, role: "assistant", content: [{ type: "text", text }] } });
export const taskStarted = (task, use) => ({ type: "system", subtype: "task_started", task_id: task, tool_use_id: use, is_backgrounded: true });
export const taskDone = (task, use) => ({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: use, status: "completed" });

/** The user messages written to @p child, their texts in order. */
export const messagesWritten = (child) => child.lines().filter((line) => line && typeof line === "object" && line.type === "user").map((line) => line.message?.content ?? "");
/** The control requests written to @p child whose subtype is @p subtype. */
export const controlsWritten = (child, subtype) => child.lines().filter((line) => line && typeof line === "object" && line.type === "control_request" && line.request?.subtype === subtype);

/**
 * The definitions the host process was started with, read from the agent files of the plugin's config folder (claude_config/agents of its kept folder): { "<name>": {model, effort?, tools, description,
 * prompt, cacheTtl} }, each under the name the CLI uses for it (the start line and the start's answer name it so).
 */
export async function definitionsOf(rig) {
  const log = await rig.engine.folderLog();
  const out = {};
  for (const path of log.writes.filter((one) => /\/claude_config\/agents\/[^/]+\.md$/.test(one))) {
    const text = (await rig.engine.folderRead(path)).text;
    const end = text.indexOf("\n---", 3);
    const one = { prompt: text.slice(end + 4).trim(), cacheTtl: "", text };
    for (const row of text.slice(3, end).split(/\r?\n/)) {
      const nested = /^\s+cacheTtl:\s*"?([^"\s]+)"?\s*$/.exec(row);
      if (nested) { one.cacheTtl = nested[1]; continue; }
      const top = /^([A-Za-z_]+):\s*(.*)$/.exec(row);
      if (top) one[top[1]] = top[2];
    }
    one.description = one.description ? JSON.parse(one.description) : "";
    one.tools = (one.tools ?? "").split(", ").filter(Boolean);
    out[one.name] = one;
  }
  return out;
}

/** The name of the definition in @p agents whose model is @p model and effort is @p effort, or "". */
export const definitionNamedFor = (agents, model, effort) => Object.keys(agents).find((name) => agents[name].model === model && (agents[name].effort ?? "") === effort) ?? "";

/** One call of a carried route: the params of the call on route @p route (its model and effort as the route entries give them), offered to agent "x". */
export const carriedTurn = (route, model, effort, text, extra = {}) => ({ route, route_key: `${route}_key`, model, effort, agent: "x", messages: [{ role: "user", content: text, text, segments: [] }], ...extra });

/** The hook of a start of a subagent (or any tool) sent on process 0, after the line that shows it is printed and read. */
export async function hookAfterLine(rig, child, line, input) {
  child.line(JSON.stringify(line));
  await rig.settle();
  return rig.hook(0, input);
}
/** Starts the subagent the host line @p asked names: prints the start, sends its hook and answers the hook's printed answer. */
export function startOf(rig, child, use, asked, description = "d") {
  const input = { subagent_type: agentOf(asked), prompt: ticketOf(asked), description };
  return hookAfterLine(rig, child, toolUseLine(use, "Agent", input), { hook_event_name: "PreToolUse", tool_name: "Agent", tool_use_id: use, tool_input: input });
}

/**
 * Starts the host with a coordinator agent's first turn on haiku and plays the CLI: its init, its start of the coordinator agent's subagent by
 * the ticket of the one line the library wrote, the start's acknowledgement, and the end of the host's turn. With @p endTheTurn the subagent
 * answers "begun" and ends first, so the coordinator agent's turn is over; without it the subagent is still working. Answers { child, turn }.
 */
export async function bringUpHost(rig, endTheTurn = true) {
  const turn = rig.call("begin the day", { route: "cc-low", route_key: "cc-low_key", model: "haiku", effort: "low", conversation: "host-coordinator" });
  const child = await rig.process(0);
  await child.awaitLines(1);
  const asked = messagesWritten(child)[0];
  assert.ok(agentOf(asked) !== "" && ticketOf(asked) !== "", `the host's first line does not ask for the coordinator agent's subagent: ${asked}`);
  child.line(JSON.stringify(initLine("claude-haiku-5-5", hostTools())));
  const decided = await startOf(rig, child, COORDINATOR_START, asked);
  assert.equal(decisionOf(decided), "allow", `the start of the coordinator agent's subagent was not admitted: ${JSON.stringify(decided)}`);
  child.line(JSON.stringify(taskStarted(COORDINATOR_AGENT, COORDINATOR_START)));
  child.line(JSON.stringify(toolResultLine(COORDINATOR_START, "Async agent launched successfully.")));
  if (endTheTurn) {
    child.line(JSON.stringify(subagentSays(COORDINATOR_AGENT, "claude-haiku-5-5", "begun")));
    child.line(JSON.stringify(taskDone(COORDINATOR_AGENT, COORDINATOR_START)));
  }
  child.line(JSON.stringify(resultLine("started")));
  if (endTheTurn) await turn;
  await rig.settle();
  return { child, turn };
}

/** A host rig: the plugin on the product's facts (the host block in place), its routes registered, its serve exit answering. */
export async function withHost(options, body) {
  const settings = options.settings ?? claudeRoutes(options.second ?? "sonnet");
  return withClaude({ ...options, settings }, async (rig) => {
    const listed = Array.isArray(settings.routes) ? settings.routes : [];
    if (listed.length > 0) {
      await rig.engine.registered(listed.map((one) => ({ register: one.register, key: `plugin:${rig.id}/${one.register}`, model: one.model, base_url: one.base_url ?? "", key_env: "", key_id: "", effort: one.effort ?? "" })));
    }
    await body(rig);
  });
}

/**
 * Plays a recorded run of Claude Code's one process to the child the library started. The recording is two files: the process capture (the CLI's
 * own lines and, as "dir":"in" steps, the lines its driver wrote to it) and, when the run had hooks, its hooks file (each hook input with the
 * answer the run's gate gave). The names a capture gives to its subagent definitions and the tickets of its start lines are the capture's own; the
 * library names its own, and the pair is learned from the driver's start line and the library's, then written into every later line and hook input.
 */
export class ClaudeReplay {
  constructor(stem) {
    this.steps = recordedJson(`${stem}.ndjson`).filter((line) => line.dir !== "note" && line.dir !== "end");
    let hooks = [];
    try { hooks = recordedJson(`${stem}_hooks.ndjson`); } catch { hooks = []; }
    this.hooks = hooks;
    this.sent = hooks.map(() => false);
    this.played = [];
    this.words = new Map();
    this.next = 0;
    this.written = 0;
    this.why = "";
  }
  /** The text with every captured name and ticket written as the library's. */
  said(value) {
    let text = JSON.stringify(value);
    for (const [captured, library] of this.words) if (captured !== "") text = text.split(captured).join(library);
    return JSON.parse(text);
  }
  mapName(captured, library) { if (captured) this.words.set(captured, library); }
  inputNext() { return this.next < this.steps.length && this.steps[this.next].dir === "in"; }
  skipWritten(count) { this.written += count; }
  /** Leaves out every step and recorded hook that names one of @p names (a result stays: it ends the turn of the request that is kept). */
  dropNaming(names) {
    const naming = (value) => value.type !== "result" && names.some((word) => JSON.stringify(value).includes(word));
    this.steps = this.steps.filter((step) => !naming(step));
    this.hooks = this.hooks.filter((hook) => !naming(hook));
    this.sent = this.hooks.map(() => false);
  }
  /** Gives the results of the capture the running totals of cost @p totals, in order (the capture's own were scrubbed). */
  priceResults(totals) {
    let at = 0;
    for (const step of this.steps) if (step.type === "result" && at < totals.length) step.total_cost_usd = totals[at++];
  }
  /** Prints the CLI's lines from here to the next line of the driver's (or the end), sending the recorded hooks at their moments. */
  async playUntilInput(rig, child) {
    while (this.next < this.steps.length && !this.inputNext()) {
      const line = this.said(this.steps[this.next]);
      child.line(JSON.stringify(line));
      this.next += 1;
      await rig.settle();
      await this.sendDueHooks(rig, line);
    }
  }
  /** Holds the library's next line to the driver's next line, learning the names; consumes the step. */
  async takeInput(child) {
    assert.ok(this.inputNext(), "the capture has no line of the driver's here");
    await child.awaitLines(this.written + 1);
    const wrote = child.lines()[this.written];
    const expected = this.steps[this.next].line;
    this.written += 1;
    this.next += 1;
    assert.ok(wrote && wrote.type === expected.type, `the library wrote ${JSON.stringify(wrote)}, not a line of the type ${expected.type}`);
    if (expected.type === "control_request") {
      assert.equal(wrote.request?.subtype, expected.request?.subtype);
      assert.equal(wrote.request?.model, expected.request?.model);
      return;
    }
    const saidText = expected.message?.content ?? "";
    const wroteText = wrote.message?.content ?? "";
    const capturedAgent = agentOf(saidText);
    if (capturedAgent !== "") {
      assert.ok(agentOf(wroteText) !== "" && ticketOf(wroteText) !== "", `the library wrote ${wroteText}, not a request to start a subagent`);
      this.words.set(capturedAgent, agentOf(wroteText));
      if (ticketOf(saidText) !== "") this.words.set(ticketOf(saidText), ticketOf(wroteText));
    } else if (ticketOf(wroteText) !== "") {
      // A line of the driver's that is not a start is answered by a start of the library's: the ticket the capture named is the one it gave.
      const found = /T-[0-9a-z]{8}/.exec(saidText);
      if (found) this.words.set(found[0], ticketOf(wroteText));
    }
  }
  /** Plays the whole capture, taking each of the driver's lines as the library writes it. */
  async play(rig, child) {
    while (this.next < this.steps.length) {
      await this.playUntilInput(rig, child);
      if (this.inputNext()) await this.takeInput(child);
    }
  }
  /** Sends the recorded hooks the CLI's line makes due: a tool call shown by an assistant line brings its hook before the tool, and the line that
   *  answers a call brings the hook after it. Only a start of a subagent and a call of an MCP server are sent. */
  async sendDueHooks(rig, line) {
    for (const [event, use] of callsShown(line)) {
      for (let at = 0; at < this.hooks.length; at += 1) {
        const input = this.said(this.hooks[at].input);
        if (this.sent[at] || input.hook_event_name !== event || input.tool_use_id !== use) continue;
        if (input.tool_name !== "Agent" && !input.tool_name.startsWith("mcp__")) continue;
        this.sent[at] = true;
        const before = rig.state.serves.length;
        const answer = await rig.hook(0, input);
        this.played.push({ entry: this.said(this.hooks[at]), answer, served: rig.state.serves.length > before ? rig.state.serves[before] : undefined });
        break;
      }
    }
  }
}

/** The hook played for the Agent start of the capture is answered as the run's gate answered it: allowed, onto the definition and prompt the start
 *  was given, in the background as recorded, and on the definition's model. */
export function expectStartAnswer(played, carriedPrompt) {
  const recordedUpdate = updatedOf(played.entry.answer);
  const updated = updatedOf(played.answer);
  assert.equal(decisionOf(played.answer), "allow", JSON.stringify(played.answer));
  assert.equal(updated.subagent_type, recordedUpdate.subagent_type, JSON.stringify(played.answer));
  assert.equal(updated.model, recordedUpdate.model, JSON.stringify(played.answer));
  assert.equal(updated.run_in_background, facts().process.host.background, JSON.stringify(played.answer));
  assert.ok((updated.prompt ?? "").endsWith(carriedPrompt), JSON.stringify(played.answer));
}
