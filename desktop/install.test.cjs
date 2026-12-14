const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { downloadVerified, findLinuxDesktopFile, installMacRelease, versionedFilename } = require("./install.cjs");
const { readMacBundle } = require("./discovery.cjs");

test("recognizes Linux launchers with a space in the desktop file name", () => {
  const launcher = "/usr/share/applications/Little Brain.desktop";
  assert.equal(findLinuxDesktopFile(`/usr/bin/little-brain\n${launcher}\n`), launcher);
  assert.equal(findLinuxDesktopFile("/usr/share/applications/nested/Little Brain.desktop\n"), "");
});

test("keeps existing version labels and adds missing versions before the full extension", () => {
  assert.equal(versionedFilename({ name: "HISTI.V1_10.macOS.zip", format: "zip" }, "1.10.0"), "HISTI.V1_10.macOS.zip");
  assert.equal(versionedFilename({ name: "Caption-Converter-arm64.zip", format: "zip" }, "1.1.2"), "Caption-Converter-arm64-v1.1.2.zip");
  assert.equal(versionedFilename({ name: "Find-That-Text.tar.gz", format: "tar.gz" }, "1.8.1"), "Find-That-Text-v1.8.1.tar.gz");
});

test("installs a matching nested Mac bundle over an existing nested copy", {
  skip: process.platform !== "darwin",
}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "suite-nested-install-"));
  try {
    const applications = path.join(directory, "Applications");
    const existing = path.join(applications, "Vendor folder", "Example.app");
    const payload = path.join(directory, "payload");
    const archive = path.join(directory, "Example.zip");
    async function bundle(target, version, identifier = "example.test") {
      const contents = path.join(target, "Contents");
      await mkdir(contents, { recursive: true });
      await writeFile(path.join(contents, "Info.plist"), `<?xml version="1.0"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string>
<key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`);
    }
    await bundle(existing, "1.0.0");
    await bundle(path.join(payload, "Release folder", "Example.app"), "2.0.0");
    await bundle(path.join(payload, "Other.app"), "2.0.0", "other.test");
    execFileSync("/usr/bin/ditto", ["-c", "-k", payload, archive]);
    const entry = { id: "example", name: "Example", platforms: ["mac"] };
    assert.equal(await installMacRelease(archive, entry, "2.0.0", {
      launchPath: existing, version: "1.0.0",
    }, applications), existing);
    assert.equal((await readMacBundle(existing)).version, "2.0.0");
    assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", existing], { encoding: "utf8" }),
      /Mikeys Sweet Suite/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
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
