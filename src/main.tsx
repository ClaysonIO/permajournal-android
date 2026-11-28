import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { initOpenRouter } from './lib/openrouter';
import './styles.css';

// Ask the WebView not to evict our database under storage pressure.
void navigator.storage?.persist?.();

// Load the stored OpenRouter key and catch the sign-in callback, whichever screen is showing.
void initOpenRouter();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
