# Mikey's Sweet Suite

A public GitHub Pages landing page for Michael Brandon Falk's other public GitHub Pages tools and download hubs.

## GitHub Pages

GitHub Pages serves the root of `main`. Edit `desktop/catalog.json` to update the shared directory and desktop catalog. Run `node scripts/render-catalog.cjs` and commit the generated `index.html` along with the catalog changes. The generated cards and Recently added links work without JavaScript.

## Desktop app

Download installers from [Sweet Suite Desktop releases](https://github.com/MichaelBrandonFalk/Mikeys-Sweet-Suite/releases).

The desktop library detects installed app versions and checks configured release sources, including Sweet Suite itself. **Track version** is available for portable apps and packages without readable version metadata. **Settings** controls launch at login and automatic checks independently.

Run from source with Node.js 24 using `cd desktop`, `npm ci`, and `npm start`. Run `npm test` for release comparison and download matching checks. The desktop workflow builds and tests installers for macOS, Windows x64, and Ubuntu 22.04 x64. A `desktop-v*` tag matching the package version publishes verified builds as a preview release.
