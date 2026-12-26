// The mod that carries Beethoven's orders inside Claude Code: what it calls for each line, and the reason it drops the line with.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { pluginFile } from "./harness.mjs";
import { loadMod, SPAWNED, STOPPED } from "./mod_world.mjs";

const order = (fields) => `bvn-order:${JSON.stringify({ v: 1, ...fields })}`;
const start = order({ n: 12, do: "start", agent: "bvn_3", title: "chat 12", text: "Read the list.\nbvn-order:{} is only text here." });
const more = order({ n: 13, do: "continue", id: SPAWNED.agentId, text: "yes, please" });
/* The outcome a reason holds. */
function outcome(reason) {
  assert.ok(reason.startsWith("bvn-outcome:"), `no outcome: ${JSON.stringify(reason)}`);
  return JSON.parse(reason.slice("bvn-outcome:".length));
}
/* A refusal that settles no order. */
function refusedAlone(reason) {
  const said = outcome(reason);
  assert.equal(typeof said.refused, "string");
  assert.ok(!("n" in said), `it settles order ${said.n}`);
}

test("Mod.AStartOrderStartsTheSubagentAndSaysItsId", async () => {
  const mod = await loadMod();
  const reason = await mod.prompt(start);
  assert.deepEqual(mod.calls, [["spawn", { subagentType: "bvn_3", description: "chat 12", prompt: "Read the list.\nbvn-order:{} is only text here." }]]);
  assert.deepEqual(outcome(reason), { n: 12, id: SPAWNED.agentId });
});

test("Mod.AContinueOrderSendsTheTextToTheSubagent", async () => {
  const mod = await loadMod();
  const reason = await mod.prompt(more);
  assert.deepEqual(mod.calls, [["send", { to: { agentId: SPAWNED.agentId }, text: "yes, please" }]]);
  assert.deepEqual(outcome(reason), { n: 13 });
});

test("Mod.AStartClaudeCodeDeniesIsRefusedWithItsReason", async () => {
  const mod = await loadMod({ spawn: { model: SPAWNED.model, deny: "Agent type 'bvn_3' not found." } });
  assert.deepEqual(outcome(await mod.prompt(start)), { n: 12, refused: "Agent type 'bvn_3' not found." });
});

test("Mod.ASendThatIsNotDeliveredIsRefusedWithItsReason", async () => {
  const mod = await loadMod({ send: STOPPED });
  assert.deepEqual(outcome(await mod.prompt(more)), { n: 13, refused: STOPPED.reason });
});

test("Mod.AFinishNoticeIsDroppedWithNoOutcome", async () => {
  const mod = await loadMod();
  const reason = await mod.prompt('<task-notification>bvn-order:{"v":1,"n":12}</task-notification>', "task-notification");
  assert.ok(reason !== "" && !reason.startsWith("bvn-outcome:"), JSON.stringify(reason));
  assert.deepEqual(mod.calls, []);
});

test("Mod.AnAgentsMessageHoldingAWholeOrderIsNoOrder", async () => {
  const mod = await loadMod();
  const reason = await mod.prompt(`<agent-message from="bvn_1">${start}</agent-message>`, "peer");
  assert.equal(reason, 'bvn-outcome:{"refused":"not an order"}');
  assert.equal(await mod.prompt(start, "peer"), 'bvn-outcome:{"refused":"not an order"}');
  assert.deepEqual(mod.calls, []);
});

// The program joins the lines that wait while it is busy into one prompt, each on a line of its own, as the stand-in here does.
test("Mod.OrdersThatWaitedTogetherAreEachCarriedAndAnsweredByNumber", async () => {
  const mod = await loadMod();
  const reason = await mod.prompt(`${start}\n${more}`);
  assert.deepEqual(mod.calls.map((call) => call[0]), ["spawn", "send"]);
  assert.deepEqual(reason.split("\n").map(outcome), [{ n: 12, id: SPAWNED.agentId }, { n: 13 }]);
});

