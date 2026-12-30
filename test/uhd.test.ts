import { afterEach, expect, it, vi } from 'vitest';
import { screenResolution, canDecodeUhd } from '../src/core/uhd';

afterEach(() => { vi.unstubAllGlobals(); });
it('uses physical pixels and checks HEVC at UHD size', async () => {
  vi.stubGlobal('screen', { width: 1920, height: 1080 });
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  const decodingInfo = vi.fn().mockResolvedValue({ supported: true, smooth: true });
  vi.stubGlobal('navigator', { mediaCapabilities: { decodingInfo } });
  expect(screenResolution()).toBe('3840x2160');
  expect(await canDecodeUhd(screenResolution())).toBe(true);
  expect(await canDecodeUhd('2160x3840')).toBe(true);
  expect(decodingInfo.mock.calls[1][0].video).toMatchObject({width:2160, height:3840});
  expect(await canDecodeUhd('3840x1080')).toBe(false);
  decodingInfo.mockResolvedValue({ supported: true, smooth: false });
  expect(await canDecodeUhd('3840x2160')).toBe(false);
  vi.stubGlobal('navigator', {});
  expect(await canDecodeUhd('3840x2160')).toBe(false);
});

it('reports UHD only after a successful probe and falls back on decoder errors', async () => {
  const { SignageTransport } = await import('../src/core/transport');
  const { SntpClock } = await import('../src/core/sync');
  const { detectDeviceCapabilities } = await import('../src/core/capabilities');
  const messages: boolean[] = [];
  let open: () => void;
  vi.stubGlobal('WebSocket', class {
    readyState = 1;
    set onopen(callback: () => void) { open = callback; }
    send(text: string) {
      const msg = JSON.parse(text);
      if (msg.type === 'telemetry') messages.push(msg.payload.supports_hevc);
    }
    close() {}
  });
  vi.stubGlobal('screen', { width: 3840, height: 2160 });
  const transport = new SignageTransport({
    wsUrl: 'wss://example.test', capabilities: detectDeviceCapabilities(), clock: new SntpClock(),
  });
  vi.stubGlobal('navigator', { mediaCapabilities: {
    decodingInfo: async () => ({ supported: true, smooth: true }),
  } });
  try {
    transport.connect();
    open!();
    await vi.waitFor(() => expect(messages).toEqual([false, true]));
    transport.reportWarning('DECODER_LIMIT_FALLBACK');
    expect(transport.buildHeartbeatPayload().supports_hevc).toBe(false);
  } finally {
    transport.close();
  }
});
