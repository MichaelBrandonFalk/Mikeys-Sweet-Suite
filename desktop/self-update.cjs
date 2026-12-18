const { execFile, spawn } = require("node:child_process");
const { lstat, mkdtemp, readdir, rm } = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const { readMacBundle } = require("./discovery.cjs");
const { downloadVerified, markInternetDownload } = require("./install.cjs");
const { desktopChecksum, newerVersion } = require("./releases.cjs");
const { resolveMacBundle } = require("./startup.cjs");

const exec = promisify(execFile);
const bundleId = "com.michaelbrandonfalk.sweetsuite";

async function prepareMacUpdate(release, executable, report, applicationsFolders) {
  const target = await resolveMacBundle(executable, applicationsFolders);
  const original = target && await lstat(target);
  const current = target && await readMacBundle(target);
  if (!target?.endsWith(".app") || !original.isDirectory() || current?.identifier !== bundleId) {
    throw Error("Move Sweet Suite to Applications, quit Sweet Suite, then open it from Applications to update.");
  }
  const version = /^desktop-v(\d+\.\d+\.\d+)$/.exec(release.version)?.[1];
  if (!version || !newerVersion(version, current.version) ||
      release.asset.name !== `Mikeys-Sweet-Suite-${version}-${process.arch}.zip`) {
    throw Error("The update package does not match this Mac.");
  }
  const stage = await mkdtemp(path.join(path.dirname(target), ".sweet-suite-update-")).catch((error) => {
    if (["EROFS", "EACCES", "EPERM"].includes(error.code)) {
      throw Error("Sweet Suite cannot write to its installation folder. Move it to a writable Applications folder, then reopen it.");
    }
    throw error;
  });
  try {
    const archive = path.join(stage, "update.zip");
    const sha256 = await desktopChecksum(release);
    await downloadVerified({ ...release.asset, sha256 }, archive, (received, total, label) => {
      report(label ? `${label} · Sweet Suite` : total ?
        `Downloading Sweet Suite · ${Math.min(100, Math.floor(received / total * 100))}%` :
        `Downloading Sweet Suite · ${Math.floor(received / 1024 ** 2)} MB`);
    });
    report("Verifying Sweet Suite update…");
    const unpacked = path.join(stage, "unpacked");
    await exec("/usr/bin/ditto", ["-x", "-k", archive, unpacked], { timeout: 120000 });
    const entries = (await readdir(unpacked, { withFileTypes: true }))
      .filter((item) => item.isDirectory() && item.name.endsWith(".app"));
    if (entries.length !== 1) throw Error("Expected a single Sweet Suite app in the package.");
    const bundle = path.join(unpacked, entries[0].name);
    const info = await readMacBundle(bundle);
    if (info?.identifier !== bundleId || info.version !== version) throw Error("The update bundle has unexpected metadata.");
    await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { timeout: 60000 });
    await markInternetDownload(bundle, "mac");
    return { stage, bundle, target, inode: String(original.ino) };
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function startMacUpdate(update, statusFile) {
  const script = path.join(process.resourcesPath, "apply-update-mac.sh");
  const child = spawn("/bin/sh", [script, String(process.pid), update.stage, update.bundle,
    update.target, update.inode, statusFile], { detached: true, stdio: "ignore" });
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
}

module.exports = { prepareMacUpdate, startMacUpdate };
