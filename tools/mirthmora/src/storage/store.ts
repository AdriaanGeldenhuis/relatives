import { applyPlayerCommand } from './economy';
import { ProfileConflictError } from './errors';
import { createPlayerProfile, decodeProfile } from './schema';
import type { PlayerCommand, PlayerProfile, PlayerStore } from './types';

const STORE = 'player';
const DATABASE = 'mirthmora';
const DATABASE_VERSION = 1;
const PRIMARY = 'primary';
const BACKUP = 'backup';

interface StoreOptions {
  databaseName?: string;
  indexedDB?: IDBFactory;
  now?: () => string;
}

interface StoredRead {
  profile: PlayerProfile;
  recovered: boolean;
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DATABASE_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other MIRTHMORA windows so this save can open.'));
    };
    request.onerror = () => reject(request.error ?? new Error('The MIRTHMORA save could not open.'));
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function updateProfile(previous: PlayerProfile, expectedRevision: number, command: PlayerCommand, now: string): PlayerProfile {
  if (previous.revision !== expectedRevision) throw new ProfileConflictError(expectedRevision, previous.revision);
  return applyPlayerCommand(previous, command, now);
}

function selectProfile(store: IDBObjectStore, raw: unknown, backup: unknown, now: string): StoredRead {
  const main = decodeProfile(raw);
  if (main) {
    if (main !== raw) store.put(main, PRIMARY);
    if (backup === undefined) store.put(main, BACKUP);
    return { profile: main, recovered: false };
  }

  const alternate = decodeProfile(backup);
  const profile = alternate ?? createPlayerProfile(now);
  if (raw !== undefined) store.put(raw, 'quarantine-primary');
  if (backup !== undefined && !alternate) store.put(backup, 'quarantine-backup');
  store.put(profile, PRIMARY);
  store.put(profile, BACKUP);
  return { profile, recovered: raw !== undefined || backup !== undefined };
}

function transact(
  db: IDBDatabase,
  now: () => string,
  command?: PlayerCommand,
  expectedRevision?: number,
): Promise<StoredRead> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const current = store.get(PRIMARY);
    const backup = store.get(BACKUP);
    let result: StoredRead | undefined;
    let failure: unknown;

    // Keep the reads, comparison and puts inside one active transaction callback.
    backup.onsuccess = () => {
      try {
        const timestamp = now();
        const selected = selectProfile(store, current.result, backup.result, timestamp);
        const previous = selected.profile;
        if (command !== undefined && expectedRevision !== undefined) {
          const profile = updateProfile(previous, expectedRevision, command, timestamp);
          if (profile !== previous) {
            store.put(previous, BACKUP);
            store.put(profile, PRIMARY);
          }
          result = { ...selected, profile };
        } else {
          result = selected;
        }
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };

    tx.onabort = () => reject(failure ?? tx.error ?? new Error('The save was interrupted. Try again.'));
    tx.oncomplete = () => {
      if (result) resolve(result);
      else reject(new Error('The save did not return a profile.'));
    };
  });
}

export async function openPlayerStore(options: StoreOptions = {}): Promise<PlayerStore> {
  const factory = options.indexedDB ?? globalThis.indexedDB;
  if (!factory) throw new Error('This browser does not provide durable save storage.');
  const database = await openDatabase(factory, options.databaseName ?? DATABASE);
  const now = options.now ?? (() => new Date().toISOString());
  return {
    read: () => transact(database, now),
    update: async (expectedRevision, command) => (await transact(database, now, command, expectedRevision)).profile,
    close: () => database.close(),
  };
}

/** Explicit unsaved mode for browser contexts without durable storage. */
export function createMemoryPlayerStore(now = () => new Date().toISOString()): PlayerStore {
  let profile = createPlayerProfile(now());
  return {
    async read() {
      return { profile: structuredClone(profile), recovered: false };
    },
    async update(expectedRevision, command) {
      profile = updateProfile(profile, expectedRevision, command, now());
      return structuredClone(profile);
    },
    close() {},
  };
}
