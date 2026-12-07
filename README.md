# Mikey's Sweet Suite

A public GitHub Pages landing page for Michael Brandon Falk's other public GitHub Pages tools and download hubs.

## Included links

- Ultimate Avail Maker
- Name Everything Better
- Description Shortener
- Subtitle Converter
- Find That Text
- S3 Organizer Downloads
- Cuss Buster 2000
- TE Tool Downloads
- TE Tool - Iconik Lite Version
- Local File Renamer
- Rally Connect Input CSV Maker
- HISTI
- Iconik Locator
- ElevenLabs Lite Caption Maker
- GitHub Snapshot Backup Lite
- Little Brain
- Amazon Carousel Updater

## GitHub Pages

This repo is designed to publish from the `main` branch at the repository root.

## Desktop app

Download installers from [Sweet Suite Desktop releases](https://github.com/MichaelBrandonFalk/Mikeys-Sweet-Suite/releases).

The desktop library checks the GitHub release feeds configured in [its catalog](desktop/catalog.json). Track the version you installed to see newer releases in **Updates**. For projects with custom download workflows, the app opens the official project page.

Run from source with Node.js 24 using `cd desktop`, `npm ci`, and `npm start`. Run `npm test` for release comparison and download matching checks. The desktop workflow builds and tests installers for macOS, Windows x64, and Ubuntu 22.04 x64. A `desktop-v*` tag matching the package version publishes verified builds as a preview release.
