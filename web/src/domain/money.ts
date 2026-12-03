import type { RecordTypes, SyncedRecord } from '../cloud/sync';

export const defaultCurrency = 'IDR';
const maximumMinor = 9_223_372_036_854_775_807n;

function formatter(currency: string, digits?: number) {
  return new Intl.NumberFormat(currency === 'IDR' ? 'id-ID' : 'en', {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'IDR' || currency === 'USD' ? 'narrowSymbol' : 'code',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function minorDigits(currency: string) {
  return currency === 'IDR' ? 2 : formatter(currency).resolvedOptions().maximumFractionDigits ?? 2;
}

export function parseMinor(input: string, currency: string) {
  const trimmed = input.trim();
  const digits = minorDigits(currency);
  if (!/^\d{1,19}(?:\.\d+)?$/.test(trimmed)) {
    throw new Error('Enter a positive amount with a decimal point and no grouping.');
  }
  const [major, decimal = ''] = trimmed.split('.');
  if (decimal.length > digits) throw new Error(`${currency} allows ${digits} decimal places.`);
  const amount = BigInt(major + decimal.padEnd(digits, '0'));
  if (amount <= 0n || amount > maximumMinor) throw new Error('Amount is outside the supported range.');
  return amount.toString();
}

export function minorInput(value: string | bigint, currency: string) {
  const amount = BigInt(value);
  const scale = minorDigits(currency);
  const magnitude = (amount < 0n ? -amount : amount).toString().padStart(scale + 1, '0');
  const whole = scale ? magnitude.slice(0, -scale) : magnitude;
  const fraction = scale ? magnitude.slice(-scale).replace(/0+$/, '') : '';
  return `${amount < 0n ? '-' : ''}${whole}${fraction && `.${fraction}`}`;
}

export function money(value: string | bigint, currency: string) {
  const input = minorInput(value, currency);
  const [whole, fraction = ''] = input.replace(/^-/, '').split('.');
  const displayDigits = fraction ? minorDigits(currency) : 0;
  // BigInt preserves the major units. Use negative zero solely for the locale sign.
  const major = input.startsWith('-') && whole === '0' ? -0 : BigInt(input.startsWith('-') ? `-${whole}` : whole);
  return formatter(currency, displayDigits).formatToParts(major)
    .filter((part) => currency !== 'IDR' || part.type !== 'literal' || part.value.trim())
    .map((part) => part.type === 'fraction' ? fraction.padEnd(displayDigits, '0') : part.value)
    .join('');
}

export function currencyCode(value: string) {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error('Enter a three-letter ISO currency code.');
  return code;
}

export function budgetSpent(
  budget: RecordTypes['budgets'],
  entries: SyncedRecord<'entries'>[],
) {
  return entries.reduce((total, { data: entry }) => (
    entry.kind === 'EXPENSE' && entry.currencyCode === budget.currencyCode &&
    entry.occurredOnEpochDay >= budget.startEpochDay &&
    entry.occurredOnEpochDay < budget.endExclusiveEpochDay &&
    (budget.categoryId === null || entry.categoryId === budget.categoryId)
      ? total + BigInt(entry.amountMinor)
      : total
  ), 0n);
}

export function budgetAccountId(currency: string) {
  return `poros:budget:${currency}`;
}
