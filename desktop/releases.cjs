const OWNER = "MichaelBrandonFalk";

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
    assets: release.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url })),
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
  for (const [, href] of html.matchAll(/\bhref=["']([^"']+\.zip)["']/gi)) {
    const filename = decodeURIComponent(new URL(href, entry.site).pathname.split("/").pop());
    if (!compatibleAsset(filename, platform, arch)) continue;
    const match = /^(s3Organizer|PowerS3Browser|Rally Connect Input CSV Maker)[_ -]v(\d+(?:[._]\d+)+)/i.exec(filename);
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
      latest = { version: candidate.version, asset };
    }
  }
  return latest;
}

module.exports = { latestRelease, latestDesktopRelease, pageRelease, newerVersion, selectAsset, versionParts };
