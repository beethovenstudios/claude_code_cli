// Claude Code's host carries none of Beethoven's tools: each carried role is a PROJECT agent file of the session's own folder, with its own inline
// server, and the host's own server file names none.
// SPDX-License-Identifier: Apache-2.0
//
// The Claude Code documentation (https://code.claude.com/docs/en/sub-agents.md, "Choose the subagent scope" and "Scope MCP servers to a subagent"):
// a plugin's subagents ignore the `mcpServers` field of their frontmatter, and a project agent file (`.claude/agents/`) may hold inline servers,
// connected when the subagent starts. `--tools` does not affect MCP tools (https://code.claude.com/docs/en/cli-reference), so a server in the
// host's own `--mcp-config` puts every tool of Beethoven's into the host's prompt.
//
// Each case loads the plugin with the engine's fact `engine.role_routes` answered at load and reads the start's arguments and the files it wrote.
// No CLI is started.

import { test } from "node:test";
import assert from "node:assert/strict";

import { agentOf, bringUpHost, carriedTurn, decisionOf, messagesWritten, startOf, updatedOf, withHost } from "./rig.mjs";
import { facts } from "./harness.mjs";

const PLUGIN = "claude_code_cli";
const role = (name, model, effort, tools, seconds, provider = PLUGIN) => ({ role: name, route: model === "haiku" ? "cc-low" : "cc-high", model, provider, effort, tools, cache_lifetime_s: seconds });

/** The roles of the cases: chat elsewhere, the leads for an hour, a file worker for five minutes. */
const ROLES = { routes: [
  role("chat", "haiku", "low", ["echo"], 3600, "some_other_plugin"),
  role("coordinator", "sonnet", "high", ["echo"], 3600),
  role("orchestrator", "haiku", "low", ["echo"], 3600),
  role("file_worker", "sonnet", "medium", ["echo", "read_file"], 300),
] };

const valueAfter = (list, flag) => list[list.indexOf(flag) + 1];

/** The text between the `---` lines of an agent file, split into its top-level members (a nested member's text kept under its parent). */
function frontmatterOf(text) {
  const end = text.indexOf("\n---", 3);
  const block = text.startsWith("---") ? text.slice(3, end) : "";
  const out = { members: {}, cacheTtl: "", mcpServers: "" };
  let open = "";
  for (const entry of block.split(/\r?\n/)) {
    const nested = /^\s+cacheTtl:\s*"?([^"\s]+)"?\s*$/.exec(entry);
    if (nested) { out.cacheTtl = nested[1]; continue; }
    const top = /^([A-Za-z_]+):\s*(.*)$/.exec(entry);
    if (top) {
      open = top[1];
      out.members[open] = top[2].replace(/^"|"$/g, "");
      continue;
    }
    if (open === "mcpServers") out.mcpServers += entry + "\n";
  }
  return out;
}

/** The agent files the start wrote in the plugin's config folder (claude_config/agents of its kept folder): { name: frontmatter }. */
async function projectAgents(rig, dir) {
  const log = await rig.engine.folderLog();
  const found = {};
  for (const path of log.writes.filter((one) => /\/claude_config\/agents\/[^/]+\.md$/.test(one))) {
    found[path.slice(path.lastIndexOf("/") + 1, -3)] = frontmatterOf((await rig.engine.folderRead(path)).text);
  }
  return found;
}

// The host's own `--mcp-config` names no server of Beethoven's: the host's prompt holds none of its tools.
test("ClaudeCodeProjectAgents.TheHostsMcpConfigNamesNoBeethovenServer", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-low", "haiku", "low", "THE-WORDS"), role: "orchestrator" });
    const child = await rig.process(0);
    const args = child.argv;
    // Nothing of the user's is in the plugin's own config folder, so the servers the agent files hold inline are the ones that connect.
    assert.ok(!args.includes("--strict-mcp-config"), "the agents' inline servers are refused");
    assert.equal(valueAfter(args, "--setting-sources"), "project,local");
    assert.equal(valueAfter(args, "--tools"), "Agent,SendMessage");
    if (args.includes("--mcp-config")) {
      const config = await rig.jsonFile(0, "mcp.json");
      assert.deepEqual(Object.keys(config.mcpServers ?? {}), [], `the host's server file names ${JSON.stringify(config)}`);
    }
  }));

