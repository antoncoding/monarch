export const LOCAL_TIME_ZONE = 'local';

const FALLBACK_TIME_ZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Australia/Sydney',
];

type DateTimeFormatKind = 'date' | 'dateTime' | 'time' | 'compact';

function createFormatter(timeZonePreference: string, kind: DateTimeFormatKind): Intl.DateTimeFormat {
  const timeZone = timeZonePreference === LOCAL_TIME_ZONE ? undefined : timeZonePreference;
  const dateOptions: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: kind === 'date' ? 'short' : '2-digit',
    year: 'numeric',
  };
  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  };
  const formats: Record<DateTimeFormatKind, Intl.DateTimeFormatOptions> = {
    date: dateOptions,
    time: timeOptions,
    dateTime: { ...dateOptions, ...timeOptions },
    compact: { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
  };
  const options = formats[kind];

  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat('en-US', options);
  }
}

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((part) => part.type === type)?.value ?? '';
}

export function formatCompactTimeRange(start: Date, end: Date, timeZone: string) {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;

  const formatter = createFormatter(timeZone, 'compact');
  const from = formatter.formatToParts(start);
  const to = formatter.formatToParts(end);
  const showYear = getPart(from, 'year') !== getPart(to, 'year');
  const label = (parts: Intl.DateTimeFormatPart[]) => {
    const date = `${getPart(parts, 'month')} ${getPart(parts, 'day')}`;
    const minutes = getPart(parts, 'minute');
    const time = `${getPart(parts, 'hour')}${minutes === '00' ? '' : `:${minutes}`}${getPart(parts, 'dayPeriod')}`;
    return `${date}${showYear ? `, ${getPart(parts, 'year')}` : ''}, ${time}`;
  };
  const startZone = getPart(from, 'timeZoneName');
  const endZone = getPart(to, 'timeZoneName');
  return startZone === endZone
    ? { range: `${label(from)} – ${label(to)}`, zone: endZone }
    : { range: `${label(from)} ${startZone} – ${label(to)} ${endZone}`, zone: null };
}

export function formatDateInTimeZone(date: Date, timeZonePreference: string): string {
  if (!Number.isFinite(date.getTime())) return '-';
  return createFormatter(timeZonePreference, 'date').format(date);
}

export function formatDateTimeInTimeZone(date: Date, timeZonePreference: string): string {
  if (!Number.isFinite(date.getTime())) return '-';

  const parts = createFormatter(timeZonePreference, 'dateTime').formatToParts(date);
  const datePart = `${getPart(parts, 'year')}-${getPart(parts, 'month')}-${getPart(parts, 'day')}`;
  const timePart = `${getPart(parts, 'hour')}:${getPart(parts, 'minute')}:${getPart(parts, 'second')}`;
  const zonePart = getPart(parts, 'timeZoneName');
  return `${datePart} ${timePart}${zonePart ? ` ${zonePart}` : ''}`;
}

export function formatTimeInTimeZone(date: Date, timeZonePreference: string, precision: 'minute' | 'second' = 'second'): string {
  if (!Number.isFinite(date.getTime())) return '-';

  const parts = createFormatter(timeZonePreference, 'time').formatToParts(date);
  const seconds = precision === 'second' ? `:${getPart(parts, 'second')}` : '';
  const timePart = `${getPart(parts, 'hour')}:${getPart(parts, 'minute')}${seconds}`;
  const zonePart = getPart(parts, 'timeZoneName');
  return `${timePart}${zonePart ? ` ${zonePart}` : ''}`;
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getSupportedTimeZones(): string[] {
  try {
    const intlWithSupportedValues = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
    const supportedTimeZones = intlWithSupportedValues.supportedValuesOf?.('timeZone');
    if (supportedTimeZones?.length) return supportedTimeZones;
  } catch {
    // Fall through to the compact compatibility list.
  }

  return FALLBACK_TIME_ZONES;
}

export function getTimeZoneLabel(timeZonePreference: string): string {
  if (timeZonePreference === LOCAL_TIME_ZONE) {
    return `Local (${getLocalTimeZone().replaceAll('_', ' ')})`;
  }

  return timeZonePreference.replaceAll('_', ' ');
}
