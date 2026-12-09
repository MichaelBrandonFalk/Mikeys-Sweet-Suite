# Sweet Suite Desktop

The Installed view detects apps from macOS Applications folders, the Windows installed-app registry, and Linux Mint's dpkg database. Portable apps outside those sources can still be tracked manually. The Updates view compares installed versions with available releases, including Sweet Suite itself.

App update checks use the shared Sweet Suite release manifests when available. Downloads match the computer's operating system and processor. S3 Organizer and PowerS3Browser use their own version and download records.

Launch at login and automatic update checks are enabled by default. Use **Settings** to turn either off. The app checks on launch and every six hours while open. **Check for updates** also works with automatic checks disabled.

- **Mac:** Download the arm64 ZIP for Apple Silicon. Unzip and move the app to Applications. This build is ad hoc signed and its signature is verified after extraction. This preview is not Apple-notarized.
- **Windows:** Run the x64 installer. This preview is unsigned.
- **Linux Mint:** Install the x64 DEB through Package Installer. The build is smoke-tested on Ubuntu 22.04, the base used by Mint 21.

Downloads open in your default browser. Individual apps use their own installation and update steps.
