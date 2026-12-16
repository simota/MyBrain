import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './App.css';
import './structure.css';
import { loadDesktopRuntimeConfig } from './lib/desktopRuntime';

async function bootstrap() {
  await loadDesktopRuntimeConfig();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
