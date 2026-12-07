// What the plugin's cases share: the plugin loaded into the engine's run mode on the cli_host library, the plugin's own facts and
// manifest, and a module run in the plugin's own world.
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { caseEngine } from "./beethoven.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** The plugin's own folder: the checkout BVN_PLUGIN_CHECKOUTS names (a stub's, in a red run), else the one beside this tests folder. */
export const pluginDir = (process.env.BVN_PLUGIN_CHECKOUTS ? join(process.env.BVN_PLUGIN_CHECKOUTS, "claude_code_cli") : join(here, "..")).replaceAll("\\", "/");
/** The text of a file of the plugin's folder. */
export const pluginFile = (relative) => readFileSync(join(pluginDir, relative), "utf8");
/** The plugin's manifest and facts, parsed. */
export const manifest = () => JSON.parse(pluginFile("plugin.json"));
export const facts = () => JSON.parse(pluginFile("cli.json"));

/**
 * An engine with the plugin loaded on the cli_host library (options: settings, librarySettings, edit: a function that changes the
 * facts before they are loaded). Answers { engine, started, id }; the caller stops the engine.
 */
export async function loadPlugin(options = {}) {
  const engine = await caseEngine();
  try {
    engine.onExit("serve", (frame) => (frame.op === "open_key"
      ? { ok: true, stage_root: `/ram/served/${frame.key}/project`, working_dir: "", server_name: "bvn", served: [] }
      : {}));
    const programs = {};
    for (const program of manifest().capabilities?.process?.programs ?? []) programs[program] = `/ram/bin/${program}`;
    let files = {};
    if (options.edit) {
      const edited = facts();
      options.edit(edited);
      files = { "cli.json": JSON.stringify(edited) };
    }
    const started = await engine.load({
      folder: pluginDir,
      libraries: { cli_host: engine.library("cli_host") },
      files,
      programs,
      settings: options.settings,
      library_settings: options.librarySettings,
      search_folders: options.searchFolders,
      // What the engine says of the routes each role uses (its fact engine.role_routes), answered to the plugin's query at load.
      role_routes: options.roleRoutes,
    });
    return { engine, started, id: manifest().id };
  } catch (failure) {
    engine.stop();
    throw failure;
  }
}

/** Runs @p body on a loaded plugin; the engine is stopped when it ends. */
export async function withPlugin(options, body) {
  const plugin = await loadPlugin(options);
  try {
    return await body(plugin);
  } finally {
    plugin.engine.stop();
  }
}

/** Runs @p source as a module of the plugin's own world (imports of "./lib/vendor.js" as `v`); answers the JSON the source leaves in
 *  globalThis.bvnCase. The host answers the plugin's own facts file and nothing else. */
export async function runVendor(engine, source) {
  const text = readFileSync(join(pluginDir, "cli.json"), "utf8");
  engine.onExit("module_op", (frame) => (frame.op === "asset.read" ? { ok: true, result: { text }, error_token: "" } : { ok: false, result: null, error_token: "unavailable" }));
  const answer = await engine.script(`import * as v from "./lib/vendor.js";\nif (typeof globalThis.console === "undefined") { globalThis.console = { log() {}, warn() {}, error() {} }; }\n${source}`);
  if (answer.error !== undefined) throw new Error(answer.error);
  return answer.value;
}
