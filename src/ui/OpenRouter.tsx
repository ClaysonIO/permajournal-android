import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  cancelOpenRouterLogin,
  connectOpenRouter,
  defaultVisionModel,
  disconnectOpenRouter,
  getOpenRouterState,
  listVisionModels,
  openRouterKeyInfo,
  setOpenRouterModel,
  subscribeOpenRouter,
  useOpenRouterKey as saveOpenRouterKey,
  type KeyInfo,
  type VisionModel,
} from '../lib/openrouter';

const usd = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

/** Settings section: connect an OpenRouter account and choose the model that will read photos. */
export function OpenRouterSection() {
  const s = useSyncExternalStore(subscribeOpenRouter, getOpenRouterState);
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [models, setModels] = useState<VisionModel[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const connectedKey = s.account?.key;
  useEffect(() => {
    setInfo(null);
    setModels(null);
    setLoadError(null);
    if (!connectedKey) return;
    let stale = false;
    void (async () => {
      try {
        const [i, m] = await Promise.all([openRouterKeyInfo(), listVisionModels()]);
        if (stale) return;
        setInfo(i);
        setModels(m);
        // The first time, settle on a default so later features have a model to call.
        const chosen = getOpenRouterState().account?.model;
        const fallback = defaultVisionModel(m);
        if (!chosen && fallback) await setOpenRouterModel(fallback);
      } catch (e) {
        if (!stale) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      stale = true;
    };
  }, [connectedKey]);

  if (!s.loaded) return null;

  const submitKey = async () => {
    setBusy(true);
    await saveOpenRouterKey(key);
    setBusy(false);
    if (getOpenRouterState().account) {
      setKey('');
      setShowKey(false);
    }
  };

  const disconnect = () => {
    if (window.confirm('Remove the OpenRouter key from this device? You can also delete it at openrouter.ai/settings/keys.')) {
      void disconnectOpenRouter();
    }
  };

  const model = s.account?.model ?? '';

  return (
    <>
      <h3 className="section">AI (OpenRouter)</h3>
      {s.account ? (
        <>
          <dl className="kv">
            <dt>Status</dt>
            <dd>{loadError ? 'Connected, but the key could not be checked' : info ? 'Connected' : 'Checking…'}</dd>
            {info && (
              <>
                <dt>Key</dt>
                <dd>{info.label}</dd>
                <dt>Used</dt>
                <dd>{info.limit === null ? usd(info.usage) : `${usd(info.usage)} of ${usd(info.limit)}`}</dd>
              </>
            )}
            <dt>
              <label htmlFor="or-model">Model for photos</label>
            </dt>
            <dd>
              <select id="or-model" value={model} disabled={!models} onChange={(e) => void setOpenRouterModel(e.target.value)}>
                {!models?.some((m) => m.id === model) && <option value={model}>{model || (models ? 'Choose…' : 'Loading…')}</option>}
                {models?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </dd>
          </dl>
          {loadError && <p className="error small">{loadError}</p>}
          <p className="muted small">The key is stored on this device only. Photos aren't sent anywhere yet.</p>
          <div className="buttons">
            <button className="btn danger" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">
            Connect an OpenRouter account to let Claude or Gemini read your photos in a future version. Signing in creates an API key
            that is stored on this device only.
          </p>
          {s.connecting && <p className="muted small">Waiting for you to approve in the browser…</p>}
          <div className="buttons">
            <button className="btn primary" disabled={busy} onClick={() => void connectOpenRouter()}>
              {s.connecting ? 'Open OpenRouter again' : 'Connect OpenRouter'}
            </button>
            {s.connecting && (
              <button className="btn" onClick={() => void cancelOpenRouterLogin()}>
                Cancel
              </button>
            )}
          </div>
          <button className="link small" onClick={() => setShowKey(!showKey)}>
            {showKey ? 'Hide' : 'Paste an API key instead'}
          </button>
          {showKey && (
            <div className="token-form">
              <input type="password" placeholder="sk-or-v1-…" value={key} autoComplete="off" onChange={(e) => setKey(e.target.value)} />
              <button className="btn" disabled={busy || !key.trim()} onClick={() => void submitKey()}>
                {busy ? 'Checking…' : 'Use this key'}
              </button>
            </div>
          )}
        </>
      )}
      {s.error && <p className="error small">{s.error}</p>}
    </>
  );
}
