#!/usr/bin/env node
// Loads the made-up Alex Rivera vault into Prefill on a booted simulator. usage: seed-vault.mjs <simulator-udid>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as esbuild from "esbuild";

const BUNDLE = "com.tarunyadgirkar.prefill.dev";
const GROUP = `group.${BUNDLE}`;
const root = resolve(import.meta.dirname, "../../..");
const udid = process.argv[2];
if (!udid) throw new Error("usage: seed-vault.mjs <simulator-udid>");
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" });

// The app pushes its vault to iCloud on launch, so a signed-in simulator would sync Alex into a real vault.
const accounts = join(homedir(), "Library/Developer/CoreSimulator/Devices", udid, "data/Library/Accounts/Accounts3.sqlite");
const SIGNED_OUT = /^com\.apple\.account\.(?:HolidayCalendar|iTunesStore(?:\.sandbox)?)$/u;
const signedIn = run("sqlite3", "-readonly", accounts, "select t.ZIDENTIFIER from ZACCOUNT a join ZACCOUNTTYPE t on a.ZACCOUNTTYPE = t.Z_PK")
  .split("\n").filter((id) => id && !SIGNED_OUT.test(id));
if (signedIn.length) throw new Error(`Refusing to seed: simulator has accounts (${signedIn.join(", ")})`);

const bundle = await esbuild.build({
  stdin: { contents: 'export { vaultFromLegacyPerson } from "./packages/engine/src/index.ts";', resolveDir: root, loader: "ts" },
  bundle: true,
  format: "esm",
  write: false,
});
const { vaultFromLegacyPerson } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const vault = vaultFromLegacyPerson(JSON.parse(readFileSync(join(root, "packages/engine/fixtures/heldout/alex.json"), "utf8")));

const groups = run("xcrun", "simctl", "get_app_container", udid, BUNDLE, "groups");
const dir = groups.split("\n").map((line) => line.split("\t")).find(([id]) => id === GROUP)?.[1];
if (!dir) throw new Error(`No ${GROUP} container; launch Prefill once first:\n${groups}`);

try { run("xcrun", "simctl", "terminate", udid, BUNDLE); } catch { /* not running */ }
mkdirSync(dir, { recursive: true });
rmSync(join(dir, "applications-v2.json"), { force: true });
writeFileSync(join(dir, "vault-v2.json"), JSON.stringify(vault));
run("xcrun", "simctl", "launch", udid, BUNDLE);
console.log(`Seeded ${vault.identity.givenName} ${vault.identity.familyName} into ${dir}`);
