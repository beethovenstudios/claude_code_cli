// claude_code_cli: translates between Beethoven's generic CLI contract and Claude Code's
// command line, stream-json lines and tool hooks. Pure: it opens nothing, runs nothing and reads nothing;
// the host and the CLI library do all of that and check every value this returns. It holds nothing between calls:
// what a session needs comes back in, as state, on every call.
//
// Every spelling below was recorded from the real program (Claude Code 2.1.304):
//   - the init line lists "tools" and "mcp_servers", and "model", the full model that answered;
//   - a call made with --json-schema adds exactly one tool, StructuredOutput, to that list;
//   - the final "result" line carries "is_error" and "result"; a failed call can still say
//     subtype "success", so only is_error decides;
//   - "usage" holds input_tokens, cache_read_input_tokens, cache_creation_input_tokens and
//     output_tokens;
//   - a "rate_limit_event" line arrives on every paid call with a status of "allowed" while the
//     account is inside its windows; it reports no failure. Its "unifiedWindows" (five_hour and
//     seven_day, each with a utilization and a resetsAt in epoch seconds) become one plan_limits event;
//     a line whose windows are not an object makes none. A utilization is read as a fraction of 1.
// The api_retry rate limit, the usage_limit result, the permission_denied line and a login
// failure (an authentication_failed subtype, or an api_error_status of 401) are read as the
// vendor documents them; no recorded run has shown them yet.
//
// The leading mode is also the host session of the plugin's one process, which carries every other agent as a
// subagent it starts (recorded from Claude Code 2.1.310, the process_c4* fixtures):
//   - the start writes every subagent definition as a USER-level agent file in the config folder's agents folder (the facts' agent_folder, relative
//     to the plugin's kept folder): a project agent file's inline server is skipped until the person trusts the session's folder, and this
//     folder is the plugin's own, which no person's trust decides,
//     each holding its role's tools, its cache lifetime and an inline definition of Beethoven's server in the member the facts
//     name (agent_servers_field): a plugin's subagents ignore that member, and the host's own --mcp-config names no server, so
//     none of Beethoven's tools reaches the host's prompt (a JSON list given with --agents drops an agent's own cache lifetime;
//     recorded by CH4 item 13b on 2.1.337); --forward-subagent-text puts each subagent's own text on the stream as a line naming
//     it by agent_id and by the start that made it (parent_tool_use_id);
//   - an order's start or send is the mod's own call of the Agent or the SendMessage tool, which the hook allows as it is;
//   - system/task_started links the subagent's id (task_id) to the call that started it (tool_use_id); a background
//     start's call answers at once ("async_launched") and the subagent's end is its task_notification;
//   - each background subagent's end makes the CLI begin a host turn of its own, whose result names a task
//     notification as its origin: it answers no message Beethoven wrote;
//   - each result's model_usage_since_last_result holds that result's own tokens per model, a subagent's included;
//   - the control request "stop_task" ends one subagent, the others going on; a subagent ended so is never continued;
//   - a finished subagent is continued by the mod's send to its id; the continue starts at once in the background
//     (task_started names the same task and the SendMessage's tool_use_id) and ends with its task_notification. It holds only on
//     a host that keeps its session on disk (no --no-session-persistence) and lists SendMessage among its tools
//     (process_c4e_continue, 2.1.310; the same run under --no-session-persistence fails with "No transcript found").
//
// A stop by the provider's own filter is read from the result line alone, the CLI's own end of the turn, by its
// structured fields: a stop_reason of "refusal", or stop details that name a category (stop_details, or stopDetails as
// the installed binary spells it), from the Messages API documentation and the binary's strings; no recorded stream-json
// run has shown it yet. An error result with no such field is an error event as before, and the library reads that
// error text, and only it, against the facts' filter_stop patterns. A reply or a tool result is never read for a stop.
//
// Every dispatch on a name (a mode, a tool, a line's type) is a table of named functions below, looked up by one line.

import * as facts from "plugin:cli_host/lib/facts.js";
import { namedArguments } from "plugin:cli_host/lib/facts.js";
import { hookShellCommand } from "plugin:cli_host/lib/hook_file.js";
import { callOf } from "plugin:cli_host/lib/tools.js";

// The one tool a --json-schema call adds to the init list: the CLI's means of returning the answer.
const SCHEMA_TOOL = "StructuredOutput";

// The CLI's own session variables. Every recorded run had them unset, so a start removes them:
// Beethoven started from one of the CLI's sessions must not hand the child an environment the
// recordings never saw.
const SESSION_ENV = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"];

// The origin a result names when the CLI began its turn on a subagent's end, not on a line Beethoven wrote.
const TASK_NOTIFICATION = "task-notification";
// What the reason of a dropped line begins with when it is an order's outcome (mod/hooks/register.js).
const OUTCOME = "bvn-outcome:";

const envelope = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (typeof v === "number" ? v : 0);

// The handler a table holds for a name, or undefined: an own entry only, so a name such as "constructor" finds none.
function lookup(table, name) {
  return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
}

// The settings file of a session: one hook before every tool call and one after it, both running the line
// the host gave. The CLI keeps all of its own tools; each call is caught here and served by Beethoven.
function settingsText(relay) {
  // The relay's line, with every ending that is not an answer of its own turned into the refusal the CLI blocks on.
  const hook = { type: "command", command: hookShellCommand(relay, (facts.readFacts().mcp || {}).hook_fail) };
  if (relay && relay.hook_timeout_s > 0) hook.timeout = relay.hook_timeout_s;
  const entry = [{ matcher: "*", hooks: [hook] }];
  // The account's claude.ai connectors stay out of the session (their tools would be in every prompt): the documented setting, beside the
  // variable every start sets.
  return JSON.stringify({ disableClaudeAiConnectors: true, hooks: { PreToolUse: entry, PostToolUse: entry } });
}

