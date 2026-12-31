import React from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Flag,
  Link2,
  Lock,
  RotateCcw,
  ShieldCheck,
  StopCircle,
} from 'lucide-react';
import { LINK_ID_TYPE_CODES, LINK_SYMBOL_META } from '../lib/legalDocs';
import { LegalDocLinkSymbol } from '../types/civic';

interface PhysicalBookRulesPanelProps {
  onOpenLegalDocs?: () => void;
}

const SIX_POINT_GATE = [
  {
    step: '1',
    title: 'Completed Doc ID Entered',
    detail: 'Auto-generated once the physical page is entered online (LG-PHY-...). Write it into the physical book — it cannot be changed later.',
  },
  {
    step: '2',
    title: 'Entered by a Gov Worker in a Gov Office Building (GO)',
    detail: 'All details must be entered into the online Legal Docs page by an authorized Gov Worker attached to a Gov Office Building.',
  },
  {
    step: '3',
    title: "Exact Verbatim Words in Each Person's Sign",
    detail: "Every signer's exact handwritten/entered words from their sign box in the physical book must be typed word-for-word into the digital entry.",
  },
  {
    step: '4',
    title: 'All Linked Docs Listed',
    detail: 'Every related document ID must be listed (signer CZ IDs, property plots, businesses, bank accounts, transactions, bills, cards, passes, etc.).',
  },
  {
    step: '5',
    title: 'Creator ID, Creator Legal Doc ID & Doc APR ID',
    detail: 'Auto-generated and permanently locked once saved online. Copy all three IDs into the physical book page.',
  },
  {
    step: '6',
    title: 'Verified by Owners of ALL Linked Docs',
    detail: 'Every citizen owner verifies in their CZ App, businesses verify in Business/CZ App, and government-owned docs are verified in the Gov Office.',
  },
];

