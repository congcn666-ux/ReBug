import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RecorderPanel } from '../../src/ui/RecorderPanel.js';
import '../popup/style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RecorderPanel mode="sidepanel" />
  </StrictMode>,
);
