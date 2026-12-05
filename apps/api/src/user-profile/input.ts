export type ProfileUpdates = {
  first_name?: string | null;
  last_name?: string | null;
  birth_date?: Date | null;
  gender?: null;
};

export const maxProfileNameLength = 100;

const localDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran', calendar: 'gregory', year: 'numeric', month: '2-digit', day: '2-digit',
});

function profileName(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.isWellFormed()) return;
  const name = value.trim().normalize('NFC');
  if (name && [...name].length <= maxProfileNameLength && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return name;
}

function birthDate(value: unknown, today: string): Date | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || value.startsWith('0000') || value > today) return;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return parsed;
}

export function profileUpdates(body: unknown, now = new Date()): ProfileUpdates | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const fields = Object.entries(body);
  if (!fields.length) return;
  const updates: ProfileUpdates = {};
  for (const [field, value] of fields) {
    switch (field) {
      case 'firstName': {
        const name = profileName(value);
        if (name === undefined) return;
        updates.first_name = name;
        break;
      }
      case 'lastName': {
        const name = profileName(value);
        if (name === undefined) return;
        updates.last_name = name;
        break;
      }
      case 'birthDate': {
        const date = birthDate(value, localDate.format(now));
        if (date === undefined) return;
        updates.birth_date = date;
        break;
      }
      case 'gender':
        if (value !== null) return;
        updates.gender = null;
        break;
      default:
        return;
    }
  }
  return updates;
}
