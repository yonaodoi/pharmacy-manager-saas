import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initInstallPrompt } from './lib/install';
import { applyTheme, deviceTheme } from './lib/theme';
import { applyAppIcon, getAppIcon } from './lib/appIcon';

initInstallPrompt();
// Apply this device's colour theme before the first paint (the pharmacy theme follows once settings load).
try { applyTheme(deviceTheme() || localStorage.getItem('pm-theme-pharmacy')); } catch { applyTheme(null); }
try { applyAppIcon(getAppIcon()); } catch { /* ignore */ }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
