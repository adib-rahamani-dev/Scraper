import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './ErrorBoundary';
import './styles.css';
import './clean-ui.css';
import './icon-redesign.css';
import './studio-refresh.css';
import './workspace-design.css';
import './elite-polish.css';
import './pro-design.css';
import './elite-v4.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary label="پنل رادار لید">
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
