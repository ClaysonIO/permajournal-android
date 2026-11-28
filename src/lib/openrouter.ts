import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { toBase64 } from './http';

/**
 * OpenRouter: sign-in with OAuth (PKCE, no client secret and no backend) to
 * get a user-controlled API key, and a small client for calling vision models
 * with it. The key is stored on this device only.
 *
 * The SDK is imported on demand so none of it loads at startup.
 */

// ---- Configuration ----

/**
 * Where OpenRouter sends the user after they approve. It only redirects to
 * https pages, so on Android this is a page on the project site
 * (site/openrouter/) that hands the code to the app through APP_CALLBACK.
 */
const WEB_CALLBACK =
  (import.meta.env?.VITE_OPENROUTER_CALLBACK_URL as string | undefined) ||
  'https://claysonio.github.io/permajournal-android/openrouter/';
/** Deep link registered in AndroidManifest.xml. */
export const APP_CALLBACK = 'permajournal://openrouter';
const APP_URL = 'https://github.com/ClaysonIO/permajournal-android';
const APP_TITLE = 'Permajournal';
const AUTH_URL = 'https://openrouter.ai/auth';
const API_URL = 'https://openrouter.ai/api/v1';
/** A sign-in started longer ago than this is abandoned. */
const LOGIN_TTL_MS = 30 * 60_000;

const callbackUrl = () => (Capacitor.isNativePlatform() ? WEB_CALLBACK : `${location.origin}/`);

// ---- Stored state ----

export interface OpenRouterAccount {
  key: string;
  userId: string | null;
  connectedAt: number;
  /** Model used to read photos; null until one is chosen. */
  model: string | null;
}

interface PendingLogin {
  verifier: string;
  startedAt: number;
}

const ACCOUNT_KEY = 'openrouter';
const PENDING_KEY = 'openrouter.pkce';

