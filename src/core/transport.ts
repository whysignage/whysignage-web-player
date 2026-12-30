import { canDecodeUhd, screenResolution } from './uhd';
import type { DeviceCapabilitiesEnvelope } from './capabilities';
import type { SntpClock } from './sync';

export const WEB_PLAYER_APP_VERSION = '2.32.3';
export const WEB_PLAYER_MIN_CORE_VERSION = '2.52.0';

export type TelemetryWarningCode =
  | 'UNSUPPORTED_RTSP'
  | 'DECODER_LIMIT_FALLBACK'
  | 'STORAGE_QUOTA_WARNING'
  | 'TAMPER_DETECTED';

export interface WebTelemetryPayload {
  app_version: string;
  min_core_version: string;
  ntp_offset_ms: number;
  decode_errors: number;
  capability_warnings: TelemetryWarningCode[];
  device_capabilities: DeviceCapabilitiesEnvelope;
  screen_resolution: string;
  supports_hevc: boolean;
}

export interface TransportOptions {
  wsUrl: string | (() => string);
  capabilities: DeviceCapabilitiesEnvelope;
  clock: SntpClock;
  heartbeatIntervalMs?: number;
  onMessage?: (type: string, payload: unknown) => void;
}

/**
 * WebSocket transport with exponential reconnect backoff, 5-sample SNTP clock
 * ping/pong sync, and unified `device_capabilities` + fallback warning heartbeat.
 */
export class SignageTransport {
  private ws: WebSocket | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private readonly warnings = new Set<TelemetryWarningCode>();
  private decodeErrors = 0;
  private uhdResolution = '';
  private probedResolution = '';

  private sendTelemetry(): void {
    const payload = this.buildHeartbeatPayload();
    this.send('telemetry', payload);
    const resolution = payload.screen_resolution;
    if (resolution === this.probedResolution) return;
    this.probedResolution = resolution;
    this.uhdResolution = '';
    void canDecodeUhd(resolution).then((supported) => {
      if (!supported || this.closed || this.probedResolution !== resolution) return;
      this.uhdResolution = resolution;
      this.send('telemetry', this.buildHeartbeatPayload());
    });
  }

  constructor(private readonly opts: TransportOptions) {}

  reportWarning(code: TelemetryWarningCode): void {
    this.warnings.add(code);
    if (code === 'DECODER_LIMIT_FALLBACK') {
      this.decodeErrors++;
    }
  }

  clearWarnings(): void {
    this.warnings.clear();
  }

  buildHeartbeatPayload(): WebTelemetryPayload {
    return {
      app_version: WEB_PLAYER_APP_VERSION,
      min_core_version: WEB_PLAYER_MIN_CORE_VERSION,
      ntp_offset_ms: this.opts.clock.offsetMs,
      decode_errors: this.decodeErrors,
      capability_warnings: [...this.warnings],
      device_capabilities: this.opts.capabilities,
      screen_resolution: screenResolution(),
      supports_hevc: this.uhdResolution === screenResolution() && this.decodeErrors === 0,
    };
  }

  connect(): void {
    if (typeof WebSocket === 'undefined') return;
    this.closed = false;
    const url = typeof this.opts.wsUrl === 'function' ? this.opts.wsUrl() : this.opts.wsUrl;
    const authenticatedCoreTransport = new URL(url).protocol === 'wss:';
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.send('sntp_ping', { t1_ms: Date.now() });
      this.sendTelemetry();
      this.heartbeatTimer = setInterval(() => {
        this.sendTelemetry();
      }, this.opts.heartbeatIntervalMs ?? 30_000);
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; payload?: unknown };
        if (!authenticatedCoreTransport &&
            !['manifest_update', 'manifest_updated'].includes(msg.type ?? '')) return;
        if (msg.type === 'sntp_pong' && msg.payload && typeof msg.payload === 'object') {
          const p = msg.payload as Record<string, number>;
          if (p.t1_ms && p.t2_ms && p.t3_ms) {
            this.opts.clock.recordSample({
              t1ClientSendMs: p.t1_ms,
              t2ServerRecvMs: p.t2_ms,
              t3ServerSendMs: p.t3_ms,
              t4ClientRecvMs: Date.now(),
            });
          }
          return;
        }
        if (msg.type) {
          this.opts.onMessage?.(msg.type, msg.payload);
        }
      } catch {
        // Ignore malformed frames
      }
    };
    this.ws.onclose = () => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (!this.closed) {
        const delayMs = Math.min(30_000, 1000 * Math.pow(2, this.reconnectAttempt++));
        this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
      }
    };
  }

  send(type: string, payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(
      JSON.stringify({
        type,
        timestamp_utc: new Date().toISOString(),
        payload,
      }),
    );
    return true;
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.ws?.close();
    this.ws = null;
  }
}
