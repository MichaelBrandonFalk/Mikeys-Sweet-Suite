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

async function latestRelease(repo, fetchRelease = fetch) {
  const response = await fetchRelease(`https://api.github.com/repos/${OWNER}/${repo}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Mikeys-Sweet-Suite" },
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`GitHub returned HTTP ${response.status}`);
  const release = await response.json();
  if (!versionParts(release.tag_name)) return null;
  return {
    version: release.tag_name,
    assets: release.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url })),
  };
}

module.exports = { latestRelease, newerVersion, selectAsset, versionParts };
