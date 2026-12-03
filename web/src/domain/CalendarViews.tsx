import { Bell } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { formatDay } from './dates';
import { wallTime, viewerZone, type ScheduleItem } from './schedule';

type Edit = (item: ScheduleItem) => void;
type Span = { item: ScheduleItem; start: number; end: number; lane: number };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function spanLanes(items: ScheduleItem[], start: number, maxLanes: number) {
  const spans = items.flatMap((item) => {
    if (!item.timing) return [];
    const first = Math.max(0, item.timing.firstDay - start);
    const end = Math.min(7, item.timing.endDay - start);
    return first < end ? [{ item, start: first, end }] : [];
  }).sort((left, right) => (right.end - right.start) - (left.end - left.start) || left.start - right.start);
  const lanes: boolean[][] = [];
  const visible: Span[] = [];
  const hidden = Array<number>(7).fill(0);
  for (const span of spans) {
    const index = lanes.findIndex((occupied) => !occupied.slice(span.start, span.end).some(Boolean));
    const lane = index < 0 ? lanes.length : index;
    if (lane >= maxLanes) {
      for (let day = span.start; day < span.end; day++) hidden[day]++;
      continue;
    }
    const occupied = lanes[lane] ?? (lanes[lane] = Array<boolean>(7).fill(false));
    occupied.fill(true, span.start, span.end);
    visible.push({ ...span, lane });
  }
  return { visible, hidden, count: lanes.length };
}

function CalendarEntry({ item, edit, timed = false }: { item: ScheduleItem; edit: Edit; timed?: boolean }) {
  const reminder = item.record.kind === 'reminders';
  return (
    <button className="calendar-entry" data-kind={reminder ? 'reminder' : 'event'} data-complete={item.complete}
      title={`${item.title} · ${item.detail}`} onClick={() => edit(item)}>
      {reminder && <Bell aria-hidden="true" size={12} />}
      <span>{item.title}</span>
      {timed && <small>{item.detail}</small>}
    </button>
  );
}

