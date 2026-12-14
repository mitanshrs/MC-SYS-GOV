/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CivicProvider, useCivic } from './context/CivicContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PortalEntry } from './components/PortalEntry';
import { CitizenPortal } from './components/CitizenPortal';
import { GovToolsPortal } from './components/GovToolsPortal';

function RegistryShell() {
  const { activeCitizen, operatorSession, toast } = useCivic();

  return (
    <>
      {operatorSession ? (
        <GovToolsPortal />
      ) : activeCitizen ? (
        <CitizenPortal />
      ) : (
        <PortalEntry />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 text-xs font-medium rounded-lg border shadow-sm transition-all ${
            toast.tone === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : toast.tone === 'error'
              ? 'bg-red-50 text-red-900 border-red-200'
              : 'bg-white text-slate-900 border-slate-200'
          }`}
        >
          {toast.message}
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CivicProvider>
        <RegistryShell />
      </CivicProvider>
    </ErrorBoundary>
  );
}
