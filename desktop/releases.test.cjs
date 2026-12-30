const assert = require("node:assert/strict");
const { test } = require("node:test");
const { releaseSources, latestRelease, latestDesktopRelease, pageRelease, projectRelease, releaseForApp, newerVersion, selectAsset } = require("./releases.cjs");
const catalog = require("./catalog.json");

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

test("selects the newest compatible published desktop preview", async () => {
  const fixture = (version, suffix) => {
    const tag = "desktop-v" + version;
    const name = "Mikeys-Sweet-Suite-" + version + "-" + suffix;
    return { tag_name: tag, prerelease: true, assets: [{
      name, browser_download_url: "https://github.com/MichaelBrandonFalk/Mikeys-Sweet-Suite/releases/download/" + tag + "/" + name,
    }] };
  };
  const fetchFake = async () => Response.json([fixture("1.9.0", "arm64.zip"),
    fixture("1.10.0", "arm64.zip"), fixture("2.0.0", "x64.exe"), { ...fixture("3.0.0", "arm64.zip"), draft: true }]);
  assert.equal((await latestDesktopRelease("mac", "arm64", fetchFake)).version, "desktop-v1.10.0");
  assert.equal((await latestDesktopRelease("windows", "x64", fetchFake)).version, "desktop-v2.0.0");
});

test("compares project-page variants independently", async () => {
  const entry = { site: "https://michaelbrandonfalk.github.io/S3-Organizer/" };
  const fetchFake = async () => new Response('<a href="s3Organizer_v2_40-macOS-arm64.zip"><a href="PowerS3Browser_v1_32-macOS-arm64.zip"><a href="PowerS3Browser_v1_26-macOS-intel.zip">');
  const release = await pageRelease(entry, "mac", "arm64", fetchFake);
  assert.deepEqual(release.variants, { standard: "2.40", power: "1.32" });
});
test("manifest selects latest compatible edition and rejects untrusted URLs", async () => {
  const entry = { id: "s3-organizer", site: "https://michaelbrandonfalk.github.io/S3-Organizer/" };
  const record = (variant, version, os = "macos", arch = "arm64", format = "zip") => ({
    variant, version, os, arch, format, sha256: "a".repeat(64),
    url: `https://github.com/MichaelBrandonFalk/S3-Organizer/releases/download/v${version}/${variant}.${format}`,
  });
  const bad = { ...record("power", "9.0.0"), url: "https://example.com/power.zip" };
  const feed = { schemaVersion: 1, appId: entry.id, downloads: [
    record("standard", "2.41.0"), record("power", "1.33.0"),
    record("power", "1.32.0", "macos", "arm64", "dmg"),
    record("power", "2.0.0", "windows", "x64", "exe"),
    record("power", "2.1.0", "macos", "x64"), bad,
  ] };
  const release = await projectRelease(entry, "mac", "arm64", async () => Response.json(feed));
  assert.equal(releaseForApp(entry, release, "mac", "arm64", "power").version, "1.33.0");
  assert.match(releaseForApp(entry, release, "mac", "arm64", "power").asset.name, /^power/);
  assert.equal(releaseForApp(entry, release, "mac", "arm64").version, "2.41.0");
  assert.equal(releaseForApp(entry, release, "windows", "x64").asset, null);
});

test("falls back for missing manifests and respects explicit platform coverage", async () => {
  const entry = { id: "example", repo: "example", site: "https://michaelbrandonfalk.github.io/example/" };
  const fallback = await projectRelease(entry, "mac", "arm64", async (url) =>
    String(url).endsWith(".json") ? new Response(null, { status: 404 }) : Response.json({ tag_name: "v1.0", assets: [] }));
  assert.equal(fallback.version, "v1.0");
  const manifest = await projectRelease(entry, "mac", "arm64", async () => Response.json({
    schemaVersion: 1, appId: "example", downloads: [{
      version: "1.0.0", os: "windows", arch: "x64", format: "exe", sha256: "a".repeat(64),
      url: packageAsset("App.exe").url,
    }],
  }));
  assert.equal(manifest.manifest, true);
  assert.equal(releaseForApp(entry, manifest, "mac", "arm64").asset, null);
});

test("the bundled Gracenote card participates in update checks and exposes a verified Mac installer", async () => {
  const entry = releaseSources(catalog).find((item) => item.id === "gracenote-episode-lookup");
  assert.ok(entry, "The actual refresh scan must include the bundled Gracenote entry");
  assert.equal(entry.repo, "Gracenote-Lookup-Episodes");
  assert.equal(entry.manifestRequired, true);
  assert.equal(entry.macBundleId, "com.michaelbrandonfalk.gracenote-episode-lookup");
  assert.equal(entry.badge, "Alpha Testing");
  const manifest = { schemaVersion: 1, appId: entry.id, name: entry.name, downloads: [{
    version: "2.0.3", os: "macos", arch: "arm64", format: "zip", sha256: "a".repeat(64),
    url: "https://github.com/MichaelBrandonFalk/Gracenote-Lookup-Episodes/releases/download/v2.0.3/Gracenote_Episode_Lookup_v2.0.3_macOS_arm64.zip",
  }] };
  const release = await projectRelease(entry, "mac", "arm64", async (url) => {
    assert.equal(String(url), "https://michaelbrandonfalk.github.io/Gracenote-Lookup-Episodes/sweet-suite-release.json");
    return Response.json(manifest);
  });
  const selected = releaseForApp(entry, release, "mac", "arm64");
  assert.equal(selected.version, "2.0.3");
  assert.equal(selected.asset.sha256, manifest.downloads[0].sha256);
  assert.equal(newerVersion(selected.version, "2.0.2"), true);
  assert.equal(newerVersion(selected.version, "2.0.3"), false);
  for (const [platform, arch] of [["mac", "x64"], ["windows", "x64"], ["linux", "x64"]]) {
    assert.equal(releaseForApp(entry, release, platform, arch).asset, null);
  }
  await assert.rejects(projectRelease(entry, "mac", "arm64", async () => new Response(null, { status: 404 })),
    /manifest unavailable/i);
});

test("explicit manifest sources are checked even without a legacy release repository", () => {
  const entry = { id: "manifest-only", manifestRequired: true };
  assert.deepEqual(releaseSources([entry, { id: "web-only" }]), [entry]);
});
