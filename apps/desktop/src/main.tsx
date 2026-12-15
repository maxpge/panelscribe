// The entry point of the user interface.

// This import must stay the first import (rule S9).
import './freeze';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AdapterProvider } from './platform/adapter-context';
import { selectAdapter } from './platform/select-adapter';
import { t } from './text';
import { applyColourMode, systemColourMode } from './theme/colour-mode';
import './styles.css';

// Set the colour mode before the first render. Thus the screen does not change colour at start.
applyColourMode(systemColourMode());
document.title = t('app.name');

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no element with the ID "root".');

void selectAdapter().then((adapter) => {
  createRoot(container).render(
    <StrictMode>
      <AdapterProvider adapter={adapter}>
        <App />
      </AdapterProvider>
    </StrictMode>,
  );
});
