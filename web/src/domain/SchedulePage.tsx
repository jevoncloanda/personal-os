import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import type { RecordTypes, Recurrence, SyncedRecord } from '../cloud/sync';
import type { CloudData } from '../cloud/useSync';
import { dateInput, epochDay, formatDay, localDate, monthBounds, shiftMonth, weekStart } from './dates';
import { MonthCalendar, WeekCalendar } from './CalendarViews';
import { Editor, field } from './Editor';
import {
  localDay, readRecurrence, recurrenceChanged, scheduleFields, scheduleInstant,
  scheduleItems, toggleReminder, viewerZone, type ScheduleItem,
} from './schedule';

type Selection =
  | { kind: 'events'; current?: SyncedRecord<'events'> }
  | { kind: 'reminders'; current?: SyncedRecord<'reminders'> };

type CalendarMode = 'month' | 'week' | 'agenda';

function initialMode(): CalendarMode {
  const saved = localStorage.getItem('poros-schedule-view');
  if (saved === 'month' || saved === 'week' || saved === 'agenda') return saved;
  return matchMedia('(min-width: 54rem)').matches ? 'month' : 'agenda';
}

export function SchedulePage({ cloud }: { cloud: CloudData }) {
  const [date, setDate] = useState(localDate);
  const [mode, setMode] = useState(initialMode);
  const [editor, setEditor] = useState<Selection | null>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  const selected = epochDay(date);
  const today = epochDay(localDate());
  const month = monthBounds(date.slice(0, 7));
  const start = mode === 'agenda' ? selected : weekStart(mode === 'month' ? month.start : selected);
  const end = mode === 'month' ? weekStart(month.end - 1) + 7 : start + 7;
  const agenda = scheduleItems(cloud.snapshot, start, end);
  const overdue = selected === today && mode === 'agenda'
    ? scheduleItems(cloud.snapshot, today - 30, today).filter((item) => (
      item.day !== null && item.record.kind === 'reminders' && !item.complete
    )).slice(-12) : [];
  const dated = agenda.filter((item) => item.day !== null);
  const undated = agenda.filter((item) => item.day === null);
  const blocked = cloud.status !== 'Synced' || cloud.retryable;
  const grouped = new Map<number, ScheduleItem[]>();
  for (const item of dated) {
    if (item.day === null) continue;
    if (!grouped.has(item.day)) grouped.set(item.day, []);
    grouped.get(item.day)!.push(item);
  }
  const periodLabel = mode === 'month' ? formatDay(month.start, { month: 'long', year: 'numeric' })
    : `${formatDay(start)} – ${formatDay(end - 1)}`;

  function edit(item: ScheduleItem) {
    setEditor(item.record.kind === 'events' ? { kind: 'events', current: item.record }
      : { kind: 'reminders', current: item.record });
  }

  function select(day: number) {
    setDate(dateInput(day));
    requestAnimationFrame(() => detail.current?.focus());
  }

  function step(direction: number) {
    setDate(mode === 'month' ? `${shiftMonth(date.slice(0, 7), direction)}-01`
      : dateInput(selected + 7 * direction));
  }

  function rows(items: ScheduleItem[]) {
    return items.map((item) => (
      <li key={item.key} className="domain-row schedule-row" data-complete={item.complete}>
        <div>
          <strong>{item.title}</strong>
          <p>{item.day !== null && `${formatDay(item.day, {
            weekday: 'short', month: 'short', day: 'numeric',
          })} · `}{item.detail}</p>
        </div>
        <div className="schedule-row-actions">
          {item.record.kind === 'reminders' && (
            <button className="secondary-button schedule-completion"
              onClick={() => void toggleReminder(cloud, item)}
              aria-label={`${item.complete ? 'Reopen' : 'Complete'} ${item.title}`} disabled={blocked}>
              {item.complete ? 'Reopen' : 'Complete'}
            </button>
          )}
          <button className="secondary-button" aria-label={`Edit ${item.title}`} disabled={blocked}
            onClick={() => edit(item)}>Edit</button>
        </div>
      </li>
    ));
  }

  return (
    <div className="domain-stack">
      <div className="domain-toolbar schedule-toolbar">
        <div className="flex items-center gap-2">
          <button className="icon-button" aria-label="Previous period" onClick={() => step(-1)}><ChevronLeft /></button>
          <button className="icon-button" aria-label="Next period" onClick={() => step(1)}><ChevronRight /></button>
          <h2>{periodLabel}</h2>
        </div>
        <button className="secondary-button" onClick={() => setDate(localDate())}>Today</button>
        {mode === 'agenda' && (
          <label>Date<input type="date" value={date} onChange={(event) => {
            if (event.target.value) setDate(event.target.value);
          }} /></label>
        )}
        <div className="ms-auto flex flex-wrap gap-3">
          <label>View<select aria-label="Calendar view" value={mode} onChange={(event) => {
            const next = event.target.value as CalendarMode;
            setMode(next);
            localStorage.setItem('poros-schedule-view', next);
          }}>
            <option value="month">Month</option>
            <option value="week">Week</option>
            <option value="agenda">Agenda</option>
          </select></label>
          <button className="primary-button" onClick={() => setEditor({ kind: 'events' })} disabled={blocked}>
            New event
          </button>
          <button className="secondary-button" onClick={() => setEditor({ kind: 'reminders' })} disabled={blocked}>
            New reminder
          </button>
        </div>
      </div>
      {mode === 'month' && <MonthCalendar start={start} end={end} monthStart={month.start}
        monthEnd={month.end} selected={selected} today={today} items={dated} select={select} edit={edit} />}
      {mode === 'week' && <WeekCalendar start={start} today={today} items={dated} select={select} edit={edit} />}
      {overdue.length > 0 && (
        <section className="panel domain-list">
          <header className="domain-heading"><h2>Overdue reminders</h2></header>
          <ul>{rows(overdue)}</ul>
        </section>
      )}
      {mode === 'agenda' ? (
        <section className="panel domain-list" aria-label="Agenda">
          {!grouped.size && <p className="domain-empty">No events or reminders in this range.</p>}
          {[...grouped.entries()].map(([day, items]) => (
            <div key={day}>
              <header className="domain-heading"><h2>{formatDay(day, {
                weekday: 'long', month: 'long', day: 'numeric',
              })}</h2></header>
              <ul>{rows(items)}</ul>
            </div>
          ))}
        </section>
      ) : (
        <section className="panel domain-list">
          <header className="domain-heading">
            <h2 ref={detail} tabIndex={-1}>{formatDay(selected, {
              weekday: 'long', month: 'long', day: 'numeric',
            })}</h2>
            <div className="flex flex-wrap gap-2">
              <button className="secondary-button" disabled={blocked} onClick={() => setEditor({ kind: 'events' })}>Add event</button>
              <button className="secondary-button" disabled={blocked} onClick={() => setEditor({ kind: 'reminders' })}>Add reminder</button>
            </div>
          </header>
          {dated.some(({ timing }) => timing && timing.firstDay <= selected && timing.endDay > selected)
            ? <ul>{rows(dated.filter(({ timing }) => timing && timing.firstDay <= selected &&
              timing.endDay > selected).map((item) => ({ ...item, day: selected })))}</ul>
            : <p className="domain-empty">No events or reminders on this date.</p>}
        </section>
      )}
      {undated.length > 0 && (
        <section className="panel domain-list">
          <header className="domain-heading"><h2>Undated reminders</h2></header>
          <ul>{rows(undated)}</ul>
        </section>
      )}
      {editor?.kind === 'events' && (
        <EventEditor cloud={cloud} date={date} current={editor.current} close={() => setEditor(null)} />
      )}
      {editor?.kind === 'reminders' && (
        <ReminderEditor cloud={cloud} date={date} current={editor.current} close={() => setEditor(null)} />
      )}
    </div>
  );
}