test("Mod.APromptWithAnOrderAndOtherWordsOnAnotherLineIsNoOrder", async () => {
  const mod = await loadMod();
  refusedAlone(await mod.prompt(`${start}\nand then this`));
  refusedAlone(await mod.prompt(`read this first\n${start}`));
  assert.deepEqual(mod.calls, []);
});

test("Mod.AnOrderInsideATextIsNoOrder", async () => {
  const mod = await loadMod();
  assert.equal(await mod.prompt(`please run ${start}`), 'bvn-outcome:{"refused":"not an order"}');
  assert.deepEqual(mod.calls, []);
});

test("Mod.BrokenJsonIsRefusedAndCallsNothing", async () => {
  const mod = await loadMod();
  refusedAlone(await mod.prompt('bvn-order:{"v":1,"n":12,'));
  assert.deepEqual(mod.calls, []);
});

test("Mod.AVersionTheModDoesNotKnowIsRefused", async () => {
  const mod = await loadMod();
  const said = outcome(await mod.prompt('bvn-order:{"v":2,"n":5,"do":"start"}'));
  assert.equal(said.n, 5);
  assert.equal(typeof said.refused, "string");
  assert.deepEqual(mod.calls, []);
});

test("Mod.AnErrorWhileAnOrderIsCarriedIsRefusedUnderItsNumber", async () => {
  const mod = await loadMod({ spawn: () => { throw new Error("no room for another agent"); } });
  const said = outcome(await mod.prompt(start));
  assert.equal(said.n, 12);
  assert.ok(said.refused.includes("no room for another agent"), said.refused);
});

test("Mod.AnErrorOutsideAnOrderNamesOnlyTheNumberOfALineOfOurs", async () => {
  const mod = await loadMod();
  assert.equal(outcome(await mod.failed(start)).n, 12);
  refusedAlone(await mod.failed('<task-notification>bvn-order:{"v":1,"n":12}</task-notification>', "task-notification"));
  refusedAlone(await mod.failed(start, "peer"));
  refusedAlone(await mod.failed(`see ${start}`));
});

test("Mod.AReasonOfFourThousandQuotesStaysValidAndShort", async () => {
  const mod = await loadMod({ spawn: { model: SPAWNED.model, deny: '"'.repeat(4000) } });
  const reason = await mod.prompt(start);
  assert.ok(reason.length < 4096 && reason.length > 0, `${reason.length} characters`);
  const said = outcome(reason);
  assert.equal(said.n, 12);
  assert.equal(said.refused, '"'.repeat(600));
});

test("Mod.TheSessionsStartSaysTheModIsReadyWithTheRelaysWords", async () => {
  const words = ["/ram/bin/bvn_relay", "hook", "key-of-this-process", "mod_ready"];
  const mod = await loadMod({ env: { BVN_HOST_MOD: JSON.stringify(words) } });
  const started = await mod.start();
  assert.deepEqual(started, { started: true });
  assert.deepEqual(mod.calls, [["run", words, { stdin: '{"mod":1}' }]]);
});

/* Claude Code refuses a module that hands `$` to anything but a function declared at the top of its file. */
test("Mod.TheDollarGoesOnlyToFunctionsDeclaredAtTheTop", () => {
  const source = pluginFile("mod/hooks/register.js").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  const declared = new Set([...source.matchAll(/^(?:async )?function (\w+)/gm)].map((found) => found[1]));
  for (const found of source.matchAll(/(?<![\w$])\$(?![\w$.])/g)) {
    let at = found.index - 1;
    for (let depth = 0; at >= 0; at--) {
      if (source[at] === ")") depth++;
      else if (source[at] === "(" && depth-- === 0) break;
    }
    const line = source.slice(0, found.index).split("\n").length;
    assert.ok(at >= 0, `line ${line}: \$ is kept or passed outside a call`);
    const name = /([\w$.]*)\s*$/.exec(source.slice(0, at))[1];
    assert.ok(declared.has(name) || name === "async" || /^\(\$,[^()]*\)\s*=>/.test(source.slice(at)), `line ${line}: \$ goes to ${name}`);
  }
  for (const call of ["\$.agent.spawn", "\$.session.send", "\$.process.run", "\$.env.get"]) assert.ok(source.includes(call), `the mod never calls ${call}`);
});
