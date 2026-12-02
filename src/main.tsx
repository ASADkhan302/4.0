import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { initButtonRippleEngine } from './lib/buttonAnimations';
import { initDesktopHostGuards } from './services/desktopHostBridge';
import './index.css';

// Initialize native Windows WebView2 keyboard & context-menu guards
initDesktopHostGuards();

// Initialize global premium button micro-interactions
initButtonRippleEngine();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
