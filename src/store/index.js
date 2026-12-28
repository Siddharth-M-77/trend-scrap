import { STORAGE_MODE } from '../config.js';
import { createFileStore } from './fileStore.js';
import { createMongoRedisStore } from './mongoRedisStore.js';

export function createStore(mode = STORAGE_MODE) {
  if (mode === 'mongo' || mode === 'mongodb') {
    return createMongoRedisStore();
  }
  return createFileStore();
}
