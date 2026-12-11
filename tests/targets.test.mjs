// The targets claude_code_cli's manifest registers when it is loaded, and what its facts and translator no longer hold: the commands its
// Accounts section runs (login in a console, update and install through the installer) are registered in plugin.json, and the
// library draws a button only for a registered target. The plugin names no login, update or install command anywhere else.
// SPDX-License-Identifier: Apache-2.0
//
// These cases read the plugin's own files and load nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const own = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

// The manifest registers exactly the commands the plugin's account section offers, and no other.
test("ClaudeCodeCliTargets.TheManifestRegistersExactlyItsTargets", () => {
  const manifest = JSON.parse(own("plugin.json"));
  const expected = {
  login: { act: "console", program: "claude", args: ["auth", "login"] },
  update: { act: "update", program: "claude", args: ["update"] },
  install: { act: "install", windows: { program: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"] }, posix: { program: "/bin/sh", args: ["-c", "curl -fsSL https://claude.ai/install.sh | bash"] } }
  };
  assert.deepEqual(manifest.targets, expected);
});

// The facts name no login or update arguments any more: the registered targets are the one place the commands are written.
test("ClaudeCodeCliTargets.ItsFactsNameNoLoginOrUpdateArguments", () => {
  const facts = JSON.parse(own("cli.json"));
  assert.ok(!("login_args" in facts), "cli.json still names login_args");
  assert.ok(!("update_args" in facts), "cli.json still names update_args");
});

// The translator no longer answers an install command.
test("ClaudeCodeCliTargets.ItsTranslatorNamesNoInstallCommand", () => {
  assert.ok(!/export function installArgv\b/.test(own("lib/vendor.js")), "lib/vendor.js still exports installArgv");
});
