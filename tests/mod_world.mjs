// A small double of what Claude Code hands a mod: `on` keeps the hooks, `$` records each call and answers as Claude Code did in a
// recorded run.
// SPDX-License-Identifier: Apache-2.0

import { pluginDir } from "./harness.mjs";

/** The subagent's id and the model a recorded start answered. */
export const SPAWNED = { model: "claude-haiku-5-5", agentId: "a9745914d0efc217c" };
/** What a recorded send to a stopped subagent answered. */
export const STOPPED = { isDelivered: false, reason: 'Agent "a36ee0632ebb6c22b" was stopped and was not resumed. Treat its work as cancelled; only start a new agent for it if the user explicitly asks.' };

/**
 * The mod loaded on a double. Options: spawn and send (the answer, or a function that throws), env (the variables). Answers
 * { calls, start(), prompt(text, origin), failed(text, origin) }: prompt is what the hook answered, failed what its catch does.
 */
export async function loadMod(options = {}) {
  const calls = [];
  const answer = (given, usual) => (typeof given === "function" ? given() : (given ?? usual));
  const $ = {
    agent: { spawn: async (input) => (calls.push(["spawn", input]), answer(options.spawn, SPAWNED)) },
    session: { send: async (input) => (calls.push(["send", input]), answer(options.send, { isDelivered: true })) },
    process: { run: async (argv, init) => (calls.push(["run", argv, init]), { exitCode: 0, stdout: "", stderr: "" }) },
    env: { get: async (name) => (options.env ?? {})[name] },
  };
  const hooks = {};
  const on = (event, hook) => {
    hooks[event] = { hook };
    return { catch: (failure) => { hooks[event].failure = failure; } };
  };
  const { register } = await import(`file:///${pluginDir.replace(/^\//, "")}/mod/hooks/register.js`);
  register(on);
  const prompt = (text, origin) => ({ text, origin: { kind: origin } });
  return {
    calls,
    start: () => hooks["session.start"].hook($, {}, async () => ({ started: true })),
    prompt: async (text, origin = "sdk") => (await hooks["prompt.submit"].hook($, prompt(text, origin), async () => ({ text }))).drop,
    failed: async (text, origin = "sdk") => (await hooks["prompt.submit"].failure($, prompt(text, origin), async () => ({ text }))).drop,
  };
}
