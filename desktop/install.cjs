const { createHash } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { access, lstat, mkdir, mkdtemp, readdir, rename, rm, rmdir, writeFile } = require("node:fs/promises");
const { homedir, tmpdir } = require("node:os");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { matchInventory, readMacBundle } = require("./discovery.cjs");
const { newerVersion } = require("./releases.cjs");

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

async function macAppBundles(directory) {
  const folders = (await readdir(directory, { withFileTypes: true }))
    .filter((item) => item.isDirectory() && !item.name.startsWith(".") && item.name !== "__MACOSX");
  const bundles = [];
  for (const folder of folders) {
    const child = path.join(directory, folder.name);
    if (folder.name.endsWith(".app")) bundles.push(child);
    else bundles.push(...await macAppBundles(child));
  }
  return bundles;
}

async function unpackMacApp(file, directory) {
  if (file.toLowerCase().endsWith(".tar.gz")) {
    await mkdir(directory, { mode: 0o700 });
    await exec("/usr/bin/tar", ["-xf", file, "-C", directory], { timeout: 120000 });
    return macAppBundles(directory);
  }
  if (!file.toLowerCase().endsWith(".dmg")) {
    await exec("/usr/bin/ditto", ["-x", "-k", file, directory], { timeout: 120000 });
    return macAppBundles(directory);
  }
  const mount = await mkdtemp(path.join(tmpdir(), "sweet-suite-dmg-"));
  const original = await lstat(mount);
  try {
    await exec("/usr/bin/hdiutil", ["attach", file, "-readonly", "-nobrowse", "-noautoopen",
      "-mountpoint", mount], { timeout: 120000 });
    if ((await lstat(mount)).dev === original.dev) return [];
    const bundles = [];
    for (const source of await macAppBundles(mount)) {
      const bundle = path.join(directory, path.relative(mount, source));
      await exec("/usr/bin/ditto", [source, bundle], { timeout: 120000 });
      bundles.push(bundle);
    }
    return bundles;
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
    const candidates = await unpackMacApp(file, unpacked);
    const matches = [];
    for (const bundle of candidates) {
      const identity = await identify(bundle);
      if (identity) matches.push({ bundle, identity });
    }
    if (matches.length !== 1) throw Error("Expected one app matching the published name and version.");
    const [{ bundle, identity }] = matches;
    try {
      await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], {
        timeout: 60000, env: { ...process.env, LC_ALL: "C" },
      });
    } catch (error) {
      // The archive checksum is verified before this call. macOS still decides whether the app can run.
      if (error.code !== 1 || error.stderr?.trim() !== bundle + ": code object is not signed at all") {
        throw Error("The app's code signature could not be verified.", { cause: error });
      }
    }
    await markInternetDownload(bundle, "mac");
    const target = await confirmTarget(identity, path.join(applications, path.basename(bundle)));
    const relative = target && path.relative(applications, target);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !target.endsWith(".app")) {
      throw Error("The installation path is outside Applications.");
    }
    let parent = path.dirname(target);
    while (parent !== applications) {
      if (!(await lstat(parent)).isDirectory()) throw Error("The installation folder could not be verified.");
      parent = path.dirname(parent);
    }
    const existing = await lstat(target).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    const backup = path.join(stage, "previous.app");
    if (existing) {
      if (!existing.isDirectory() || !await confirmTarget(identity, target, true)) {
        throw Error("The existing app could not be verified for replacement.");
      }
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

async function installMacRelease(file, entry, version, installed, applications = "/Applications") {
  const userApplications = path.join(homedir(), "Applications");
  if (applications === "/Applications" && installed?.launchPath?.startsWith(userApplications + path.sep)) {
    applications = userApplications;
  }
  return installMacArchive(file, async (bundle) => {
    const info = await readMacBundle(bundle);
    const match = info && matchInventory([info], [entry], "mac")[entry.id];
    if (!info?.identifier || !match?.version || match.variant !== (installed?.variant || "") ||
        newerVersion(version, match.version) || newerVersion(match.version, version)) return null;
    return info.identifier;
  }, async (identifier, target, replacing) => {
    const current = installed?.launchPath;
    if (!replacing) return current?.startsWith(applications + path.sep) ? current : target;
    if (current !== target) return null;
    const info = await readMacBundle(target);
    const match = info && matchInventory([info], [entry], "mac")[entry.id];
    const legacyIconikId = entry.id === "iconik-locator" && identifier === "com.michaelbrandonfalk.iconik-locator" &&
      /^Iconik Locator \d+(?:\.\d+)+_(?:arm64|x64)$/.test(info?.identifier ?? "");
    return match?.version === installed.version && (info?.identifier === identifier || legacyIconikId) ? target : null;
  }, applications);
}

async function linuxDesktopFile(packageName) {
  if (!/^[a-z0-9][a-z0-9+.-]+$/.test(packageName ?? "")) return "";
  const { stdout } = await exec("/usr/bin/dpkg-query", ["-L", packageName], { timeout: 5000 });
  return findLinuxDesktopFile(stdout);
}

async function installLinuxDeb(file) {
  const apt = "/usr/bin/apt-get";
  const authorize = "/usr/bin/pkexec";
  try {
    await Promise.all([access(apt), access(authorize)]);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }

  try {
    await exec(authorize, ["--disable-internal-agent", apt, "--assume-yes", "--no-remove", "install", file]);
  } catch (error) {
    if (error.code === 126) throw Error("Administrator approval was canceled. The package is in Downloads.");
    if (error.code === 127) throw Error("Administrator approval is unavailable. The package is in Downloads.");
    const reason = error.stderr?.split("\n").find((line) => line.startsWith("E: "))?.slice(3).trim();
    throw Error(reason || "APT could not install the package. The package is in Downloads.");
  }
  return true;
}

function findLinuxDesktopFile(packageFiles) {
  return packageFiles.split("\n").find((file) => /^\/usr\/share\/applications\/[\w.+ -]+\.desktop$/.test(file)) ?? "";
}

module.exports = { downloadVerified, markInternetDownload, linuxDesktopFile, findLinuxDesktopFile, versionedFilename,
  installLinuxDeb, installMacRelease };
