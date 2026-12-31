import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  Send,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { Citizen } from '../types/civic';

interface CitizenCodeInputProps {
  label?: string;
  value: string; // resolved CZ docId (or typed text while editing)
  onChange: (
    citizenDocId: string,
    citizen: Citizen | null,
    agentAuthorized: boolean,
    agentAccessCode: string
  ) => void;
  placeholder?: string;
  requireAgentAuth?: boolean;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
}

/**
 * Plain-text Citizen (CZ) selector with NO dropdown options or datalist.
 * Prompts for the citizen's Fixed Agent Access Code whenever an Agent Seller
 * enters a CZ they did not create, and lets the agent send a 6-digit App Code
 * + verify both codes to unlock permanent access.
 */
export function CitizenCodeInput({
  label = 'Citizen CZ ID or MC Username',
  value,
  onChange,
  placeholder = 'Type CZ ID (e.g. CZ-MC03-1002) or exact MC username',
  requireAgentAuth = true,
  required = false,
  disabled = false,
  helperText,
}: CitizenCodeInputProps) {
  const {
    citizens,
    bankRequests,
    operatorSession,
    checkAgentCzAccess,
    sendAgentAppCode,
    unlockPermanentAgentAccess,
  } = useCivic();
  const [text, setText] = useState(value);
  const [agentCode, setAgentCode] = useState('');
  const [appCode, setAppCode] = useState('');
  const [appBusy, setAppBusy] = useState(false);
  const [permError, setPermError] = useState('');

  // Sync external clears or programmatic pre-fills
  useEffect(() => {
    if (!value) {
      setText('');
      setAgentCode('');
      setAppCode('');
      setPermError('');
      return;
    }
    const matched = citizens.find(
      (c) => c.docId.toLowerCase() === value.toLowerCase()
    );
    if (matched) {
      const curMatch = citizens.find(
        (c) =>
          c.docId.toLowerCase() === text.trim().toLowerCase() ||
          c.username.toLowerCase() === text.trim().toLowerCase()
      );
      if (!curMatch || curMatch.docId !== matched.docId) {
        setText(matched.docId);
      }
    } else if (value !== text) {
      setText(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const matchedCitizen = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return null;
    return (
      citizens.find(
        (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
      ) || null
    );
  }, [text, citizens]);

  const accessCheck = useMemo(() => {
    if (!requireAgentAuth || operatorSession?.type !== 'agent') {
      return { allowed: true, needsCode: false, permanent: true };
    }
    return checkAgentCzAccess(matchedCitizen, agentCode);
  }, [requireAgentAuth, operatorSession, checkAgentCzAccess, matchedCitizen, agentCode]);

  const pendingAppRequest = useMemo(() => {
    if (!matchedCitizen || !operatorSession || operatorSession.type !== 'agent') {
      return null;
    }
    const markLower = operatorSession.officialMark.toLowerCase();
    return (
      bankRequests.find(
        (r) =>
          r.requestType === 'AgentAccess' &&
          r.citizenDocId === matchedCitizen.docId &&
          r.status === 'Pending' &&
          (r.madeByMark || '').toLowerCase() === markLower
      ) || null
    );
  }, [matchedCitizen, operatorSession, bankRequests]);

  // Notify parent automatically when permanent access arrives from Firestore
  const prevAuthRef = useRef<{ czId: string; allowed: boolean } | null>(null);
  useEffect(() => {
    const czId = matchedCitizen?.docId || '';
    const allowed = Boolean(matchedCitizen && accessCheck.allowed);
    if (
      prevAuthRef.current &&
      prevAuthRef.current.czId === czId &&
      prevAuthRef.current.allowed !== allowed &&
      czId
    ) {
      onChange(czId, matchedCitizen, allowed, agentCode);
    }
    prevAuthRef.current = { czId, allowed };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedCitizen?.docId, accessCheck.allowed]);

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    setPermError('');
    const q = nextText.trim().toLowerCase();
    const match = q
      ? citizens.find(
          (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
        ) || null
      : null;

    const changedCitizen = match?.docId !== matchedCitizen?.docId;
    const resetCode = changedCitizen ? '' : agentCode;
    if (changedCitizen) {
      setAgentCode('');
      setAppCode('');
    }
    const auth =
      !requireAgentAuth || operatorSession?.type !== 'agent'
        ? { allowed: true }
        : checkAgentCzAccess(match, resetCode);

    onChange(match ? match.docId : '', match, auth.allowed, resetCode);
  };

  const handleAgentCodeChange = (nextCode: string) => {
    const upper = nextCode.toUpperCase();
    setAgentCode(upper);
    setPermError('');
    const auth =
      !requireAgentAuth || operatorSession?.type !== 'agent'
        ? { allowed: true }
        : checkAgentCzAccess(matchedCitizen, upper);
    onChange(
      matchedCitizen ? matchedCitizen.docId : '',
      matchedCitizen,
      auth.allowed,
      upper
    );
  };

  const handleSendAppCode = async () => {
    if (!matchedCitizen || appBusy) return;
    setPermError('');
    setAppBusy(true);
    try {
      const res = await sendAgentAppCode(matchedCitizen);
      if (!res.ok) {
        setPermError(res.error || 'Could not send App Code.');
      }
    } finally {
      setAppBusy(false);
    }
  };

  const handleUnlockPermanent = async () => {
    if (!matchedCitizen || appBusy) return;
    setPermError('');
    setAppBusy(true);
    try {
      const res = await unlockPermanentAgentAccess(matchedCitizen, agentCode, appCode);
      if (!res.ok) {
        setPermError(res.error || 'Could not verify both codes.');
        return;
      }
      setAppCode('');
      onChange(matchedCitizen.docId, matchedCitizen, true, agentCode);
    } finally {
      setAppBusy(false);
    }
  };

  const isExternalPermanentGrant = Boolean(
    matchedCitizen &&
      operatorSession?.type === 'agent' &&
      requireAgentAuth &&
      accessCheck.allowed &&
      !accessCheck.needsCode &&
      matchedCitizen.madeByMark.toLowerCase() !== operatorSession.officialMark.toLowerCase()
  );

  return (
    <div className="space-y-2">
      <div>
        {label && (
          <label className="mb-1 block text-xs font-medium text-slate-700">
            {label}
            {required && <span className="ml-0.5 text-rose-600">*</span>}
          </label>
        )}
        <input
          type="text"
          value={text}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
        />
        {helperText && !text.trim() && (
          <p className="mt-1 text-[11px] text-slate-500">{helperText}</p>
        )}
      </div>

      {text.trim().length > 0 && !matchedCitizen && (
        <div className="flex items-center gap-1.5 text-xs text-rose-700">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>No Citizen ID (CZ) matched that exact ID or username.</span>
        </div>
      )}

      {matchedCitizen && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-slate-800">
            <UserCheck className="h-3.5 w-3.5 text-blue-700" />
            <span className="font-semibold">{matchedCitizen.username}</span>
            <span className="font-mono text-slate-600">{matchedCitizen.docId}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600">Home: {matchedCitizen.homeAreaCode}</span>
          </div>
          <div className="flex items-center gap-2">
            {isExternalPermanentGrant && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                Permanent Access Active
              </span>
            )}
            {matchedCitizen.standing !== 'Good Standing' && (
              <span className="font-mono text-[11px] font-semibold text-rose-700">
                {matchedCitizen.standing}
              </span>
            )}
          </div>
        </div>
      )}

      {matchedCitizen && accessCheck.needsCode && (
        <div
          className={`rounded-lg border p-3 space-y-2.5 ${
            accessCheck.allowed
              ? 'border-emerald-200 bg-emerald-50/70'
              : 'border-amber-300 bg-amber-50/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <KeyRound className="h-3.5 w-3.5 text-amber-700" />
              Citizen Fixed Agent Access Code Required
            </label>
            {accessCheck.allowed ? (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Session Unlocked (Single-Use)
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                <Lock className="h-3.5 w-3.5" />
                Locked
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600">
            This CZ was created by <span className="font-mono font-semibold">{matchedCitizen.madeByMark}</span>, not your seller ID. Enter their Fixed Agent Access Code for this action, or combine it with a 6-digit App Code for permanent access.
          </p>
          <input
            type="text"
            value={agentCode}
            onChange={(e) => handleAgentCodeChange(e.target.value)}
            placeholder="Fixed Agent Code (e.g. AAC-MAYA-902)"
            autoComplete="off"
            spellCheck={false}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          {!accessCheck.allowed && accessCheck.reason && agentCode.trim().length > 0 && (
            <p className="text-[11px] font-medium text-rose-700">
              Incorrect Fixed Agent Access Code.
            </p>
          )}

          {/* Send App Code + Agent Code -> Unlock Permanent Access */}
          <div className="border-t border-slate-200/80 pt-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-700" />
                Permanent Access (App Code + Fixed Agent Code)
              </span>
              <button
                type="button"
                disabled={appBusy}
                onClick={() => void handleSendAppCode()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white border border-blue-300 rounded-md hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                <span>
                  {appBusy
                    ? 'Sending...'
                    : pendingAppRequest
                    ? `Resend App Code (${pendingAppRequest.docId})`
                    : 'Send App Code to Citizen'}
                </span>
              </button>
            </div>

            {pendingAppRequest && (
              <p className="text-[11px] text-blue-800 font-mono">
                Pending App Code Request {pendingAppRequest.docId} sent — ask {matchedCitizen.username} for the 6-digit code shown in their Bank App / Citizen Portal.
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={appCode}
                onChange={(e) => {
                  setAppCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setPermError('');
                }}
                placeholder="6-digit App Code"
                autoComplete="off"
                className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tracking-[0.14em] sm:tracking-[0.2em] text-slate-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={appBusy || !agentCode.trim() || appCode.trim().length !== 6}
                onClick={() => void handleUnlockPermanent()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Unlock Permanent Access</span>
              </button>
            </div>

            {permError && (
              <p className="text-[11px] font-medium text-rose-700">{permError}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
