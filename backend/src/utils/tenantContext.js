/**
 * src/utils/tenantContext.js
 * AsyncLocalStorage context carrying the active SaaS tenant (ownerId & optional BotConfig)
 * across HTTP requests and async Meta webhook handlers.
 */

import { AsyncLocalStorage } from 'async_hooks';

export const tenantStorage = new AsyncLocalStorage();

export const runWithTenant = (context, fn) => tenantStorage.run(context, fn);

export const getTenantContext = () => tenantStorage.getStore() || null;

export const getTenantOwnerId = () => tenantStorage.getStore()?.ownerId || null;
