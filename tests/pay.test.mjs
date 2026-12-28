import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePayRange } from '../scraper/lib/text.mjs';
import { payFields, payVerdict, lineIn, fmtK } from '../scraper/lib/pay.mjs';

const range = (min, max, currency) => ({ min, max, currency });
const PAY = { currency: 'GBP', floor: 30000, highPay: 45000 };

test('parsePayRange: annual ranges in several formats', () => {
  assert.deepEqual(parsePayRange('Salary: £32,000 - £36,000 per annum'), range(32000, 36000, 'GBP'));
  assert.deepEqual(parsePayRange('Salary: £150,000 \u2013 £200,000 plus bonus'), range(150000, 200000, 'GBP'));
  assert.deepEqual(parsePayRange('Pay range: $50,000 - $65,000 USD'), range(50000, 65000, 'USD'));
  assert.deepEqual(parsePayRange('Salary range €42.000 - €50.000 per year'), range(42000, 50000, 'EUR'));
  assert.deepEqual(parsePayRange('Salary $30,000 - $45,000'), range(30000, 45000, 'USD'));
  assert.deepEqual(parsePayRange('£38K - £42K', { context: false }), range(38000, 42000, 'GBP'));
});

test('parsePayRange: hourly, monthly, tiny and non-pay figures are ignored', () => {
  assert.equal(parsePayRange('Pay: £12 - £14 per hour'), null);
  assert.equal(parsePayRange('Salary: £3,000 - £3,500 per month'), null);
  assert.equal(parsePayRange('We raised £30,000,000 last year.'), null);
  assert.equal(parsePayRange('Our customers save £500,000 a year.'), null);
  assert.equal(parsePayRange('Pension match up to 5% of salary'), null);
  assert.equal(parsePayRange(''), null);
});

test('pay lines convert between currencies', () => {
  assert.equal(lineIn(45000, 'GBP', 'GBP'), 45000);
  assert.ok(Math.abs(lineIn(45000, 'GBP', 'USD') - 57150) < 1);
  assert.equal(lineIn(45000, 'GBP', 'XYZ'), null);
  assert.equal(fmtK(45000, 'GBP'), '£45k');
});

test('payVerdict: high pay over the line, below floor under the floor', () => {
  assert.deepEqual(payVerdict(50000, 'GBP', PAY), { highPay: true, highPayReason: 'Posted pay up to £50k, over your £45k line', belowFloor: false });
  assert.equal(payVerdict(28000, 'GBP', PAY).belowFloor, true);
  assert.equal(payVerdict(70000, 'USD', PAY).highPay, true);
  assert.equal(payVerdict(null, 'GBP', PAY).highPay, false);
  assert.deepEqual(payVerdict(90000, 'GBP', { currency: 'GBP' }), { highPay: false, highPayReason: null, belowFloor: false });
});

test('payFields: structured figures first, then the salary text, then the advert', () => {
  assert.equal(payFields({ payMin: 40000, payMax: 48000, payCurrency: 'gbp' }, '', PAY).highPay, true);
  assert.equal(payFields({ salary: '£25,760 to £27,476 a year' }, '', PAY).belowFloor, true);
  assert.equal(payFields({ salary: '£12.50 an hour' }, '', PAY).payMax, null);
  const f = payFields({}, 'The salary is £34,000 - £38,000 per annum.', PAY);
  assert.equal(f.payMax, 38000);
  assert.equal(f.payMaxUsd, Math.round(38000 * 1.27));
  assert.equal(f.highPay, false);
});
