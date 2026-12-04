import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import type {BeforeInstallPromptEvent} from './hooks/usePWAInstall.ts';

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__ttuDeferredInstallPrompt = e as BeforeInstallPromptEvent;
});

registerSW({
  immediate: true,
});

createRoot(document.getElementById('root')!).render(<App />);
