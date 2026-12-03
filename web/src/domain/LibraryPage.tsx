import { useState } from 'react';
import { recordsOf, type RecordTypes, type SyncedRecord } from '../cloud/sync';
import type { CloudData } from '../cloud/useSync';
import { dateInput, epochDay, localDate } from './dates';
import { Editor, field } from './Editor';

type Item = RecordTypes['libraryItems'];
const kinds = { MOVIE: 'Movie', SERIES: 'Series', GAME: 'Game', BOOK: 'Book' } as const;
const states = { PLANNED: 'Planned', ACTIVE: 'In progress', COMPLETED: 'Completed', ON_HOLD: 'On hold', DROPPED: 'Dropped' } as const;

function libraryStatus(kind: Item['kind'], status: Item['status']) {
  if (status === 'ACTIVE') return { MOVIE: 'Watching', SERIES: 'Watching', GAME: 'Playing', BOOK: 'Reading' }[kind];
  if (status === 'PLANNED') return { MOVIE: 'Watchlist', SERIES: 'Watchlist', GAME: 'Backlog', BOOK: 'Want to read' }[kind];
  return states[status];
}

function itemProgress(item: Item) {
  if (item.kind === 'GAME' && item.completionPercent !== null) return `${item.completionPercent}%`;
  if (item.kind === 'SERIES' && item.season !== null) {
    return `Season ${item.season}${item.episode !== null ? ` · Episode ${item.episode}` : ''}`;
  }
  if (item.total !== null) return `${item.progress}/${item.total}`;
  return item.progress ? String(item.progress) : '';
}

function optionalNumber(values: FormData, name: string) {
  const value = field(values, name);
  return value === '' ? null : Number(value);
}

function optionalDate(values: FormData, name: string) {
  const value = field(values, name);
  return value ? epochDay(value) : null;
}

export function LibraryPage({ cloud }: { cloud: CloudData }) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [editor, setEditor] = useState<SyncedRecord<'libraryItems'> | 'new' | null>(null);
  const items = recordsOf(cloud.snapshot, 'libraryItems').filter(({ data }) => (
    (!kind || data.kind === kind) && (!status || data.status === status) &&
    (!favorites || data.favorite) && [data.title, data.subtitle, data.author].some((text) => (
      text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    ))
  )).sort((a, b) => b.data.updatedAtMillis - a.data.updatedAtMillis);
  const blocked = cloud.status !== 'Synced' || cloud.retryable;

  return (
    <div className="domain-stack">
      <div className="domain-toolbar">
        <label>Search<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Type<select aria-label="Filter by media type" value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">All types</option>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Status<select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label><input type="checkbox" checked={favorites} onChange={(event) => setFavorites(event.target.checked)} /> Favorites</label>
        <button className="primary-button ms-auto" onClick={() => setEditor('new')} disabled={blocked}>New item</button>
      </div>
      <section className="panel domain-list">
        <header className="domain-heading"><h2>Collection</h2></header>
        {items.length === 0 && <p className="domain-empty">No matching items.</p>}
        <ul>{items.map((item) => {
          const { data } = item;
          const details = [kinds[data.kind], libraryStatus(data.kind, data.status), data.author || data.subtitle];
          return (
            <li key={item.id} className="domain-row">
              <div>
                <strong>{data.title}</strong>
                <p>{details.filter(Boolean).join(' · ')}{data.favorite && ' · Favorite'}</p>
              </div>
              <span className="domain-number">{itemProgress(data)}</span>
              <button className="secondary-button" aria-label={`Edit ${data.title}`} disabled={blocked}
                onClick={() => setEditor(item)}>Edit</button>
            </li>
          );
        })}</ul>
      </section>
      {editor && <LibraryEditor cloud={cloud} current={editor === 'new' ? undefined : editor} close={() => setEditor(null)} />}
    </div>
  );
}

