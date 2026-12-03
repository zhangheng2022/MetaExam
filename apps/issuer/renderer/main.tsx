import React from 'react';
import { createRoot } from 'react-dom/client';
import { MetaExamProvider } from '@metaexam/ui';
import { IssuerApp } from '@metaexam/ui/issuer';
import './motion.css';
import type { PermanentIssuerBridge } from '@metaexam/contracts';
declare global {
  interface Window {
    issuer: PermanentIssuerBridge;
  }
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MetaExamProvider>
      <IssuerApp bridge={window.issuer} />
    </MetaExamProvider>
  </React.StrictMode>,
);
