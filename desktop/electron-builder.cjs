module.exports = {
  appId: "com.michaelbrandonfalk.sweetsuite",
  productName: "Mikey's Sweet Suite",
  artifactName: "Mikeys-Sweet-Suite-${version}-${arch}.${ext}",
  files: ["*.cjs", "*.json", "ui/**"],
  extraResources: [{ from: "../assets", to: "suite-assets" }],
  icon: "../assets/icons/sweet-suite.png",
  mac: {
    target: "zip", identity: "-", category: "public.app-category.utilities", notarize: false,
    extraResources: [{ from: "apply-update-mac.sh", to: "apply-update-mac.sh" }],
  },
  win: { target: "nsis", executableName: "mikeys-sweet-suite" },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
  linux: { target: "deb", executableName: "mikeys-sweet-suite", category: "Utility" },
};