function LibraryEditor({ cloud, current, close }: {
  cloud: CloudData; current?: SyncedRecord<'libraryItems'>; close: () => void;
}) {
  const existing = current?.data;
  const [kind, setKind] = useState<Item['kind']>(existing?.kind ?? 'BOOK');
  const progressLabel = { MOVIE: 'Minutes watched', SERIES: 'Episodes watched', GAME: 'Legacy progress', BOOK: 'Pages read' }[kind];
  const totalLabel = { MOVIE: 'Total minutes', SERIES: 'Total episodes', GAME: 'Legacy total', BOOK: 'Total pages' }[kind];

  return (
    <Editor
      title={existing ? 'Edit library item' : 'New library item'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      remove={current && (() => cloud.save({
        kind: 'libraryItems', id: current.id, action: 'delete', expectedRevision: current.revision,
      }))}
      submit={(values) => {
        const status = field(values, 'status') as Item['status'];
        const today = epochDay(localDate());
        const start = optionalDate(values, 'started');
        const finish = optionalDate(values, 'completed');
        const progress = optionalNumber(values, 'progress') ?? existing?.progress ?? 0;
        const total = values.has('total') ? optionalNumber(values, 'total') : existing?.total ?? null;
        if (total !== null && progress > total) throw new Error('Progress cannot exceed the total.');
        const startedEpochDay = start ?? (status === 'ACTIVE' && existing?.status !== 'ACTIVE' && existing?.startedEpochDay == null
          ? Math.min(today, finish ?? today) : null);
        const completedEpochDay = finish ?? (status === 'COMPLETED' && existing?.status !== 'COMPLETED' && existing?.completedEpochDay == null
          ? Math.max(today, startedEpochDay ?? today) : null);
        if (startedEpochDay !== null && completedEpochDay !== null && completedEpochDay < startedEpochDay) {
          throw new Error('Completion date cannot be before the start date.');
        }
        const data: Item = {
          title: field(values, 'title'), subtitle: field(values, 'subtitle'), kind, status, progress, total,
          description: field(values, 'description'), notes: field(values, 'notes'),
          releaseYear: optionalNumber(values, 'year'), rating: optionalNumber(values, 'rating'),
          updatedAtMillis: Date.now(), addedAtMillis: existing?.addedAtMillis ?? Date.now(),
          startedEpochDay, completedEpochDay, favorite: field(values, 'favorite') === 'on',
          provider: existing?.provider ?? null, providerId: existing?.providerId ?? null,
          season: optionalNumber(values, 'season'), episode: optionalNumber(values, 'episode'),
          totalSeasons: optionalNumber(values, 'totalSeasons'),
          platform: field(values, 'platform') as Item['platform'],
          hoursPlayedMinutes: optionalNumber(values, 'minutes'),
          completionPercent: optionalNumber(values, 'percent'), author: field(values, 'author'),
          isbn: field(values, 'isbn'),
        };
        return cloud.save({
          kind: 'libraryItems', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null, data,
        });
      }}
    >
      <label>Title<input name="title" defaultValue={existing?.title} maxLength={8192} required /></label>
      <label>Subtitle<input name="subtitle" defaultValue={existing?.subtitle} maxLength={8192} /></label>
      <div className="form-columns">
        {existing ? <p>{kinds[kind]}</p> : (
          <label>Type<select aria-label="Media type" value={kind} onChange={(event) => setKind(event.target.value as Item['kind'])}>
            {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        )}
        <label>Status<select name="status" aria-label="Status" defaultValue={existing?.status ?? 'PLANNED'}>
          {(Object.keys(states) as Item['status'][]).map((value) => (
            <option key={value} value={value}>{libraryStatus(kind, value)}</option>
          ))}
        </select></label>
      </div>
      <div className="form-columns">
        <label>Release year<input name="year" type="number" min="1" max="9999" defaultValue={existing?.releaseYear ?? ''} /></label>
        <label>Rating (1–5)<input name="rating" type="number" min="1" max="5" defaultValue={existing?.rating ?? ''} /></label>
      </div>
      {(kind !== 'GAME' || (existing && (existing.progress > 0 || existing.total !== null))) && (
        <div className="form-columns">
          <label>{progressLabel}<input name="progress" type="number" min="0" max="2147483647" defaultValue={existing?.progress ?? 0} /></label>
          <label>{totalLabel}<input name="total" type="number" min="1" max="2147483647" defaultValue={existing?.total ?? ''} /></label>
        </div>
      )}
      {kind === 'SERIES' && (
        <div className="form-columns">
          <label>Current season<input name="season" type="number" min="1" max="2147483647" defaultValue={existing?.season ?? ''} /></label>
          <label>Current episode<input name="episode" type="number" min="0" max="2147483647" defaultValue={existing?.episode ?? ''} /></label>
          <label>Total seasons<input name="totalSeasons" type="number" min="1" max="2147483647" defaultValue={existing?.totalSeasons ?? ''} /></label>
        </div>
      )}
      {kind === 'GAME' && (
        <div className="form-columns">
          <label>Platform<select name="platform" defaultValue={existing?.platform ?? ''}>
            {['', 'PC', 'PlayStation', 'Xbox', 'Nintendo', 'Other'].map((value) => (
              <option key={value} value={value}>{value || 'Unspecified'}</option>
            ))}
          </select></label>
          <label>Minutes played<input name="minutes" type="number" min="0" max="60000000" defaultValue={existing?.hoursPlayedMinutes ?? ''} /></label>
          <label>Completion %<input name="percent" type="number" min="0" max="100" defaultValue={existing?.completionPercent ?? ''} /></label>
        </div>
      )}
      {kind === 'BOOK' && (
        <div className="form-columns">
          <label>Author<input name="author" defaultValue={existing?.author} maxLength={8192} /></label>
          <label>ISBN<input name="isbn" defaultValue={existing?.isbn} maxLength={8192} /></label>
        </div>
      )}
      <div className="form-columns">
        <label>Started<input name="started" type="date" defaultValue={existing?.startedEpochDay != null ? dateInput(existing.startedEpochDay) : ''} /></label>
        <label>Completed<input name="completed" type="date" defaultValue={existing?.completedEpochDay != null ? dateInput(existing.completedEpochDay) : ''} /></label>
      </div>
      <label className="checkbox-field"><input name="favorite" type="checkbox" defaultChecked={existing?.favorite} /> Favorite</label>
      <label>Description<textarea name="description" defaultValue={existing?.description} maxLength={8192} /></label>
      <label>Notes<textarea name="notes" defaultValue={existing?.notes} maxLength={8192} /></label>
    </Editor>
  );
}
