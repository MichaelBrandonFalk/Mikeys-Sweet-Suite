const { createHash } = require("node:crypto");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { downloadVerified } = require("./install.cjs");

test("writes matching downloads and removes files whose checksum fails", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "suite-download-test-"));
  try {
    const file = path.join(dir, "installer.zip");
    const body = "test installer contents";
    const url = "https://example.com/installer.zip";
    const sha256 = createHash("sha256").update(body).digest("hex");
    const fetchFake = async () => new Response(body);
    await downloadVerified({ url, sha256 }, file, () => {}, fetchFake);
    assert.equal(await readFile(file, "utf8"), body);
    await assert.rejects(downloadVerified({ url, sha256 }, file, () => {}, fetchFake), { code: "EEXIST" });
    assert.equal(await readFile(file, "utf8"), body);
    const badFile = path.join(dir, "bad.zip");
    await assert.rejects(downloadVerified({ url, sha256: "0".repeat(64) }, badFile, () => {}, fetchFake), /checksum/);
    await assert.rejects(readFile(badFile), { code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
