'use client';

import FoodFactsFields, { readFoodFacts } from './FoodFactsFields';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { formatINR } from '../lib/billing';
import {
  adjustedQuantity, canDeleteItem, defaultItemDetails, inventoryFor, isWhole, parsePrice,
  type InventoryItem, type ItemDetails, type Movement,
} from '../lib/inventory';
import { useStore } from '../lib/store';
import type { InventoryCommand } from '../lib/voice/inventory-command';
import { FolioDialog, orderRef, timestamp } from './RoomBilling';

const now = () => new Date().toISOString();
const levels = ['All items', 'Low stock', 'Sold out', 'Paused', 'Archived'] as const;
type Filter = (typeof levels)[number];
const low = (item: InventoryItem) => item.availability === 'active' && item.quantity > 0 && item.quantity <= item.lowStock;
const sold = (item: InventoryItem) => item.availability === 'active' && !item.quantity;
const labels = { receive: 'Receive stock', wastage: 'Record wastage', correct: 'Correct count' } as const;
const activityNames = {
  opening: 'Opening stock', receive: 'Stock received', wastage: 'Wastage recorded', correct: 'Count corrected',
  price: 'Price changed', order: 'Reserved for order', return: 'Returned from cancellation', amendment: 'Order amended',
};
const qty = (quantity: number, unit: string) => `${quantity} ${quantity === 1 ? unit : unit + 's'}`;

function Availability({ item }: { item: InventoryItem }) {
  const status = item.availability === 'archived' ? 'Archived' : item.availability === 'paused' ? 'Paused' :
    sold(item) ? 'Sold out' : low(item) ? 'Low stock' : 'Available';
  const tone = status === 'Available' ? 'paid' : status === 'Sold out' || status === 'Low stock' ? 'choice' : 'void';
  return <span className={`folio-status folio-status-${tone}`}>
    <span aria-hidden="true">{status === 'Available' ? '✓' : tone === 'choice' ? '!' : '‖'}</span>{status}
  </span>;
}

function ItemForm({ item, onSaved }: { item?: InventoryItem; onSaved: (id: string) => void }) {
  const { dispatch } = useStore();
  const [error, setError] = useState('');
  const [id] = useState(() => item?.id ?? `item-${crypto.randomUUID()}`);
  return <form className="folio-flow" onSubmit={async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (field: string) => String(data.get(field) ?? '').trim();
    const pricePaise = parsePrice(text('price'));
    const lowStock = Number(text('lowStock'));
    const quantity = Number(text('quantity'));
    if (pricePaise === undefined || !isWhole(lowStock) || !isWhole(quantity)) {
      setError('Enter a valid price and whole-unit quantities.');
      return;
    }
    const foodFacts = readFoodFacts(data);
    if (foodFacts === undefined) {
      setError('Enter a verified source and review date for the food information.');
      return;
    }
    const details: ItemDetails = {
      id, englishName: text('name'), category: text('category'),
      hindiName: item?.hindiName, unit: text('unit'), pricePaise, lowStock,
      aliases: text('aliases').split(',').map((entry) => entry.trim()).filter(Boolean),
      foodFacts,
    };
    const action = item ? { kind: 'edit' as const, item: details, revision: item.revision, at: now() } :
      { kind: 'create' as const, item: details, quantity, at: now() };
    if (await dispatch({ type: 'INVENTORY', action })) {
      setError('');
      onSaved(details.id);
    } else setError('Could not save the item. Check the fields and try again.');
  }}>
    <label className="field">Item name<input className="input" name="name" defaultValue={item?.englishName} required maxLength={80} /></label>
    <div className="inventory-fields">
      <label className="field">Category<input className="input" name="category" list="inventory-categories" defaultValue={item?.category} required maxLength={80} /></label>
      <label className="field">Unit<input className="input" name="unit" placeholder="bottle" defaultValue={item?.unit} required maxLength={80} /></label>
      <label className="field">Selling price (₹)<input className="input" name="price" type="number" min="0" step="0.01" required defaultValue={(item?.pricePaise ?? 0) / 100} /></label>
      <label className="field">Low-stock threshold<input className="input" name="lowStock" type="number" min="0" step="1" defaultValue={item?.lowStock ?? 2} required /></label>
      {!item && <label className="field">Opening quantity<input className="input" name="quantity" type="number" min="0" step="1" defaultValue="0" required /></label>}
    </div>
    <datalist id="inventory-categories">{['Beverage', 'Snack', 'Meal', 'Bedding', 'Toiletry'].map((name) => <option key={name} value={name} />)}</datalist>
    <label className="field">Spoken aliases <small>Separate aliases with commas.</small>
      <input className="input" name="aliases" defaultValue={item?.aliases.join(', ')} />
    </label>
    <FoodFactsFields facts={item?.foodFacts} />
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn folio-primary">{item ? 'Save details' : 'Create item'}</button>
  </form>;
}

