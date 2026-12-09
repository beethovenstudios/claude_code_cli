// The probe's one hook command, run by Claude Code for every hook event the probe's settings register. It appends each input
// (and the answer it gave) to the hooks recording, and answers:
//   - PreToolUse of Agent: allow, the start rewritten as Beethoven's own start is (the definition's name, the prompt the probe
//     fixed, run in the background); PreToolUse of SendMessage: allow, the message rewritten to the probe's fixed continue words;
//     any other PreToolUse: allow, unchanged;
//   - SubagentStart: a bare additionalContext mark MARK-S<n> (n counts the starts), or nothing when marks are off (the control);
//   - UserPromptSubmit: a bare additionalContext mark MARK-P<n> (n counts the prompts), or nothing when prompt marks are off;
//   - every other event (PostToolUse, SubagentStop, ...): nothing.
// Usage (written into settings.json by extra_context.mjs): node hook.mjs <hook_config.json>
// The config names the recording file and the words; it holds no secret.
// SPDX-License-Identifier: Apache-2.0

import { appendFileSync, existsSync, readFileSync } from "node:fs";

const CONFIG = JSON.parse(readFileSync(process.argv[2], "utf8"));

// How many records of an event the recording holds already (a mark's number).
function countOf(event) {
  if (!existsSync(CONFIG.out)) return 0;
  return readFileSync(CONFIG.out, "utf8").split("\n").filter((text) => text.includes(`"hook_event_name":"${event}"`)).length;
}

const allow = (extra) => ({ hookSpecificOutput: Object.assign({ hookEventName: "PreToolUse", permissionDecision: "allow",
                                                                 permissionDecisionReason: "probe" }, extra) });

// One answer function per event; the table is looked up by the hook's event name.
const ANSWERS = {
  PreToolUse(input) {
    const given = input.tool_input || {};
    if (input.tool_name === "Agent") {
      const updated = Object.assign({}, given, { prompt: CONFIG.startPrompt, run_in_background: true,
                                                 description: given.description || "probe" });
      if (CONFIG.agentType) updated.subagent_type = CONFIG.agentType;
      return allow({ updatedInput: updated });
    }
    if (input.tool_name === "SendMessage") {
      return allow({ updatedInput: { to: given.to, message: CONFIG.continueMessage, summary: "probe continue" } });
    }
    return allow({});
  },
  SubagentStart(input, n) {
    return CONFIG.marks ? { hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: `MARK-S${n}` } } : null;
  },
  UserPromptSubmit(input, n) {
    return CONFIG.promptMarks ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `MARK-P${n}` } } : null;
  },
};

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const event = input.hook_event_name;
  const arrived = (Date.now() - CONFIG.started) / 1000;
  const n = countOf(event) + 1;
  const answer = Object.prototype.hasOwnProperty.call(ANSWERS, event) ? ANSWERS[event](input, n) : null;
  appendFileSync(CONFIG.out, JSON.stringify({ t: arrived, t_answer: (Date.now() - CONFIG.started) / 1000, n, input, answer }) + "\n");
  if (answer !== null) process.stdout.write(JSON.stringify(answer));
} catch (failure) {
  process.stderr.write(`probe hook: ${failure.message}\n`);
  appendFileSync(CONFIG.out, JSON.stringify({ fault: failure.message }) + "\n");
  process.exit(1);
}