// A mode's start. Each takes the start's shared parts: {req, state, served, pick, files, env, head}, where served is the
// arguments every mode shares, pick the model, effort, system prompt and schema, files the session's two files, env the
// variables set, head the stream-json arguments.

// One process per call: the prompt is the one line on stdin, which is then closed.
function startText(c) {
  return { args: [...c.head, ...c.served, ...c.pick], env_set: c.env, env_unset: SESSION_ENV, files: c.files,
           stdin_lines: [c.req.transcript], rpc: [], close_stdin: true, state: c.state };
}

// One process, many turns: each turn is a user envelope written to stdin, which stays open.
function startConversation(c) {
  return { args: [...c.head, "--input-format", "stream-json", ...c.served, ...c.pick], env_set: c.env,
           env_unset: SESSION_ENV, files: c.files, stdin_lines: [envelope(c.req.transcript)], rpc: [],
           close_stdin: false, state: c.state };
}

// The host session that carries every other agent. Its own conversation is asked nothing: each line written to it is an order,
// which the mod given to it (--plugin-dir) reads before any model does. It keeps only Beethoven's tools, the one that starts a
// subagent and the one that sends a subagent a message, which the mod's own start and send run through.
// The host keeps its session on disk, as a continue needs: its arguments drop --no-session-persistence. The server rides a file of the session, and
// so does each subagent's definition, which lists nothing but the server's tools; a hook that dies then has no
// built-in tool to let through.
function startHost(c) {
  const req = c.req;
  const server = typeof req.server_name === "string" ? req.server_name : "";
  const words = req.relay && Array.isArray(req.relay.mcp) ? req.relay.mcp : [];
  // The folder an agent file sits in, relative to the session's own folder, and the member of its frontmatter that holds its servers: both are the
  // facts' words. A project agent has no namespace, so a start names the agent by its own name.
  const folder = typeof req.agent_folder === "string" && req.agent_folder !== "" ? req.agent_folder.replace(/\/+$/, "") : "";
  const serversField = typeof req.agent_servers_field === "string" ? req.agent_servers_field : "";
  if (folder === "" || serversField === "") throw new Error("claude_code_cli: the facts name no agent folder or no member for an agent's servers");
  // A definition's server is started with that definition's own tools: the CLI does not cut an inline server's tools down to the
  // file's own list, so a server that listed more would send the agent every one of them. Two definitions with the same tools give
  // the same line. A tool the server does not list is invisible to the model; each call is still paired with its own agent and
  // decided for it by the hook.
  const serverOf = (names) => (server && words.length > 0 && names.length > 0
    ? { type: "stdio", command: words[0], args: words.slice(1).concat(["--tools", names.join(",")]) }
    : null);
  // Every subagent the host carries is a project agent FILE in the session's own folder, each naming its role's cache lifetime as
  // experimental.cacheTtl: the CLI reads that field only from an agent file (a JSON list of agents given on the command line drops it). Each
  // lists only its own role's tools of Beethoven's server, which the CLI names mcp__<server>__<tool>, and holds that server inline, so the
  // server is connected when the subagent starts and the host's own prompt holds none of its tools. The files are sorted by name and carry no
  // time and no id, so the same definitions are the same bytes on every start.
  const agentFiles = [];
  for (const d of (Array.isArray(req.subagents) ? req.subagents.slice() : []).sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))) {
    if (!isObject(d) || typeof d.name !== "string" || d.name === "") continue;
    const named = typeof d.server === "string" && d.server ? d.server : server;
    const listed = Array.isArray(d.tools) ? d.tools.slice().sort() : [];
    const own = listed.map((v) => "mcp__" + named + "__" + v);
    const serverDefinition = serverOf(listed);
    const head = ["---", "name: " + d.name, "description: " + JSON.stringify(d.description || ""), "model: " + d.model];
    if (d.effort) head.push("effort: " + d.effort);
    head.push("tools: " + own.join(", "));
    if (typeof d.cache_ttl === "string" && d.cache_ttl !== "") head.push("experimental:", "  cacheTtl: " + JSON.stringify(d.cache_ttl));
    if (serverDefinition !== null) {
      // The inline definition is the very one the host's own server file held before: a list of one entry keyed by the server's name (YAML flow
      // values are JSON, so the command and its arguments are written as JSON).
      const key = /^[A-Za-z0-9_-]+$/.test(named) ? named : JSON.stringify(named);
      head.push(serversField + ":", "  - " + key + ":", "      type: " + serverDefinition.type, "      command: " + JSON.stringify(serverDefinition.command),
                "      args: " + JSON.stringify(serverDefinition.args));
    }
    head.push("---", "", d.prompt || "", "");
    // A file of the plugin's kept folder (the config folder's own agents folder): the CLI loads a user-level agent's inline server with no trust check.
    agentFiles.push({ path: folder + "/" + d.name + ".md", text: head.join("\n"), folder: "kept" });
  }
  // The host's own server file names no server: the CLI's --tools does not touch MCP tools, so a server named here would put every tool of
  // Beethoven's into the host's prompt.
  const servers = { mcpServers: {} };
  const coordinator = c.files.concat([{ path: "mcp.json", text: JSON.stringify(servers) }], agentFiles);
  // A host started with no first message writes none: an empty message would begin a turn nobody asked for.
  const first = req.transcript ? [envelope(req.transcript)] : [];
  const kept = c.served.filter((arg) => arg !== "--no-session-persistence");
  // The mod's files are written below the session's folder; it says it is loaded by the relay's hook command at its own moment.
  const mod = (Array.isArray(req.mod_files) ? req.mod_files : []).map((one) => ({ path: one.path, text: one.text }));
  const loaded = mod.length > 0 ? ["--plugin-dir", req.dir + "/mod"] : [];
  const env = mod.length > 0 && req.relay && Array.isArray(req.relay.hook)
    ? Object.assign({}, c.env, { BVN_HOST_MOD: JSON.stringify(req.relay.hook.concat(["mod_ready"])) })
    : c.env;
  return { args: [...c.head, "--input-format", "stream-json", ...kept, "--tools", "Agent,SendMessage", "--mcp-config",
                  req.dir + "/mcp.json", "--forward-subagent-text", ...loaded, ...c.pick],
           env_set: env, env_unset: SESSION_ENV, files: coordinator.concat(mod), stdin_lines: first, rpc: [], close_stdin: false,
           state: Object.assign({}, c.state, { server, tasks: {}, stops: 0 }) };
}

