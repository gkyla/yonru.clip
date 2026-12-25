<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="logo-kit/master/yonru-lockup-horizontal-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="logo-kit/master/yonru-lockup-horizontal-light.svg">
  <img alt="Yonru Clip" src="logo-kit/master/yonru-lockup-horizontal-light.svg" width="280">
</picture>

**English** | [Bahasa Indonesia](README.id.md)

Turn long podcasts, interviews, and streams into ready-to-post short-form clips for TikTok, Reels, and Shorts, in full vertical (9:16) or fitted horizontal layout. 100% free, runs locally on your computer, with zero watermarks and no monthly subscriptions.

[![Release](https://img.shields.io/github/v/release/gkyla/yonru.clip?style=flat-square&color=ffd700&label=Release)](https://github.com/gkyla/yonru.clip/releases)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-222222?style=flat-square)
![Free & Local](https://img.shields.io/badge/100%25%20Local%20%26%20Free-No%20Watermark-2ea44f?style=flat-square)

<br />

[Overview](#overview) • [Features](#features) • [Quick Start](#quick-start) • [Troubleshooting](#troubleshooting--tips) • [Support](#support--community)

</div>

---

## Overview

<p align="center">
  <video controls autoplay loop muted playsinline width="100%" src="https://github.com/user-attachments/assets/bd472290-81de-43c0-a85e-e6e3ffb9c7e7">
    <source src="https://github.com/user-attachments/assets/bd472290-81de-43c0-a85e-e6e3ffb9c7e7" type="video/mp4">
  </video>
</p>

*Paste a YouTube link, and let Yonru Clip transcribe speech, spot the best hooks, and prepare ready-to-edit short-form clips in vertical or fitted horizontal layout.*

**Why creators use Yonru Clip:**

- **100% Free & Local:** Runs on your own PC or Mac with no monthly subscription and no watermark. Speech-to-text stays on your computer, and hook discovery works with your own free Gemini API key.
- **Fast & Light on Storage:** Analyzing a long video downloads zero video files upfront. Stream ad-free previews up to 1080p and only download the exact clip seconds you pick.
- **Built-in Short-Form Studio:** Vertical (9:16) auto face tracking, 2-speaker split screen, horizontal **Landscape (Fit)** mode, animated captions, cover slides, text/image/audio overlays, auto bleeping, and TikTok/Reels/Shorts safe zones all in one place.
- **Simple to Run & Update:** Double-click the launcher for your computer to start, and update in 1 click directly from inside the app.

---

## Features

Everything follows one simple workflow from raw link to posted clip:

### 1. Find Viral Moments Automatically

- **AI Hook Discovery:** Yonru Clip scans the transcript and highlights the strongest **Hooks** with a 0-100 virality score and a plain-language reason why each moment holds attention.
- **Built-in Prompt Presets & Folders:** Pick from 5 ready-to-use **Prompt Presets** (`Virality`, `Funny & Relatable`, `Educational & Debunk`, `Story & Deep Talk`, `Hot Takes`) or write your own custom prompts with short descriptions inside **Prompt Folders** on the **Prompts** page.
- **Flexible Free Gemini Setup:** Works with Google AI Studio's free Gemini tier. Add multiple API keys for automatic backup if one hits a rate limit, pick your preferred model, and adjust the **Thinking Level** in **Settings → AI Model**.

<!-- TODO: Add updated v0.7 Prompt Templates demo video here -->

### 2. Preview & Trim Before Downloading

<p align="center">
  <video controls autoplay loop muted playsinline width="100%" src="https://github.com/user-attachments/assets/ca72a735-640b-4498-9840-e06de7341c44">
    <source src="https://github.com/user-attachments/assets/ca72a735-640b-4498-9840-e06de7341c44" type="video/mp4">
  </video>
</p>

- **Ad-Free Streamed Previews:** Watch candidate clips in up to 1080p quality before downloading anything. Only the clip you choose to edit gets saved to your computer.
- **Precise Timing Slider:** Use the dual-scale slider to jump across the full video and fine-tune start and end timestamps to the second before opening the **Studio Editor**.
- **Cached Video Library:** Revisit previously analyzed videos anytime, reload saved hooks instantly, or re-analyze with a different prompt preset.

### 3. Edit Like a Short-Form Studio

<p align="center">
  <video controls autoplay loop muted playsinline width="100%" src="https://github.com/user-attachments/assets/cefe4339-bd5c-4ebb-9017-534347b2d70e">
    <source src="https://github.com/user-attachments/assets/cefe4339-bd5c-4ebb-9017-534347b2d70e" type="video/mp4">
  </video>
</p>

<!-- TODO: Add updated v0.7 Split Framing & Multi-Track Studio demo video here -->

- **Vertical (9:16) & Horizontal (Landscape Fit) Framing:** Keep active speakers centered automatically with **Face Track** (or set a fixed **Manual Pan**), stack two speakers top and bottom (**Stacked Multi-Speaker Reframe**) with drag-and-zoom control in **Split Framing Mode**, or switch to **Landscape (Fit)** to show the full horizontal video inside the short-form frame with a solid black or blurred video background.
- **Animated Subtitles:** Choose from live-previewed **Subtitle Style Presets** with bundled creator fonts (TheBoldFont, Bebas Neue, Montserrat, Impact, Inter). Pick 1-, 3-, or 4-word pacing, highlight effects, colors, outlines, backdrops, and fine-tune timing with a millisecond sync slider.
- **Cover Slides:** Turn any video frame into a custom intro title card with your own headline, dimming, and blur so your clip stands out in feeds.
- **Multi-Track Timeline & Libraries:** Trim and split your main clip, then layer extra text, images (PNG, JPG, or WebP with crop and rotation), sound effects, and background music from your reusable **Image Library** and **Audio Library** with per-item volume and mute controls.
- **Word-Level Audio Censorship:** Automatically flag sensitive words or click any word in the transcript to mask captions and mute or bleep the audio cleanly, with no awkward video cuts.
- **Platform Safe Zones:** Toggle TikTok, Instagram Reels, or YouTube Shorts UI overlays directly on the preview canvas so buttons, captions, and profile icons never cover your text.

### 4. Export Fast & Stay Updated

- **Private Local Transcription:** Choose a Whisper model tier in **Settings** tailored to your computer's speed and memory (Apple Silicon, NVIDIA GPU, or CPU) with realistic time estimates.
- **Hardware-Accelerated Export:** Export crisp 1080×1920 MP4 files using your computer's graphics acceleration when available, and jump straight to the finished file in Finder or File Explorer with one click.
- **1-Click In-App Updates:** Check the **Changelog** tab in the sidebar whenever a new version drops and update directly inside Yonru Clip, keeping your settings, prompts, and clips safe.

---

## Quick Start

Get Yonru Clip running on your computer in 3 simple steps.

### Step 1: Install 3 One-Time Requirements

Yonru Clip only needs **Python (3.10-3.12)**, **Node.js (18+)**, and **FFmpeg** installed once on your computer. Open the instructions for your system below:

<details>
<summary><strong>Windows</strong></summary>

**Option 1: Quick commands (PowerShell / Terminal)**

Run these three commands one by one:

```powershell
winget install Python.Python.3.12
winget install OpenJS.NodeJS
winget install Gyan.FFmpeg
```

Restart your terminal after installing so Windows picks up the new tools.

**Option 2: Manual installers**

1. Download [Python 3.12](https://www.python.org/downloads/) (**important:** check **"Add Python to PATH"** during setup).
2. Download [Node.js (LTS)](https://nodejs.org/).
3. Download [FFmpeg](https://ffmpeg.org/download.html) (or run `winget install Gyan.FFmpeg` in Terminal).

</details>

<details>
<summary><strong>macOS</strong></summary>

**Option 1: Using Homebrew (recommended)**

```bash
brew install python@3.12 node ffmpeg
```

**Option 2: Manual installers**

1. Download [Python 3.12](https://www.python.org/downloads/).
2. Download [Node.js (LTS)](https://nodejs.org/).
3. Install [FFmpeg](https://ffmpeg.org/download.html) (Homebrew `brew install ffmpeg` is easiest).

</details>

<details>
<summary><strong>Linux (Ubuntu / Debian)</strong></summary>

```bash
sudo apt update && sudo apt install -y python3 python3-venv ffmpeg curl
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

*(Using another distro? Install Python 3.10-3.12, Node.js 18+, and FFmpeg with your package manager.)*

</details>

<details>
<summary><strong>Optional: Faster installs (uv & Bun) or already have Python 3.13+?</strong></summary>

`uv` and `Bun` are **100% optional** speed helpers. If you don't install them, Yonru Clip automatically uses standard Python (`pip`) and Node.js (`npm`) with no extra setup.

If your computer already has **Python 3.13+**, install `uv` once so Yonru Clip can automatically fetch a compatible Python 3.12 environment:

- **Windows:** `winget install astral-sh.uv`
- **macOS / Linux:** `curl -LsSf https://astral.sh/uv/install.sh | sh` *(macOS also supports `brew install uv`)*

Optional **Bun** (faster frontend installs):

- **All platforms (with Node.js):** `npm install -g bun`

</details>

### Step 2: Download & Run

Pick whichever option feels easier:

#### Option A: Download ZIP (Easiest, no Git needed)

1. Download `Source code (zip)` from the [Latest Release](https://github.com/gkyla/yonru.clip/releases/latest).
2. Extract the ZIP folder anywhere on your computer.
3. Open the folder and double-click the launcher for your system:
   - **Windows:** `yonru-clip_windows.bat`
   - **macOS:** `yonru-clip_macos.command` *(first time only: Right-click → **Open** to allow macOS Gatekeeper)*
   - **Linux:** `yonru-clip_linux.sh` *(or Right-click → **Run as a Program**)*

*In-app updates from the **Changelog** tab still work completely without Git.*

#### Option B: Copy & Paste in Terminal (If you have Git)

Paste these 3 lines into your terminal (on macOS or Linux, use `python3 run.py` on the last line):

```bash
git clone https://github.com/gkyla/yonru.clip.git
cd yonru.clip
python run.py
```

> [!NOTE]
> **First launch takes ~2-5 minutes** while Yonru Clip automatically sets up its environment, downloads bundled creator fonts, and prepares the video exporter. When ready, your browser opens **`http://localhost:8765`** automatically. Every launch after that opens in seconds.

### Step 3: Add Your Free Gemini API Key

1. Open **Settings → AI Model** (`http://localhost:8765/settings`).
2. Get a free API key from [Google AI Studio](https://aistudio.google.com/app/apikey).
3. Paste it into the key box and click save *(tip: add more than one key so Yonru Clip can automatically switch if a key hits a rate limit)*.
4. Head back to **Home**, paste a YouTube link, and start clipping!

---

## Troubleshooting & Tips

<details>
<summary><strong>YouTube blocked downloads or asks to sign in? (Optional cookies.txt)</strong></summary>

If YouTube asks you to verify you aren't a bot or blocks certain videos, importing your browser cookies usually fixes it:

1. Install the open-source **Get cookies.txt LOCALLY** extension for [Chrome / Brave](https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc) or [Firefox](https://addons.mozilla.org/en-US/firefox/addon/get-cookies-txt-locally/).
2. Open [YouTube](https://youtube.com) while signed in, click the extension icon, and export your cookies as a `.txt` file (Netscape format).
3. In Yonru Clip, go to **Settings → YouTube Cookies** (`http://localhost:8765/settings`) and drop the `.txt` file onto the upload card.

</details>

<details>
<summary><strong>How to update Yonru Clip</strong></summary>

Open **Changelog** in the left sidebar whenever an update dot appears and click the update button. Yonru Clip updates your app in place and restarts automatically while keeping your saved settings, custom prompts, cached videos, and clips untouched. This works for both ZIP downloads and Git clones.

</details>

<details>
<summary><strong>Browser didn't open automatically?</strong></summary>

Wait until the terminal window displays the **Ready** screen, then open **`http://localhost:8765`** in your browser. If another app is already using port `8765`, Yonru Clip picks a nearby port and prints the exact link on screen.

</details>

<details>
<summary><strong>Windows says Python wasn't found</strong></summary>

Re-run the Python 3.12 installer and make sure **"Add Python to PATH"** is checked, or install it cleanly from PowerShell with:

```powershell
winget install Python.Python.3.12
```

Close and reopen your terminal (or double-click `yonru-clip_windows.bat` again) afterwards.

</details>

---

## Support & Community

- **Support the project:** [Treat @gitkyla on Saweria](https://saweria.co/gitkyla)
- **Found a bug or have an idea?** [Open an issue on GitHub](https://github.com/gkyla/yonru.clip/issues)
- **Enjoying Yonru Clip?** Leave a star on [GitHub](https://github.com/gkyla/yonru.clip) to help other creators discover it!

---

<details>
<summary><strong>For Developers</strong></summary>

Start in development mode (hot-reloading frontend + backend):

```bash
python run.py --dev     # macOS / Linux: python3 run.py --dev
```

Key directories:

```text
yonru.clip/
├── frontend/                 # Nuxt 4 + Vue 3.5 + TailwindCSS web app
├── backend/                  # FastAPI + Python 3.12 core API and media pipeline
├── shared/remotion/          # Remotion preview & headless MP4 renderer
├── yonru-clip_windows.bat    # Windows production desktop launcher
├── yonru-clip_macos.command  # macOS production desktop launcher
├── yonru-clip_linux.sh       # Linux production desktop launcher
└── run.py                    # Cross-platform self-healing launcher
```

Further reading:

- [Domain Model & Glossary](GLOSSARY.md)
- [Architecture Decision Records (ADRs)](docs/adr/)
- [Architecture & State Guidelines](.agents/instructions/architecture.md)

</details>
