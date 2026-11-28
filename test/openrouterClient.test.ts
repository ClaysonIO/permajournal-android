import { beforeAll, describe, expect, it, vi } from 'vitest';

// Preferences in memory; everything else is the real module and the real SDK,
// talking to a fake OpenRouter through fetch.
const prefs = new Map<string, string>();
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void prefs.set(key, value),
    remove: async ({ key }: { key: string }) => void prefs.delete(key),
  },
}));

interface Seen {
  method: string;
  url: URL;
  auth: string | null;
  body: any;
}
const seen: Seen[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const MODEL = {
  id: 'anthropic/claude-sonnet-9',
  name: 'Claude Sonnet 9',
  created: 100,
  architecture: { modality: 'text+image->text', input_modalities: ['text', 'image'], output_modalities: ['text'] },
};

async function fakeOpenRouter(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const text = await req.text();
  const call: Seen = { method: req.method, url, auth: req.headers.get('Authorization'), body: text ? JSON.parse(text) : null };
  seen.push(call);
  const path = url.pathname.replace(/^\/api\/v1/, '');
  if (path === '/auth/keys') return json({ key: 'sk-or-v1-from-oauth', user_id: 'user_1' });
  if (call.auth !== 'Bearer sk-or-v1-from-oauth' && call.auth !== 'Bearer sk-or-v1-pasted') {
    return json({ error: { code: 401, message: 'No auth credentials found' } }, 401);
  }
  if (path === '/key') return json({ data: KEY_DATA });
  if (path === '/models') return json({ data: [MODEL, { ...MODEL, id: 'openai/gpt-9', name: 'GPT 9' }] });
  if (path === '/chat/completions') {
    return json({
      id: 'gen-1',
      object: 'chat.completion',
      created: 1,
      model: call.body.model,
      system_fingerprint: null,
      choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: 'A receipt for coffee.' } }],
    });
  }
  return json({ error: { code: 404, message: 'Not found' } }, 404);
}

const KEY_DATA = { label: 'sk-or-v1-abc...123', limit: 10, usage: 1.5, limit_remaining: 8.5, is_free_tier: false };

let or: typeof import('../src/lib/openrouter');
const assigned: string[] = [];

beforeAll(async () => {
  vi.stubGlobal('fetch', fakeOpenRouter);
  vi.stubGlobal('location', { origin: 'http://localhost:3000', pathname: '/', href: 'http://localhost:3000/', assign: (u: string) => assigned.push(u) });
  vi.stubGlobal('history', { replaceState: () => {} });
  or = await import('../src/lib/openrouter');
});

describe('OpenRouter client', () => {
  it('signs in: opens the authorization page, then trades the code and verifier for a key', async () => {
    await or.connectOpenRouter();
    expect(or.getOpenRouterState().connecting).toBe(true);
    const auth = new URL(assigned[0]);
    expect(auth.searchParams.get('callback_url')).toBe('http://localhost:3000/');
    const verifier = JSON.parse(prefs.get('openrouter.pkce')!).verifier;
    expect(auth.searchParams.get('code_challenge')).toBe(await or.challengeFor(verifier));

    // The browser comes back to the callback URL with a code.
    (location as { href: string }).href = 'http://localhost:3000/?code=the-code';
    await or.initOpenRouter();

    const exchange = seen.find((c) => c.url.pathname.endsWith('/auth/keys'))!;
    expect(exchange.method).toBe('POST');
    expect(exchange.body).toEqual({ code: 'the-code', code_verifier: verifier, code_challenge_method: 'S256' });
    expect(or.getOpenRouterState()).toMatchObject({ connecting: false, error: null, account: { key: 'sk-or-v1-from-oauth', userId: 'user_1' } });
    expect(JSON.parse(prefs.get('openrouter')!).key).toBe('sk-or-v1-from-oauth');
    expect(prefs.has('openrouter.pkce')).toBe(false);
  });

  it('reads the key details and lists the vision models', async () => {
    expect(await or.openRouterKeyInfo()).toEqual({ label: 'sk-or-v1-abc...123', usage: 1.5, limit: 10 });
    expect(await or.listVisionModels()).toEqual([{ id: 'anthropic/claude-sonnet-9', name: 'Claude Sonnet 9', created: 100 }]);
  });

  it('sends images to the chosen model and returns its answer', async () => {
    await or.setOpenRouterModel('anthropic/claude-sonnet-9');
    const answer = await or.askAboutImages({ prompt: 'What is this?', images: [new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })], system: 'Be brief.' });
    expect(answer).toBe('A receipt for coffee.');
    const chat = seen.find((c) => c.url.pathname.endsWith('/chat/completions'))!;
    expect(chat.auth).toBe('Bearer sk-or-v1-from-oauth');
    expect(chat.body.model).toBe('anthropic/claude-sonnet-9');
    expect(chat.body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQID' } },
          { type: 'text', text: 'What is this?' },
        ],
      },
    ]);
  });

  it('rejects a pasted key OpenRouter does not accept, and stores one it does', async () => {
    await or.disconnectOpenRouter();
    expect(prefs.has('openrouter')).toBe(false);
    await or.useOpenRouterKey('sk-or-v1-wrong');
    expect(or.getOpenRouterState().account).toBeNull();
    expect(or.getOpenRouterState().error).toBe('OpenRouter did not accept that key: No auth credentials found');
    await or.useOpenRouterKey(' sk-or-v1-pasted ');
    expect(or.getOpenRouterState()).toMatchObject({ error: null, account: { key: 'sk-or-v1-pasted' } });
  });
});