function MovementPreview({ item, movement, price }: { item: InventoryItem; movement?: Movement; price?: number }) {
  const after = adjustedQuantity(item.quantity, movement);
  return <div className="inventory-preview">
    {movement && <p>
      {movement.kind === 'correct' ? `${item.quantity} recorded → ${qty(after, item.unit)} counted` :
        `${item.quantity} on hand ${movement.kind === 'receive' ? '+' : '−'} ${movement.quantity} ${movement.kind === 'receive' ? 'received' : 'wasted'} = ${qty(after, item.unit)}`}
    </p>}
    {price !== undefined && <p>Selling price {formatINR(item.pricePaise)} → {formatINR(price)}</p>}
  </div>;
}

function MovementForm({ item, initial, onSaved }: { item: InventoryItem; initial: Movement['kind']; onSaved: () => void }) {
  const { dispatch, getState } = useStore();
  const [kind, setKind] = useState(initial);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const movement = { kind, quantity: Number(amount) };
  const valid = amount !== '' && isWhole(movement.quantity) && (kind === 'correct' || movement.quantity > 0) &&
    isWhole(adjustedQuantity(item.quantity, movement));
  return <form className="folio-flow" onSubmit={async (event) => {
    event.preventDefault();
    if (!valid) return;
    if (inventoryFor(getState()).items[item.id]?.revision !== item.revision) {
      setError('Stock changed. Review the updated quantity before saving.');
      return;
    }
    if (!await dispatch({ type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision, movement, reason, at: now(), source: 'Staff dashboard' } })) {
      setError('Could not save the stock movement.');
      return;
    }
    setAmount('');
    setReason('');
    setError('');
    onSaved();
  }}>
    <div className="inventory-fields">
      <label className="field">Stock action<select className="input" value={kind} onChange={(event) => setKind(event.target.value as Movement['kind'])}>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="field">{kind === 'correct' ? 'Actual quantity' : 'Quantity'}<input className="input" type="number" min={kind === 'correct' ? 0 : 1}
        step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
    </div>
    {kind !== 'receive' && <label className="field">Reason<input className="input" value={reason} required maxLength={160}
      onChange={(event) => setReason(event.target.value)} /></label>}
    {amount !== '' && <MovementPreview item={item} movement={movement} />}
    {amount !== '' && !valid && <p role="status">Enter a whole-unit change that keeps stock at zero or above.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn folio-primary" disabled={!valid || (kind !== 'receive' && !reason.trim())}>{labels[kind]}</button>
  </form>;
}

