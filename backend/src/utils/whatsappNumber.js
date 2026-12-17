/**
 * Convert a WhatsApp phone number to wa.me format: digits only, country code
 * included, no national trunk prefix. Venezuela numbers are often entered as
 * +58 0414...; wa.me requires +58 414... .
 */
export const normalizeWhatsAppNumber = (value) => {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('580') && digits.length === 13) {
    digits = `58${digits.slice(3)}`;
  }
  return digits;
};
