export function clamp<T extends number>(input: T): number {
  return input > 8 ? 8 : input
}
