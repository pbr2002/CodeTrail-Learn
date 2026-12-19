export function writeRow(value) {
  if (!value) return null;
  save('ledger.txt', value);
  return value;
}
import {writeFileSync as save} from 'node:fs';
