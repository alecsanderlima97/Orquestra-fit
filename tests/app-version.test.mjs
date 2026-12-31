import test from "node:test";
import assert from "node:assert/strict";
import { hasNewVersion } from "../lib/app-version.ts";

test("avisa só quando a versão publicada é conhecida e diferente da aberta", () => {
  assert.equal(hasNewVersion("abc1234", "def5678"), true);
  assert.equal(hasNewVersion("abc1234", "abc1234"), false);
  for (const invalid of [undefined, null, "", 1]) {
    assert.equal(hasNewVersion("abc1234", invalid), false);
    assert.equal(hasNewVersion(invalid, "abc1234"), false);
  }
});
