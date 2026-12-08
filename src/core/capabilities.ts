export type SupportedPlatform =
  | 'android_tv'
  | 'fire_tv'
  | 'tizen'
  | 'webos'
  | 'web_browser'
  | 'linux'
  | 'windows'
  | 'macos';

export type RuntimeEngine =
  | 'flutter_mpv'
  | 'chromium_69'
  | 'webkit_webos'
  | 'modern_browser';

export interface DeviceCapabilitiesSpec {
  max_concurrent_videos: number;
  video_codecs: string[];
  hls_supported: boolean;
  rtsp_native: boolean;
  hdmi_cec: boolean;
  auto_boot_supported: boolean;
  watchdog_os_level: boolean;
  offline_cache_persistent: boolean;
  storage_quota_mb: number;
  pqc_hybrid_v2: boolean;
  audio_layer_supported: boolean;
  audio_icy_timeshift: boolean;
  audio_autoplay_requires_gesture: boolean;
  touch_interactive: boolean;
  remote_dpad: boolean;
  ddc_ci: boolean;
  usb_hid_scanner: boolean;
}

export interface DeviceCapabilitiesEnvelope {
  platform: SupportedPlatform;
  runtime_engine: RuntimeEngine;
  capabilities: DeviceCapabilitiesSpec;
}

export interface CapabilityEnvironmentProbe {
  userAgent?: string;
  hasTizenGlobal?: boolean;
  hasTizenSssp?: boolean;
  hasWebOSGlobal?: boolean;
  hasWebOSSignage?: boolean;
  hasMediaSource?: boolean;
  supportsH264?: boolean;
  supportsHevc?: boolean;
  supportsAv1?: boolean;
  storageQuotaMb?: number;
  offlineCachePersistent?: boolean;
  touchPoints?: number;
  autoplayRequiresGesture?: boolean;
  hasUsbHidScanner?: boolean;
}

/**
 * Auto-detects hardware, decoder, storage, and Smart TV / Browser capabilities
 * matching Section 1.1 of the WhySignage Smart TV & Web Player specification.
 */
export function detectDeviceCapabilities(
  probe?: CapabilityEnvironmentProbe,
): DeviceCapabilitiesEnvelope {
  const g = globalThis as Record<string, unknown>;
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { userAgent?: string; maxTouchPoints?: number })
      : undefined;

  const ua = (probe?.userAgent ?? nav?.userAgent ?? '').toLowerCase();
  const hasTizen = probe?.hasTizenGlobal ?? typeof g.tizen !== 'undefined';
  const hasSssp =
    probe?.hasTizenSssp ?? (hasTizen && typeof g.webapis !== 'undefined');
  const hasWebOS =
    probe?.hasWebOSGlobal ?? (typeof g.webOS !== 'undefined' || ua.includes('web0s'));
  const hasWebOSSignage =
    probe?.hasWebOSSignage ??
    (hasWebOS && (ua.includes('signage') || typeof g.PalmSystem !== 'undefined'));

  let platform: SupportedPlatform = 'web_browser';
  let runtimeEngine: RuntimeEngine = 'modern_browser';
  if (hasTizen || ua.includes('tizen')) {
    platform = 'tizen';
    runtimeEngine = 'chromium_69';
  } else if (hasWebOS || ua.includes('webos') || ua.includes('web0s')) {
    platform = 'webos';
    runtimeEngine = 'webkit_webos';
  }

  const codecs: string[] = [];
  if (probe?.supportsH264 ?? true) codecs.push('h264');
  if (probe?.supportsHevc ?? (platform === 'tizen' || platform === 'webos')) {
    codecs.push('hevc');
  }
  if (probe?.supportsAv1) codecs.push('av1');

  const isSmartTv = platform === 'tizen' || platform === 'webos';
  const isProSignage = hasSssp || hasWebOSSignage;
  const maxConcurrentVideos = isSmartTv ? 1 : 2;
  const touchPoints = probe?.touchPoints ?? nav?.maxTouchPoints ?? 0;

  return {
    platform,
    runtime_engine: runtimeEngine,
    capabilities: {
      max_concurrent_videos: maxConcurrentVideos,
      video_codecs: codecs.length > 0 ? codecs : ['h264'],
      hls_supported:
        probe?.hasMediaSource ??
        (typeof MediaSource !== 'undefined' || isSmartTv),
      rtsp_native: false,
      hdmi_cec: isProSignage,
      auto_boot_supported: isProSignage,
      watchdog_os_level: isProSignage,
      offline_cache_persistent:
        probe?.offlineCachePersistent ??
        (typeof indexedDB !== 'undefined' || typeof caches !== 'undefined'),
      storage_quota_mb: probe?.storageQuotaMb ?? (isSmartTv ? 512 : 1024),
      pqc_hybrid_v2: true,
      audio_layer_supported: true,
      audio_icy_timeshift: false,
      audio_autoplay_requires_gesture:
        probe?.autoplayRequiresGesture ?? !isSmartTv,
      touch_interactive: touchPoints > 0 && !isSmartTv,
      remote_dpad: isSmartTv || ua.includes('smart-tv') || ua.includes('vidaa'),
      ddc_ci: false,
      usb_hid_scanner: probe?.hasUsbHidScanner ?? !isSmartTv,
    },
  };
}