async function load<T>(key: string): Promise<T | null> {
  const { value } = await Preferences.get({ key });
  try {
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

async function save(key: string, value: unknown) {
  if (value === null) await Preferences.remove({ key });
  else await Preferences.set({ key, value: JSON.stringify(value) });
}

export interface OpenRouterState {
  account: OpenRouterAccount | null;
  /** Waiting for the user to come back from the browser, or exchanging the code. */
  connecting: boolean;
  error: string | null;
  loaded: boolean;
}

let state: OpenRouterState = { account: null, connecting: false, error: null, loaded: false };
const listeners = new Set<() => void>();

function setState(patch: Partial<OpenRouterState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export const getOpenRouterState = () => state;
export function subscribeOpenRouter(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function setAccount(account: OpenRouterAccount | null) {
  await save(ACCOUNT_KEY, account);
  setState({ account });
}

// ---- PKCE ----

export function base64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const newVerifier = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

export async function challengeFor(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

export function authorizeUrl(callback: string, challenge: string): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set('callback_url', callback);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/** The authorization code in a callback URL (the app deep link, or the page URL in a browser). */
export function codeFromCallback(url: string): string | null {
  try {
    const u = new URL(url);
    const ours = url.startsWith(APP_CALLBACK) || (u.protocol.startsWith('http') && u.pathname === '/');
    return ours ? u.searchParams.get('code') : null;
  } catch {
    return null;
  }
}

// ---- Sign-in ----

/** Open OpenRouter in the browser. The result arrives later through the callback. */
export async function connectOpenRouter(): Promise<void> {
  const verifier = newVerifier();
  // Saved first: Android may stop the app while the browser is in front.
  await save(PENDING_KEY, { verifier, startedAt: Date.now() } satisfies PendingLogin);
  setState({ connecting: true, error: null });
  const url = authorizeUrl(callbackUrl(), await challengeFor(verifier));
  if (Capacitor.isNativePlatform()) await Browser.open({ url });
  else location.assign(url);
}

export async function cancelOpenRouterLogin(): Promise<void> {
  await save(PENDING_KEY, null);
  setState({ connecting: false });
}

async function finishLogin(code: string): Promise<void> {
  const pending = await load<PendingLogin>(PENDING_KEY);
  // No sign-in of ours is waiting for this code (or it was already used).
  if (!pending) return;
  await save(PENDING_KEY, null);
  if (Date.now() - pending.startedAt > LOGIN_TTL_MS) {
    setState({ connecting: false, error: 'That sign-in took too long. Please try again.' });
    return;
  }
  setState({ connecting: true, error: null });
  try {
    const [{ oAuthExchangeAuthCodeForAPIKey }, client] = await Promise.all([
      import('@openrouter/sdk/funcs/oAuthExchangeAuthCodeForAPIKey.js'),
      core(null),
    ]);
    const res = await oAuthExchangeAuthCodeForAPIKey(client, {
      requestBody: { code, codeVerifier: pending.verifier, codeChallengeMethod: 'S256' },
    });
    if (!res.ok) throw res.error;
    await setAccount({ key: res.value.key, userId: res.value.userId, connectedAt: Date.now(), model: state.account?.model ?? null });
    setState({ connecting: false });
  } catch (e) {
    setState({ connecting: false, error: `OpenRouter sign-in failed: ${message(e)}` });
  }
}

/** Use an API key the user pasted instead of signing in. It is checked first. */
export async function useOpenRouterKey(key: string): Promise<void> {
  setState({ error: null });
  try {
    await keyInfo(key.trim());
  } catch (e) {
    setState({ error: `OpenRouter did not accept that key: ${message(e)}` });
    return;
  }
  await save(PENDING_KEY, null);
  await setAccount({ key: key.trim(), userId: null, connectedAt: Date.now(), model: null });
  setState({ connecting: false });
}

/** Forget the key on this device. (It stays valid until deleted at openrouter.ai/settings/keys.) */
export async function disconnectOpenRouter(): Promise<void> {
  await save(PENDING_KEY, null);
  await setAccount(null);
  setState({ connecting: false, error: null });
}

export async function setOpenRouterModel(model: string): Promise<void> {
  if (state.account) await setAccount({ ...state.account, model });
}

let started = false;
/** Load the stored key and start listening for the sign-in callback. Call once at startup. */
export async function initOpenRouter(): Promise<void> {
  if (started) return;
  started = true;
  const [account, pending] = await Promise.all([load<OpenRouterAccount>(ACCOUNT_KEY), load<PendingLogin>(PENDING_KEY)]);
  const waiting = !!pending && Date.now() - pending.startedAt < LOGIN_TTL_MS;
  setState({ account, connecting: waiting, loaded: true });

  if (Capacitor.isNativePlatform()) {
    void CapApp.addListener('appUrlOpen', ({ url }) => {
      const code = codeFromCallback(url);
      if (code) void finishLogin(code);
    });
    // Started by the callback itself, after Android stopped the app in the background.
    const launch = await CapApp.getLaunchUrl();
    const code = launch?.url ? codeFromCallback(launch.url) : null;
    if (code) await finishLogin(code);
  } else {
    const code = codeFromCallback(location.href);
    if (code) {
      history.replaceState(null, '', location.pathname);
      await finishLogin(code);
    }
  }
}

// ---- Client ----

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function core(apiKey: string | null) {
  const { OpenRouterCore } = await import('@openrouter/sdk/core.js');
  return new OpenRouterCore({ apiKey: apiKey ?? undefined, httpReferer: APP_URL, appTitle: APP_TITLE });
}

async function client() {
  if (!state.account) throw new Error('Connect OpenRouter in Settings first.');
  return core(state.account.key);
}

export interface KeyInfo {
  label: string;
  /** Credits used by this key, in US dollars. */
  usage: number;
  /** Spending limit in US dollars; null for none. */
  limit: number | null;
}

/**
 * The Settings page reads with plain fetch rather than the SDK, which rejects
 * a response as soon as one field differs from its schema: whether a key works
 * must only depend on OpenRouter accepting it.
 */
async function getJson<T>(path: string, key = state.account?.key): Promise<T> {
  if (!key) throw new Error('Connect OpenRouter in Settings first.');
  const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body;
}

async function keyInfo(key?: string): Promise<KeyInfo> {
  const d = (await getJson<{ data?: Partial<KeyInfo> }>('/key', key)).data ?? {};
  return {
    label: typeof d.label === 'string' ? d.label : 'API key',
    usage: typeof d.usage === 'number' ? d.usage : 0,
    limit: typeof d.limit === 'number' ? d.limit : null,
  };
}

/** Details of the stored key; throws if OpenRouter no longer accepts it. */
export const openRouterKeyInfo = () => keyInfo();

export interface VisionModel {
  id: string;
  name: string;
  created: number;
}

/** The few fields of OpenRouter's model catalogue this app reads. */
interface ModelLike {
  id: string;
  name?: string;
  created?: number;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
}

const FAMILIES = ['anthropic/claude', 'google/gemini'];

/** Claude and Gemini models that read images and answer in text, newest first. */
export function visionModels(all: ModelLike[]): VisionModel[] {
  return all
    .filter((m) => {
      const input = m.architecture?.input_modalities ?? [];
      const output = m.architecture?.output_modalities ?? [];
      return FAMILIES.some((f) => m.id.startsWith(f)) && input.includes('image') && output.length === 1 && output[0] === 'text';
    })
    .map((m) => ({ id: m.id, name: m.name ?? m.id, created: m.created ?? 0 }))
    .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
}

/** The model to use when none was chosen: the newest Claude Sonnet, else the newest of all. */
export function defaultVisionModel(models: VisionModel[]): string | null {
  const plain = models.filter((m) => !m.id.includes(':'));
  return (plain.find((m) => m.id.startsWith('anthropic/claude-sonnet')) ?? plain[0] ?? models[0])?.id ?? null;
}

/** The current Claude and Gemini vision models, from OpenRouter's live catalogue. */
export async function listVisionModels(): Promise<VisionModel[]> {
  return visionModels((await getJson<{ data?: ModelLike[] }>('/models')).data ?? []);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buf) => `data:${blob.type || 'image/jpeg'};base64,${toBase64(new Uint8Array(buf))}`);
}

export interface VisionRequest {
  prompt: string;
  images: Blob[];
  /** Defaults to the model chosen in Settings. */
  model?: string;
  system?: string;
  maxTokens?: number;
  signal?: AbortSignal;
}

/** Ask a vision model about one or more images; returns its text answer. */
export async function askAboutImages(req: VisionRequest): Promise<string> {
  const model = req.model ?? state.account?.model;
  if (!model) throw new Error('Choose a model in Settings first.');
  const { chatSend } = await import('@openrouter/sdk/funcs/chatSend.js');
  const images = await Promise.all(req.images.map(blobToDataUrl));
  const res = await chatSend(
    await client(),
    {
      chatRequest: {
        model,
        stream: false,
        maxCompletionTokens: req.maxTokens,
        messages: [
          ...(req.system ? [{ role: 'system' as const, content: req.system }] : []),
          {
            role: 'user' as const,
            content: [
              ...images.map((url) => ({ type: 'image_url' as const, imageUrl: { url } })),
              { type: 'text' as const, text: req.prompt },
            ],
          },
        ],
      },
    },
    { signal: req.signal },
  );
  if (!res.ok) throw res.error;
  const content = res.value.choices[0]?.message.content;
  if (typeof content === 'string') return content;
  return (content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('');
}
