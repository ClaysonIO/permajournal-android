import { describe, expect, it } from 'vitest';
import { authorizeUrl, blobToDataUrl, challengeFor, codeFromCallback, defaultVisionModel, newVerifier, visionModels } from '../src/lib/openrouter';

const model = (id: string, created: number, input = ['text', 'image'], output = ['text']) => ({
  id,
  name: id,
  created,
  architecture: { input_modalities: input, output_modalities: output },
});

describe('OpenRouter sign-in', () => {
  it('derives the S256 challenge from the verifier (RFC 7636 appendix B)', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes verifiers of 43 unreserved characters', () => {
    const a = newVerifier();
    expect(a).toMatch(/^[A-Za-z0-9\-_]{43}$/);
    expect(newVerifier()).not.toBe(a);
  });

  it('builds the authorization URL', () => {
    const url = new URL(authorizeUrl('https://example.com/openrouter/', 'abc'));
    expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
    expect(url.searchParams.get('callback_url')).toBe('https://example.com/openrouter/');
    expect(url.searchParams.get('code_challenge')).toBe('abc');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('reads the code from the app deep link and the dev page, and nothing else', () => {
    expect(codeFromCallback('permajournal://openrouter?code=a%2Fb')).toBe('a/b');
    expect(codeFromCallback('http://localhost:3000/?code=xyz')).toBe('xyz');
    expect(codeFromCallback('permajournal://openrouter')).toBeNull();
    expect(codeFromCallback('permajournal://other?code=xyz')).toBeNull();
    expect(codeFromCallback('not a url')).toBeNull();
  });
});

describe('OpenRouter models', () => {
  const all = [
    model('anthropic/claude-haiku-9', 50),
    model('anthropic/claude-sonnet-9', 40),
    model('anthropic/claude-sonnet-9:thinking', 45),
    model('anthropic/claude-sonnet-8', 30),
    model('google/gemini-9-flash', 60),
    model('google/gemini-9-flash-image', 70, ['text', 'image'], ['text', 'image']),
    model('google/gemma-9', 80),
    model('openai/gpt-9', 90),
    model('anthropic/claude-text-only', 95, ['text']),
  ];

  it('keeps Claude and Gemini models that read images and answer in text, newest first', () => {
    expect(visionModels(all).map((m) => m.id)).toEqual([
      'google/gemini-9-flash',
      'anthropic/claude-haiku-9',
      'anthropic/claude-sonnet-9:thinking',
      'anthropic/claude-sonnet-9',
      'anthropic/claude-sonnet-8',
    ]);
  });

  it('defaults to the newest plain Claude Sonnet', () => {
    expect(defaultVisionModel(visionModels(all))).toBe('anthropic/claude-sonnet-9');
    expect(defaultVisionModel(visionModels([model('google/gemini-9-flash', 1)]))).toBe('google/gemini-9-flash');
    expect(defaultVisionModel([])).toBeNull();
  });

  it('encodes images as data URLs', async () => {
    expect(await blobToDataUrl(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }))).toBe('data:image/jpeg;base64,AQID');
  });
});
