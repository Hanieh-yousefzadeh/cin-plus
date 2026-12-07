export type CalendarDuration = { value: number; unit: 'month' | 'year' };

const tehran = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tehran', calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  second: 'numeric', fractionalSecondDigits: 3,
});
const dayMs = 86_400_000;

function gregorianDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

// Encode Tehran's wall-clock fields as UTC only to perform calendar arithmetic.
function wallClock(instant: number): Date {
  const fields = Object.fromEntries(tehran.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  const local = gregorianDate(fields.year, fields.month - 1, fields.day);
  local.setUTCHours(fields.hour, fields.minute, fields.second, fields.fractionalSecond);
  return local;
}

function fromWallClock(target: number): Date {
  const before = target - dayMs;
  const after = target + dayMs;
  const first = target - (wallClock(before).getTime() - before);
  const second = target - (wallClock(after).getTime() - after);
  const candidates = [Math.min(first, second), Math.max(first, second)];
  // At a repeated hour use the earlier instant. In a gap advance by the offset change.
  return new Date(candidates.find(instant => wallClock(instant).getTime() === target) ?? candidates[1]);
}

export function addTehranDuration(start: Date, duration: CalendarDuration): Date {
  if (!Number.isInteger(duration.value) || duration.value < 1) throw new RangeError('Invalid subscription duration.');
  const local = wallClock(start.getTime());
  const wantedDay = local.getUTCDate();
  const months = duration.unit === 'year' ? duration.value * 12 : duration.value;
  local.setUTCMonth(local.getUTCMonth() + months, 1);
  const lastDay = gregorianDate(local.getUTCFullYear(), local.getUTCMonth() + 1, 0).getUTCDate();
  local.setUTCDate(Math.min(wantedDay, lastDay));
  return fromWallClock(local.getTime());
}

function splitMicroseconds(instant: bigint) {
  const remainder = (instant % 1000n + 1000n) % 1000n;
  return { milliseconds: Number((instant - remainder) / 1000n), remainder };
}

export function calendarEndUs(start: bigint, duration: CalendarDuration): bigint {
  const { milliseconds, remainder } = splitMicroseconds(start);
  return BigInt(addTehranDuration(new Date(milliseconds), duration).getTime()) * 1000n + remainder;
}

export function timestampFromUs(instant: bigint): string {
  const { milliseconds, remainder } = splitMicroseconds(instant);
  return new Date(milliseconds).toISOString().slice(0, -1) + remainder.toString().padStart(3, '0') + 'Z';
}