function ItemDrawer({ item, receiving, onClose }: { item: InventoryItem; receiving: boolean; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState('');
  const inventory = inventoryFor(state);
  const canDelete = canDeleteItem(inventory, item.id, new Set(state.orders.flatMap(({ items }) => items)));
  const activity = inventory.activity.filter(({ itemId }) => itemId === item.id).slice().reverse();
  async function changeAvailability(availability: InventoryItem['availability']) {
    if (await dispatch({ type: 'INVENTORY', action: { kind: 'availability', id: item.id, revision: item.revision, availability } })) {
      setNotice(availability === 'active' ? 'Item is available for sale.' : availability === 'paused' ? 'Sales paused.' : 'Item archived.');
    }
  }
  return <div className="folio-flow">
    <header><h2>{item.englishName}</h2><p>{item.category} · {item.unit} · {item.pricePending ? 'Price not set' : formatINR(item.pricePaise)}</p></header>
    <div className="inventory-drawer-summary">
      <strong key={item.quantity} className="inventory-number">{qty(item.quantity, item.unit)} on hand</strong><Availability item={item} />
    </div>
    {item.availability !== 'archived' && <section className="inventory-section">
      <h3>Stock movement</h3>
      <MovementForm key={receiving ? 'receive' : 'adjust'} item={item} initial="receive" onSaved={() => setNotice('Stock movement recorded.')} />
    </section>}
    <details className="inventory-section"><summary>Edit item details and price</summary>
      <ItemForm key={item.revision} item={item} onSaved={() => setNotice('Item details saved.')} />
    </details>
    <div className="folio-choices">
      {item.availability === 'archived' ? <button type="button" className="btn folio-secondary" onClick={() => changeAvailability('active')}>Restore item</button> :
        <>
          <button type="button" className="btn folio-secondary" onClick={() => changeAvailability(item.availability === 'active' ? 'paused' : 'active')}>
            {item.availability === 'active' ? 'Pause sales' : 'Resume sales'}
          </button>
          <button type="button" className="btn folio-secondary" onClick={() => changeAvailability('archived')}>Archive item</button>
        </>}
      {canDelete && !confirmDelete && <button type="button" className="btn folio-secondary" onClick={() => setConfirmDelete(true)}>Delete unused item</button>}
    </div>
    {confirmDelete && canDelete && <div className="folio-flow">
      <p>Permanently delete {item.englishName}?</p>
      <div className="folio-choices">
        <button type="button" className="btn folio-primary" onClick={async () => {
          if (await dispatch({ type: 'INVENTORY', action: { kind: 'delete', id: item.id, revision: item.revision } })) onClose();
        }}>Confirm permanent deletion</button>
        <button type="button" className="btn folio-secondary" onClick={() => setConfirmDelete(false)}>Keep item</button>
      </div>
    </div>}
    {notice && <p role="status">{notice}</p>}
    <section className="inventory-section">
      <h3>Recent activity</h3>
      {activity.length ? <ol className="folio-ledger inventory-history">{activity.map((entry) => <li className="folio-line" key={entry.id}>
        <div>
          <strong>{activityNames[entry.kind]}</strong>
          <small>{entry.source} · {timestamp(entry.at)} IST</small>
          {entry.orderId && <small title={entry.orderId}><Link
            href={`?view=staff&tab=orders&stockOrder=${encodeURIComponent(entry.orderId)}`}
            prefetch={false} onNavigate={(event) => {
              event.preventDefault();
              const params = new URLSearchParams(window.location.search);
              params.set('tab', 'orders');
              params.set('view', 'staff');
              params.set('stockOrder', entry.orderId!);
              onClose();
              window.history.pushState(null, '', `?${params.toString()}`);
            }}>Order {orderRef(entry.orderId)}</Link></small>}
          {entry.reason && <small>{entry.reason}</small>}
        </div>
        <span>{entry.kind === 'price' ? `${formatINR(entry.oldPrice!)} → ${formatINR(entry.newPrice!)}` :
          `${entry.before} ${entry.change >= 0 ? '+' : '−'} ${Math.abs(entry.change)} = ${entry.after}`}</span>
      </li>)}</ol> : <p>No stock or price changes recorded.</p>}
    </section>
  </div>;
}

function Transcript({ text }: { text: string }) {
  return <div className="inventory-preview"><small>Transcript</small><p style={{ whiteSpace: 'pre-wrap' }}>{text}</p></div>;
}

function CreateVoicePreview({ item, transcript, onClose, onSaved }: {
  item: Extract<InventoryCommand, { kind: 'create' }>['item']; transcript: string;
  onClose: () => void; onSaved: (message: string) => void;
}) {
  const { dispatch } = useStore();
  const [error, setError] = useState('');
  const id = useRef('');
  return <FolioDialog label="Create item preview" closeLabel="Cancel preview" onClose={onClose} ignoreRepeatedClicks>
    <form className="folio-flow" onSubmit={async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const name = String(form.get('name') ?? '').trim();
      const pricePaise = parsePrice(String(form.get('price') ?? ''));
      const quantity = Number(form.get('quantity'));
      if (!name || pricePaise === undefined || !isWhole(quantity)) return;
      id.current ||= `item-${crypto.randomUUID()}`;
      if (await dispatch({ type: 'INVENTORY', action: {
        kind: 'create', item: { ...defaultItemDetails, id: id.current, englishName: name, pricePaise, aliases: [] },
        quantity, at: now(), source: 'Staff voice',
      } })) {
        onSaved(`Created ${name}.`);
        onClose();
      } else setError('This name already exists or the item could not be saved. Review the details.');
    }}>
      <h2>Create item</h2>
      <Transcript text={transcript} />
      <label className="field">Item name<input className="input" name="name" defaultValue={item.name} required maxLength={80} /></label>
      <div className="inventory-fields">
        <label className="field">Selling price (₹)<input className="input" name="price" type="number" min="0" step="0.01" defaultValue={item.pricePaise / 100} required /></label>
        <label className="field">Opening stock<input className="input" name="quantity" type="number" min="0" step="1" defaultValue={item.quantity} required /></label>
      </div>
      <p>{defaultItemDetails.category} · {defaultItemDetails.unit}</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn folio-primary">Confirm create item</button>
      <button type="button" className="btn folio-secondary" onClick={onClose}>Cancel</button>
    </form>
  </FolioDialog>;
}