export function MonthCalendar({
  start, end, monthStart, monthEnd, selected, today, items, select, edit,
}: {
  start: number; end: number; monthStart: number; monthEnd: number; selected: number; today: number;
  items: ScheduleItem[]; select: (day: number) => void; edit: Edit;
}) {
  return (
    <section className="panel calendar-scroll" aria-label="Month calendar">
      <div className="month-calendar">
        <div className="calendar-weekdays">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        {Array.from({ length: (end - start) / 7 }, (_, week) => {
          const first = start + week * 7;
          const { visible, hidden } = spanLanes(items, first, 3);
          return (
            <div className="month-week" key={first}>
              {weekdays.map((_, index) => {
                const day = first + index;
                return (
                  <div className="contents" key={day}>
                    <div className="month-cell" data-outside={day < monthStart || day >= monthEnd}
                      data-selected={day === selected} style={{ gridColumn: index + 1 }} />
                    <button className="calendar-day" aria-current={day === today ? 'date' : undefined}
                      aria-label={formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}
                      aria-pressed={selected === day} style={{ gridColumn: index + 1 }}
                      onClick={() => select(day)}>{formatDay(day, { day: 'numeric' })}</button>
                    {hidden[index] > 0 && (
                      <button className="calendar-more" style={{ gridColumn: index + 1 }}
                        aria-label={`Show ${hidden[index]} more for ${formatDay(day)}`}
                        onClick={() => select(day)}>+{hidden[index]} more</button>
                    )}
                  </div>
                );
              })}
              {visible.map(({ item, start, end, lane }) => (
                <div className="month-entry" key={item.key}
                  style={{ gridColumn: `${start + 1} / ${end + 1}`, gridRow: lane + 2 }}>
                  <CalendarEntry item={item} edit={edit} />
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function minuteOfDay(instant: number) {
  const wall = wallTime(instant, viewerZone);
  return wall.hour * 60 + wall.minute + wall.second / 60;
}

function timedColumns(items: ScheduleItem[], day: number) {
  const blocks = items.flatMap((item) => {
    const timing = item.timing;
    if (!timing || timing.startsAt === undefined || timing.firstDay !== day) return [];
    const start = minuteOfDay(timing.startsAt);
    const end = timing.endsAt === undefined ? start + 20
      : timing.endDay > day + 1 ? 1440 : minuteOfDay(timing.endsAt) || 1440;
    const fallback = timing.endsAt === undefined ? 20 : (timing.endsAt - timing.startsAt) / 60_000;
    const visibleEnd = Math.min(1440, end > start ? end : start + Math.max(1, fallback));
    return [{ item, start, end: visibleEnd, lane: 0, lanes: 1 }];
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  let groupStart = 0;
  let groupEnd = 0;
  let lanes: number[] = [];
  for (const [index, item] of blocks.entries()) {
    if (item.start >= groupEnd) {
      for (const previous of blocks.slice(groupStart, index)) previous.lanes = lanes.length;
      groupStart = index;
      groupEnd = 0;
      lanes = [];
    }
    const free = lanes.findIndex((end) => end <= item.start);
    item.lane = free < 0 ? lanes.length : free;
    lanes[item.lane] = item.end;
    groupEnd = Math.max(groupEnd, item.end);
  }
  for (const item of blocks.slice(groupStart)) item.lanes = lanes.length;
  return blocks;
}

export function WeekCalendar({
  start, today, items, select, edit,
}: { start: number; today: number; items: ScheduleItem[]; select: (day: number) => void; edit: Edit }) {
  const spanItems = items.filter(({ timing }) => timing && (
    timing.startsAt === undefined || timing.endDay > timing.firstDay + 1
  ));
  const timed = items.filter(({ timing }) => timing && timing.endDay === timing.firstDay + 1);
  const { visible, count } = spanLanes(spanItems, start, Infinity);
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const hour = scroll.current?.querySelector('.week-hour-line');
    if (scroll.current && hour) scroll.current.scrollTop = 7 * hour.getBoundingClientRect().height;
  }, []);
  return (
    <section className="panel calendar-scroll" aria-label="Week calendar">
      <div className="week-calendar">
        <div className="week-headers calendar-weekdays">
          <span />
          {weekdays.map((day, index) => (
            <button className="calendar-day" key={day} aria-current={start + index === today ? 'date' : undefined}
              onClick={() => select(start + index)}>
              {day} {formatDay(start + index, { day: 'numeric' })}
            </button>
          ))}
        </div>
        <div className="week-all-day">
          <span>All day</span>
          <div className="week-spans" style={{ gridTemplateRows: `repeat(${Math.max(count, 1)}, 1.65rem)` }}>
            {visible.map(({ item, start, end, lane }) => (
              <div key={item.key} style={{ gridColumn: `${start + 1} / ${end + 1}`, gridRow: lane + 1 }}>
                <CalendarEntry item={item} edit={edit} />
              </div>
            ))}
          </div>
        </div>
        <div className="week-time-scroll" ref={scroll} role="region" aria-label="Timed schedule" tabIndex={0}>
          <div className="week-timed">
            <div className="week-hours">{hours.map(hour => <span key={hour}>{String(hour).padStart(2, '0')}:00</span>)}</div>
            {weekdays.map((day, index) => (
              <div className="week-day" key={day}>
                {hours.map(hour => <div className="week-hour-line" key={hour} />)}
                {timedColumns(timed, start + index).map(({ item, start, end, lane, lanes }) => (
                  <div className="week-event" key={item.key} style={{
                    top: `${start / 14.4}%`, height: `${(end - start) / 14.4}%`,
                    left: `${100 * lane / lanes}%`, width: `${100 / lanes}%`,
                  }}>
                    <CalendarEntry item={item} edit={edit} timed />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
