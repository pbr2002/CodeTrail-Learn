import { limit, type Values } from './a-core.js'
import { Chip } from './d-chip.tsx'
export function Counter(props: Values & { callback: (n: number) => number }) {
  const n: number = limit(props)
  props.callback(n)
  return <Chip count={n} />
}