const START_MODES = { text: startText, conversation: startConversation, mcp: startHost };

// The files a turn carried, as the host's ask describes them: each file's id and whether its text is drawn into the turn. The carried chat
// subagent does not see the image or document blocks of a message (recorded: it answered that it saw nothing), so this plugin declares no class
// and every file of a turn is answered by its drawn text, or none.
function filesOf(attachments) {
  if (!Array.isArray(attachments)) return [];
  return attachments.filter((one) => isObject(one) && typeof one.id === "string" && one.id !== "")
    .map((one) => ({ id: one.id, drawn: typeof one.drawn_segment === "string" && one.drawn_segment !== "" }));
}

export function cliStart(m) {
  const req = m.request;
  const state = { mode: m.mode, schema: !!req.schema };
  // The files of the turn this process starts: told at that turn's result. The host session of the carried mode answers for its calls elsewhere.
  const carried = m.mode === "mcp" ? [] : filesOf(req.attachments);
  if (carried.length > 0) state.files = carried;
  // --settings carries the hook. The CLI runs in a config folder of Beethoven's own (the manifest's env_folders), so the user's own settings,
  // servers and login are never read; --setting-sources user is the source that reads that folder's agents (the session folder holds no .claude, so
  // project and local would add nothing), and no --strict-mcp-config lets
  // the inline server of each agent file connect.
  const served = ["--settings", req.dir + "/settings.json", "--setting-sources", "user",
                  "--no-session-persistence"];
  const pick = [];
  if (req.model) pick.push("--model", req.model);
  if (req.effort) pick.push("--effort", req.effort);
  pick.push("--system-prompt-file", req.dir + "/system.md");
  if (req.schema) pick.push("--json-schema", req.schema);
  const files = [{ path: "system.md", text: req.system_prompt }, { path: "settings.json", text: settingsText(req.relay) }];
  // The user's instruction files and memory stay out, the built-in subagents are off and a subagent cannot start another.
  const env = { NO_COLOR: "1", TERM: "dumb", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
                CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1", CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1",
                // Claude Code 2.1.337 defers a connected server's tools to a search the model must run, so a subagent's definition naming
                // them resolved to nothing and its start was refused; with the search off the CLI lists them at init, as the recordings show.
                ENABLE_TOOL_SEARCH: "false",
                // The connectors of the account are not fetched: without --strict-mcp-config they would join the session.
                ENABLE_CLAUDEAI_MCP_SERVERS: "false",
                // The advisor is a second, dearer model a subagent may consult on the CLI's own account: the documented switch.
                CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1" };
  const head = ["-p", "--verbose", "--output-format", "stream-json"];
  const start = lookup(START_MODES, m.mode);
  if (start === undefined) throw new Error("claude_code_cli: no mode named " + m.mode);
  return start({ req, state, served, pick, files, env, head });
}

// A later turn of a session on a process of its own: its first message is written as the next message. A request that
// carries no words writes nothing and begins no turn.
export function cliOpen(m) {
  const req = m.request || {};
  const s = Object.assign({}, m.state || {});
  if (req.opening || req.transcript) {
    const files = s.mode === "mcp" ? [] : filesOf(req.attachments);
    if (files.length > 0) s.files = files;
    return { args: [], stdin_lines: [envelope(req.opening || req.transcript)], rpc: [], close_stdin: false, state: s };
  }
  return { args: [], stdin_lines: [], rpc: [], close_stdin: false, begins_turn: false, state: s };
}

const text = (v) => (typeof v === "string" ? v : "");

// The tools that start a subagent on the host, or send it a message.
const START_TOOLS = ["Agent", "Task", "SendMessage"];

// A hook input as the generic call Beethoven decides: its own tool and arguments for the tools it serves, and the
// argument of the tool a rewrite replaces. PostToolUse is the same call seen after it ran.
export function cliHook(m) {
  const i = m.input || {};
  const a = namedArguments(text(i.tool_name), i.tool_input || {}, m.facts);
  const call = { hook: i.hook_event_name === "PostToolUse" ? "after_tool" : "tool", tool: text(i.tool_name), mcp_server: "",
                 served_tool: "", served_args: {}, rewrite_key: "", args: a, spawn: "", call_id: text(i.tool_use_id),
                 caller: text(i.agent_id) };
  // The hook after a tool ran names the call and nothing more: it is never a call to serve.
  if (call.hook === "after_tool") {
    return { call: { hook: "after_tool", tool: call.tool, call_id: call.call_id, caller: call.caller } };
  }
  // The tool's entry in the facts says how its call is filled: the tool Beethoven serves it as, each served argument, the
  // argument a rewrite replaces, and for a start or a continue of a subagent the subagent and its prompt. The shared
  // library fills it from the entry (lib/tools.js). A tool the table does not name is left as the call above holds it.
  const filled = callOf(call.tool, a, m.facts);
  if (filled !== null) {
    Object.assign(call, filled);
  } else if (call.tool.indexOf("mcp__") === 0) {
    // A tool of an MCP server is named mcp__<server>__<tool>: the part after the server is the server's name for the tool.
    const parts = call.tool.split("__");
    call.mcp_server = parts[1] || "";
    call.served = parts.slice(2).join("__");
  }
  return { call };
}

// A decision as the hook's answer. Claude Code reads allow with updatedInput as the input its tool runs on, and deny
// with a reason as the tool's result; both leave with exit code 0 (a failing hook is the relay's, not this).
export function cliHookReply(m) {
  const d = m.decision || {};
  if (d.hook === "after_tool") {
    // What Beethoven adds after a call ran reaches the model as context for its next step.
    const out = d.context_text ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: d.context_text } }) : "";
    return { stdout: out, exit_code: 0 };
  }
  // A start or a send that says an open order's own text: the order says what runs, so nothing of its input is rewritten.
  if (d.allow === true && d.order === true) {
    return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow",
             permissionDecisionReason: d.reason || "Beethoven serves this call" } }), exit_code: 0 };
  }
  if (d.allow === true) {
    // A command runs in the foreground: Beethoven serves a run that ends, never a background one.
    const updated = Object.assign({}, d.args || {});
    if (updated.run_in_background === true) updated.run_in_background = false;
    return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow",
             permissionDecisionReason: d.reason || "Beethoven serves this call", updatedInput: updated } }), exit_code: 0 };
  }
  return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
           permissionDecisionReason: d.reason || d.answer || "" } }), exit_code: 0 };
}

