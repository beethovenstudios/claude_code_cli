// The carried roles' agent files and the account's connectors: what the start plans so that chat's subagent can run on Claude Code's own config folder.
// SPDX-License-Identifier: Apache-2.0
//
// Claude Code loads an inline MCP server of a PROJECT agent file (<session>/.claude/agents/) only after the person trusts that folder, and a parent's
// trust or the automatic trust of a -p session does not count (https://code.claude.com/docs/en/sub-agents.md, "Trust and approval for inline MCP
// servers"); an inline server in an agent file of the USER folder (<config folder>/agents/) loads with no such check, and so does every other agent file
// there. The plugin's config folder is its own (claude_config of the kept folder), so the carried roles' files are written into its agents folder,
// each as a file of the kept folder. And with no --strict-mcp-config, the account's claude.ai connectors would join the session and their tools would
// go into every prompt: https://code.claude.com/docs/en/mcp.md#disable-claude-ai-connectors names the setting disableClaudeAiConnectors (in any settings
// file) and the variable ENABLE_CLAUDEAI_MCP_SERVERS=false; the CLI's debug log answers "Disabled via disableClaudeAiConnectors setting" and "Disabled via
// env var" to each (recorded without a login, no model request).
//
// Each case runs the plugin's own start on a made-up request, in the plugin's module world, and reads the plan it returns.

import { test } from "node:test";
import assert from "node:assert/strict";

import { facts, runVendor, withPlugin } from "./harness.mjs";

/** The host start's request as the library builds it: two definitions, the server's relay words, the facts' folder and member. */
function hostRequest() {
  const host = facts().process.host;
  return {
    dir: "/ram/session", model: "haiku", effort: "", system_prompt: "host", schema: "", transcript: "",
    relay: { hook_line: "hook", hook_timeout_s: 30, mcp: ["/ram/bin/relay", "mcp"] },
    server_name: "bvn", served: ["echo"], agent_folder: host.agent_folder, agent_servers_field: host.agent_servers_field,
    subagents: [
      { name: "bvn_a", description: "chat", model: "haiku", effort: "low", prompt: "Answer.", tools: ["echo"], server: "bvn", cache_ttl: "5m" },
      { name: "bvn_b", description: "worker", model: "sonnet", effort: "high", prompt: "Work.", tools: ["echo", "read_file"], server: "bvn", cache_ttl: "1h" },
    ],
    subagent_served: [], start_models: ["haiku", "sonnet"],
  };
}

/** The plan the plugin's start gives for @p mode on @p request. */
async function planFor(mode, request) {
  const source = `const request = ${JSON.stringify(request)};
let plan = null;
let failure = "";
try { plan = v.cliStart({ mode: ${JSON.stringify(mode)}, request }); } catch (thrown) { failure = String(thrown); }
globalThis.bvnCase = JSON.stringify({ plan, failure });`;
  return withPlugin({}, async ({ engine }) => {
    const answer = await runVendor(engine, source);
    assert.equal(answer.failure, "", "the start threw");
    return answer.plan;
  });
}

// The facts name the folder of the carried roles' agent files: the agents folder of the plugin's config folder, relative to its kept folder, and cite why.
test("ClaudeCodeAgentHome.TheFactsPutTheAgentFilesInTheConfigFoldersAgents", () => {
  const all = facts();
  assert.equal(all.process.host.agent_folder, "claude_config/agents");
  const cited = all.sources["process.host.agent_folder"] ?? "";
  assert.ok(cited.includes("hasTrustDialogAccepted"), `the facts do not give the trust rule that decides it: ${cited}`);
});

// The setting sources are the one that reads the config folder: the CLI scans <config folder>/agents (and its commands and output styles) only when
// `user` is among them (a no-login run's debug log shows "Failed to stat directory <config>\\agents" under user and under user,project and never under
// project,local), and the session folder holds no .claude, so project and local add nothing. The folder is the plugin's own: nothing of the person's is in it.
test("ClaudeCodeAgentHome.TheSettingSourcesAreTheUserOneAlone", () => {
  const all = facts();
  assert.ok(all.literals.includes("user"), "the facts' arguments do not name the user setting source");
  assert.ok(!all.literals.includes("project,local"), "the facts still name project,local");
  const cited = all.sources["modes.text"] ?? "";
  assert.ok(cited.includes("--setting-sources user"), `the facts do not say which sources are read: ${cited}`);
  assert.ok(cited.includes("Failed to stat directory"), `the facts do not cite the debug evidence: ${cited}`);
});

// Each carried role is a file of the kept folder's agents folder (a user-level agent file of Claude Code's own config folder), holding its inline server.
test("ClaudeCodeAgentHome.EachRoleIsAUserAgentFileOfTheKeptFolder", async () => {
  const plan = await planFor("mcp", hostRequest());
  const agents = plan.files.filter((file) => file.folder === "kept");
  assert.deepEqual(agents.map((file) => file.path).sort(), ["claude_config/agents/bvn_a.md", "claude_config/agents/bvn_b.md"]);
  for (const file of agents) {
    assert.match(file.text, /^---\nname: bvn_[ab]\n/);
    assert.match(file.text, /mcpServers:\n\s+- bvn:/, "the file names no inline server of Beethoven's");
    assert.match(file.text, /type: stdio/);
  }
  assert.match(agents[1].text, /cacheTtl: "1h"/, "the file lost its cache lifetime");
});

// The session's own folder holds no project agent file: one there would be skipped until the folder is trusted, and listed twice once it is.
test("ClaudeCodeAgentHome.TheSessionFolderHoldsNoProjectAgentFile", async () => {
  const plan = await planFor("mcp", hostRequest());
  const inSession = plan.files.filter((file) => file.folder !== "kept").map((file) => file.path);
  assert.deepEqual(inSession.filter((path) => path.startsWith(".claude/")), []);
});

// The account's connectors stay out of every session: the variable is set in each start's environment and the session's settings file says so.
test("ClaudeCodeAgentHome.TheAccountsConnectorsStayOutOfEveryStart", async () => {
  for (const mode of ["mcp", "text"]) {
    const request = hostRequest();
    if (mode === "text") request.transcript = "ready";
    const plan = await planFor(mode, request);
    assert.equal(plan.env_set.ENABLE_CLAUDEAI_MCP_SERVERS, "false", `${mode}: the variable is not set`);
    const settings = JSON.parse(plan.files.find((file) => file.path === "settings.json").text);
    assert.equal(settings.disableClaudeAiConnectors, true, `${mode}: the settings do not turn the connectors off`);
    assert.ok(settings.hooks, `${mode}: the hooks are gone from the settings`);
  }
});
