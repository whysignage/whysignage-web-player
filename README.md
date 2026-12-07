# WhySignage Web Player (`@whysignage/web-player`)

AGPLv3 **Smart TV & Universal Browser Signage Player** with **Hybrid Post-Quantum Cryptography (PQC v2)** (`Ed25519 + FIPS 204 ML-DSA-65`).

## Supported Targets

- **Universal Browser & PWA (`dist/web/`)** — Chrome / Chromium / Firefox / Safari / Edge on Raspberry Pi Chromium Kiosk, ChromeOS Flex, desktop, tablets, and mobile browsers.
- **Samsung Tizen & SSSP URL Launcher (`dist/whysignage-tizen.wgt`)** — ES2019 bundle compatible with Tizen 5.5+ Chromium 69+, Samsung remote keys (`keyCode 10009` Return/Back), and bounded single-decoder `VideoPool`.
- **LG webOS Smart TV & webOS Signage (`dist/webos/`)** — Packaged `appinfo.json` + LG remote keys (`keyCode 461` Back) ready for `ares-package`.

## Key Architecture & Security Guarantees

- **Zero-Compromise PQC Hybrid v2 (`Ed25519 + ML-DSA-65`)**: Dual-signature verification via `@noble/curves` + lazy-loaded `@noble/post-quantum` with anti-downgrade, strict base64url, replay-sequence tracking, and compact Pairing QR v2 + 40-bit SAS.
- **Pre-Playback SHA-256 Integrity Gate**: Every cached offline asset in IndexedDB is re-hashed before playback; mismatch immediately deletes the corrupted blob and emits `TAMPER_DETECTED`.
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

## Licensing

Licensed under **AGPL-3.0-or-later** ([LICENSE](./LICENSE)). Commercial / OEM licensing without AGPL source-disclosure obligations is available under [COMMERCIAL-LICENSE.md](./COMMERCIAL-LICENSE.md).