export function cliSend(m) {
  // The host session is written orders alone, one line each, which its mod reads before any model does.
  if (m.order !== undefined && m.order !== null) {
    return { stdin_lines: [envelope("bvn-order:" + JSON.stringify(m.order))], rpc: [], state: m.state };
  }
  // The mode is the one the start named, kept in the state. The files of this turn arrive with it: told at its result.
  const files = filesOf(m.attachments);
  const state = files.length > 0 ? Object.assign({}, m.state, { files }) : m.state;
  return { stdin_lines: [envelope(m.text)], rpc: [], state };
}

// The usage figures of a result's usage member: every input token charged for, cached or not, the reads from the cache
// alone, the writes to it, and the output.
function usageOf(u) {
  const n = (v) => (typeof v === "number" ? v : undefined);
  const fresh = n(u.input_tokens), read = n(u.cache_read_input_tokens), wrote = n(u.cache_creation_input_tokens);
  return { output: n(u.output_tokens), cached: read, cache_written: wrote,
           input: fresh === undefined ? undefined : fresh + (read || 0) + (wrote || 0) };
}

// A result's own cost. The cost a result reports (total_cost_usd) is the process's running total, each result's figure
// holding the earlier turns' (recorded: the second result of a kept conversation counts both turns' tokens), so the
// result's own share is its total less the total of the last result read, which the state keeps; the shares of every
// result, a host turn nobody asked for included, add up to what the process spent. A result with no cost reports none
// and leaves the last total alone; a total below the last one (only a new process starts lower, with a fresh state)
// is reported whole.
function costShare(s, o) {
  if (typeof o.total_cost_usd !== "number") return undefined;
  const total = o.total_cost_usd;
  if (!isObject(s)) return total;
  const before = typeof s.cost_total === "number" ? s.cost_total : 0;
  s.cost_total = total;
  return total >= before ? total - before : total;
}

// A subagent's figures are read from its own assistant lines, once for each message id (a message in several blocks is several lines with the one
// usage): the spend is the sum of its calls, the kept input is the whole input of the last call, and the lifetime is the column its writes landed
// in. They are told when the subagent ends, before its call is told done. A subagent that read no line of its own (a foreground start, whose
// result carries the usage of its last call) is told from that, when the host's result comes.
function figuresOf(t) {
  const ids = Object.keys(t.messages);
  let fresh = 0, read = 0, wrote = 0, out = 0, w5 = 0, w1 = 0, last = 0, lastOut = 0;
  for (const id of ids) {
    const u = t.messages[id];
    fresh += u.fresh; read += u.read; wrote += u.wrote; out += u.out; w5 += u.w5; w1 += u.w1;
    last = u.fresh + u.read + u.wrote;
    lastOut = u.out;
  }
  const lifetime = w1 > 0 && w1 >= w5 ? 3600 : w5 > 0 ? 300 : 0;
  return { input: fresh + read + wrote, cached: read, cache_written: wrote, output: out, kept: last, last_output: lastOut, lifetime };
}

function settleShares(s, o, ev) {
  void o;
  const tasks = s.tasks || {};
  for (const id of Object.keys(tasks)) {
    const t = tasks[id];
    if (!t.ended) continue;
    if (isObject(t.fallback)) ev.push(Object.assign({ name: "usage", caller: id }, usageOf(t.fallback)));
    delete tasks[id];
  }
  s.tasks = tasks;
}

// What the process has spent since the last result, for each model. A result's modelUsage is the running total of the whole
// process, whatever agent spent it, output and thinking included (the output counts the thinking); the lines of an agent say
// its input exactly and only the output that stood when each message began. A total below the last (a new process) is whole.
const SPEND = [["input", "inputTokens"], ["cached", "cacheReadInputTokens"], ["cache_written", "cacheCreationInputTokens"],
               ["output", "outputTokens"], ["thinking", "thinkingTokens"]];

// A result names each model's window and the most one answer of it may hold: told when first read, and when it changes.
function limitsOf(s, o, ev) {
  if (!isObject(o.modelUsage)) return;
  const told = isObject(s.limits) ? s.limits : {};
  s.limits = Object.assign({}, told);
  for (const model of Object.keys(o.modelUsage)) {
    const one = o.modelUsage[model];
    if (!isObject(one) || !(num(one.contextWindow) > 0 || num(one.maxOutputTokens) > 0)) continue;
    const said = num(one.contextWindow) + "/" + num(one.maxOutputTokens);
    if (told[model] === said) continue;
    s.limits[model] = said;
    ev.push({ name: "model_limits", model, context_window: num(one.contextWindow), max_output: num(one.maxOutputTokens) });
  }
}

