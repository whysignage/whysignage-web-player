# Changelog — WhySignage Web Player

## v2.32.3

- Adds the official Matchday scoreboard for WhySignage Core 2.54.7 and later.
- Shows live scores and validated graphics on authorized displays without exposing device credentials to the widget.

## v2.30.0 (2026-12-07)
### Smart TV (Samsung Tizen, LG webOS) & Universal Browser Player con Hybrid PQC v2 e In-Store Radio
- **Hybrid Post-Quantum Cryptography v2 (`src/crypto/`, `src/core/crypto-pqc.ts`, `src/core/pairing.ts`):** Verifica doppia `Ed25519 + ML-DSA-65` (FIPS 204) tramite `@noble/curves` e `@noble/post-quantum` caricati lazy dentro Web Worker (`pqc-worker.ts`) con anti-downgrade strict Base64URL, protezione anti-replay, Pairing QR v2 compatto (`whysignage://pair/v2`) e verifica SAS a 40 bit.
- **Universal Browser/PWA, Samsung Tizen & LG webOS (`platforms/`, `scripts/build-targets.mjs`):** Bundle browser/PWA (`dist/web/`), pacchetto Samsung Tizen/SSSP (`dist/whysignage-tizen.wgt`, ES2019 compatibile con Chromium 69+ e telecomando Tizen `keyCode 10009`) e pacchetto LG webOS (`dist/webos/appinfo.json` + `keyCode 461`).
- **Pre-Playback Integrity Gate & Sync SNTP (`src/core/cache.ts`, `src/core/sync.ts`):** Controllo SHA-256 / SHA-384 prima della riproduzione in IndexedDB con quarantena automatica (`TAMPER_DETECTED`), offset clock mediano SNTP a 5 campioni e sincronia deterministica multi-zona.
- **Smart TV Decoder Safety & In-Store Radio (`src/renderer/video-pool.ts`, `src/renderer/audio-layer.ts`):** `VideoPool` con limite decoder hardware (`DECODER_LIMIT_FALLBACK`, segnalazione `UNSUPPORTED_RTSP` su zone RTSP) e `AudioLayerController` per Radio In-Store / Radio Granellìk con policy spot-break (`ducking`, `pause`, downgrade sicuro di `icy_boundary_timeshift`) e recupero autoplay.
