'use client';

import { useState, type FormEvent } from 'react';
import ManualSarvamInput from '../../ManualSarvamInput';
import type { Turn } from '../../../lib/pal/contracts';
import { memoryRequest, type CatalogOption } from './client';
import css from './memory.module.css';

type Preview = {
  id: string; status: string; spoken: string; canonical?: string; baseline?: string; influence: boolean;
  intent: { status: string; version?: number }; retrieved?: { id: string; retrieval_reason: string };
};
const url = '/api/core/memory';

export default function Teaching({ catalog, refresh }: { catalog: CatalogOption[]; refresh: (id?: string) => void }) {
  const [text, setText] = useState('');
  const [locale, setLocale] = useState<Turn['locale']>('en-IN');
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [item, setItem] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [voice, setVoice] = useState(false);
  const [preferred, setPreferred] = useState('');
  async function inspect(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      const result = await memoryRequest<Preview>(url, { op: 'preview', text, locale });
      setPreview(result);
      const [nextItem, nextQuantity] = result.canonical?.split(':') ?? [];
      setItem(nextItem ?? '');
      setQuantity(Number(nextQuantity ?? 1));
      refresh(result.retrieved?.id);
    } catch (error) { setPreview(undefined); setStatus(String((error as Error).message)); }
    finally { setBusy(false); }
  }
  async function teach(disposition: 'confirmed' | 'misunderstood' | 'amended') {
    if (!preview || !item) return;
    setBusy(true);
    try {
      const result = await memoryRequest<{ status: string; eligible: boolean; memory?: { id: string } }>(
        url, { op: 'teach', id: preview.id, disposition, item, quantity });
      setStatus(result.status === 'validated' ? 'Correction validated. Repeat the request to inspect retrieval.' :
        result.status === 'amendment' ? 'Amendment recorded for this review.' : 'Interpretation confirmed.');
      refresh(result.memory?.id);
    } catch (error) { setStatus(String((error as Error).message)); }
    finally { setBusy(false); }
  }
  async function savePreference(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const row = await memoryRequest<{ id: string }>(url, { op: 'preference', key: 'item', value: preferred });
      setStatus('Sandbox preference saved.');
      refresh(row.id);
    } catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className={`${css.panel} ${css.teaching}`} aria-label="Teach the Brain">
    <h2>Teach the Brain</h2>
    <p className={css.subtle}>Use a sample hotel request. The sandbox previews VAANI using a synthetic menu and an empty conversation.</p>
    <form className={css.toolbar} onSubmit={inspect}>
      <label className={css.input}>Request<input required value={text} maxLength={160} placeholder="Bring two water bottles"
        onChange={event => setText(event.target.value)} /></label>
      <label>Language<select value={locale} onChange={event => setLocale(event.target.value as Turn['locale'])}>
        <option value="en-IN">English</option><option value="hi-IN">Hindi</option>
        <option value="gu-IN">Gujarati</option><option value="hi-IN-x-hinglish">Hinglish</option>
      </select></label>
      <button disabled={busy || text.trim().length < 2}>Inspect interpretation</button>
      <button type="button" aria-pressed={voice} onClick={() => setVoice(!voice)}>Voice input</button>
    </form>
    {voice && <ManualSarvamInput locale={locale === 'hi-IN-x-hinglish' ? 'hi-IN' : locale} disabled={busy}
      onListening={() => undefined} onSubmit={value => { setText(value.slice(0, 160)); setVoice(false); }} />}
    {preview && <>
      <output><strong>{preview.status === 'pending' ? 'Confirmation preview' : 'VAANI interpretation'}</strong>
        <p>{preview.spoken}</p>
        <p className={css.subtle}>Intent model {preview.intent.status}{preview.intent.version ? ` · version ${preview.intent.version}` : ''}</p>
        {preview.retrieved && <p>{preview.influence ? 'Retrieved correction changed this interpretation.' : 'Retrieved correction agreed with PAL.'}</p>}
      </output>
      <div className={css.toolbar}>
        <label>Canonical item<select value={item} onChange={event => setItem(event.target.value)}><option value="">Choose item</option>
          {catalog.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <label>Quantity<input type="number" min={1} max={99} value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label>
        <button type="button" disabled={busy || preview.canonical !== `${item}:${quantity}`} onClick={() => void teach('confirmed')}>Confirm interpretation</button>
        <button type="button" disabled={busy || !item || preview.canonical === `${item}:${quantity}`}
          onClick={() => void teach('misunderstood')}>Validate correction</button>
        <button type="button" disabled={busy || !item} onClick={() => void teach('amended')}>Record changed choice</button>
      </div>
      <p className={css.subtle}>Correction examples support exact phrase retrieval. Model-fitting eligibility requires review and usable training features.</p>
    </>}
    <form className={css.toolbar} onSubmit={savePreference}>
      <label>Sandbox preferred item<select value={preferred} onChange={event => setPreferred(event.target.value)}>
        <option value="">Choose item</option>
        {catalog.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      <button disabled={busy || !preferred}>Save sandbox preference</button>
    </form>
    <p role="status" className={css.status}>{status}</p>
  </section>;
}
