const { createHash } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const maxBytes = 24 * 1024 ** 3;

function versionedFilename(asset, version) {
  const extension = "." + asset.format;
  const stem = asset.name.slice(0, -extension.length);
  const versions = stem.match(/\d+(?:[._]\d+)+/g) ?? [];
  const normalize = (value) => value.replaceAll("_", ".").replace(/(?:\.0)+$/, "");
  if (versions.some((value) => normalize(value) === normalize(version))) return asset.name;
  return stem + "-v" + version + asset.name.slice(-extension.length);
}

async function downloadVerified(asset, destination, report, fetchAsset = fetch) {
  if (!/^[a-f0-9]{64}$/.test(asset.sha256)) throw Error("A verified installer is unavailable.");
  if (new URL(asset.url).protocol !== "https:") throw Error("The installer URL must use HTTPS.");
  const host = new URL(asset.url).hostname;
  for (let attempt = 0; ; attempt++) {
    try {
      await downloadOnce(asset, destination, report, fetchAsset, host);
      return;
    } catch (error) {
      if (!error.retryable || attempt === 2) throw error;
      report(0, 0, "Retrying download");
      await delay(500 * 2 ** attempt);
    }
  }
}

function connectionError(host, error) {
  const code = error.cause?.code ?? error.code;
  const detail = typeof code === "string" && /^[A-Z][A-Z0-9_]+$/.test(code) ? ` (${code})` : "";
  const retryable = !/CERT|TLS|SSL/.test(detail);
  return Object.assign(Error(`Could not download from ${host}${detail}. Check your connection and try again.`,
    { cause: error }), { retryable });
}

async function downloadOnce(asset, destination, report, fetchAsset, host) {
  let response;
  try {
    response = await fetchAsset(asset.url, { signal: AbortSignal.timeout(60 * 60 * 1000) });
  } catch (error) {
    throw connectionError(host, error);
  }
  if (!response.ok || !response.body || new URL(response.url || asset.url).protocol !== "https:") {
    await response.body?.cancel().catch(() => {});
    if (!response.ok) {
      throw Object.assign(Error(`Installer download from ${host} returned HTTP ${response.status}. Check for updates and try again.`),
        { retryable: [408, 500, 502, 503, 504].includes(response.status) });
    }
    throw Error("The installer did not return a secure download.");
  }
  const total = Number(response.headers.get("content-length"));
  if (total > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw Error("The installer exceeds the download limit.");
  }
  let received = 0;
  let lastReport = 0;
  let streamError;
  const hash = createHash("sha256");
  try {
    const source = Readable.fromWeb(response.body).on("error", (error) => {
      if (error instanceof TypeError || error.name === "TimeoutError" || error.name === "AbortError") {
        streamError = connectionError(host, error);
      }
    });
    await pipeline(source, new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        if (received > maxBytes) return done(Error("The installer exceeds the download limit."));
        hash.update(chunk);
        if (Date.now() - lastReport >= 250) {
          lastReport = Date.now();
          report(received, total);
        }
        done(null, chunk);
      },
    }), createWriteStream(destination, { flags: "wx", mode: 0o600 }));
    if (hash.digest("hex") !== asset.sha256) throw Error("The download did not match its published checksum.");
  } catch (error) {
    if (error.code !== "EEXIST") await rm(destination, { force: true });
    throw streamError ?? error;
  }
}

async function markInternetDownload(file, platform) {
  if (platform === "mac") {
    const timestamp = Math.floor(Date.now() / 1000).toString(16);
    await exec("/usr/bin/xattr", ["-w", "com.apple.quarantine", `0081;${timestamp};Mikeys Sweet Suite;`, file]);
  } else if (platform === "windows") {
    await writeFile(file + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n");
  }
}

async function singleMacApp(directory) {
  const bundles = (await readdir(directory, { withFileTypes: true }))
    .filter((item) => item.isDirectory() && item.name.endsWith(".app"));
  return bundles.length === 1 ? path.join(directory, bundles[0].name) : null;
}

async function unpackMacApp(file, directory) {
  if (!file.toLowerCase().endsWith(".dmg")) {
    await exec("/usr/bin/ditto", ["-x", "-k", file, directory], { timeout: 120000 });
    return singleMacApp(directory);
  }
  const mount = await mkdtemp(path.join(tmpdir(), "sweet-suite-dmg-"));
  const original = await lstat(mount);
  try {
    await exec("/usr/bin/hdiutil", ["attach", file, "-readonly", "-nobrowse", "-noautoopen",
      "-mountpoint", mount], { timeout: 120000 });
    if ((await lstat(mount)).dev === original.dev) return null;
    const source = await singleMacApp(mount);
    if (!source) return null;
    const bundle = path.join(directory, path.basename(source));
    await exec("/usr/bin/ditto", [source, bundle], { timeout: 120000 });
    return bundle;
  } finally {
    const mounted = await lstat(mount).catch(() => null);
    if (mounted && mounted.dev !== original.dev) {
      await exec("/usr/bin/hdiutil", ["detach", mount], { timeout: 30000 }).catch((error) => {
        console.error("Could not eject the Sweet Suite installer disk image:", error.message);
      });
    }
    await rmdir(mount).catch(() => {});
  }
}

async function installMacArchive(file, identify, confirmTarget, applications = "/Applications") {
  const stagingRoot = path.join(applications, ".sweet-suite-install");
  await mkdir(stagingRoot, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const root = await lstat(stagingRoot);
  if (!root.isDirectory() || root.uid !== process.getuid() || (root.mode & 0o077)) {
    throw Error("The Applications staging folder could not be verified.");
  }
  const stage = await mkdtemp(path.join(stagingRoot, "app-"));
  let retainBackup = false;
  try {
    const unpacked = path.join(stage, "unpacked");
    const bundle = await unpackMacApp(file, unpacked);
    if (!bundle) return null;
    const identity = await identify(bundle);
    if (!identity) return null;
    try {
      await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { timeout: 60000 });
    } catch {
      return null;
    }
    // Copying a bundle does not approve it to run. Preserve first-launch checks.
    await markInternetDownload(bundle, "mac");
    const target = await confirmTarget(identity, path.join(applications, path.basename(bundle)));
    if (!target || path.dirname(target) !== applications) return null;
    const existing = await lstat(target).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    const backup = path.join(stage, "previous.app");
    if (existing) {
      if (!existing.isDirectory() || !await confirmTarget(identity, target, true)) return null;
      await rename(target, backup);
      retainBackup = true;
    }
    try {
      await rename(bundle, target);
    } catch (error) {
      if (retainBackup) {
        await rename(backup, target);
        retainBackup = false;
      }
      throw error;
    }
    retainBackup = false;
    return target;
  } finally {
    if (!retainBackup) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

async function linuxDesktopFile(packageName) {
  if (!/^[a-z0-9][a-z0-9+.-]+$/.test(packageName ?? "")) return "";
  const { stdout } = await exec("/usr/bin/dpkg-query", ["-L", packageName], { timeout: 5000 });
  return stdout.split("\n").find((file) => /^\/usr\/share\/applications\/[\w.+-]+\.desktop$/.test(file)) ?? "";
}

module.exports = { downloadVerified, markInternetDownload, linuxDesktopFile, versionedFilename, installMacArchive };
