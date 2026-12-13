<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/whysignage-logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="brand/whysignage-logo-light.svg">
    <img alt="WhySignage Logo" src="brand/whysignage-logo-light.svg" width="420">
  </picture>
</p>

<h3 align="center">Smart TV (Samsung Tizen, LG webOS) &amp; Universal Browser Signage Player with Hybrid PQC v2</h3>

<p align="center">
  <a href="https://github.com/whysignage/whysignage-web-player/actions/workflows/ci.yml"><img src="https://github.com/whysignage/whysignage-web-player/actions/workflows/ci.yml/badge.svg" alt="CI Status"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3%20%2B%20Commercial-blue.svg" alt="License: AGPLv3 + Commercial"></a>
  <a href="./CHANGELOG.md"><img src="https://img.shields.io/badge/Release-v2.30.0-emerald.svg" alt="Release v2.30.0"></a>
</p>

---

**WhySignage Web Player** (`@whysignage/web-player`) is the AGPLv3 **Smart TV & Universal Browser Signage Player** for **[WhySignage](https://github.com/whysignage/whysignage-core)** with **Hybrid Post-Quantum Cryptography (PQC v2)** (`Ed25519 + FIPS 204 ML-DSA-65`).

> Running a fleet and don't want to self-host the server? Connect your players to **[WhySignage Cloud](https://cloud.whysignage.com)**.

## Supported Targets

- **Universal Browser & PWA (`dist/web/`)** — Chrome / Chromium / Firefox / Safari / Edge on Raspberry Pi Chromium Kiosk, ChromeOS Flex, desktop, tablets, and mobile browsers.
- **Samsung Tizen & SSSP URL Launcher (`dist/whysignage-tizen.wgt`)** — ES2019 bundle compatible with Tizen 5.5+ Chromium 69+, Samsung remote keys (`keyCode 10009` Return/Back), and bounded single-decoder `VideoPool`.
- **LG webOS Smart TV & webOS Signage (`dist/webos/`)** — Packaged `appinfo.json` + LG remote keys (`keyCode 461` Back) ready for `ares-package`.

## Key Architecture & Security Guarantees

- **Zero-Compromise PQC Hybrid v2 (`Ed25519 + ML-DSA-65`)**: Dual-signature verification via `@noble/curves` + lazy-loaded `@noble/post-quantum` inside an off-main-thread Web Worker (`PqcVerifierClient`) with anti-downgrade, strict base64url, replay-sequence tracking, and compact Pairing QR v2 + 40-bit SAS.
- **Pre-Playback SHA-256 & SHA-384 Integrity Gate**: Every cached offline asset in IndexedDB is re-hashed before playback; mismatch immediately deletes the corrupted blob and emits `TAMPER_DETECTED`.
- **In-Store Radio & Ambient Audio Layer**: `AudioLayerController` supports **Radio Granellìk In-Store** and HTTP audio streams with spot-break `ducking` / `pause` policies, clean `icy_boundary_timeshift` fallback, and browser autoplay gesture recovery.
- **Deterministic SNTP Multi-Zone Sync**: 5-sample median clock offset + epoch-aligned playlist positioning (`computeDeterministicPosition`).
- **Smart TV Memory & Decoder Safety**: `VideoPool` bounds hardware `<video>` slots to `max_concurrent_videos`, cleanly tears down `hls.js` and `video.removeAttribute('src'); video.load()`, and falls back to poster frames with `DECODER_LIMIT_FALLBACK` (plus `UNSUPPORTED_RTSP` for RTSP zones).

## Commands

```bash
npm ci
npm run typecheck
npm test
npm run build:web
npm run build:tizen
npm run build:webos
```

## WhySignage Repository Ecosystem

- **Control Plane & Server:** [`whysignage/whysignage-core`](https://github.com/whysignage/whysignage-core) (AGPLv3 + Commercial)
- **Native Flutter Player:** [`whysignage/whysignage-player`](https://github.com/whysignage/whysignage-player) (AGPLv3 + Commercial — Linux, Windows, macOS, Android, Android TV / Fire TV & iOS)
- **Plugin SDK & Official Plugins:** [`whysignage/whysignage-sdk`](https://github.com/whysignage/whysignage-sdk) (MIT — includes Radio Granellìk In-Store)

## Licensing

Licensed under **AGPL-3.0-or-later** ([LICENSE](./LICENSE)). Commercial / OEM licensing without AGPL source-disclosure obligations is available under [COMMERCIAL-LICENSE.md](./COMMERCIAL-LICENSE.md).

### Offline playback and widget isolation

After upgrading from older builds, connect the player to Core once to download
a signed playlist; unsigned legacy cache entries are not reused. Offline
playback rechecks the signature, pairing and last accepted sequence before
rendering. Hybrid manifests retain Core's signed expiry; legacy Ed25519
manifests expire after 24 hours offline. A file with an advertised digest is
shown only from verified bytes, with a placeholder if unavailable. Live streams
without a digest are handled separately.

Serve the player on a dedicated origin distinct from the Core HTTPS origin to
enable the Core plugin SDK bridge and permitted camera/microphone access.
Ordinary embeds and same-origin plugin frames are sandboxed without access to
the bridge or the player's storage. New pairing requires
`crypto.getRandomValues`; there is no weaker fallback.

### Browser update trust

A signed Core rollout is authenticated metadata, not proof of which browser
service worker is waiting. The Web Player never remotely forces that worker to
activate or claims that an unverified browser update was applied. Publish Web
Player assets through the trusted HTTPS player origin and restart/close all
player-origin tabs during a maintenance window so the browser can activate the
new worker normally. Tizen/webOS packages should be installed using their
platform update controls.
