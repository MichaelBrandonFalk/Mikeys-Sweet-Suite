module.exports = {
  appId: "com.michaelbrandonfalk.sweetsuite",
  productName: "Mikey's Sweet Suite",
  artifactName: "Mikeys-Sweet-Suite-${version}-${arch}.${ext}",
  files: ["*.cjs", "*.json", "ui/**"],
  extraResources: [{ from: "../assets", to: "suite-assets" }],
  mac: { target: "zip", identity: null, category: "public.app-category.utilities" },
  win: { target: "nsis", executableName: "mikeys-sweet-suite" },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
  linux: { target: "deb", executableName: "mikeys-sweet-suite", category: "Utility" },
};
