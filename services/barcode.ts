// Barcode rules for the USB HID scanners in the shop.
//
// A USB scanner is just a keyboard: it types the digits and presses Enter.
// Nothing here talks to hardware — these helpers only decide whether what was
// typed looks like a real product barcode before it reaches the database.

// One flat shape, not a discriminated union: this project compiles without
// strictNullChecks, and TypeScript will not narrow a boolean literal union
// under that setting.
export type BarcodeResult = { ok: boolean; code: string; error: string };

const fail = (error: string): BarcodeResult => ({ ok: false, code: '', error });

// EAN-8, UPC-A, EAN-13. Anything else (URLs from a manufacturer QR sticker,
// per-unit serials such as 00090105AC200080) is rejected.
const VALID_LENGTHS = [8, 12, 13];

// Mod-10 check digit. Same weighting for all three symbologies: from the right,
// data digits alternate 3, 1, 3, ...
const hasValidCheckDigit = (code: string): boolean => {
  const digits = code.split('').map(Number);
  const check = digits.pop() as number;
  let sum = 0;
  digits.reverse().forEach((digit, index) => {
    sum += digit * (index % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10 === check;
};

export const validateBarcode = (raw: string): BarcodeResult => {
  const code = (raw ?? '').trim();

  if (!code) return fail('Scan or type a barcode first.');
  if (/:\/\//.test(code) || /^https?\./i.test(code) || /^www\./i.test(code)) {
    return fail('That is a website link, not a product barcode.');
  }
  if (!/^\d+$/.test(code)) {
    return fail('Barcode must be digits only - letters mean it is a unit serial, not a product barcode.');
  }
  if (!VALID_LENGTHS.includes(code.length)) {
    return fail(`Barcode must be 8 (EAN-8), 12 (UPC-A) or 13 (EAN-13) digits - got ${code.length}.`);
  }
  if (!hasValidCheckDigit(code)) {
    return fail('Barcode check digit does not match - rescan the item.');
  }
  return { ok: true, code, error: '' };
};