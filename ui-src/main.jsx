import React from 'react';
import { createRoot } from 'react-dom/client';
import { createHubBridge } from './bridge.js';
import { App } from './App.jsx';

if (window.chrome?.webview) document.documentElement.dataset.desktop = '';

const bridge = createHubBridge();
const container = document.getElementById('root');

if (container) {
  const root = createRoot(container);
  root.render(<App bridge={bridge} />);
}
