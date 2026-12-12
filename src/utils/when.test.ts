import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dateTimeWhen, dateWhen, dayWhen, parseStoredStamp, relativeWhen, timeWhen } from './when';

const MIN = 60_000;
const DAY = 86_400_000;

describe('relativeWhen', () => {
  it('says how old a time is, in the largest unit that fits', () => {
    const now = Date.now();
    assert.equal(relativeWhen(now - 20_000), 'just now');
    assert.equal(relativeWhen(now - 5 * MIN), '5 minutes ago');
    assert.equal(relativeWhen(now - 3 * 60 * MIN), '3 hours ago');
    assert.equal(relativeWhen(now - DAY), 'yesterday');
    assert.equal(relativeWhen(now - 14 * DAY), '2 weeks ago');
    assert.equal(relativeWhen(now - 400 * DAY), 'last year');
  });

  it('is empty for no time', () => {
    assert.equal(relativeWhen(null), '');
    assert.equal(relativeWhen(undefined), '');
    assert.equal(relativeWhen(Number.NaN), '');
  });
});

describe('the fixed forms', () => {
  // local noon and local 3:41 PM, so the day and the time read the same in any time zone
  const noon = new Date(2025, 9, 3, 12, 0, 0).getTime();
  const afternoon = new Date(2025, 9, 3, 15, 41, 30).getTime();

  it('writes a day in full, in English whatever the locale', () => {
    assert.equal(dateWhen(noon), 'Oct 3, 2025');
  });

  it('drops the year of a day in this year only', () => {
    assert.equal(dayWhen(noon), 'Oct 3, 2025');
    const thisYear = new Date(new Date().getFullYear(), 1, 9, 12).getTime();
    assert.equal(dayWhen(thisYear), 'Feb 9');
  });

  it('writes a moment without seconds', () => {
    assert.equal(dateTimeWhen(afternoon), 'Oct 3, 2025, 3:41 PM');
    assert.equal(timeWhen(afternoon), '3:41 PM');
  });

  it('is empty for no time', () => {
    assert.equal(dateWhen(null), '');
    assert.equal(dayWhen(undefined), '');
    assert.equal(dateTimeWhen(Number.NaN), '');
    assert.equal(timeWhen(null), '');
  });
});

describe('parseStoredStamp', () => {
  it('reads the US form a comment is usually stored in', () => {
    assert.equal(parseStoredStamp('11/27/2026, 3:41:05 PM'), new Date(2026, 10, 27, 15, 41, 5).getTime());
  });

  it('tells the day from the month when only one reading is possible', () => {
    assert.equal(parseStoredStamp('27.11.2026, 15:41:05'), new Date(2026, 10, 27, 15, 41, 5).getTime());
  });

  it('gives null for what is not a stamp', () => {
    assert.equal(parseStoredStamp(''), null);
    assert.equal(parseStoredStamp(undefined), null);
    assert.equal(parseStoredStamp('sometime'), null);
  });
});
