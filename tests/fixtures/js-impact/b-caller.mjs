import {writeRow as persist} from './a-writer.mjs';
export function confirmRow(value) {
  return persist(value);
}
export function shadowed(persist) {
  return persist('not a static call to writeRow');
}
