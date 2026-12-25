// The mod of the Claude Code process Beethoven starts: each line of Beethoven's is read before a model reads it. An order starts
// or continues a subagent and is dropped, its outcome in the drop's reason; nothing that reaches the main conversation is meant
// for a model there. `$` is handed only to functions declared at the top of this file: Claude Code refuses the module otherwise.
// SPDX-License-Identifier: Apache-2.0

const ORDER = "bvn-order:";
const OUTCOME = "bvn-outcome:";
// A drop's reason is cut at 4,096 characters, and JSON may write one character as six.
const MOST_REASON = 600;

/** Says that the mod is loaded, by the relay's command of BVN_HOST_MOD. A process without that variable is not Beethoven's. */
async function sayReady($) {
  const words = await $.env.get("BVN_HOST_MOD");
  if (!words) return;
  await $.process.run(JSON.parse(words), { stdin: '{"mod":1}' });
}

/** The order a prompt is: a line of the SDK host's that begins with the order word and is whole JSON after it. */
function orderIn(e) {
  if (e.origin?.kind !== "sdk" || !e.text.startsWith(ORDER)) return undefined;
  const order = JSON.parse(e.text.slice(ORDER.length));
  return order !== null && typeof order === "object" ? order : undefined;
}

/** The number of an order of ours; an agent's words, a notice and broken JSON have none. */
function numberIn(e) {
  try {
    const order = orderIn(e);
    return Number.isInteger(order?.n) ? order.n : undefined;
  } catch {
    // expected: a line that is not JSON holds no number, and its refusal settles no order.
    return undefined;
  }
}

/** An outcome as the line the plugin reads, a reason cut to what a drop holds. */
function outcomeOf(outcome) {
  const said = typeof outcome.refused === "string" ? { ...outcome, refused: [...outcome.refused].slice(0, MOST_REASON).join("") } : outcome;
  return OUTCOME + JSON.stringify(said);
}

/** Starts the subagent of a start order. */
async function start($, order) {
  const made = await $.agent.spawn({ subagentType: order.agent, description: order.title, prompt: order.text });
  if (made.deny !== undefined) return { n: order.n, refused: made.deny };
  return { n: order.n, id: made.agentId };
}

/** Sends the text of a continue order to its subagent. */
async function proceed($, order) {
  const sent = await $.session.send({ to: { agentId: order.id }, text: order.text });
  if (!sent.isDelivered) return { n: order.n, refused: sent.reason };
  return { n: order.n };
}

/** The reason a prompt of the main conversation is dropped with: an order's outcome, or why it is none. */
async function carried($, e) {
  if (e.origin?.kind === "task-notification") return "the host reads it";
  const n = numberIn(e);
  if (n === undefined) return outcomeOf({ refused: "not an order" });
  try {
    const order = orderIn(e);
    if (order.v !== 1) return outcomeOf({ n, refused: `an order of version ${order.v} is not known` });
    if (order.do === "start") return outcomeOf(await start($, order));
    if (order.do === "continue") return outcomeOf(await proceed($, order));
    return outcomeOf({ n, refused: `nothing does ${order.do}` });
  } catch (error) {
    // The outcome is the log: the plugin reads the reason and logs it under this number.
    return outcomeOf({ n, refused: String(error?.message ?? error) });
  }
}

export function register(on) {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    await sayReady($);
    return started;
  });
  on("prompt.submit", async ($, e, next) => ({ drop: await carried($, e) }))
    .catch(($, e, next) => ({ drop: outcomeOf({ n: numberIn(e), refused: "the mod failed" }) }));
}
