// Members stay on 0.14.0 (Lou, 2026-12-06). Their update check (src/update-check.mjs) reads package.json on
// this repo's main, so a higher version here tells every member to update. The next SoloFactory ships inside
// BigFactory (coachlou/bigfactory, src/ui/) instead. Change this only with Lou's decision to move members.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the members' version stays 0.14.0", async () => {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(version, "0.14.0", "a version bump on main notifies every member; the next release ships in BigFactory");
});
