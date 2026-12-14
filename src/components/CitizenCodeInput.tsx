import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, KeyRound, Lock, UserCheck, AlertCircle } from 'lucide-react';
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
 * Automatically prompts for the citizen's Fixed Agent Access Code whenever an
 * Agent Seller enters a CZ they did not originally create.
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
  const { citizens, operatorSession, checkAgentCzAccess } = useCivic();
  const [text, setText] = useState(value);
  const [agentCode, setAgentCode] = useState('');

  // Sync external clears or programmatic pre-fills
  useEffect(() => {
    if (!value) {
      setText('');
      setAgentCode('');
      return;
    }
    const matched = citizens.find(
      (c) => c.docId.toLowerCase() === value.toLowerCase()
    );
    if (matched) {
      // Keep user's typed text if it already resolves to this citizen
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
      return { allowed: true, needsCode: false };
    }
    return checkAgentCzAccess(matchedCitizen, agentCode);
  }, [requireAgentAuth, operatorSession, checkAgentCzAccess, matchedCitizen, agentCode]);

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    const q = nextText.trim().toLowerCase();
    const match = q
      ? citizens.find(
          (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
        ) || null
      : null;

    const resetCode = match?.docId !== matchedCitizen?.docId ? '' : agentCode;
    if (match?.docId !== matchedCitizen?.docId) {
      setAgentCode('');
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
          {matchedCitizen.standing !== 'Good Standing' && (
            <span className="font-mono text-[11px] font-semibold text-rose-700">
              {matchedCitizen.standing}
            </span>
          )}
        </div>
      )}

      {matchedCitizen && accessCheck.needsCode && (
        <div
          className={`rounded-lg border p-3 ${
            accessCheck.allowed
              ? 'border-emerald-200 bg-emerald-50/70'
              : 'border-amber-300 bg-amber-50/80'
          }`}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <KeyRound className="h-3.5 w-3.5 text-amber-700" />
              Citizen Fixed Agent Access Code Required
            </label>
            {accessCheck.allowed ? (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Authorized (Create/Manage Only)
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                <Lock className="h-3.5 w-3.5" />
                Locked
              </span>
            )}
          </div>
          <p className="mb-2 text-[11px] text-slate-600">
            This CZ was created by <span className="font-mono font-semibold">{matchedCitizen.madeByMark}</span>, not your seller ID. Ask the citizen for their fixed Agent Access Code to create or manage items under their name (deleting or changing ownership is blocked for agents).
          </p>
          <input
            type="text"
            value={agentCode}
            onChange={(e) => handleAgentCodeChange(e.target.value)}
            placeholder="e.g. AAC-MAYA-902"
            autoComplete="off"
            spellCheck={false}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          {!accessCheck.allowed && accessCheck.reason && agentCode.trim().length > 0 && (
            <p className="mt-1 text-[11px] font-medium text-rose-700">
              Incorrect Fixed Agent Access Code.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