function ChangeVoicePreview({ command, transcript, onClose, onSaved }: {
  command: Extract<InventoryCommand, { kind: 'preview' }>; transcript: string; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { state, getState, dispatch } = useStore();
  const items = inventoryFor(state).items;
  const [target, setTarget] = useState(() => command.ids.length === 1 ? items[command.ids[0]] : undefined);
  const [reason, setReason] = useState(command.plan.reason);
  const [kind, setKind] = useState<Movement['kind'] | ''>(command.plan.movement?.kind ?? '');
  const [amount, setAmount] = useState(String(command.plan.movement?.quantity ?? ''));
  const [price, setPrice] = useState(command.plan.pricePaise === undefined ? '' : String(command.plan.pricePaise / 100));
  const movement = kind && amount.trim() ? { kind, quantity: Number(amount) } : undefined;
  const pricePaise = parsePrice(price);
  const latest = target && items[target.id];
  const stale = target && latest && latest.revision !== target.revision;
  const valid = target && latest && latest.availability !== 'archived' && !stale && isWhole(adjustedQuantity(target.quantity, movement)) &&
    (!kind || movement && isWhole(movement.quantity) && (movement.kind === 'correct' || movement.quantity > 0)) &&
    (!price.trim() || pricePaise !== undefined) && Boolean(movement || pricePaise !== undefined) &&
    (!movement || movement.kind === 'receive' || Boolean(reason.trim()));
  const [error, setError] = useState('');
  return <FolioDialog label="Inventory voice preview" closeLabel="Cancel preview" onClose={onClose} ignoreRepeatedClicks>
    <div className="folio-flow">
      <h2>{target ? 'Review inventory change' : 'Which item did you mean?'}</h2>
      <Transcript text={transcript} />
      {!target && <div className="folio-choices">{command.ids.map((id) => items[id] && <button type="button" className="btn folio-secondary"
        key={id} onClick={() => setTarget(items[id])}>{items[id].englishName} · {items[id].category}</button>)}</div>}
      {target && <>
        <strong>{target.englishName}{movement ? ` · ${labels[movement.kind]}` : ''}</strong>
        <MovementPreview item={target} movement={movement} price={pricePaise} />
        <div className="inventory-fields">
          <label className="field">Stock action<select className="input" value={kind}
            onChange={(event) => setKind(event.target.value as Movement['kind'] | '')}>
            <option value="">No quantity change</option>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {kind && <label className="field">Quantity<input className="input" type="number" min={kind === 'correct' ? 0 : 1} step="1"
            value={amount} onChange={(event) => setAmount(event.target.value)} /></label>}
          <label className="field">New selling price (₹)<input className="input" type="number" min="0" step="0.01" value={price}
            onChange={(event) => setPrice(event.target.value)} /></label>
        </div>
        {movement && movement.kind !== 'receive' && <label className="field">Reason<input className="input" value={reason}
          onChange={(event) => setReason(event.target.value)} maxLength={160} /></label>}
        {stale && <div className="folio-flow"><p role="status">The item changed. Refresh the preview to see the latest count and price.</p>
          <button type="button" className="btn folio-secondary" onClick={async () => { setTarget(latest); setError(''); }}>Refresh preview</button></div>}
        {!latest || latest.availability === 'archived' ? <p role="status">This item is unavailable for inventory changes.</p> : null}
        {adjustedQuantity(target.quantity, movement) < 0 && <p role="alert">This would take stock below zero.</p>}
        <button type="button" className="btn folio-primary" disabled={!valid} onClick={async () => {
          const current = inventoryFor(getState()).items[target.id];
          if (!current || current.revision !== target.revision) {
            setError('The item changed. Review a refreshed preview before confirming.');
            return;
          }
          if (await dispatch({ type: 'INVENTORY', action: {
            kind: 'adjust', id: target.id, revision: target.revision, movement, pricePaise, reason, at: now(), source: 'Staff voice',
          } })) {
            onSaved(`Recorded the change for ${target.englishName}.`);
            onClose();
          } else setError('No inventory change was recorded. Check the preview.');
        }}>Confirm change</button>
      </>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="btn folio-secondary" onClick={onClose}>Cancel</button>
    </div>
  </FolioDialog>;
}

export function InventoryVoicePreview({ command, ...props }: {
  command: Extract<InventoryCommand, { kind: 'preview' | 'create' }>; transcript: string;
  onClose: () => void; onSaved: (message: string) => void;
}) {
  return command.kind === 'create' ? <CreateVoicePreview item={command.item} {...props} /> :
    <ChangeVoicePreview command={command} {...props} />;
}

export default function InventoryOperations({ voice, openItem }: { voice: ReactNode; openItem?: { id: string; at: number } }) {
  const { state } = useStore();
  const items = Object.values(inventoryFor(state).items).sort((a, b) => a.englishName.localeCompare(b.englishName));
  const [filter, setFilter] = useState<Filter>('All items');
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<{ at?: number; drawer?: { kind: 'add' | 'receive' | 'item'; id?: string } }>({});
  const drawer = openItem && openItem.at !== selection.at ? { kind: 'item' as const, id: openItem.id } : selection.drawer;
  function setDrawer(drawer?: typeof selection.drawer) { setSelection({ at: openItem?.at, drawer }); }
  const [notice, setNotice] = useState('');
  const matches: Record<Filter, (item: InventoryItem) => boolean> = {
    'All items': (item) => item.availability !== 'archived', 'Low stock': low, 'Sold out': sold,
    Paused: (item) => item.availability === 'paused', Archived: (item) => item.availability === 'archived',
  };
  const item = drawer?.id ? items.find(({ id }) => id === drawer.id) : undefined;
  const visible = items.filter((item) => matches[filter](item) &&
    [item.englishName, item.category, ...item.aliases].some((label) => label.toLowerCase().includes(query.trim().toLowerCase())));
  return <div className="folio inventory">
    <section className="folio-card inventory-toolbar" aria-label="Inventory actions">
      <div><h2>Inventory and pricing</h2><p>Manage the items guests can order.</p></div>
      <div className="folio-choices">
        <button type="button" className="btn folio-primary" onClick={() => setDrawer({ kind: 'add' })}>Add item</button>
        <button type="button" className="btn folio-secondary" onClick={() => setDrawer({ kind: 'receive' })}>Receive stock</button>
      </div>
    </section>
    <section className="folio-card folio-flow" aria-label="Inventory voice actions">
      <h2>Voice stock actions</h2><p>Try “Add 20 cups of chai”. Review the change before confirming.</p>{voice}
    </section>
    <section className="folio-card folio-flow" aria-label="Inventory list">
      <div className="inventory-filters">{levels.map((level) => <button type="button" className="btn folio-secondary"
        key={level} aria-pressed={filter === level} onClick={() => setFilter(level)}>
        {level} <strong>{items.filter(matches[level]).length}</strong>
      </button>)}</div>
      <label className="field">Search inventory<input className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {notice && <p role="status">{notice}</p>}
      {visible.length ? <ul className="folio-ledger inventory-list">{visible.map((entry) => <li key={entry.id}>
        <div className="inventory-name"><strong>{entry.englishName}</strong><small>{entry.category}</small></div>
        <span className="inventory-price">{entry.pricePending ? 'Price not set' : formatINR(entry.pricePaise)}</span>
        <span className="inventory-number">{qty(entry.quantity, entry.unit)}</span>
        <Availability item={entry} />
        <button type="button" className="btn folio-secondary" aria-label={`Manage ${entry.englishName}`}
          onClick={() => setDrawer({ kind: 'item', id: entry.id })}>Manage</button>
      </li>)}</ul> : <p>No items match this view.</p>}
    </section>
    {drawer && <FolioDialog className="inventory-drawer" label={drawer.kind === 'add' ? 'Add item' : item ? `Manage ${item.englishName}` : 'Receive stock'}
      onClose={() => setDrawer(undefined)} closeLabel="Close inventory drawer">
      {drawer.kind === 'add' ? <div className="folio-flow">
        <h2>Add item</h2><ItemForm onSaved={(id) => { setDrawer({ kind: 'item', id }); setNotice('New item added.'); }} />
      </div> : item ? <ItemDrawer key={item.id} item={item} receiving={drawer.kind === 'receive'} onClose={() => setDrawer(undefined)} /> :
        <div className="folio-flow"><h2>Receive stock</h2>
          <label className="field">Item to receive<select className="input" defaultValue="" onChange={(event) =>
            setDrawer({ kind: 'receive', id: event.target.value })}>
            <option value="">Choose an item</option>
            {items.filter(({ availability }) => availability !== 'archived').map(({ id, englishName }) => <option key={id} value={id}>{englishName}</option>)}
          </select></label>
        </div>}
    </FolioDialog>}
  </div>;
}
