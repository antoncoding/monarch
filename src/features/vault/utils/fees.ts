export function feeLabel(rate: number) {
  if (rate > 0 && rate < 0.000001) return '<0.0001%';
  return rate.toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 4 });
}
