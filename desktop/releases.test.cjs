const assert = require("node:assert/strict");
const { test } = require("node:test");
const { latestRelease, newerVersion, selectAsset } = require("./releases.cjs");

const project = { repo: "example", direct: true };
const packageAsset = (name) => ({
  name,
  url: "https://github.com/MichaelBrandonFalk/example/releases/download/v2/" + name,
});

test("compares numeric release versions and ignores unrelated tags", () => {
  assert.equal(newerVersion("desktop-v2.10.0", "2.9"), true);
  assert.equal(newerVersion("v1.10", "1.10.0"), false);
  assert.equal(newerVersion("v1.8", "1.10"), false);
  assert.equal(newerVersion("nightly", "1.0"), false);
});

test("selects the right runnable asset for each OS and CPU", () => {
  const assets = ["App-arm64.dmg", "App-x86_64.dmg", "App-Windows-x64.exe", "App-amd64.deb",
    "App-x86_64.AppImage", "App-Linux-x64.tar.gz", "App-Windows-x64.exe.sha256"].map(packageAsset);
  const release = { assets };
  assert.equal(selectAsset(project, release, "mac", "arm64").name, assets[0].name);
  assert.equal(selectAsset(project, release, "mac", "x64").name, assets[1].name);
  assert.equal(selectAsset(project, release, "windows", "x64").name, assets[2].name);
  assert.equal(selectAsset(project, release, "linux", "x64").name, assets[3].name);
  assert.equal(selectAsset(project, release, "linux", "arm64"), null);
  assert.equal(selectAsset(project, { assets: [assets[0]] }, "mac", "x64"), null);
});

test("rejects assets from other owners and projects and respects project-page fallbacks", () => {
  const valid = packageAsset("App-Windows.exe");
  for (const url of [valid.url.replace("example", "other"), valid.url.replace("github.com", "example.com")]) {
    assert.equal(selectAsset(project, { assets: [{ ...valid, url }] }, "windows", "x64"), null);
  }
  assert.equal(selectAsset({ ...project, direct: false }, { assets: [valid] }, "windows", "x64"), null);
});

test("distinguishes missing release feeds from failed checks", async () => {
  assert.equal(await latestRelease("example", async () => new Response(null, { status: 404 })), null);
  await assert.rejects(latestRelease("example", async () => new Response(null, { status: 403 })), /403/);
});
