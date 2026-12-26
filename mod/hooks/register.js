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

/** The order a line is: the order word and whole JSON after it. */
function orderIn(line) {
  if (!line.startsWith(ORDER)) return undefined;
  const order = JSON.parse(line.slice(ORDER.length));
  return order !== null && typeof order === "object" ? order : undefined;
}

/** The lines of a prompt of the SDK host's that is ours: one order, or the orders that waited while the program was busy and were
 *  joined, each on a line of its own. A prompt with any line that does not begin with the order word is none, so an order held in
 *  other words stays no order. */
function linesOf(e) {
  if (e.origin?.kind !== "sdk") return [];
  const lines = e.text.split("\n").filter((line) => line !== "");
  return lines.length > 0 && e.text.startsWith(ORDER) && lines.every((line) => line.startsWith(ORDER)) ? lines : [];
}

/** The number of an order of ours; an agent's words, a notice and broken JSON have none. */
function numberIn(line) {
  try {
    const order = orderIn(line);
    return Number.isInteger(order?.n) ? order.n : undefined;
  } catch {
    // expected: a line that is not JSON holds no number, and its refusal settles no order.
    return undefined;
  }
}

/** An outcome as the line the plugin reads, a reason cut to what a drop holds beside the others of its prompt. */
function outcomeOf(outcome, among = 1) {
  const most = Math.floor(MOST_REASON / among);
  const said = typeof outcome.refused === "string" ? { ...outcome, refused: [...outcome.refused].slice(0, most).join("") } : outcome;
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

/** The outcome of the order one line is, or why it is none. */
async function carriedLine($, line) {
  const n = numberIn(line);
  if (n === undefined) return { refused: "not an order" };
  try {
    const order = orderIn(line);
    if (order.v !== 1) return { n, refused: `an order of version ${order.v} is not known` };
    if (order.do === "start") return await start($, order);
    if (order.do === "continue") return await proceed($, order);
    return { n, refused: `nothing does ${order.do}` };
  } catch (error) {
    // The outcome is the log: the plugin reads the reason and logs it under this number.
    return { n, refused: String(error?.message ?? error) };
  }
}

/** The reason a prompt of the main conversation is dropped with: the outcome of each order it holds, or why it is none. */
async function carried($, e) {
  if (e.origin?.kind === "task-notification") return "the host reads it";
  const lines = linesOf(e);
  if (lines.length === 0) return outcomeOf({ refused: "not an order" });
  const said = [];
  for (const line of lines) said.push(outcomeOf(await carriedLine($, line), lines.length));
  return said.join("\n");
}

/** What the hook's failure says of each order of a prompt. */
function failedOf(e) {
  const lines = linesOf(e);
  if (lines.length === 0) return outcomeOf({ refused: "the mod failed" });
  return lines.map((line) => outcomeOf({ n: numberIn(line), refused: "the mod failed" }, lines.length)).join("\n");
}

export function register(on) {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    await sayReady($);
    return started;
  });
  on("prompt.submit", async ($, e, next) => ({ drop: await carried($, e) }))
    .catch(($, e, next) => ({ drop: failedOf(e) }));
}
