const platforms = { mac: "macOS", windows: "Windows", linux: "Linux", web: "Web" };

function platformLabel(entry, platform) {
  return (platform === "mac" && entry.macPlatformLabel) || platforms[platform];
}

module.exports = { platforms, platformLabel };
