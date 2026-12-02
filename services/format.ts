// Shared display formatters. Money and large numbers always get thousands
// separators; never use these on <input> values, IDs or phone numbers.
const numberFormat = new Intl.NumberFormat('en-NG');

export const formatNumber = (n: number | null | undefined): string =>
  numberFormat.format(Number.isFinite(n as number) ? (n as number) : 0);

export const formatCurrency = (
  amount: number | null | undefined,
  symbol = '₦'
): string => `${symbol}${formatNumber(amount)}`;
