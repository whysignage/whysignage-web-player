// Screen dimensions are CSS pixels. This is an estimate of the raster, not an
// assertion about the HDMI mode or the resolution negotiated with the panel.
export function screenResolution(): string {
  if (typeof screen === 'undefined' || !screen.width || !screen.height) return '1920x1080';
  const ratio = typeof window !== 'undefined' && window.devicePixelRatio > 0
    ? window.devicePixelRatio : 1;
  return `${Math.round(screen.width * ratio)}x${Math.round(screen.height * ratio)}`;
}

// A generic HEVC codec flag cannot establish UHD decode support on a TV.
export async function canDecodeUhd(resolution: string): Promise<boolean> {
  const [w, h] = resolution.split('x').map(Number);
  if (!(Math.max(w, h) >= 3840 && Math.min(w, h) >= 2160)) return false;
  try {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="hvc1.1.6.L153.B0"',
        width: w >= h ? 3840 : 2160,
        height: w >= h ? 2160 : 3840,
        bitrate: 25000000,
        framerate: 30,
      },
    });
    return info.supported && info.smooth;
  } catch {
    return false;
  }
}