export function PhysicalBookRulesPanel({ onOpenLegalDocs }: PhysicalBookRulesPanelProps) {
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
            <BookOpenCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900">
              Rules for Making a Physical Sign Book
            </h1>
            <p className="text-xs text-slate-600 mt-0.5 break-words">
              Follow every rule below when writing a physical Legal Doc page in a book. A physical sign doc remains{' '}
              <strong className="text-red-700">INVALID</strong> until all requirements and owner verifications are completed at a Gov Office Building.
            </p>
          </div>
        </div>
        {onOpenLegalDocs && (
          <button
            type="button"
            onClick={onOpenLegalDocs}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl cursor-pointer whitespace-nowrap self-start sm:self-auto shrink-0"
          >
            Open Legal Docs →
          </button>
        )}
      </div>

      {/* Section 1: What Must Be Written in the Physical Book */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <BookOpenCheck className="w-4 h-4 text-amber-700 shrink-0" />
          <span>1. Required Page Contents in the Physical Book</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <p className="font-bold text-slate-900">Title &amp; Agreement Terms</p>
            <p className="text-slate-600 break-words">
              Write a clear <strong>Title</strong>, the <strong>Main Terms</strong> (a summary or the full text if short, e.g. &ldquo;I agree to give access to ____ till ____&rdquo;), and optional <strong>Full Terms</strong> if the agreement is long.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <p className="font-bold text-slate-900">Legal Doc Party Type</p>
            <p className="text-slate-600 break-words">
              State whether it is <strong>One Side</strong> (1 signer), <strong>Two Side</strong> (2 signers), or <strong>Multiple / Group</strong> (2+ group members must all sign).
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span>Validity Date / Condition (Required)</span>
            </p>
            <p className="text-slate-600 break-words">
              Must list either an <strong>exact date</strong>, a <strong>text condition</strong> (e.g. &ldquo;till shop construction is completed&rdquo;), or <strong>None</strong> (no expiry).
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <StopCircle className="w-3.5 h-3.5 text-orange-700 shrink-0" />
              <span>Stopping Rules by End Type</span>
            </p>
            <p className="text-slate-600 break-words">
              <strong>None:</strong> Can be stopped with a wait timer.{' '}
              <strong>Exact Date:</strong> Cannot be stopped early (valid until end date).{' '}
              <strong>Text Condition:</strong> Set as stoppable with timer or non-stoppable, and a <strong>selected CZ</strong> must mark it completed to stop access.
            </p>
          </div>
        </div>
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
          <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="break-words">
            <strong>Leave space for Auto-Locked System IDs:</strong> After the Gov Worker enters the page online, copy the auto-generated{' '}
            <strong>Doc ID</strong>, <strong>Creator ID</strong>, <strong>Creator Legal Doc ID</strong>, and <strong>Doc APR ID</strong> back into the physical book. These values are locked and non-changeable.
          </p>
        </div>
      </div>

      {/* Section 2: 6-Point Validity Gate */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>2. The 6 Rules Required to Become FULLY VALID</span>
          </h2>
          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200">
            Remains INVALID until all 6 pass
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {SIX_POINT_GATE.map((item) => (
            <div
              key={item.step}
              className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs"
            >
              <span className="w-6 h-6 rounded-lg bg-slate-900 text-white font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                {item.step}
              </span>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 break-words">{item.title}</p>
                <p className="text-[11px] text-slate-600 mt-0.5 break-words">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Section 3: Linked Docs Single-Entry Format & Symbols */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Link2 className="w-4 h-4 text-indigo-700 shrink-0" />
          <span>3. Linked Docs Entry Rules (Symbols &amp; ID Types)</span>
        </h2>
        <p className="text-xs text-slate-600 break-words">
          Each linked item is written as <strong>one single entry</strong> using:{' '}
          <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-900">
            Symbol → ID Type → CZ ID → Doc ID
          </span>
          . Doc ID is <strong>not needed</strong> when using <code className="font-mono bg-slate-100 px-1 rounded">*#</code> or <code className="font-mono bg-slate-100 px-1 rounded">*-#</code>.
        </p>

        <div className="space-y-2">
          {(['-', '*', '*#', '*-#', '*&_'] as LegalDocLinkSymbol[]).map((sym) => {
            const meta = LINK_SYMBOL_META[sym];
            return (
              <div
                key={sym}
                className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2 text-xs"
              >
                <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border self-start shrink-0 ${meta.badgeClass}`}>
                  {meta.shortLabel}
                </span>
                <span className="text-slate-700 break-words">{meta.hint}</span>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-slate-200 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Valid ID Type Codes
          </p>
          <div className="flex flex-wrap gap-1.5">
            {LINK_ID_TYPE_CODES.map((t) => (
              <span
                key={t.code}
                className="text-[11px] font-mono px-2 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200"
              >
                {t.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Section 4: Safety Protections, Time Windows & Stopping */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>4. Signer Safety, Time Windows &amp; Stopping Rules</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-1">
            <p className="font-bold text-indigo-950 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span>CZ App Sign Pre-Checker</span>
            </p>
            <p className="text-indigo-900/90 break-words">
              Re-enter the exact words you wrote in the physical book inside your CZ App. If they do not match, the system never marks the sign as &ldquo;Fake&rdquo; — it flags the book as <strong>Not Validated / Verification Pending</strong> for review.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-red-50/60 border border-red-200 space-y-1">
            <p className="font-bold text-red-950 flex items-center gap-1.5">
              <Flag className="w-3.5 h-3.5 text-red-700 shrink-0" />
              <span>3-Day &ldquo;Not My Sign&rdquo; Dispute Window</span>
            </p>
            <p className="text-red-900/90 break-words">
              After a physical sign doc is entered into the online system, listed signers have <strong>3 days (72 hours)</strong> to dispute it as &ldquo;Not My Sign&rdquo; from the CZ App.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-1">
            <p className="font-bold text-amber-950 flex items-center gap-1.5">
              <RotateCcw className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>Undo Windows (Sign &amp; Approval Only)</span>
            </p>
            <p className="text-amber-900/90 break-words">
              <strong>Physical Sign Approval</strong> can be undone within <strong>2 hours</strong> (resets verification to Pending). <strong>E-Sign</strong> (CZ App only) can be undone within <strong>1 hour</strong> of signing. Undoing never revokes access or the whole doc.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-orange-50/60 border border-orange-200 space-y-1">
            <p className="font-bold text-orange-950 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
              <span>Stopping a Legal Doc (Wait Timer)</span>
            </p>
            <p className="text-orange-900/90 break-words">
              To make a legal doc <strong>INVALID</strong>, an authorized party must click <strong>Stop</strong> and wait until the doc&apos;s set Stop Wait Time completes. During the countdown it can still be canceled; once the timer ends it becomes INVALID.
            </p>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2">
          <Building2 className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
          <p className="break-words">
            <strong>Privacy &amp; Public Verification:</strong> Anyone can check whether a Legal Doc is valid using <strong>Verify by Full ID</strong>, but only by entering the complete, exact full Doc ID. Partial searching and browsing other people&apos;s documents are disabled.
          </p>
        </div>
      </div>
    </div>
  );
}