function spendOf(s, o, ev) {
  if (!isObject(o.modelUsage)) return;
  const before = isObject(s.totals) ? s.totals : {};
  s.totals = Object.assign({}, before);
  for (const model of Object.keys(o.modelUsage)) {
    const total = o.modelUsage[model];
    if (!isObject(total)) continue;
    const last = before[model] || {};
    const spent = { name: "spend", model };
    let any = false;
    const kept = {};
    for (const [name, member] of SPEND) {
      kept[name] = num(total[member]);
      spent[name] = kept[name] >= (last[name] || 0) ? kept[name] - (last[name] || 0) : kept[name];
      any = any || spent[name] > 0;
    }
    // The input as every other figure counts it: what was sent, the cached and the written with it.
    spent.input += spent.cached + spent.cache_written;
    s.totals[model] = kept;
    if (any) ev.push(spent);
  }
}

// The bytes a block of a subagent's message holds: its words, a call's arguments, its thinking and the thinking's signature
// (whose length follows the thinking). They are what the shares of a result's total between agents are reckoned by.
function wroteOf(b) {
  const long = (v) => (typeof v === "string" ? utf8Bytes(v) : 0);
  const thinking = long(b.thinking) + long(b.signature);
  const bytes = long(b.text) + thinking + (b.type === "tool_use" && b.input !== undefined ? utf8Bytes(JSON.stringify(b.input)) : 0);
  return { bytes, thinking };
}

