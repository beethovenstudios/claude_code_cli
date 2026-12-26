// Each agent is sent its own tools and no other: every agent file's server of Beethoven's is started with the tools that file lists, since
// the CLI does not cut an inline server's tools down to the file's own list.
// SPDX-License-Identifier: Apache-2.0
//
// The vendor cases read the files a host start gives. The last drives the host as tests/rig.mjs does; nothing is written to disk.

import { test } from "node:test";
import assert from "node:assert/strict";

import { agentOf, carriedTurn, messagesWritten, withHost } from "./rig.mjs";
import { facts, runVendor, withPlugin } from "./harness.mjs";

const start = (subagents) => ({
  mode: "mcp",
  request: {
    mode: "mcp", dir: "/s", system_prompt: "", model: "haiku", server_name: "bvn", served: [{ name: "echo" }],
    relay: { hook: ["/r/bvn_relay", "hook"], mcp: ["/r/bvn_relay", "mcp"] },
    agent_folder: "claude_config/agents", agent_servers_field: "mcpServers", subagents,
  },
});

const definition = (name, model, tools) => ({ name, model, tools, description: name, prompt: "p" });

/** The agent files the vendor's start gives for @p subagents, by name: {tools, server} with the server's line as it is written. */
async function agentFiles(subagents) {
  const plan = await withPlugin({}, ({ engine }) => runVendor(engine, `globalThis.bvnCase = JSON.stringify(v.cliStart(${JSON.stringify(start(subagents))}));`));
  const found = {};
  for (const file of plan.files.filter((one) => one.path.startsWith("claude_config/agents/"))) {
    const line = (name) => new RegExp(`^\\s*${name}: (.*)$`, "m").exec(file.text)?.[1] ?? "";
    found[file.path.slice(file.path.lastIndexOf("/") + 1, -3)] = { tools: line("tools"), server: line("args") };
  }
  return found;
}

/** The tools a server's line starts it with, "" when it names none. */
const served = (server) => {
  const words = JSON.parse(server || "[]");
  return words.indexOf("--tools") < 0 ? "" : words[words.indexOf("--tools") + 1];
};

test("ClaudeCodeOwnTools.EachAgentFilesServerListsItsOwnToolsAlone", async () => {
  const files = await agentFiles([definition("chat", "haiku", ["read_file", "ask_agent"]), definition("worker", "sonnet", ["create_file"])]);
  assert.equal(served(files.chat.server), "ask_agent,read_file", files.chat.server);
  assert.equal(served(files.worker.server), "create_file", files.worker.server);
});

test("ClaudeCodeOwnTools.TwoDefinitionsWithTheSameToolsShareOneServerLine", async () => {
  const files = await agentFiles([definition("a", "haiku", ["read_file", "echo"]), definition("b", "sonnet", ["echo", "read_file"]),
                                  definition("c", "haiku", ["echo"])]);
  assert.equal(files.a.server, files.b.server);
  assert.notEqual(files.a.server, files.c.server);
});

test("ClaudeCodeOwnTools.AnAgentWithNoToolsIsGivenNoServer", async () => {
  const files = await agentFiles([definition("bare", "haiku", []), definition("c", "haiku", ["echo"])]);
  assert.equal(files.bare.server, "", "a server that names no tool lists every one of them");
});

// A hosted agent can make no call of the CLI's own, so none that only waits: what it lists is Beethoven's server's tools and nothing else.
test("ClaudeCodeOwnTools.AHostedAgentListsNoToolOfTheCliSoItCanSendNoWaitCall", async () => {
  const files = await agentFiles([definition("worker", "sonnet", ["create_file", "read_file"]), definition("bare", "haiku", [])]);
  for (const [name, file] of Object.entries(files)) {
    for (const tool of file.tools.split(",").map((one) => one.trim()).filter(Boolean)) {
      assert.match(tool, /^mcp__bvn__/, name + " lists a tool of the CLI's own: " + tool);
    }
  }
  assert.ok(files.worker.tools !== "", "the definition with tools lists none");
});

test("ClaudeCodeOwnTools.TheAdvisorIsSwitchedOff", async () => {
  const plan = await withPlugin({}, ({ engine }) => runVendor(engine, `globalThis.bvnCase = JSON.stringify(v.cliStart(${JSON.stringify(start([]))}));`));
  assert.equal(plan.env_set.CLAUDE_CODE_DISABLE_ADVISOR_TOOL, "1", JSON.stringify(plan.env_set));
  assert.ok(facts().env.set_names.includes("CLAUDE_CODE_DISABLE_ADVISOR_TOOL"), "the facts do not list the variable");
});

// A coordinator agent may be opened with more tools than its role's route names: the definition it runs as holds them all, and no other
// role's definition does.
test("ClaudeCodeOwnTools.ACallsOwnToolsAreItsDefinitionsAndNoOneElses", () => {
  const role = (name, model, effort, tools) => ({ role: name, route: model === "haiku" ? "cc-low" : "cc-high", model, provider: "claude_code_cli", effort, tools, cache_lifetime_s: 300 });
  const roles = { routes: [role("coordinator", "sonnet", "high", ["echo"]), role("file_worker", "haiku", "low", ["echo"])] };
  return withHost({ second: "sonnet", roleRoutes: roles }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-high", "sonnet", "high", "THE-WORDS"), role: "coordinator", served_tools: ["echo", "done"] });
    const child = await rig.process(0);
    await child.awaitLines(1);
    const asked = agentOf(messagesWritten(child)[0]);
    const files = {};
    for (const path of (await rig.engine.folderLog()).writes.filter((one) => /\/claude_config\/agents\//.test(one))) {
      files[path.slice(path.lastIndexOf("/") + 1, -3)] = (await rig.engine.folderRead(path)).text;
    }
    assert.ok(files[asked]?.includes("mcp__bvn__done"), `the coordinator's definition lacks a tool its call was opened with: ${files[asked]}`);
    const others = Object.entries(files).filter(([name]) => name !== asked);
    assert.ok(others.length > 0, "one definition alone was written");
    for (const [name, text] of others) assert.ok(!text.includes("done"), `${name} was given another role's tool`);
  });
});