export function RecurrenceFields({ current }: { current?: Recurrence }) {
  const [repeats, setRepeats] = useState<string>(current?.frequency ?? '');
  return (
    <>
      <label>Repeat<select name="frequency" aria-label="Repeat" value={repeats}
        onChange={(event) => setRepeats(event.target.value)}>
        <option value="">Never</option>
        <option value="DAILY">Daily</option>
        <option value="WEEKLY">Weekly</option>
        <option value="MONTHLY">Monthly</option>
        <option value="YEARLY">Yearly</option>
      </select></label>
      {repeats && (
        <div className="form-columns">
          <label>Repeat every<input name="interval" type="number" min="1" max="1000"
            defaultValue={current?.interval ?? 1} required /></label>
          <label>Repeat until<input name="until" type="date"
            defaultValue={current?.untilEpochDay != null ? dateInput(current.untilEpochDay) : undefined} /></label>
        </div>
      )}
    </>
  );
}

function EventEditor({
  cloud, current, date, close,
}: { cloud: CloudData; current?: SyncedRecord<'events'>; date: string; close: () => void }) {
  const existing = current?.data;
  const zone = existing?.zoneId ?? viewerZone;
  const start = scheduleFields(existing?.startsAtMillis, zone, date);
  const end = scheduleFields(existing?.endsAtMillis, zone, date);
  const [allDay, setAllDay] = useState(existing?.allDay ?? false);

  return (
    <Editor
      title={current ? 'Edit event series' : 'New event'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      remove={current && (() => cloud.save({
        kind: 'events', id: current.id, action: 'delete', expectedRevision: current.revision,
      }))}
      submit={(values) => {
        const zoneId = field(values, 'zone');
        const lastDay = field(values, 'endDate');
        const endDate = allDay ? dateInput(epochDay(lastDay) + 1) : lastDay;
        const startsAtMillis = scheduleInstant(field(values, 'startDate'), field(values, 'startTime'), zoneId,
          existing && { instant: existing.startsAtMillis, zone, dateOnly: existing.allDay }, allDay);
        const endsAtMillis = scheduleInstant(endDate, field(values, 'endTime'), zoneId,
          existing && { instant: existing.endsAtMillis, zone, dateOnly: existing.allDay }, allDay);
        if (endsAtMillis <= startsAtMillis) throw new Error('End must be after the start.');
        const recurrence = readRecurrence(values, localDay(startsAtMillis, zoneId),
          existing?.recurrence, existing && localDay(existing.startsAtMillis, zone));
        const changed = existing && (existing.startsAtMillis !== startsAtMillis || existing.endsAtMillis !== endsAtMillis ||
          existing.allDay !== allDay || existing.zoneId !== zoneId || recurrenceChanged(existing.recurrence, recurrence));
        return cloud.save({
          kind: 'events', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null,
          data: {
            title: field(values, 'title'), location: field(values, 'location'), notes: field(values, 'notes'),
            startsAtMillis, endsAtMillis, zoneId, allDay, recurrence,
            revision: (existing?.revision ?? 0) + Number(Boolean(changed)),
          },
        });
      }}
    >
      <label>Title<input name="title" defaultValue={existing?.title} maxLength={8192} required /></label>
      <label className="checkbox-field"><input type="checkbox" checked={allDay}
        onChange={(event) => setAllDay(event.target.checked)} /> All day</label>
      <div className="form-columns">
        <label>Start date<input type="date" name="startDate" defaultValue={start.date} required /></label>
        {!allDay && <label>Start time<input type="time" name="startTime" step="0.001" defaultValue={start.time} required /></label>}
        <label>{allDay ? 'Last day' : 'End date'}<input type="date" name="endDate" required
          defaultValue={existing?.allDay ? dateInput(epochDay(end.date) - 1) : end.date} /></label>
        {!allDay && <label>End time<input type="time" name="endTime" step="0.001" defaultValue={existing ? end.time : '10:00'} required /></label>}
      </div>
      <label>Time zone<input name="zone" defaultValue={zone} maxLength={100} required /></label>
      <RecurrenceFields current={existing?.recurrence} />
      <label>Location<input name="location" defaultValue={existing?.location} maxLength={8192} /></label>
      <label>Notes<textarea name="notes" defaultValue={existing?.notes} maxLength={8192} /></label>
    </Editor>
  );
}

function ReminderEditor({
  cloud, current, date, close,
}: { cloud: CloudData; current?: SyncedRecord<'reminders'>; date: string; close: () => void }) {
  const existing = current?.data;
  const zone = existing?.zoneId ?? viewerZone;
  const due = scheduleFields(existing?.dueAtMillis, zone, existing ? '' : date);
  const [dateOnly, setDateOnly] = useState(existing?.dateOnly ?? true);

  return (
    <Editor
      title={current ? 'Edit reminder series' : 'New reminder'}
      close={close}
      blocked={cloud.status !== 'Synced' || cloud.retryable}
      remove={current && (() => cloud.save({
        kind: 'reminders', id: current.id, action: 'delete', expectedRevision: current.revision,
      }))}
      submit={(values) => {
        const dateValue = field(values, 'date');
        const zoneId = field(values, 'zone');
        const dueAtMillis = dateValue ? scheduleInstant(dateValue, field(values, 'time'), zoneId,
          existing?.dueAtMillis != null
            ? { instant: existing.dueAtMillis, zone, dateOnly: existing.dateOnly } : undefined, dateOnly)
          : null;
        const previous = existing?.dueAtMillis != null ? localDay(existing.dueAtMillis, zone) : null;
        const recurrence = readRecurrence(values, dueAtMillis === null ? null : localDay(dueAtMillis, zoneId), existing?.recurrence, previous);
        const changed = existing && (existing.dueAtMillis !== dueAtMillis ||
          existing.dateOnly !== dateOnly || existing.zoneId !== zoneId || recurrenceChanged(existing.recurrence, recurrence));
        const data: RecordTypes['reminders'] = {
          title: field(values, 'title'), notes: field(values, 'notes'), dueAtMillis,
          completedAtMillis: recurrence.frequency && changed ? null : existing?.completedAtMillis ?? null,
          recurrence, zoneId, dateOnly, revision: (existing?.revision ?? 0) + Number(Boolean(changed)),
        };
        return cloud.save({
          kind: 'reminders', id: current?.id ?? crypto.randomUUID(), action: 'put',
          expectedRevision: current?.revision ?? null, data,
        });
      }}
    >
      <label>Title<input name="title" defaultValue={existing?.title} maxLength={8192} required /></label>
      <label className="checkbox-field"><input type="checkbox" checked={dateOnly}
        onChange={(event) => setDateOnly(event.target.checked)} /> Date only</label>
      <div className="form-columns">
        <label>Due date<input type="date" name="date" defaultValue={due.date} /></label>
        {!dateOnly && <label>Due time<input type="time" name="time" step="0.001" defaultValue={due.time} /></label>}
      </div>
      <label>Time zone<input name="zone" defaultValue={zone} maxLength={100} required /></label>
      <RecurrenceFields current={existing?.recurrence} />
      <label>Notes<textarea name="notes" defaultValue={existing?.notes} maxLength={8192} /></label>
    </Editor>
  );
}
