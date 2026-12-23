/** Locale-aware message timestamps, formatted once per locale and clock format. */

export type MessageTimestamp = {
  /** Localized relative time, e.g. "2 hours ago". */
  relative: string;
  /** Localized absolute date and time, e.g. "Jun 12, 2026, 3:42 PM". */
  absolute: string;
  /** ISO 8601 string for the `<time>` element's `dateTime` attribute. */
  iso: string;
  /**
   * True when the message is recent enough that the relative form ("10 minutes ago")
   * reads better than the absolute date. Past this window the absolute date is clearer.
   */
  isRecent: boolean;
};

/** Below this age the relative form is preferred over the absolute date. */
const RECENT_THRESHOLD_MS = 24 * 60 * 60 * 1000;

/** Returns true when `value` parses to a valid date. */
export const isValidTimestamp = (value?: string | null): value is string => {
  if (!value) {
    return false;
  }
  return !Number.isNaN(new Date(value).getTime());
};

const RELATIVE_TIME_DIVISIONS: { amount: number; unit: Intl.RelativeTimeFormatUnit }[] = [
  { amount: 60, unit: 'second' },
  { amount: 60, unit: 'minute' },
  { amount: 24, unit: 'hour' },
  { amount: 7, unit: 'day' },
  { amount: 4.34524, unit: 'week' },
  { amount: 12, unit: 'month' },
  { amount: Number.POSITIVE_INFINITY, unit: 'year' },
];

/**
 * Intl formatters are expensive to construct and every message row formats its
 * timestamp on each render, so they are built once per locale (and clock format).
 */
const resolvedLocales = new Map<string, string | undefined>();
const relativeFormatters = new Map<string, Intl.RelativeTimeFormat>();
const absoluteFormatters = new Map<string, Intl.DateTimeFormat>();

/** Returns the locale only when it is a syntactically valid BCP-47 tag, else undefined. */
const resolveLocale = (locale?: string): string | undefined => {
  if (!locale) {
    return undefined;
  }
  if (resolvedLocales.has(locale)) {
    return resolvedLocales.get(locale);
  }
  let resolved: string | undefined;
  try {
    Intl.DateTimeFormat.supportedLocalesOf(locale);
    resolved = locale;
  } catch {
    resolved = undefined;
  }
  resolvedLocales.set(locale, resolved);
  return resolved;
};

const getRelativeFormatter = (locale?: string): Intl.RelativeTimeFormat => {
  const key = locale ?? '';
  let formatter = relativeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    relativeFormatters.set(key, formatter);
  }
  return formatter;
};

const getAbsoluteFormatter = (locale?: string, hour12?: boolean): Intl.DateTimeFormat => {
  const key = `${locale ?? ''}|${String(hour12)}`;
  let formatter = absoluteFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      hour12,
    });
    absoluteFormatters.set(key, formatter);
  }
  return formatter;
};

const formatRelativeTime = (from: Date, to: Date, locale?: string): string => {
  const formatter = getRelativeFormatter(locale);
  let duration = (from.getTime() - to.getTime()) / 1000;
  for (const division of RELATIVE_TIME_DIVISIONS) {
    if (Math.abs(duration) < division.amount) {
      return formatter.format(Math.round(duration), division.unit);
    }
    duration /= division.amount;
  }
  return formatter.format(Math.round(duration), 'year');
};

/**
 * Formats a message timestamp into locale-aware relative and absolute strings.
 * Returns null when the value is missing or unparseable, so callers can skip
 * rendering the timestamp entirely.
 */
export const getMessageTimestamp = (
  value?: string | null,
  locale?: string,
  hour12?: boolean,
): MessageTimestamp | null => {
  if (!isValidTimestamp(value)) {
    return null;
  }

  const date = new Date(value);
  const now = new Date(Date.now());
  const safeLocale = resolveLocale(locale);

  return {
    iso: date.toISOString(),
    relative: formatRelativeTime(date, now, safeLocale),
    absolute: getAbsoluteFormatter(safeLocale, hour12).format(date),
    isRecent: Math.abs(now.getTime() - date.getTime()) < RECENT_THRESHOLD_MS,
  };
};

/** A calendar day in the reader's time zone, as a comparable key. */
export const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

const DAY_FORMATS: Record<'weekday' | 'date' | 'year', Intl.DateTimeFormatOptions> = {
  weekday: { weekday: 'long' },
  date: { weekday: 'long', month: 'long', day: 'numeric' },
  year: { year: 'numeric', month: 'long', day: 'numeric' },
};

const getDayFormatter = (
  locale: string | undefined,
  kind: keyof typeof DAY_FORMATS,
): Intl.DateTimeFormat => {
  const key = `${locale ?? ''}|${kind}`;
  let formatter = dayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, DAY_FORMATS[kind]);
    dayFormatters.set(key, formatter);
  }
  return formatter;
};

/** Upper-cases the first letter where the script has case ("today" -> "Today"). */
const capitalize = (text: string, locale?: string): string =>
  text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

export type DayLabel = {
  /** Localized label: "Today", "Yesterday", a weekday this week, or the date. */
  label: string;
  /** ISO date (YYYY-MM-DD, reader's time zone) for the `<time>` element. */
  iso: string;
};

/**
 * Names the calendar day of a message for a divider: today and yesterday in words, a weekday
 * within the past week, then the date (with the year once it is not the current one). Every form
 * comes from `Intl`, so it follows the reader's language and that language's own calendar.
 */
export const getDayLabel = (value?: string | null, locale?: string): DayLabel | null => {
  if (!isValidTimestamp(value)) {
    return null;
  }
  const safeLocale = resolveLocale(locale);
  const date = new Date(value);
  const now = new Date(Date.now());
  const startOf = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const days = Math.round((startOf(now).getTime() - startOf(date).getTime()) / 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const iso = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  let label: string;
  if (days === 0 || days === 1) {
    label = getRelativeFormatter(safeLocale).format(-days, 'day');
  } else if (days > 1 && days < 7) {
    label = getDayFormatter(safeLocale, 'weekday').format(date);
  } else if (date.getFullYear() === now.getFullYear()) {
    label = getDayFormatter(safeLocale, 'date').format(date);
  } else {
    label = getDayFormatter(safeLocale, 'year').format(date);
  }
  return { label: capitalize(label, safeLocale), iso };
};

/** A message's calendar day key, or null while it has no valid `createdAt`. */
export const messageDay = (value?: string | null): string | null =>
  isValidTimestamp(value) ? dayKey(new Date(value)) : null;

/**
 * Which rows open a new calendar day, by index, from each row's day key. Nothing is marked while
 * the whole thread falls on one day; once it spans several, the first dated row is marked too so
 * every block is named. A row without a day (a reply still streaming) belongs to the day before it.
 */
export function dayBreaks(days: ReadonlyArray<string | null>): boolean[] {
  const breaks: boolean[] = new Array(days.length).fill(false);
  let previous: string | null = null;
  let first = -1;
  let spans = false;
  for (let index = 0; index < days.length; index++) {
    const key = days[index];
    if (key == null) {
      continue;
    }
    if (previous == null) {
      first = index;
    } else if (key !== previous) {
      breaks[index] = true;
      spans = true;
    }
    previous = key;
  }
  if (spans && first >= 0) {
    breaks[first] = true;
  }
  return breaks;
}
