# Sweet Suite Desktop

Version 1.4.13 adds Gracenote Episode Lookup to the desktop library and its automatic update scan. On Apple Silicon macOS, its verified manifest enables Install and Update for version 2.0.3. The card retains its Alpha Testing label and macOS 13+/Chrome requirements. Existing Gracenote bundle IDs, settings and macOS approval behavior are preserved.

On macOS, **Update & Restart** verifies the new Sweet Suite package, closes the app, replaces it in place, and asks macOS to reopen it. The first upgrade to a version with this feature still uses the existing install flow. macOS may ask for first-launch approval. Windows and Linux continue to use their platform installers.

The Installed view detects apps from macOS Applications folders, the Windows installed-app registry, and Linux Mint's dpkg database. Portable apps outside those sources can still be tracked manually. The Updates view compares installed versions with available releases, including Sweet Suite itself.

App update checks use the shared Sweet Suite release manifests when available. Downloads match the computer's operating system and processor. S3 Organizer and PowerS3Browser use their own version and download records.

Launch at login and automatic update checks are enabled by default. Login launches Sweet Suite in the menu bar or system tray. The tray shows the update count and offers **Open Sweet Suite**, **Check for updates**, and **Quit Sweet Suite**. Closing the window returns it to the tray. **Settings** controls login and automatic checks separately. Automatic checks run at launch and every six hours, including in the background.

- **Mac:** Download the arm64 ZIP for Apple Silicon. Unzip and move the app to Applications. This build is ad hoc signed and its signature is verified after extraction. This preview is not Apple-notarized.
- **Windows:** Run the x64 installer. This preview is unsigned.
- **Linux Mint:** Install the x64 DEB through Package Installer. The build is smoke-tested on Ubuntu 22.04, the base used by Mint 21.

**Install** and **Update** download manifest-backed packages inside Sweet Suite and verify their published SHA-256 checksums before opening them. Complete installation in the OS installer, disk image, or archive utility. Portable packages are shown in Downloads. **Open** launches detected apps that have a system launcher. Internet download security metadata is applied on Mac and Windows, and each app remains subject to the operating system's approval.

**Update All** queues verified updates and shows download progress and the result on each app. Downloaded filenames include the release version. On Mac, Sweet Suite installs matching apps from verified DMG, ZIP, and tar.gz downloads into /Applications. It checks the app's identity and version and verifies signatures when present. Installed bundles retain download quarantine, and macOS checks them on first launch. Installer packages use the macOS installer.

On Linux Mint, Sweet Suite installs verified DEB packages with APT after you approve the system administrator prompt. It waits for each installation and reads the installed version before moving to the next update. On systems without APT or PolicyKit, Sweet Suite opens the package with the desktop's installer.

Sweet Suite shows macOS approval instructions before installing or updating. Use **How to open an app** in the library to see them again. If Sweet Suite closes during an update and stays closed, open it from Finder's Applications folder. If macOS can't verify the developer and you trust the source, follow [Apple's instructions for Open Anyway](https://support.apple.com/en-us/102445).
