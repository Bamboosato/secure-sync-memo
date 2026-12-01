import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { captureLineLaunch } from './lib/lineLink';
import './styles/global.css';

const lineLaunch = captureLineLaunch();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App initialLineLaunch={lineLaunch} />
  </StrictMode>,
);
