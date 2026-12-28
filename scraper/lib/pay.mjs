// Pay fields, the pay floor and the "high pay" flag. The lines come from profile.pay.
// Pure functions, covered by tests/pay.test.mjs.
import { parsePayRange, formatSalary } from './text.mjs';

// Rough conversion to USD. Used to compare a role in one currency with a line set in another,
// and to sort roles in different currencies. Update the rates when they drift.
export const USD_PER = { USD: 1, GBP: 1.27, EUR: 1.08, CAD: 0.73, AUD: 0.66, NZD: 0.6, CHF: 1.13, SGD: 0.74, HKD: 0.13, AED: 0.27 };

const SYM = { USD: '$', GBP: '£', EUR: '€' };
export const fmtK = (n, cur) => `${SYM[cur] ?? `${cur} `}${n >= 1000 ? `${Math.round(n / 1000)}k` : Math.round(n)}`;

// A line set in the profile currency, expressed in another currency. Null when either rate is unknown.
export function lineIn(amount, fromCur, toCur) {
  if (!amount) return null;
  if (fromCur === toCur) return amount;
  const a = USD_PER[fromCur];
  const b = USD_PER[toCur];
  return a && b ? (amount * a) / b : null;
}

// { highPay, highPayReason, belowFloor } for a posted annual maximum.
export function payVerdict(payMax, currency, pay = {}) {
  const out = { highPay: false, highPayReason: null, belowFloor: false };
  if (!Number.isFinite(payMax) || !currency) return out;
  const high = lineIn(pay.highPay, pay.currency, currency);
  const floor = lineIn(pay.floor, pay.currency, currency);
  if (high && payMax >= high) {
    out.highPay = true;
    out.highPayReason = `Posted pay up to ${fmtK(payMax, currency)}, over your ${fmtK(high, currency)} line`; // --explain only, never published
  }
  if (floor && payMax < floor) out.belowFloor = true;
  return out;
}

// Pay fields for a raw row: structured numbers from the adapter first, then its salary string, then the advert.
export function payFields(raw = {}, description = '', pay = {}) {
  let range = null;
  // Structured figures under 5,000 are hourly or daily rates, so they fall through to the text.
  if (Number.isFinite(raw.payMax) && raw.payMax >= 5_000 && raw.payCurrency) {
    range = { min: Number.isFinite(raw.payMin) ? raw.payMin : raw.payMax, max: raw.payMax, currency: String(raw.payCurrency).toUpperCase() };
  }
  range ??= raw.salary && !/\b(hour|hourly|month|monthly|week|weekly|day|daily)\b/i.test(raw.salary) ? parsePayRange(raw.salary, { context: false }) : null;
  range ??= parsePayRange(description);
  if (!range) return { payMax: null, payCurrency: null, payMaxUsd: null, salary: raw.salary || null, highPay: false, highPayReason: null, belowFloor: false };
  const usd = USD_PER[range.currency];
  return {
    payMax: range.max,
    payCurrency: range.currency,
    payMaxUsd: usd ? Math.round(range.max * usd) : null,
    salary: raw.salary || formatSalary({ min: range.min, max: range.max, currency: range.currency }),
    ...payVerdict(range.max, range.currency, pay),
  };
}
