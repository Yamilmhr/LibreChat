import { dayBreaks, messageDay, getDayLabel, isValidTimestamp, getMessageTimestamp } from '../time';

describe('isValidTimestamp', () => {
  it('returns false for missing values', () => {
    expect(isValidTimestamp(undefined)).toBe(false);
    expect(isValidTimestamp(null)).toBe(false);
    expect(isValidTimestamp('')).toBe(false);
  });

  it('returns false for unparseable strings', () => {
    expect(isValidTimestamp('not-a-date')).toBe(false);
  });

  it('returns true for ISO date strings', () => {
    expect(isValidTimestamp('2026-06-12T15:42:00.000Z')).toBe(true);
  });
});

describe('getMessageTimestamp', () => {
  const NOW = new Date('2026-06-12T15:42:00.000Z').getTime();

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns null for missing or invalid values', () => {
    expect(getMessageTimestamp(undefined, 'en-US')).toBeNull();
    expect(getMessageTimestamp(null, 'en-US')).toBeNull();
    expect(getMessageTimestamp('not-a-date', 'en-US')).toBeNull();
  });

  it('formats relative and absolute time for a recent message', () => {
    const twoHoursAgo = new Date(NOW - 2 * 60 * 60 * 1000).toISOString();
    const result = getMessageTimestamp(twoHoursAgo, 'en-US');
    expect(result).not.toBeNull();
    expect(result?.relative).toBe('2 hours ago');
    expect(result?.iso).toBe(twoHoursAgo);
    expect(result?.absolute).toContain('2026');
  });

  it('flags messages under 24h as recent (prefer relative)', () => {
    const justUnderADay = new Date(NOW - 23 * 60 * 60 * 1000).toISOString();
    expect(getMessageTimestamp(justUnderADay, 'en-US')?.isRecent).toBe(true);
  });

  it('flags older messages as not recent (prefer absolute date)', () => {
    const overADay = new Date(NOW - 25 * 60 * 60 * 1000).toISOString();
    const monthAgo = new Date(NOW - 38 * 24 * 60 * 60 * 1000).toISOString();
    expect(getMessageTimestamp(overADay, 'en-US')?.isRecent).toBe(false);
    expect(getMessageTimestamp(monthAgo, 'en-US')?.isRecent).toBe(false);
  });

  it('uses "now" for the current instant', () => {
    const result = getMessageTimestamp(new Date(NOW).toISOString(), 'en-US');
    expect(result?.relative).toBe('now');
    expect(result?.isRecent).toBe(true);
  });

  it('falls back to the default locale for a malformed locale tag', () => {
    const iso = new Date(NOW - 60 * 1000).toISOString();
    expect(() => getMessageTimestamp(iso, 'not a locale!!')).not.toThrow();
    expect(getMessageTimestamp(iso, 'not a locale!!')).not.toBeNull();
  });

  /** Every message row formats its timestamp on each render; constructing the
   *  Intl formatters per call made them the costliest function of a send. */
  it('reuses its formatters across calls for the same locale and clock', () => {
    const { DateTimeFormat, RelativeTimeFormat } = Intl;
    const replaceIntl = (key: 'DateTimeFormat' | 'RelativeTimeFormat', value: unknown) =>
      Object.defineProperty(Intl, key, { value, configurable: true, writable: true });
    const constructed = { absolute: 0, relative: 0 };
    replaceIntl(
      'DateTimeFormat',
      class extends DateTimeFormat {
        constructor(...args: ConstructorParameters<typeof DateTimeFormat>) {
          super(...args);
          constructed.absolute += 1;
        }
      },
    );
    replaceIntl(
      'RelativeTimeFormat',
      class extends RelativeTimeFormat {
        constructor(...args: ConstructorParameters<typeof RelativeTimeFormat>) {
          super(...args);
          constructed.relative += 1;
        }
      },
    );
    try {
      const iso = new Date(NOW - 5 * 60 * 1000).toISOString();
      const first = getMessageTimestamp(iso, 'fr-CA', true);
      const second = getMessageTimestamp(iso, 'fr-CA', true);
      getMessageTimestamp(iso, 'fr-CA', true);

      expect(second).toEqual(first);
      expect(constructed).toEqual({ absolute: 1, relative: 1 });

      getMessageTimestamp(iso, 'fr-CA', false);
      expect(constructed).toEqual({ absolute: 2, relative: 1 });
    } finally {
      replaceIntl('DateTimeFormat', DateTimeFormat);
      replaceIntl('RelativeTimeFormat', RelativeTimeFormat);
    }
  });

  it('keeps a formatter per clock format', () => {
    const iso = new Date(2026, 5, 12, 15, 5).toISOString();

    expect(getMessageTimestamp(iso, 'en-US', true)?.absolute).toMatch(/3:05\sPM/);
    expect(getMessageTimestamp(iso, 'en-US', false)?.absolute).toMatch(/15:05/);
  });
});

describe('getDayLabel', () => {
  /** Midday local time, so a day either side stays on its own calendar day in any zone. */
  const NOW = new Date(2026, 5, 12, 12, 0, 0);
  const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('names today and yesterday in words, capitalized', () => {
    expect(getDayLabel(at(0), 'en-US')?.label).toBe('Today');
    expect(getDayLabel(at(1), 'en-US')?.label).toBe('Yesterday');
  });

  it('uses the weekday within the past week, then the date, then the year', () => {
    expect(getDayLabel(at(3), 'en-US')?.label).toBe('Tuesday');
    expect(getDayLabel(at(20), 'en-US')?.label).toBe('Saturday, May 23');
    expect(getDayLabel(new Date(2025, 11, 31, 12).toISOString(), 'en-US')?.label).toBe(
      'December 31, 2025',
    );
  });

  it("follows the reader's language and its calendar", () => {
    expect(getDayLabel(at(0), 'fa')?.label).toBe('امروز');
    expect(getDayLabel(at(1), 'fa')?.label).toBe('دیروز');
    /** Persian dates use the Solar Hijri calendar and Persian digits. */
    expect(getDayLabel(new Date(2025, 11, 31, 12).toISOString(), 'fa')?.label).toMatch(/۱۴۰۴/);
  });

  it('gives the local calendar date for the time element', () => {
    expect(getDayLabel(at(0), 'en-US')?.iso).toBe('2026-06-12');
  });

  it('returns null for a missing or invalid value', () => {
    expect(getDayLabel(undefined, 'en-US')).toBeNull();
    expect(getDayLabel('not-a-date', 'en-US')).toBeNull();
  });
});

describe('dayBreaks', () => {
  it('marks nothing while every row is on one day', () => {
    expect(dayBreaks(['d1', 'd1', 'd1'])).toEqual([false, false, false]);
  });

  it('marks the first row and each new day once the thread spans several', () => {
    expect(dayBreaks(['d1', 'd1', 'd2', 'd2', 'd3'])).toEqual([true, false, true, false, true]);
  });

  it('lets an undated row belong to the day before it', () => {
    expect(dayBreaks([null, 'd1', null, 'd2', null])).toEqual([false, true, false, true, false]);
    expect(dayBreaks([])).toEqual([]);
  });

  it('keys a message by its local calendar day', () => {
    expect(messageDay(new Date(2026, 0, 2, 23, 59).toISOString())).toBe(
      messageDay(new Date(2026, 0, 2, 0, 1).toISOString()),
    );
    expect(messageDay(undefined)).toBeNull();
  });
});
