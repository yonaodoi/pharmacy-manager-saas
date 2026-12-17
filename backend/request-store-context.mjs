import { AsyncLocalStorage } from 'node:async_hooks';

const requestContexts = new AsyncLocalStorage();
let defaultStore = null;
let defaultTransaction = null;

export function runWithRequestStoreContext(context, operation) {
  return requestContexts.run(context, operation);
}

export function currentRequestStoreContext() {
  return requestContexts.getStore() || null;
}

export function currentStore() {
  return currentRequestStoreContext()?.activeStore ?? defaultStore;
}

export function setCurrentStore(store) {
  const context = currentRequestStoreContext();
  if (context) context.activeStore = store;
  else defaultStore = store;
}

export function currentTransaction() {
  const context = currentRequestStoreContext();
  return context ? context.transaction || null : defaultTransaction;
}

export function setCurrentTransaction(transaction) {
  const context = currentRequestStoreContext();
  if (context) context.transaction = transaction;
  else defaultTransaction = transaction;
}