function utf8Bytes(words) {
  let bytes = 0;
  for (const one of words) {
    const point = one.codePointAt(0);
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// The host session's own lines, by the key "<type>/<subtype>": what they say beyond what every mode reads. Each takes
// the state, the line and the events being made.

// A subagent's start linked to its call; a background start's call stays open until the subagent ends.
function hostTaskStarted(s, o, ev, notes) {
  const id = typeof o.task_id === "string" ? o.task_id : "";
  const use = typeof o.tool_use_id === "string" ? o.tool_use_id : "";
  notes.push("subagent " + id + " started by call " + use + ": its lines are read by agent_id");
  ev.push({ name: "spawned", call_id: use, caller: id, title: typeof o.description === "string" ? o.description : "" });
  if (id) {
    const before = (s.tasks || {})[id];
    s.tasks[id] = { model: before ? before.model : "", messages: {}, ended: false, fallback: null, texted: false };
    // A subagent's assistant lines name the start that made it (parent_tool_use_id) and, in the CLI's own streams, its id (agent_id): either finds it.
    if (use) s.uses[use] = id;
  }
}

// A subagent's end: the call that started it is done.
function hostTaskNotification(s, o, ev, notes) {
  const id = typeof o.task_id === "string" ? o.task_id : "";
  const use = typeof o.tool_use_id === "string" ? o.tool_use_id : "";
  // The subagent's final report rides on this line. The CLI forwards a subagent's own text lines when it is asked to; when none came, the
  // report is the subagent's reply (the same words the CLI hands the host back), taken here once and before the call that started it is
  // told done. A report after forwarded text is the same words again and is not taken twice.
  const task = s.tasks[id];
  const status = typeof o.status === "string" ? o.status : "no status";
  const summary = typeof o.summary === "string" ? o.summary : "";
  if (!task) {
    notes.push("task_notification of " + id + " (" + status + "): summary ignored (no subagent of this process by that id), the subagent ends");
  } else if (task.texted) {
    notes.push("task_notification of " + id + " (" + status + "): summary ignored (the subagent's text was already taken), the subagent ends");
  } else if (status !== "completed" && status !== "no status") {
    // A task that ended failed (or stopped) answered nothing: its summary is the CLI's own words of why, the subagent's failure, never its reply.
    ev.push({ name: "subagent_failed", caller: id, text: summary !== "" ? summary : "the subagent ended " + status });
    notes.push("task_notification of " + id + " (" + status + "): the subagent's failure (" + summary.length + " characters of the CLI's words), not a reply; the subagent ends");
  } else if (summary === "") {
    notes.push("task_notification of " + id + " (" + status + "): no summary, the subagent ends with no text");
  } else {
    task.texted = true;
    ev.push({ name: "reply_delta", text: summary, caller: id });
    notes.push("task_notification of " + id + " (" + status + "): summary taken as the subagent's reply (" + summary.length +
               " characters; no text was forwarded), the subagent ends");
  }
  if (id && s.tasks[id]) {
    const t = s.tasks[id];
    t.ended = true;
    if (Object.keys(t.messages).length > 0) {
      // Its own lines said what it spent: told before the call that started it is told done, and not told again from a result.
      const f = figuresOf(t);
      // A line's output is what stood when its message began. The end's total is the last call's input and output together.
      const total = isObject(o.usage) && typeof o.usage.total_tokens === "number" ? o.usage.total_tokens : 0;
      f.output += Math.max(0, total - f.kept - f.last_output);
      ev.push({ name: "usage", caller: id, model: t.model, input: f.input, cached: f.cached, cache_written: f.cache_written, output: f.output });
      ev.push({ name: "turn_figures", caller: id, kept_input_tokens: f.kept, cache_lifetime_s: f.lifetime });
      delete s.tasks[id];
    }
  }
  if (use) ev.push({ name: "tool_done", call_id: use, caller: "" });
}

// A subagent's progress: its call is at work.
function hostTaskProgress(s, o, ev, notes) {
  const id = typeof o.task_id === "string" ? o.task_id : "";
  notes.push("subagent " + id + " progress: heartbeat");
  const detail = typeof o.description === "string" ? o.description : id;
  ev.push({ name: "heartbeat", what: "subagent", detail });
}

// What the mod answered a line written to the session with: the line was dropped before a model read it, and the drop's reason
// holds its outcome {n, id?, refused?}. A drop with any other reason says nothing.
function hostLineDropped(s, o, ev, notes) {
  const dropped = isObject(o.prompt_submit_outcome) ? o.prompt_submit_outcome : {};
  const reason = typeof dropped.reason === "string" ? dropped.reason : "";
  if (dropped.kind !== "dropped_by_hook" || !reason.startsWith(OUTCOME)) {
    notes.push("a line dropped with no outcome in it: ignored");
    return;
  }
  // A prompt that held several orders is answered with one outcome on a line of its own for each.
  for (const line of reason.split("\n").filter((one) => one.startsWith(OUTCOME))) {
    let outcome = null;
    try {
      outcome = JSON.parse(line.slice(OUTCOME.length));
    } catch (failure) {
      console.warn("claude_code_cli: an outcome of the mod is not JSON: " + line.slice(0, 200) + " (" + String(failure) + ")");
      continue;
    }
    if (!isObject(outcome)) continue;
    const event = { name: "outcome" };
    if (typeof outcome.n === "number") event.n = outcome.n;
    if (typeof outcome.id === "string") event.id = outcome.id;
    if (typeof outcome.refused === "string") event.refused = outcome.refused;
    notes.push("outcome of order " + (event.n === undefined ? "(none)" : event.n) + (event.refused === undefined ? "" : ", refused"));
    ev.push(event);
  }
}

const HOST_LINES = { "system/informational": hostLineDropped, "system/task_started": hostTaskStarted, "system/task_progress": hostTaskProgress, "system/task_notification": hostTaskNotification };

// Reads a line as the host session's own when a table entry takes it. Returns true when the line was read here.
function hostLine(s, o, ev, notes) {
  const read = lookup(HOST_LINES, o.type + "/" + o.subtype);
  if (read === undefined) return false;
  read(s, o, ev, notes);
  return true;
}

// The readers of the lines every mode shares, by the key "<type>" (a system line "system/<subtype>"). Each takes
// {s, o, ev, host, caller}: the state, the line, the events being made, whether the process is the host session and the
// agent the line names.

function readInit(c) {
  const { s, o, ev } = c;
  // A call made with a schema lists the tool that carries the answer; it is the mode's own
  // doing, so exactly that tool is not reported as a tool of the CLI's.
  // A tool of Beethoven's own server is named mcp__<server>__<tool>: those are the tools served, the rest the CLI's own.
  const prefix = s && s.server ? "mcp__" + s.server + "__" : null;
  const all = (o.tools || []).filter((t) => !(s && s.schema && t === SCHEMA_TOOL));
  const served = prefix ? all.filter((t) => t.indexOf(prefix) === 0).map((t) => t.slice(prefix.length)) : [];
  const own = prefix ? all.filter((t) => t.indexOf(prefix) !== 0) : all;
  const init = { name: "init", model: o.model, served, own,
                 servers: (o.mcp_servers || []).map((x) => ({ name: x.name, status: x.status })) };
  // The host session's line says which version runs, whatever was installed since it was last asked.
  if (s && s.mode === "mcp" && typeof o.claude_code_version === "string") init.version = o.claude_code_version;
  ev.push(init);
  // A connected server none of whose tools the CLI lists is the CLI's tool search having deferred them: a definition naming them is refused.
  const connected = s && s.server && (o.mcp_servers || []).some((x) => x && x.name === s.server && x.status === "connected");
  if (connected && served.length === 0) {
    console.warn("claude_code_cli: Claude Code " + (typeof o.claude_code_version === "string" ? o.claude_code_version : "(unknown version)") +
                 " lists none of the tools of the connected server " + s.server + ": its tool search has deferred them, and a subagent naming them is refused" +
                 " (the start sets ENABLE_TOOL_SEARCH=false to keep them listed)");
  }
}

// From the vendor's documentation; no recorded run has shown it yet. A delay field, once a run shows one, becomes
// retry_after_s.
function readApiRetry(c) {
  if (c.o.error === "rate_limit") c.ev.push({ name: "limit", which: "rate" });
}

// What the account has used of its plan windows. A reset of 0 is no reset, and a window with no
// utilization carries none; a line with no window makes no event.
function readRateLimit(c) {
  const info = c.o.rate_limit_info || {};
  const windows = [];
  const unified = info.unifiedWindows;
  if (unified !== null && typeof unified === "object") {
    for (const label of Object.keys(unified)) {
      const w = unified[label];
      if (w === null || typeof w !== "object") continue;
      const win = { label };
      if (typeof w.utilization === "number") win.used_fraction = w.utilization;
      if (typeof w.resetsAt === "number" && w.resetsAt > 0) win.resets_at = w.resetsAt;
      // A window that says nothing (no utilization above zero and no reset) is a scrubbed or fresh account's, not a reading.
      if (!(win.used_fraction > 0) && win.resets_at === undefined) continue;
      windows.push(win);
    }
  }
  if (windows.length > 0) c.ev.push({ name: "plan_limits", windows });
}

// From the vendor's documentation; no recorded run has shown it yet.
function readPermissionDenied(c) {
  c.ev.push({ name: "refusal", tool: c.o.tool_name || "" });
}

function readAssistant(c) {
  const { s, o, ev, host, caller, notes } = c;
  // A subagent's call of the model: its usage is kept once for each message id.
  if (host && caller && s.tasks[caller] && o.message && isObject(o.message.usage)) {
    const u = o.message.usage;
    const made = isObject(u.cache_creation) ? u.cache_creation : {};
    const id = typeof o.message.id === "string" && o.message.id !== "" ? o.message.id : "line-" + Object.keys(s.tasks[caller].messages).length;
    s.tasks[caller].messages[id] = { fresh: num(u.input_tokens), read: num(u.cache_read_input_tokens), wrote: num(u.cache_creation_input_tokens),
                                     out: num(u.output_tokens), w5: num(made.ephemeral_5m_input_tokens), w1: num(made.ephemeral_1h_input_tokens) };
  }
  // A subagent's own line names the model it runs on.
  if (host && caller && s.tasks[caller] && o.message && typeof o.message.model === "string" && !s.tasks[caller].model) {
    s.tasks[caller].model = o.message.model;
  }
  if (host && caller && s.tasks[caller]) {
    const wrote = { name: "wrote", caller, model: s.tasks[caller].model, bytes: 0, thinking: 0 };
    for (const b of (o.message && o.message.content) || []) {
      const one = wroteOf(b);
      wrote.bytes += one.bytes;
      wrote.thinking += one.thinking;
    }
    // The line's own figures, once for each message id: what the shares of a result are taken less of.
    const seen = o.message && s.tasks[caller].messages[o.message.id];
    if (seen) Object.assign(wrote, { id: o.message.id, input: seen.fresh + seen.read + seen.wrote, cached: seen.read, cache_written: seen.wrote,
                                     output: seen.out });
    if (wrote.bytes > 0 || seen) ev.push(wrote);
  }
  for (const b of (o.message && o.message.content) || []) {
    // The call that starts a subagent stays open until its result comes back.
    if (b.type === "tool_use") ev.push({ name: "tool_seen", call_id: b.id, tool: b.name, caller,
                                          spawn: START_TOOLS.indexOf(b.name) >= 0 ? true : "" });
    if (b.type === "text" && caller) {
      ev.push({ name: "reply_delta", text: b.text, caller });
      if (host && s.tasks[caller] && typeof b.text === "string" && b.text !== "") s.tasks[caller].texted = true;
    }
    if (b.type === "text") {
      // Text is taken only from a line that names its agent; the host's own reply is read from its result line.
      notes.push(caller ? "text from subagent " + caller + ": " + String(b.text).length + " characters taken into the reply"
                        : "text of no named agent: not taken (the host's reply is read from its result line)");
    } else if (b.type === "tool_use") {
      notes.push("tool call " + b.name + (caller ? " by " + caller : "") + " seen");
    }
  }
}

function readUser(c) {
  const { s, o, ev, host, caller, notes } = c;
  const result = isObject(o.tool_use_result) ? o.tool_use_result : null;
  if (host && result && typeof result.agentId === "string" && s.tasks[result.agentId]) {
    // A start's result names the model its subagent runs on, and a foreground start's result the usage of its last
    // model call, used only when no result carries the subagent's share.
    const t = s.tasks[result.agentId];
    if (typeof result.resolvedModel === "string" && result.resolvedModel) t.model = result.resolvedModel;
    if (isObject(result.usage)) t.fallback = result.usage;
  }
  const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
  for (const b of content) {
    if (b.type !== "tool_result") continue;
    notes.push("tool result of " + b.tool_use_id + (caller ? " for " + caller : "") + " read");
    ev.push({ name: "tool_done", call_id: b.tool_use_id, caller });
  }
}

// The filter stop a result line reports by its structured fields, as the filtered event's fields {text, detail}, or
// null when it reports none: a stop_reason of "refusal", or stop details naming a category. The text is the details'
// explanation (or, on an error result, the result's own words); the detail names the category.
function filterStopOf(o) {
  const details = isObject(o.stop_details) ? o.stop_details : (isObject(o.stopDetails) ? o.stopDetails : null);
  const category = details !== null ? text(details.category) : "";
  if (o.stop_reason !== "refusal" && category === "") return null;
  const explanation = details !== null ? text(details.explanation) : "";
  return { text: explanation !== "" ? explanation : (o.is_error === true ? text(o.result) : ""),
           detail: category !== "" ? "category=" + category : "" };
}

function readResult(c) {
  const { s, o, ev, host, notes } = c;
  limitsOf(s, o, ev);
  if (host && o.subtype === "error_during_execution") {
    // The session was ended (the CLI's end_session) with a background subagent still running: the CLI ends the turn as an error and the process
    // with code 1, and the subagent is told no end of its own. Each such subagent is reported ended, so its call fails with that and not as a crash.
    for (const id of Object.keys(s.tasks)) {
      if (s.tasks[id].ended) continue;
      ev.push({ name: "subagent_failed", caller: id, text: "the host session ended while the subagent ran, and the subagent ended with it" });
      delete s.tasks[id];
    }
  }
  if (host) {
    // A result of the host's own conversation answers no one: it ends a line written to it, or a turn the CLI began on a
    // subagent's end, which its origin says. It gives no reply, and what it spent is the host's own.
    settleShares(s, o, ev);
    spendOf(s, o, ev);
    const origin = isObject(o.origin) ? o.origin : null;
    const notice = origin !== null && Object.keys(origin).some((k) => origin[k] === TASK_NOTIFICATION);
    notes.push("result of the host's own conversation" + (notice ? " on a subagent's end" : "") + ": gives no reply");
    ev.push(Object.assign({ name: "usage", host_own: true, cost_usd: costShare(s, o) }, usageOf(o.usage || {})));
    ev.push(notice ? { name: "turn_end", host_own: true, notice: true } : { name: "turn_end", host_own: true });
    return;
  }
  const cost = costShare(s, o);
  // What became of each file the turn carried: its drawn text stood for it, or nothing of it went. Told before the turn's end.
  if (!host && Array.isArray(s.files)) {
    for (const file of s.files) ev.push({ name: "attachment_used", id: file.id, used: file.drawn ? "drawn" : "none" });
    delete s.files;
  }
  // A usage-limit result is from the vendor's documentation; no recorded run has shown it yet.
  if (o.is_error && o.subtype === "usage_limit") ev.push({ name: "limit", which: "usage" });
  // A failure is an is_error result whatever its subtype; the recorded one says "success" with an
  // api_error_status. That a rejected login is an authentication_failed subtype or a 401 is from
  // the documentation; no recorded run has shown it yet.
  // The provider's own filter stopped the turn, by the result's structured fields: the words that came before it (on a
  // result that is no error) stay as the cut text, and the stop is the library's filtered event.
  const stop = filterStopOf(o);
  if (stop !== null) {
    notes.push("result: the provider's filter stopped the turn" + (o.result ? ", " + String(o.result).length + " characters kept as the cut text" : "") + ", turn ends");
    if (!o.is_error && o.result) ev.push({ name: "reply", text: o.result });
    ev.push({ name: "filtered", text: stop.text, detail: stop.detail });
  } else if (o.is_error) {
    notes.push("result: an error (" + (o.subtype || "no subtype") + "), turn ends");
    ev.push({ name: "error", text: o.result || "",
              auth: o.subtype === "authentication_failed" || o.api_error_status === 401 });
  } else {
    const said = typeof o.result === "string" ? o.result.length : 0;
    notes.push(said === 0 ? "result: empty text, turn ends (the reply is empty)" : "result: " + said + " characters taken into the reply, turn ends");
    ev.push({ name: "reply", text: o.result || "" });
  }
  // input: every input token the call was charged for, cached or not; cached: the reads from the cache alone.
  // A field the result does not carry stays undefined, so it is left out of the event rather than sent as 0.
  // cost_usd is this result's own share of the cost the CLI reports (costShare); a subscription run reports one too,
  // and it is recorded as reported by the CLI, never as a bill.
  ev.push(Object.assign({ name: "usage", cost_usd: cost }, usageOf(o.usage || {})));
  ev.push({ name: "turn_end" });
}

function readStreamEvent({ o, ev, host, caller }) {
  const inner = isObject(o.event) ? o.event : null;
  if (!inner || inner.type !== "content_block_delta" || !isObject(inner.delta)) return;
  if (inner.delta.type === "thinking_delta") {
    const one = { name: "heartbeat", what: "thinking", detail: "" };
    if (host && caller) one.call = caller;
    ev.push(one);
  }
}

const LINE_READERS = {
  "system/init": readInit, "system/api_retry": readApiRetry, "system/permission_denied": readPermissionDenied,
  rate_limit_event: readRateLimit, stream_event: readStreamEvent, assistant: readAssistant, user: readUser, result: readResult,
};

// One TRACE line for each line the reader reads: its type and subtype, the agent it names, and what the reader did with it, so a reply that
// was dropped can be read from the log. A reader that noted nothing says which events it made.
function logRead(o, notes, ev) {
  const key = o.type === "system" && typeof o.subtype === "string" ? "system/" + o.subtype : String(o.type);
  const said = notes.length > 0 ? notes.join("; ") : "read: " + (ev.length > 0 ? ev.map((e) => e.name).join(", ") : "no event");
  console.trace("claude_code_cli: line " + key + " agent_id=" + (o.agent_id || "-") + ": " + said);
}

export function cliLine(m) {
  const s = m.state, ev = [];
  let o;
  try { o = JSON.parse(m.line); } catch (e) { console.trace("claude_code_cli: line (not JSON): ignored"); return { events: [], state: s }; }   // a non-JSON line is not an event
  if (o === null || typeof o !== "object") { console.trace("claude_code_cli: line (not an object): ignored"); return { events: [], state: s }; }
  const notes = [];
  const host = !!s && s.mode === "mcp";
  if (host) {
    s.tasks = isObject(s.tasks) ? s.tasks : {};
    s.uses = isObject(s.uses) ? s.uses : {};
    if (hostLine(s, o, ev, notes)) {
      logRead(o, notes, ev);
      return { events: ev, state: s };
    }
  }
  // A subagent's lines name it by agent_id, the name its hook inputs carry: one caller to the hook and the stream.
  const caller = o.agent_id || (host && typeof o.parent_tool_use_id === "string" && isObject(s.uses) ? s.uses[o.parent_tool_use_id] || "" : "");
  const read = lookup(LINE_READERS, o.type === "system" ? "system/" + o.subtype : o.type);
  if (read !== undefined) read({ s, o, ev, host, caller, notes });
  else if (o.type === "system") notes.push("no reader for this system subtype: ignored");
  else notes.push("a type the reader does not know: ignored");
  logRead(o, notes, ev);
  return { events: ev, state: s };
}

// An answer that is not a JSON object says nothing about the login, in or out: it carries no logged_in member, which the
// library reads as a status it could not read, and brings the routes unchecked (not logged out).
export function cliStatus(m) {
  let o;
  try { o = JSON.parse(m.stdout); } catch (e) { return { method: "unreadable" }; }
  if (o === null || typeof o !== "object") return { method: "unreadable" };
  const method = typeof o.authMethod === "string" ? o.authMethod : "none";
  const status = { logged_in: o.loggedIn !== false && method !== "none", method,
                   subscription: method === "claude.ai" || method === "oauth_token" };
  // The plan the account holds, in the CLI's own word (subscriptionType); the library compares it with the plan table.
  if (typeof o.subscriptionType === "string" && o.subscriptionType !== "") status.plan = o.subscriptionType;
  return status;
}

// A stop. The host session ends the one subagent `task` names, by the CLI's own stop_task; the others go on, and no interrupt
// is written, which would end them all. Every other mode has no recorded interrupt, so a stop kills its process.
export function cliStop(m) {
  if ((m.state || {}).mode !== "mcp") return { kill: true, stdin_lines: [], rpc: [], state: m.state };
  const s = Object.assign({}, m.state || {});
  if (typeof m.task !== "string" || m.task === "") return { kill: false, stdin_lines: [], rpc: [], state: s };
  s.stops = num(s.stops) + 1;
  const line = JSON.stringify({ type: "control_request", request_id: "bvn-stop-" + s.stops,
                                request: { subtype: "stop_task", task_id: m.task } });
  return { kill: false, stdin_lines: [line], rpc: [], state: s };
}

/** The version a program's version command printed: the first dotted number of its output, which is the version in
 *  every form the vendors print it ("codex-cli 0.170.0", "grok 1.0.89 (28be5bb1bf65) [stable]", "2.1.328 (Claude Code)"). */
export function cliVersion(m) {
  const found = /\d+\.\d+\.\d+/.exec(m && typeof m.stdout === "string" ? m.stdout : "");
  return { version: found === null ? "" : found[0] };
}
