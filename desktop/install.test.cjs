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

test("retries a connection failure and a broken stream, but surfaces a missing release", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "suite-download-retry-"));
  try {
    const body = "verified installer";
    const asset = { url: "https://example.com/installer.zip", sha256: createHash("sha256").update(body).digest("hex") };
    const file = path.join(dir, "installer.zip");
    let attempts = 0;
    const retryLabels = [];
    await downloadVerified(asset, file, (_received, _total, label) => {
      if (label) retryLabels.push(label);
    }, async () => {
      attempts++;
      if (attempts === 1) throw new TypeError("fetch failed");
      if (attempts === 2) {
        return new Response(new ReadableStream({
          pull(controller) { controller.error(new TypeError("connection reset")); },
        }));
      }
      return new Response(body);
    });
    assert.equal(attempts, 3);
    assert.deepEqual(retryLabels, ["Retrying download", "Retrying download"]);
    assert.equal(await readFile(file, "utf8"), body);

    attempts = 0;
    await assert.rejects(downloadVerified(asset, file, () => {}, async () => {
      attempts++;
      return new Response(null, { status: 404 });
    }), /example\.com returned HTTP 404/);
    assert.equal(attempts, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
