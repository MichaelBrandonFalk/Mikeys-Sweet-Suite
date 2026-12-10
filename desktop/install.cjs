const { createHash } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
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
  const response = await fetchAsset(asset.url, { signal: AbortSignal.timeout(60 * 60 * 1000) });
  if (!response.ok || !response.body || new URL(response.url || asset.url).protocol !== "https:") {
    throw Error("The installer download failed.");
  }
  const total = Number(response.headers.get("content-length"));
  if (total > maxBytes) throw Error("The installer exceeds the download limit.");
  let received = 0;
  let lastReport = 0;
  const hash = createHash("sha256");
  try {
    await pipeline(Readable.fromWeb(response.body), new Transform({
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
    throw error;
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

async function installMacArchive(file, identify, confirmTarget) {
  const applications = "/Applications";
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
    await exec("/usr/bin/ditto", ["-x", "-k", file, unpacked], { timeout: 120000 });
    const bundles = (await readdir(unpacked, { withFileTypes: true }))
      .filter((item) => item.isDirectory() && item.name.endsWith(".app"));
    if (bundles.length !== 1) return null;
    const bundle = path.join(unpacked, bundles[0].name);
    await markInternetDownload(bundle, "mac");
    const identity = await identify(bundle);
    if (!identity) return null;
    try {
      await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { timeout: 60000 });
      await exec("/usr/sbin/spctl", ["--assess", "--type", "execute", bundle], { timeout: 60000 });
    } catch {
      return null;
    }
    const target = await confirmTarget(identity, path.join(applications, bundles[0].name));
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
