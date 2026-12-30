const OWNER = "MichaelBrandonFalk";

function releaseSources(catalog) {
  const pageSources = new Set(["s3-organizer", "rally-connect-input-csv-maker-lite-downloads"]);
  return catalog.filter((entry) => entry.repo || entry.manifestRequired || pageSources.has(entry.id));
}

function versionParts(tag) {
  const match = /^(?:desktop-)?v?(\d+(?:[._]\d+){1,3})$/i.exec(tag ?? "");
  return match?.[1].split(/[._]/).map(Number);
}

function newerVersion(latest, installed) {
  const next = versionParts(latest);
  const current = versionParts(installed);
  if (!next || !current) return false;
  for (let i = 0; i < Math.max(next.length, current.length); i++) {
    const difference = (next[i] ?? 0) - (current[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

function compatibleAsset(name, platform, arch) {
  const value = name.toLowerCase();
  const arm = /arm64|aarch64|apple[-_. ]silicon/.test(value);
  const intel = /intel|x64|x86_64|amd64/.test(value);
  if (platform === "mac") {
    if (!/mac|darwin|\.dmg$|arm64|aarch64/.test(value) || !/\.(dmg|zip)$/.test(value)) return 0;
    if (/windows|linux|\.win[.-]/.test(value)) return 0;
    if ((arm && arch !== "arm64") || (intel && arch !== "x64")) return 0;
    return value.endsWith(".dmg") ? 3 : 2;
  }
  if (arch !== "x64" || arm) return 0;
  if (platform === "windows") {
    if (!/windows|\bwin\b|\.exe$/.test(value) || !/\.(exe|zip|msi)$/.test(value)) return 0;
    return value.endsWith(".zip") ? 1 : 3;
  }
  if (platform === "linux") {
    if (value.endsWith(".deb")) return 3;
    if (value.endsWith(".appimage")) return 2;
    if (/linux/.test(value) && value.endsWith(".tar.gz")) return 1;
  }
  return 0;
}

function trustedDownload(repo, asset) {
  if (!asset?.name || /[/\\]/.test(asset.name)) return false;
  try {
    const url = new URL(asset.url);
    const parts = decodeURIComponent(url.pathname).split("/");
    return url.origin === "https://github.com" && !url.username && !url.password &&
      !url.search && !url.hash && parts.length === 7 &&
      parts[1].toLowerCase() === OWNER.toLowerCase() && parts[2].toLowerCase() === repo.toLowerCase() &&
      parts[3] === "releases" && parts[4] === "download" && parts[6] === asset.name;
  } catch {
    return false;
  }
}

function selectAsset(entry, release, platform, arch) {
  if (!entry.direct || !release) return null;
  return release.assets.filter((asset) => trustedDownload(entry.repo, asset))
    .map((asset) => ({ asset, score: compatibleAsset(asset.name, platform, arch) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)[0]?.asset ?? null;
}

const manifestFormats = {
  mac: ["dmg", "pkg", "zip", "tar.gz"],
  windows: ["exe", "msi", "zip"],
  linux: ["deb", "appimage", "tar.gz"],
};

function manifestDownloadUrl(entry, value, format) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    const name = decodeURIComponent(url.pathname.split("/").pop());
    if (!name.toLowerCase().endsWith("." + format) || /[/\\]/.test(name)) return null;
    const asset = { name, url: url.href };
    if (trustedDownload(entry.repo ?? new URL(entry.site).pathname.split("/")[1], asset)) return asset;
    const site = new URL("./", entry.site);
    if (url.origin === site.origin && url.pathname.startsWith(site.pathname + "downloads/")) return asset;
    if (entry.id === "description-shortener" &&
        url.origin === "https://description-shortener.great-americ-8514.chatgpt.site" &&
        url.pathname.startsWith("/download/")) return asset;
  } catch {
    return null;
  }
  return null;
}

function manifestReleases(entry, manifest, platform, arch) {
  if (manifest?.schemaVersion !== 1 || manifest.appId !== entry.id || !Array.isArray(manifest.downloads)) {
    return null;
  }
  const formats = manifestFormats[platform] ?? [];
  const os = platform === "mac" ? "macos" : platform;
  const editions = Object.create(null);
  let validRecords = 0;
  for (const record of manifest.downloads) {
    if (!record || typeof record.version !== "string" || !/^\d+\.\d+\.\d+$/.test(record.version) ||
        typeof record.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(record.sha256) ||
        !["arm64", "x64", "universal"].includes(record.arch)) continue;
    const variant = record.variant ?? "standard";
    if (variant !== "standard" && !(entry.id === "s3-organizer" && variant === "power")) continue;
    const recordPlatform = record.os === "macos" ? "mac" : record.os;
    if (!Object.hasOwn(manifestFormats, recordPlatform) || !manifestFormats[recordPlatform].includes(record.format)) continue;
    const asset = manifestDownloadUrl(entry, record.url, record.format);
    if (!asset) continue;
    validRecords++;
    if (record.os !== os || (record.arch !== arch && record.arch !== "universal")) continue;
    const rank = formats.indexOf(record.format) * 2 + Number(record.arch !== arch);
    const best = editions[variant];
    if (!best || newerVersion(record.version, best.version) ||
        (!newerVersion(best.version, record.version) && rank < best.rank)) {
      editions[variant] = { version: record.version, asset: { ...asset, sha256: record.sha256.toLowerCase(), format: record.format }, rank };
    }
  }
  return validRecords ? { manifest: true, platform, arch, editions } : null;
}

async function projectRelease(entry, platform, arch, fetchRelease = fetch) {
  const manifestUrl = new URL("sweet-suite-release.json", entry.manifestSite ?? entry.site);
  try {
    const response = await fetchRelease(manifestUrl, { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (response.ok) {
      const release = manifestReleases(entry, await response.json(), platform, arch);
      if (release) return release;
    }
  } catch {
    // Older projects and unavailable manifests still use the original release feed.
  }
  if (entry.manifestRequired) throw Error("Release manifest unavailable");
  return entry.repo ? latestRelease(entry.repo, fetchRelease) : pageRelease(entry, platform, arch, fetchRelease);
}

function releaseForApp(entry, release, platform, arch, variant = "") {
  if (entry.manifestRequired && !release?.manifest) return { version: "", asset: null };
  if (release?.manifest) {
    const target = release.platform === platform && release.arch === arch
      ? release.editions?.[variant || "standard"] : null;
    // Revalidate the URL when reading cached release metadata.
    const format = (manifestFormats[platform] ?? []).find((ext) => target?.asset?.name?.toLowerCase().endsWith("." + ext));
    const asset = format ? manifestDownloadUrl(entry, target.asset.url, format) : null;
    return { version: asset ? target.version : "", asset: asset && {
      ...asset, format, sha256: /^[a-f0-9]{64}$/.test(target.asset.sha256) ? target.asset.sha256 : "",
    } };
  }
  return {
    version: (variant ? release?.variants?.[variant] : release?.version) ?? "",
    asset: selectAsset(entry, release, platform, arch),
  };
}

async function releaseRequest(repo, endpoint, fetchRelease) {
  const response = await fetchRelease(`https://api.github.com/repos/${OWNER}/${repo}/releases${endpoint}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Mikeys-Sweet-Suite" },
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`GitHub returned HTTP ${response.status}`);
  return response.json();
}

function publicRelease(release) {
  if (!release || !versionParts(release.tag_name)) return null;
  return {
    version: release.tag_name,
    assets: release.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url, digest: asset.digest })),
  };
}

async function latestRelease(repo, fetchRelease = fetch) {
  return publicRelease(await releaseRequest(repo, "/latest", fetchRelease));
}

async function pageRelease(entry, platform, arch, fetchPage = fetch) {
  const response = await fetchPage(entry.site, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error(`Project page returned HTTP ${response.status}`);
  const html = await response.text();
  const versions = {};
  for (const [, href] of html.matchAll(/\bhref=["']([^"']+\.(?:zip|deb|tar\.gz))["']/gi)) {
    const filename = decodeURIComponent(new URL(href, entry.site).pathname.split("/").pop());
    if (!compatibleAsset(filename, platform, arch)) continue;
    const pattern = entry.id === "rally-connect-input-csv-maker-lite-downloads"
      ? /^(Rally_Connect_Lite)_v(\d+(?:[._]\d+)+)/i
      : /^(s3Organizer|PowerS3Browser)[_ -]v(\d+(?:[._]\d+)+)/i;
    const match = pattern.exec(filename);
    if (!match) continue;
    const key = /^PowerS3Browser$/i.test(match[1]) ? "power" : "standard";
    const version = match[2].replaceAll("_", ".");
    if (!versions[key] || newerVersion(version, versions[key])) versions[key] = version;
  }
  return Object.keys(versions).length ? { version: versions.standard || "", variants: versions, assets: [] } : null;
}

async function latestDesktopRelease(platform, arch, fetchRelease = fetch) {
  // Desktop previews are prereleases, which GitHub omits from /releases/latest.
  const repo = "Mikeys-Sweet-Suite";
  const releases = await releaseRequest(repo, "?per_page=30", fetchRelease);
  const suffix = { mac: `${arch}.zip`, windows: "x64.exe", linux: "amd64.deb" }[platform];
  if (!suffix || (platform !== "mac" && arch !== "x64")) return null;
  let latest = null;
  for (const release of releases ?? []) {
    if (release.draft || !/^desktop-v/i.test(release.tag_name)) continue;
    const candidate = publicRelease(release);
    if (!candidate) continue;
    const name = `Mikeys-Sweet-Suite-${candidate.version.slice("desktop-v".length)}-${suffix}`;
    const asset = candidate.assets.find((asset) => asset.name === name && trustedDownload(repo, asset));
    if (asset && (!latest || newerVersion(candidate.version, latest.version))) {
      const checksums = candidate.assets.find((item) => item.name === "SHA256SUMS.txt" && trustedDownload(repo, item));
      latest = { version: candidate.version, asset, checksums };
    }
  }
  return latest;
}

async function desktopChecksum(release, fetchChecksum = fetch) {
  const repo = "Mikeys-Sweet-Suite";
  if (!trustedDownload(repo, release.asset)) throw Error("Unrecognized Sweet Suite download.");
  const digest = /^sha256:([a-f0-9]{64})$/i.exec(release.asset.digest ?? "");
  if (digest) return digest[1].toLowerCase();
  if (release.checksums?.name !== "SHA256SUMS.txt" || !trustedDownload(repo, release.checksums) ||
      new URL(release.asset.url).pathname.split("/")[5] !== new URL(release.checksums.url).pathname.split("/")[5]) {
    throw Error("No checksum is available. Check for updates and try again.");
  }
  const response = await fetchChecksum(release.checksums.url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error("Could not download the update checksum.");
  for (const line of (await response.text()).split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line);
    if (match?.[2] === release.asset.name) return match[1].toLowerCase();
  }
  throw Error("No checksum matches the update package.");
}

module.exports = { releaseSources, latestRelease, latestDesktopRelease, desktopChecksum, pageRelease, projectRelease, releaseForApp, newerVersion, selectAsset, versionParts };
