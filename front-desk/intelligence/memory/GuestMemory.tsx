'use client';

import { useEffect, useState } from 'react';
import type { TurnResult } from '../../../lib/pal/contracts';
import { memoryRequest, type MemoryView } from './client';
import css from './memory.module.css';

const api = '/api/guest-memory';
export default function GuestMemory({ memory }: { memory?: TurnResult['memory'] }) {
  const [opened, setOpened] = useState(false);
  const [view, setView] = useState<MemoryView>();
  const [item, setItem] = useState('');
  const [language, setLanguage] = useState('en-IN');
  const [quantity, setQuantity] = useState(1);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [delivered, setDelivered] = useState('');
  const [responses, setResponses] = useState<Record<string, string>>({});
  const exposure = memory?.recommendation;
  const exposureId = exposure?.id;
  useEffect(() => {
    if (!exposureId) return;
    const controller = new AbortController();
    void memoryRequest(api, { op: 'delivered', id: exposureId }, controller.signal)
      .then(() => setDelivered(exposureId)).catch(() => undefined);
    return () => controller.abort();
  }, [exposureId]);
  const label = (id: unknown) => view?.catalog.find(row => row.id === id)?.name ?? String(id);
  async function send(input: object, message: string, reload = true) {
    setBusy(true);
    setStatus('');
    try {
      await memoryRequest(api, input);
      if (reload) setView(await memoryRequest<MemoryView>(api));
      setStatus(message);
      return true;
    } catch (error) { setStatus((error as Error).message); return false; }
    finally { setBusy(false); }
  }
  async function open() {
    setOpened(!opened);
    if (!opened) {
      try { setView(await memoryRequest<MemoryView>(api)); }
      catch (error) { setStatus((error as Error).message); }
    }
  }
  return <section className={`${css.panel} ${css.guest}`} aria-label="VAANI stay preferences">
    {memory?.correction && <p>Correction understood. Review the confirmation before placing your order.</p>}
    {exposure && <>
      {exposure.reason && <p>{exposure.reason}</p>}
      {delivered === exposure.id && <div className={css.list} aria-label="Recommendation feedback">
        {exposure.options.map(option => {
          const key = exposure.id + ':' + option.id;
          return <div key={key}><p>{option.name}</p>{responses[key] ? <p>{responses[key]}</p> : <>
            <button type="button" disabled={busy} onClick={async () => {
              if (await send({ op: 'feedback', id: exposure.id, disposition: 'accepted', value: option.id }, 'Feedback saved.', false))
                setResponses(previous => ({ ...previous, [key]: 'Liked' }));
            }}>Like suggestion</button>{' '}
            <button type="button" disabled={busy} onClick={async () => {
              if (await send({ op: 'feedback', id: exposure.id, disposition: 'rejected', value: option.id }, 'Feedback saved.', false))
                setResponses(previous => ({ ...previous, [key]: 'Dismissed' }));
            }}>Dismiss suggestion</button></>}</div>;
        })}
      </div>}
    </>}
    <button type="button" aria-expanded={opened} onClick={() => void open()}>
      {opened ? 'Hide stay preferences' : memory?.review ? 'Preferences and interpretation feedback' : 'Stay preferences'}
    </button>
    {opened && view && <>
      <p className={css.subtle}>VAANI can use preferences and feedback during your current stay.</p>
      <button type="button" disabled={busy} onClick={() => void send({ op: 'consent', enabled: !view.enabled },
        view.enabled ? 'Personalization disabled and stay memory cleared.' : 'Stay personalization enabled.')}>
        {view.enabled ? 'Disable personalization and clear memory' : 'Enable personalization'}
      </button>
      {view.enabled && <>
        <div className={css.toolbar}>
          <label>Preferred item<select value={item} onChange={event => setItem(event.target.value)}>
            <option value="">Choose item</option>{view.catalog.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select></label>
          <button type="button" disabled={busy || !item} onClick={() => void send({ op: 'preference', key: 'item', value: item },
            'Preference updated.')}>Save item preference</button>
          <label>Preferred language<select value={language} onChange={event => setLanguage(event.target.value)}>
            <option value="en-IN">English</option><option value="hi-IN">Hindi</option><option value="gu-IN">Gujarati</option>
            <option value="hi-IN-x-hinglish">Hinglish</option>
          </select></label>
          <button type="button" disabled={busy} onClick={() => void send({ op: 'preference', key: 'language', value: language },
            'Preference updated.')}>Save language preference</button>
        </div>
        {view.memories.filter(row => row.type === 'preference').map(row => <p key={row.id}>
          {row.content.kind === 'language' ? 'Language' : 'Item'} · {label(row.content.value)}{' '}
          <button type="button" disabled={busy} onClick={() => void send({ op: 'delete', id: row.id }, 'Preference deleted.')}>Delete preference</button>
        </p>)}
        {memory?.review && <div>
          <p>Use the item selector above and enter the intended quantity.</p>
          <div className={css.toolbar}><label>Intended quantity<input type="number" min={1} max={99} value={quantity}
            onChange={event => setQuantity(Number(event.target.value))} /></label>
            <button type="button" disabled={!item || busy} onClick={() => void send({ op: 'teach', id: memory.review, item,
              quantity, disposition: 'misunderstood' }, 'Interpretation feedback saved.')}>VAANI misunderstood</button>
            <button type="button" disabled={!item || busy} onClick={() => void send({ op: 'teach', id: memory.review, item,
              quantity, disposition: 'amended' }, 'Changed choice acknowledged.')}>I changed my mind</button></div>
        </div>}
      </>}
    </>}
    {status && <p role="status" className={css.status}>{status}</p>}
  </section>;
}
