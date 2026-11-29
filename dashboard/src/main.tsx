import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { interceptLinks } from './lib/util';
// Recap's type, served from the dashboard itself (no font service sees who opens it).
import '@fontsource-variable/inter';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';

interceptLinks();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
