'use client';

import { useState, type ReactNode, type Ref } from 'react';
import type { TurnResult } from '../lib/pal/contracts';

export type CallCaption = { id: string; input?: string; reply: TurnResult };

export default function LiveCall({ assistant, stageRef, media, card, mic, connected, busy, listening, speaking,
  transcript, interim, speech, language, history, onEnd }: {
  assistant: 'VAANI' | 'MAYA'; stageRef: Ref<HTMLElement>; media: ReactNode; card?: ReactNode; mic: ReactNode;
  connected: boolean; busy: boolean; listening: boolean; speaking: boolean; transcript: string; interim: string;
  speech?: TurnResult; language: string; history: CallCaption[]; onEnd: () => void;
}) {
  const [captions, setCaptions] = useState(true);
  const [recap, setRecap] = useState(false);
  const status = !connected ? 'Connecting' : busy ? 'Working' : speaking ? 'Speaking' : listening ? 'Listening' : 'Connected';
  return <section className="live-call" ref={stageRef} aria-label={`${assistant} live call`}>
    {media}
    <div className="live-call-shade" aria-hidden="true" />
    <div className="live-call-top">
      <div className="live-call-identity">
        <strong>{assistant}</strong>
        <span role="status"><i data-online={connected} aria-hidden="true" />{status}</span>
      </div>
      <span className="live-call-brand">Powered by Tavus</span>
    </div>
    {card && <aside className="live-call-card" aria-label="Current action">{card}</aside>}
    <div className="live-call-bottom">
      {captions && (speech?.spoken || interim || transcript) && <div className="live-call-captions" aria-label="Live captions" aria-live="polite">
        {(interim || (transcript && !speech?.spoken)) && <p className={interim ? 'live-caption-interim' : undefined} lang={language}>
          <strong>{interim ? 'You · live' : 'You'}</strong>{interim || transcript}
        </p>}
        {speech?.spoken && <p lang={speech.speechLocale?.split('-x-')[0]}><strong>{assistant}</strong>{speech.spoken}</p>}
      </div>}
      <div className="live-call-controls" role="group" aria-label="Call controls">
        {mic}
        <button type="button" aria-pressed={captions} onClick={() => setCaptions(!captions)}>Captions</button>
        <button type="button" aria-expanded={recap} onClick={() => setRecap(!recap)}>Recap</button>
        <button type="button" className="live-call-end" onClick={onEnd}>End call</button>
      </div>
    </div>
    {recap && <aside className="live-call-recap" aria-label="Call recap">
      <header><h2>Call recap</h2><button type="button" onClick={() => setRecap(false)}>Close</button></header>
      {history.length ? <ol>{history.map(({ id, input, reply }) => <li key={id}>
        {input && <p><strong>You</strong> <span lang={language}>{input}</span></p>}
        <p><strong>{assistant}</strong> <span lang={reply.speechLocale?.split('-x-')[0]}>{reply.spoken}</span></p>
      </li>)}</ol> : <p>Your conversation will appear here.</p>}
    </aside>}
  </section>;
}
