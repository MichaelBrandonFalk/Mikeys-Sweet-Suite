const { execFile } = require("node:child_process");
const { readdir } = require("node:fs/promises");
const { homedir } = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { newerVersion, versionParts } = require("./releases.cjs");

const exec = promisify(execFile);
const aliases = {
  "subtitle-converter": ["Caption Converter", "org.brandonfalk.SubtitleConverter"],
  "description-shortener": ["description-shortener-desktop"],
  "s3-organizer": ["s3Organizer", "PowerS3Browser"],
  "cussbuster2000": ["org.brandonfalk.SrtProfanityChecker"],
  "te-tool": ["TE Tool", "TE Tool Version A11", "TE Tool Version", "org.brandon.falk.TEToolVersion3"],
  "te-tool-iconik-lite-version": ["TE Tool Iconik Lite Version", "com.michaelbrandonfalk.tetooliconiklite"],
  "rally-connect-input-csv-maker-lite-downloads": ["rally-connect-input-csv-maker-lite", "com.michaelbrandonfalk.rally-connect-input-csv-maker-lite.v1-1"],
  "11labs_litecaptionmaker": ["ElevenLabs Helper", "com.elevenlabshelper.app", "elevenlabs-lite-caption-maker"],
  "github-snapshot-backup-lite": ["GithubSnapshot", "GithubSnapshot Lite"],
};

function normalize(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function splitName(name) {
  const stem = name.replace(/\.app$/i, "").replace(/[-_. ]+(?:arm64|aarch64|intel|x64|x86_64|amd64|universal)$/i, "");
  const version = /(?:[\s._-]+v?|v)(\d+(?:[._]\d+){1,3})$/i.exec(stem);
  return version ? [stem.slice(0, version.index), version[1].replaceAll("_", ".")] : [stem, ""];
}

function matchInventory(records, catalog, platform) {
  const names = new Map(catalog.filter((entry) => entry.platforms.includes(platform))
    .flatMap((entry) => [entry.name, entry.id, entry.repo, ...(aliases[entry.id] ?? [])]
      .filter(Boolean).map((name) => [normalize(name), entry.id])));
  const detected = {};
  const bundleIds = new Map(platform === "mac" ? catalog.filter((entry) => entry.macBundleId)
    .map((entry) => [entry.macBundleId, entry.id]) : []);
  const strictIds = new Set(bundleIds.values());
  for (const record of records) {
    const labels = [record.name, record.displayName, record.identifier].filter(Boolean);
    const exactId = labels.map((label) => names.get(normalize(label.replace(/\.app$/i, "")))).find(Boolean);
    const versioned = labels.map(splitName).find(([name, version]) => version &&
      names.has(normalize(name)) && (!exactId || names.get(normalize(name)) === exactId));
    const bundleMatch = bundleIds.get(record.identifier);
    const id = bundleMatch || exactId || (versioned && names.get(normalize(versioned[0])));
    if (strictIds.has(id) && !bundleMatch) continue;
    if (!id) continue;
    const rawVersion = String(record.version ?? "").trim().replace(/^\d+:/, "").replace(/-[0-9][\w.+~]*$/, "");
    const metadataVersion = versionParts(rawVersion)?.some(Boolean) ? rawVersion : "";
    const version = metadataVersion || versioned?.[1] || "";
    const variant = id === "s3-organizer" && labels.some((label) => /^powers3browser/i.test(label)) ? "power" : "";
    if (!detected[id] || (!detected[id].version && version) || newerVersion(version, detected[id].version)) {
      detected[id] = { version, variant, launchPath: record.launchPath, packageName: record.packageName };
    }
  }
  return detected;
}

async function readMacBundle(bundle) {
  const plist = path.join(bundle, "Contents", "Info.plist");
  try {
    const { stdout } = await exec("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", plist], { timeout: 4000 });
    const info = JSON.parse(stdout);
    const version = [info.CFBundleShortVersionString, info.CFBundleVersion]
      .find((value) => versionParts(value)?.some(Boolean));
    return { name: path.basename(bundle), displayName: info.CFBundleDisplayName || info.CFBundleName,
      identifier: info.CFBundleIdentifier, version, launchPath: bundle };
  } catch {
    return null;
  }
}

async function macFolders(folder, nested = true) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return (await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.name.endsWith(".app")) return readMacBundle(file);
    return nested ? macFolders(file, false) : [];
  }))).flat().filter(Boolean);
}

async function windowsInventory() {
  // Use the registered installer data without invoking MSI repair (Win32_Product).
  const command = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$roots = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
ConvertTo-Json -Compress -InputObject @(Get-ItemProperty $roots -ErrorAction SilentlyContinue |
  Where-Object DisplayName | Select-Object DisplayName,DisplayVersion,DisplayIcon)`;
  const { stdout } = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command],
    { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  return JSON.parse(stdout).map(({ DisplayName, DisplayVersion, DisplayIcon }) => {
    const target = typeof DisplayIcon === "string" ? DisplayIcon.trim().replace(/,-?\d+$/, "").replace(/^"|"$/g, "") : "";
    const launchPath = /^[a-z]:\\.+\.exe$/i.test(target) && !/unins|setup|update\.exe$/i.test(path.basename(target)) ? target : "";
    return { name: DisplayName, version: DisplayVersion, launchPath };
  });
}

async function linuxInventory() {
  const { stdout } = await exec("/usr/bin/dpkg-query", ["-W", "-f=${db:Status-Status}\t${Package}\t${Version}\n"],
    { timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim().split("\n").map((line) => line.split("\t"))
    .filter(([status]) => status === "installed").map(([, name, version]) => ({ name, version, packageName: name }));
}

async function discover(catalog, platform) {
  const records = platform === "mac"
    ? (await Promise.all([macFolders("/Applications"), macFolders(path.join(homedir(), "Applications"))])).flat()
    : platform === "windows" ? await windowsInventory() : await linuxInventory();
  return matchInventory(records, catalog, platform);
}

module.exports = { discover, matchInventory, readMacBundle };
