import assert from 'node:assert/strict';
import {
  currentStore,
  currentTransaction,
  runWithRequestStoreContext,
  setCurrentStore,
  setCurrentTransaction,
} from '../backend/request-store-context.mjs';

const retail = await runWithRequestStoreContext({ activeStore: 'retail' }, async () => {
  setCurrentTransaction({ id: 'retail-tx' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const result = [currentStore(), currentTransaction().id];
  setCurrentTransaction(null);
  return result;
});
const wholesale = await runWithRequestStoreContext({ activeStore: 'wholesale' }, async () => {
  setCurrentTransaction({ id: 'wholesale-tx' });
  await new Promise((resolve) => setTimeout(resolve, 1));
  const result = [currentStore(), currentTransaction().id];
  setCurrentTransaction(null);
  return result;
});
assert.deepEqual(retail, ['retail', 'retail-tx']);
assert.deepEqual(wholesale, ['wholesale', 'wholesale-tx']);
assert.equal(currentStore(), null, 'request-scoped store state does not escape its request');
assert.equal(currentTransaction(), null, 'request-scoped transactions do not escape their request');
console.log('PASS request store context: concurrent requests keep store and transaction state isolated.');
