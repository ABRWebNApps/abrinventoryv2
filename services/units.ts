import { ItemUnit } from '../types';

// Rules for per-unit tracking (IMEI / serial / Unit ID).
//
// Nothing here talks to the database or to hardware. These helpers decide
// whether typed or scanned values look like real units, and they generate the
// Unit IDs the labels are printed with. The same rules run on save and on the
// bulk-paste path, so a duplicate is caught before the request, not by 23505.

// Unit IDs are short, uppercase, and prefixed so a stray 15-digit IMEI can
// never be mistaken for one. Randomness comes from crypto.randomUUID where it
// exists (48 bits here), so a bulk entry of 50 phones cannot collide.
export const generateUnitId = (): string => {
  const c = (globalThis as any)?.crypto;
  if (c?.randomUUID) {
    return 'U-' + c.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
  }
  const time = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 9).toUpperCase();
  return `U-${time}${rand}`;
};

export const isUnitId = (value: string): boolean => /^U-[0-9A-Z]+$/.test((value || '').trim().toUpperCase());

// A hand-typed IMEI is digits only, exactly 15. (Luhn is not enforced: some
// vendors ship IMEIs that fail it, and rejecting a real phone is worse than
// accepting a mistyped one the operator can see on screen.)
export const validateImei = (raw: string): string => {
  const value = (raw || '').trim();
  if (!value) return '';
  if (!/^\d+$/.test(value)) return 'IMEI must be digits only.';
  if (value.length !== 15) return `IMEI must be 15 digits - got ${value.length}.`;
  return '';
};

// A unit's scan code is whatever the product's own QR label already carries —
// no shop-printed label involved. Real values look like 353967111234561,
// C02XK1ABCD, SN/2024-0091 or a hex string. Rejected: anything with a space,
// and anything containing no letter or digit at all. That last rule is what
// keeps a junk bulk-paste line ("!!!", "---") on screen instead of turning it
// into a unit nobody can ever scan back.
const hasAlphanumeric = (value: string): boolean => /[A-Za-z0-9]/.test(value);

const looksLikeScanCode = (value: string): boolean =>
  value.length >= 3 && value.length <= 200 && !/\s/.test(value) && hasAlphanumeric(value);

export const validateSerial = (raw: string): string => {
  const value = (raw || '').trim();
  if (!value) return '';
  if (/\s/.test(value)) return 'Scan code cannot contain spaces.';
  if (value.length < 3) return 'Scan code looks too short.';
  if (value.length > 200) return 'Scan code is too long.';
  if (!hasAlphanumeric(value)) return 'Scan code must contain at least one letter or digit.';
  return '';
};

// What a unit is called on screen and in the scanner results: the IMEI if it
// has one, otherwise the serial, otherwise the bare Unit ID.
export const unitLabel = (u: Pick<ItemUnit, 'id' | 'imei1' | 'serial'>): string =>
  u.imei1 || u.serial || u.id;

export type UnitProblem = { index: number; message: string };

// Validate a whole set of units at once. `existing` are units already in the
// inventory belonging to OTHER products - their IMEI/serial values are taken,
// so a duplicate is named before the save is attempted.
export const validateUnits = (
  units: ItemUnit[],
  existing: ItemUnit[] = []
): UnitProblem[] => {
  const problems: UnitProblem[] = [];
  const seenImei = new Set<string>();
  const seenSerial = new Set<string>();
  const seenId = new Set<string>();

  const takenImei = new Set(existing.map(u => (u.imei1 || '').trim()).filter(Boolean));
  const takenSerial = new Set(existing.map(u => (u.serial || '').trim()).filter(Boolean));

  units.forEach((u, index) => {
    const imei1 = (u.imei1 || '').trim();
    const imei2 = (u.imei2 || '').trim();
    const serial = (u.serial || '').trim();

    if (!imei1 && !serial) {
      problems.push({ index, message: 'Add an IMEI or a serial - a unit with neither cannot be identified.' });
    }

    const imei1Error = validateImei(imei1);
    if (imei1Error) problems.push({ index, message: `IMEI 1: ${imei1Error}` });
    const imei2Error = validateImei(imei2);
    if (imei2Error) problems.push({ index, message: `IMEI 2: ${imei2Error}` });
    const serialError = validateSerial(serial);
    if (serialError) problems.push({ index, message: `Serial: ${serialError}` });

    if (imei1 && imei1 === imei2) {
      problems.push({ index, message: `IMEI 1 and IMEI 2 are the same value (${imei1}).` });
    }

    if (seeAndReport(seenImei, imei1, `IMEI ${imei1} is repeated in this list.`, problems, index)) return;
    if (imei1 && takenImei.has(imei1)) {
      problems.push({ index, message: `IMEI ${imei1} is already registered to another unit.` });
    }
    if (imei2) {
      if (seenImei.has(imei2)) problems.push({ index, message: `IMEI ${imei2} is repeated in this list.` });
      else if (takenImei.has(imei2)) problems.push({ index, message: `IMEI ${imei2} is already registered to another unit.` });
      else seenImei.add(imei2);
    }

    seeSerial(seenSerial, serial, takenSerial, problems, index);
    seeId(seenId, u.id, problems, index);
  });

  return problems;
};

const seeAndReport = (
  seen: Set<string>, value: string, message: string, problems: UnitProblem[], index: number
): boolean => {
  if (!value) return false;
  if (seen.has(value)) { problems.push({ index, message }); return true; }
  seen.add(value);
  return false;
};

const seeSerial = (
  seen: Set<string>, serial: string, taken: Set<string>, problems: UnitProblem[], index: number
): void => {
  if (!serial) return;
  if (seen.has(serial)) { problems.push({ index, message: `Serial ${serial} is repeated in this list.` }); return; }
  if (taken.has(serial)) { problems.push({ index, message: `Serial ${serial} is already registered to another unit.` }); return; }
  seen.add(serial);
};

const seeId = (seen: Set<string>, id: string, problems: UnitProblem[], index: number): void => {
  if (!id) return;
  if (seen.has(id)) problems.push({ index, message: `Unit ID ${id} is repeated.` });
  else seen.add(id);
};

// One pasted line becomes one unit. A 15-digit line is an IMEI; anything else
// with digits or letters is a serial. Lines may also carry a second field
// ("imei1,imei2" or "imei1,imei2,serial") for dual-SIM batches. Lines with no
// usable value are returned separately so the form can name them.
export const parseUnitLines = (
  raw: string
): { units: { imei1?: string; imei2?: string; serial?: string }[]; skipped: string[] } => {
  const units: { imei1?: string; imei2?: string; serial?: string }[] = [];
  const skipped: string[] = [];

  raw.split(/\r?\n/).forEach(line => {
    const parts = line.split(/[\s,;\t]+/).map(p => p.trim()).filter(Boolean);
    if (!parts.length) return;

    const imei1 = parts.find(p => /^\d{15}$/.test(p));
    const others = parts.filter(p => p !== imei1);
    const imei2 = others.find(p => /^\d{15}$/.test(p));
    const serial = others.find(p => p !== imei2 && looksLikeScanCode(p));

    if (!imei1 && !imei2 && !serial) { skipped.push(line.trim()); return; }
    units.push({ imei1, imei2, serial });
  });

  return { units, skipped };
};