// Each carried role is a project agent file of the session's folder, none of a plugin folder, holding only its own role's tools, its model and effort, the
// lifetime of its cache and an inline server entry.
test("ClaudeCodeProjectAgents.EachRoleIsAProjectAgentFileWithItsOwnServer", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.call("THE-WORDS", { ...carriedTurn("cc-low", "haiku", "low", "THE-WORDS"), role: "orchestrator" });
    const child = await rig.process(0);
    const dir = child.folder;
    const log = await rig.engine.folderLog();
    assert.ok(!log.writes.some((one) => /\/plugin\/agents\//.test(one)), `an agent is still a file of a plugin folder: ${JSON.stringify(log.writes)}`);
    const files = await projectAgents(rig, dir);
    const wanted = (model, effort) => Object.values(files).find((one) => one.members.model === model && one.members.effort === effort);
    assert.ok(wanted("haiku", "low"), `no agent file under the config folder's agents: ${JSON.stringify(log.writes)}`);
    assert.equal(wanted("haiku", "low").members.tools, "mcp__bvn__echo");
    assert.equal(wanted("sonnet", "medium").members.tools, "mcp__bvn__echo, mcp__bvn__read_file", "the file worker's agent lists other than its tools");
    assert.equal(wanted("sonnet", "high").cacheTtl, "1h");
    assert.equal(wanted("sonnet", "medium").cacheTtl, "5m");
    for (const [name, one] of Object.entries(files)) {
      assert.equal(one.members.name, name, "an agent's file is not named for the agent");
      assert.ok(one.members.mcpServers !== undefined, `${name} holds no mcpServers member`);
      assert.match(one.mcpServers, /\bbvn:/, `${name} names no inline server of Beethoven's: ${one.mcpServers}`);
      assert.match(one.mcpServers, /type:\s*stdio/, one.mcpServers);
      assert.match(one.mcpServers, /command:/, one.mcpServers);
      assert.match(one.mcpServers, /--tools/, "the inline server lists no tools: the connection would list nothing");
    }
    assert.ok(Object.keys(files).length >= 3, JSON.stringify(Object.keys(files)));
  }));

// An agent is named for itself, with no plugin in front: the line that asks the host for a subagent, the file and the start's answer all name it alike,
// and the facts say where an agent file sits and which member holds its server, citing the documentation.
test("ClaudeCodeProjectAgents.AnAgentIsNamedWithNoNamespace", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    const { child } = await bringUpHost(rig);
    rig.call("THE-CARRIED-WORDS", carriedTurn("cc-high", "sonnet", "high", "THE-CARRIED-WORDS"));
    await child.awaitLines(2);
    const asked = messagesWritten(child)[1];
    const named = agentOf(asked);
    assert.notEqual(named, "");
    assert.ok(!named.includes(":"), `the start line names '${named}', an agent with a plugin in front of it: ${asked}`);
    const files = await projectAgents(rig, child.folder);
    assert.ok(Object.keys(files).includes(named), `no project agent file is named ${named}: ${JSON.stringify(Object.keys(files))}`);
    const printed = await startOf(rig, child, "TOOL-USE-61", asked);
    assert.equal(decisionOf(printed), "allow", JSON.stringify(printed));
    assert.equal(updatedOf(printed).subagent_type, named);
    assert.equal(updatedOf(printed).model, "sonnet");

    const host = facts().process.host;
    assert.ok(!host.agent_namespace, `the facts still name a plugin folder: ${host.agent_namespace}`);
    assert.equal(host.agent_folder, "claude_config/agents");
    assert.equal(host.agent_servers_field, "mcpServers");
    const cited = facts().sources["process.host.agent_folder"] ?? "";
    assert.ok(cited.includes("https://code.claude.com/docs/en/sub-agents.md"), `the facts do not cite the documentation: ${cited}`);
    assert.ok(cited.includes("plugin subagents don't support"), cited);
  }));

// The hooks stay where they are: the session's settings hold them, and nothing else, whatever the agents carry.
test("ClaudeCodeProjectAgents.TheHooksStayInTheSessionsSettings", () =>
  withHost({ second: "sonnet", roleRoutes: ROLES }, async (rig) => {
    rig.call("THE-WORDS", carriedTurn("cc-low", "haiku", "low", "THE-WORDS"));
    const child = await rig.process(0);
    const settings = await rig.jsonFile(0, "settings.json");
    assert.deepEqual(Object.keys(settings).sort(), ["disableClaudeAiConnectors", "hooks"]);
    assert.ok(Array.isArray(settings.hooks.PreToolUse) && Array.isArray(settings.hooks.PostToolUse));
    assert.ok(child.argv.includes("--settings"));
  }));
