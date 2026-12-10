const { createHash } = require("node:crypto");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { downloadVerified, versionedFilename } = require("./install.cjs");

test("keeps existing version labels and adds missing versions before the full extension", () => {
  assert.equal(versionedFilename({ name: "HISTI.V1_10.macOS.zip", format: "zip" }, "1.10.0"), "HISTI.V1_10.macOS.zip");
  assert.equal(versionedFilename({ name: "Caption-Converter-arm64.zip", format: "zip" }, "1.1.2"), "Caption-Converter-arm64-v1.1.2.zip");
  assert.equal(versionedFilename({ name: "Find-That-Text.tar.gz", format: "tar.gz" }, "1.8.1"), "Find-That-Text-v1.8.1.tar.gz");
});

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
