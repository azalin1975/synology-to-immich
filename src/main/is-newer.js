/** Compares versions such as 1.10.0 and 1.9.2 number by number. */
export function isNewer(version, current) {
  const numbers = (text) => text.split('.').map(Number);
  const [a, b] = [numbers(version), numbers(current)];
  const different = a.findIndex((number, index) => number !== b[index]);
  return different !== -1 && a[different] > b[different];
}
