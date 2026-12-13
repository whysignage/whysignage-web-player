import { describe, expect, it } from 'vitest';
import { boundedMatchdayBody, matchdayIDFromPlaylistURL, MatchdayHTTPError } from '../src/renderer/matchday';

const id = 'match-' + 'abcde23456'.repeat(2) + 'abcd25';
const marker = '/api/v1/device/plugins/com.whysignage.matchday/assets/widget/index.html#';

describe('Matchday device runtime', () => {
  it('recognizes only the official relative playlist entry', () => {
    expect(matchdayIDFromPlaylistURL(marker + id)).toBe(id);
    for (const other of [
      'https://signage.example' + marker + id, marker + id.toUpperCase(),
      marker + id + '?x', marker + id + '/extra', marker + 'match-short',
      marker.replace('index.html', 'other.html') + id,
    ]) expect(matchdayIDFromPlaylistURL(other)).toBeUndefined();
  });

  it('reads an authorized response within its limit', async () => {
    expect(new TextDecoder().decode(await boundedMatchdayBody(new Response('board'), 5))).toBe('board');
  });

  it('distinguishes assignment revocation from network errors', async () => {
    for (const status of [401, 403, 404]) {
      const result = await boundedMatchdayBody(new Response(null, {status}), 64).catch(error => error);
      expect(result).toBeInstanceOf(MatchdayHTTPError);
      expect(result.status).toBe(status);
    }
  });

  it('rejects oversize declared and streamed bodies', async () => {
    await expect(boundedMatchdayBody(new Response('ok', {headers: {'Content-Length': '9'}}), 3)).rejects.toThrow();
    const large = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(Uint8Array.of(1,2)); c.enqueue(Uint8Array.of(3,4)); c.close(); },
    });
    await expect(boundedMatchdayBody(new Response(large), 3)).rejects.toThrow('too large');
  });
});
