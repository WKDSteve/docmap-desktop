/** Doubles a number. */
export function double(n) {
  return n * 2;
}

/** „Vierfach“, and nothing for 0. */
export function fourfold(n) {
  if (n === 0) return 0;
  return double(double(n));
}
