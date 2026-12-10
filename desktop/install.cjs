const { createHash } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { rm, writeFile } = require("node:fs/promises");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const maxBytes = 24 * 1024 ** 3;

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

async function linuxDesktopFile(packageName) {
  if (!/^[a-z0-9][a-z0-9+.-]+$/.test(packageName ?? "")) return "";
  const { stdout } = await exec("/usr/bin/dpkg-query", ["-L", packageName], { timeout: 5000 });
  return stdout.split("\n").find((file) => /^\/usr\/share\/applications\/[\w.+-]+\.desktop$/.test(file)) ?? "";
}

module.exports = { downloadVerified, markInternetDownload, linuxDesktopFile };
