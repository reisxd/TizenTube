# ▶️ TizenTube

**TizenTube** is an unofficial Vega OS wrapper for [TizenTube](https://github.com/reisxd/TizenTube), enhancing your favourite streaming websites viewing experience by removing ads and adding support for SponsorBlock.

## 📋 Credit

Created by [@reisxd/TizenTube](https://github.com/reisxd/TizenTube).

## 🔧 How it works

The app uses a WebView that loads `youtube.com/tv`. At launch, it downloads [TizenTube 1.15.2](https://cdn.jsdelivr.net/npm/@foxreis/tizentube@1.15.2/dist/userScript.js) from jsDelivr and injects it into the page using a Trusted Types policy.

## 📋 Requirements

- A Vega-compatible device (e.g., Fire TV Stick 4K Select, Toshiba Fire TV)
- Nuvio TV Installer app installed on a external device from [here](https://github.com/NuvioMedia/NuvioTVSmart/releases/tag/1.8.2) or using Vega OS SDK tools.

## 📥 Installation

1. Download the `armv7` `.vpkg` file from the latest [GitHub Release](https://github.com/marcosbombi/TizenTubeVega/releases).
2. Open the Nuvio TV Installer app on your external device.
3. Select "Vega OS" and "Install from file" and choose the downloaded `.vpkg` file.
4. Wait for the installation to complete.

## 🏗️ Building

Build the `.vpkg` using GitHub Actions:

1. Fork this repository.
2. Go to **Settings** > **Actions** > **General permissions**.
3. Enable "Allow all actions and reusable workflows".
4. Create a new tag (e.g., `v1.0.0`) to trigger the build workflow.
5. Download the artifact from the workflow run to get the `.vpkg` file.

## ⚠️ Known Issues

On Vega 2.1, sideloaded apps may not show on the Home screen. If you can't find the app after installation, open it from **Manage Installed Applications** in the Nuvio TV Installer.

## 📄 License

GPL-3.0

---

## 🤖 AI Disclaimer

This Vega port was built with substantial help from AI tools (Claude, and Cline with NVIDIA NIM models). It has had limited testing on one Fire TV Stick and is provided as-is. Use at your own risk. I just wanted TizenTube on my s**t Vega OS device.

This project is not affiliated with, endorsed by, or connected to YouTube, Google, Amazon, or the TizenTube author.
