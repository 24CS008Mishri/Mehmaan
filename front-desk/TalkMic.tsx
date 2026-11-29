'use client';

import type { Ref } from 'react';

export default function TalkMic({ phase, label, status, onClick, disabled, meter }: {
  phase: 'ready' | 'recording' | 'processing' | 'speaking';
  label: string; status: string; onClick: () => void; disabled?: boolean; meter?: Ref<HTMLButtonElement>;
}) {
  return <div className="talk-control">
    <button ref={meter} className="talk-mic" type="button" data-phase={phase}
      onClick={onClick} disabled={disabled} aria-label={label}>
      <svg aria-hidden="true" width="35" height="35" viewBox="0 0 32 32" fill="none">
        <rect x="12" y="3" width="8" height="15" rx="4" fill="currentColor" />
        <path d="M8 14v2a8 8 0 0 0 16 0v-2M16 24v5m-5 0h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
    <strong aria-hidden="true">{label}</strong>
    <p role="status">{status}</p>
  </div>;
}
