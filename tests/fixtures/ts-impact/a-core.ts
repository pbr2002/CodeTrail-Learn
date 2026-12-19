import { clamp } from './c-validate'
export type Values = { count: number }
export function limit(values: Values): number {
  return clamp(values.count)
}
