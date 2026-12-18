const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawn, execFile } = require("node:child_process");
const { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { desktopChecksum } = require("./releases.cjs");
const { prepareMacUpdate } = require("./self-update.cjs");

const exec = promisify(execFile);
const base = "https://github.com/MichaelBrandonFalk/Mikeys-Sweet-Suite/releases/download/desktop-v1.4.3/";

test("Mac updater resolves a translocated app to its installed copy before staging", {
  skip: process.platform !== "darwin",
}, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "suite-update-target-"));
  const contents = path.join(folder, "Sweet Suite.app", "Contents");
  const executable = "/private/tmp/AppTranslocation/example/d/Sweet Suite.app/Contents/MacOS/Sweet Suite";
  const release = {
    version: "desktop-v1.4.3",
    asset: { name: `Mikeys-Sweet-Suite-1.4.3-${process.arch}.zip`, url: "https://example.com/wrong.zip" },
  };
  try {
    await assert.rejects(prepareMacUpdate(release, executable, () => {}, [folder]), /Move Sweet Suite to Applications/);
    await mkdir(contents, { recursive: true });
    await writeFile(path.join(contents, "Info.plist"), `<?xml version="1.0"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.michaelbrandonfalk.sweetsuite</string>
<key>CFBundleShortVersionString</key><string>1.4.2</string></dict></plist>`);
    await assert.rejects(prepareMacUpdate(release, executable, () => {}, [folder]), /Unrecognized Sweet Suite download/);
    assert.deepEqual(await readdir(folder), ["Sweet Suite.app"]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("uses the exact release checksum and rejects a checksum from a different tag", async () => {
  const name = "Mikeys-Sweet-Suite-1.4.3-arm64.zip";
  const release = { asset: { name, url: base + name }, checksums: { name: "SHA256SUMS.txt", url: base + "SHA256SUMS.txt" } };
  const checksum = "a".repeat(64);
  assert.equal(await desktopChecksum(release, async () => new Response(checksum + " *" + name + "\n")), checksum);
  release.checksums.url = release.checksums.url.replace("1.4.3", "1.4.2");
  await assert.rejects(desktopChecksum(release), /No checksum/);
});

test("Mac replacement waits for the old process and keeps the backup if launch fails", {
  skip: process.platform !== "darwin", timeout: 12000,
}, async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), "suite-self-update-test-"));
  const target = path.join(tmp, "Sweet Suite.app");
  const stage = path.join(tmp, ".sweet-suite-update-fixture");
  const bundle = path.join(stage, "New Suite.app");
  const status = path.join(tmp, "status");
  const old = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  let updating;
  try {
    await mkdir(target);
    await mkdir(bundle, { recursive: true });
    await writeFile(path.join(target, "version"), "old");
    await writeFile(path.join(bundle, "version"), "new");
    updating = exec("/bin/sh", [path.join(__dirname, "apply-update-mac.sh"), String(old.pid),
      stage, bundle, target, String((await stat(target)).ino), status], { timeout: 9000 });
    updating.catch(() => {});
    await delay(300);
    assert.equal(await readFile(path.join(target, "version"), "utf8"), "old");
    old.kill();
    await updating;
    assert.equal(await readFile(path.join(target, "version"), "utf8"), "new");
    assert.equal(await readFile(path.join(stage, "previous.app", "version"), "utf8"), "old");
    assert.match(await readFile(status, "utf8"), /installed/);
  } finally {
    old.kill();
    await updating?.catch(() => {});
    await rm(tmp, { recursive: true, force: true });
  }
});

test("Mac replacement restores the old bundle if the new bundle cannot be moved", {
  skip: process.platform !== "darwin", timeout: 10000,
}, async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), "suite-self-update-rollback-"));
  const target = path.join(tmp, "Sweet Suite.app");
  const stage = path.join(tmp, ".sweet-suite-update-fixture");
  const status = path.join(tmp, "status");
  const old = await exec("/bin/sh", ["-c", "echo $$"]);
  try {
    await mkdir(target);
    await mkdir(stage);
    await writeFile(path.join(target, "version"), "old");
    const inode = String((await stat(target)).ino);
    const code = await new Promise((resolve) => {
      const helper = spawn("/bin/sh", [path.join(__dirname, "apply-update-mac.sh"), old.stdout.trim(),
        stage, path.join(stage, "missing.app"), target, inode, status], { stdio: "ignore" });
      helper.once("exit", resolve);
    });
    assert.equal(code, 1);
    assert.equal(await readFile(path.join(target, "version"), "utf8"), "old");
    assert.match(await readFile(status, "utf8"), /original was restored/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
