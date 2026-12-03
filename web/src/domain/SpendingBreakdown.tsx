import { money, type categorySpending } from './money';

export function SpendingBreakdown({ rows, currency }: {
  rows: ReturnType<typeof categorySpending>;
  currency: string;
}) {
  return (
    <ul className="spending-breakdown">
      {rows.map(({ id, amount, name, percent }) => (
        <li key={id === null ? 'uncategorized' : `category:${id}`}>
          <span>{name}</span>
          <span className="domain-number">{money(amount, currency)}</span>
          <span className="spending-share" aria-label={`${percent}% of spending`}>{percent}%</span>
          <progress value={percent} max={100} aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}
