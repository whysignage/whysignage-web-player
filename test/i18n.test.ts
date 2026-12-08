import { describe, expect, it } from 'vitest';
import { detectDeviceCapabilities } from '../src/core/capabilities';
import {
  WEB_PLAYER_LOCALES,
  WEB_PLAYER_STRINGS,
  getWebPlayerStrings,
  isRtlLocale,
  normalizeWebPlayerLocale,
} from '../src/ui/i18n';
import { OnboardingOverlay } from '../src/ui/onboarding';

function makeMockDocument() {
  function makeNode(tag: string) {
    const attrs: Record<string, string> = {};
    const node: Record<string, unknown> = {
      tagName: tag.toUpperCase(),
      id: '',
      dir: '',
      lang: '',
      value: '',
      type: '',
      placeholder: '',
      textContent: '',
      selected: false,
      style: {},
      children: [] as Record<string, unknown>[],
      setAttribute: (k: string, v: string) => {
        attrs[k] = v;
      },
      getAttribute: (k: string) => attrs[k] ?? null,
      appendChild: (child: Record<string, unknown>) => {
        (node.children as Record<string, unknown>[]).push(child);
        child.parentNode = node;
        return child;
      },
      removeChild: (child: Record<string, unknown>) => {
        const list = node.children as Record<string, unknown>[];
        const idx = list.indexOf(child);
        if (idx >= 0) list.splice(idx, 1);
      },
      focus: () => {},
      click: () => {},
    };
    return node;
  }
  return { createElement: (tag: string) => makeNode(tag) };
}

function collectText(node: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof node.textContent === 'string' && node.textContent) out.push(node.textContent);
  if (typeof node.placeholder === 'string' && node.placeholder) out.push(node.placeholder);
  for (const child of (node.children as Record<string, unknown>[]) || []) {
    out.push(...collectText(child));
  }
  return out;
}

describe('Web Player 14-language & Japanese (ja) support', () => {
  it('supports all 14 platform locales with complete key parity', () => {
    const baseKeys = Object.keys(WEB_PLAYER_STRINGS.en).sort();
    expect(WEB_PLAYER_LOCALES.map((l) => l.code)).toContain('ja');
    for (const meta of WEB_PLAYER_LOCALES) {
      const dict = getWebPlayerStrings(meta.code);
      expect(Object.keys(dict).sort(), `locale ${meta.code} key mismatch`).toEqual(baseKeys);
      for (const k of baseKeys) {
        expect(dict[k as keyof typeof dict].length, `empty string for ${meta.code}.${k}`).toBeGreaterThan(0);
      }
    }
  });

  it('normalizes ja / ja-JP / ja_JP and RTL detection accurately', () => {
    expect(normalizeWebPlayerLocale('ja')).toBe('ja');
    expect(normalizeWebPlayerLocale('ja-JP')).toBe('ja');
    expect(normalizeWebPlayerLocale('ja_JP')).toBe('ja');
    expect(normalizeWebPlayerLocale('pt_br')).toBe('pt-BR');
    expect(normalizeWebPlayerLocale('zh-Hans')).toBe('zh');
    expect(isRtlLocale('ja')).toBe(false);
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('he')).toBe(true);
  });

  it('mounts OnboardingOverlay with Japanese strings and LTR dir, or RTL for Arabic', () => {
    const origDoc = globalThis.document;
    const mockDoc = makeMockDocument();
    (globalThis as Record<string, unknown>).document = mockDoc;
    try {
      const caps = detectDeviceCapabilities({ userAgent: 'Chrome/126' });
      const overlay = new OnboardingOverlay(caps, {
        onSubmitPairing: async () => {},
        onStartDemo: () => {},
      });
      const rootJa = mockDoc.createElement('div') as unknown as HTMLElement;
      overlay.mount(rootJa, {
        serverUrl: 'https://cms.example.com',
        confirmationCode: '',
        statusMessage: '待機中',
        locale: 'ja',
      });
      const jaTree = (rootJa as unknown as { children: Record<string, unknown>[] }).children[0];
      expect(jaTree.dir).toBe('ltr');
      expect(jaTree.lang).toBe('ja');
      const allJaText = collectText(jaTree).join('\n');
      expect(allJaText).toContain('WhySignage Web プレーヤー');
      expect(allJaText).toContain('確認コード');
      expect(allJaText).toContain('日本語');
      expect(allJaText).toContain('ディスプレイをペアリング');

      const rootAr = mockDoc.createElement('div') as unknown as HTMLElement;
      overlay.mount(rootAr, {
        serverUrl: '',
        confirmationCode: '',
        statusMessage: 'ready',
        locale: 'ar',
      });
      const arTree = (rootAr as unknown as { children: Record<string, unknown>[] }).children[0];
      expect(arTree.dir).toBe('rtl');
    } finally {
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });
});
