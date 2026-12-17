import { checkpointClock, clockCheckpointMs, defaults, migrateGame } from './game.ts';
import type { Game, LegacyGame, Settings } from './game.ts';
import type { Statistics } from './statistics.ts';

export type State = { game: Game | null; settings: Settings; stats: Statistics };
type Update = (draft: State) => boolean;
type ClockCheckpoint = { gameId: string; clock: NonNullable<Game['clock']>; elapsedMs: number };
const blankState = (): State => ({ game: null, settings: { ...defaults }, stats: {} });
const databaseName = 'sudoku';
const storeName = 'state';
const stateKey = 'current';
const clockKey = 'clock';
const timeoutMs = 2500;

function readLegacy<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function legacyState(): State {
  const state = blankState();
  const old = readLegacy<LegacyGame | null>('sudoku-game', null);
  try {
    if (old) state.game = migrateGame(old);
  } catch {
    // A malformed game must not prevent importing unrelated settings and statistics.
  }
  state.settings = { ...defaults, ...readLegacy<Partial<Settings>>('sudoku-settings', {}) };
  state.stats = readLegacy('sudoku-stats', {});
  return state;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let expired = false;
    const timeout = setTimeout(() => {
      expired = true;
      reject(new Error('Storage open timed out'));
    }, timeoutMs);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName);
    };
    request.onerror = () => {
      clearTimeout(timeout);
      reject(request.error);
    };
    request.onblocked = () => {
      expired = true;
      clearTimeout(timeout);
      reject(new Error('Storage upgrade blocked'));
    };
    request.onsuccess = () => {
      clearTimeout(timeout);
      if (expired) request.result.close();
      else resolve(request.result);
    };
  });
}

// Read the latest state and apply one intent under the same cross-tab write lock.
function transact(db: IDBDatabase, update?: Update, clockOnly = false): Promise<{ state: State; written: boolean }> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, update ? 'readwrite' : 'readonly',
      clockOnly ? { durability: 'strict' } : undefined);
    const store = tx.objectStore(storeName);
    const request = store.get(stateKey);
    const clockRequest = store.get(clockKey);
    const timeout = setTimeout(() => {
      try { tx.abort(); } catch { /* The transaction has already finished. */ }
    }, timeoutMs);
    let state: State;
    let written = false;
    clockRequest.onsuccess = () => {
      try {
        const current = request.result as State | undefined;
        state = current ?? legacyState();
        const saved = clockRequest.result as ClockCheckpoint | undefined;
        const game = state.game;
        if (game && saved && game.id === saved.gameId && game.clock?.owner === saved.clock.owner) {
          game.clock = saved.clock;
          game.elapsedMs = saved.elapsedMs;
        }
        const changed = update?.(state) ?? false;
        written = Boolean(update && (!current || changed));
        if (!written) return;
        if (clockOnly && game?.clock) {
          const checkpoint: ClockCheckpoint = { gameId: game.id, clock: game.clock, elapsedMs: game.elapsedMs };
          store.put(checkpoint, clockKey);
        } else {
          store.put(state, stateKey);
          if (saved) store.delete(clockKey);
        }
      } catch {
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      clearTimeout(timeout);
      resolve({ state, written });
    };
    tx.onabort = () => {
      clearTimeout(timeout);
      reject(tx.error ?? new Error('Storage transaction aborted'));
    };
  });
}

export class StateStore {
  state = blankState();
  warning = '';
  private db?: IDBDatabase;
  private channel?: BroadcastChannel;
  private queue: Promise<unknown> = Promise.resolve();

  private readonly onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  async open() {
    try {
      this.db = await openDatabase();
      this.db.onversionchange = () => this.useMemory();
      this.db.onclose = () => this.useMemory();
      this.state = (await transact(this.db, () => false)).state;
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel('sudoku-state');
        this.channel.onmessage = () => { void this.refresh(); };
      }
      // Catch changes committed between our initial transaction and the subscription.
      await this.refresh();
    } catch {
      this.state = legacyState();
      this.useMemory();
    }
  }

  update(update: Update): Promise<State> {
    return this.commit(update);
  }

  checkpoint(gameId: string, owner: string, now: number): Promise<State> {
    return this.commit(({ game }) =>
      game?.id === gameId && game.clock !== null && now - game.clock.since >= clockCheckpointMs
      && checkpointClock(game, owner, now), true);
  }

  private commit(update: Update, clockOnly = false): Promise<State> {
    return this.enqueue(async () => {
      let draft: State | undefined;
      let reducerFailed = false;
      let reducerError: unknown;
      if (this.db) {
        try {
          const result = await transact(this.db, state => {
            draft = state;
            try {
              return update(state);
            } catch (error) {
              reducerFailed = true;
              reducerError = error;
              throw error;
            }
          }, clockOnly);
          this.state = result.state;
          if (result.written) this.channel?.postMessage(null);
          this.onChange();
          return this.state;
        } catch {
          if (reducerFailed) throw reducerError;
          this.useMemory();
        }
      }
      if (!draft) {
        draft = structuredClone(this.state);
        update(draft);
      }
      this.state = draft;
      this.onChange();
      return this.state;
    });
  }

  refresh(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.db) return;
      try {
        this.state = (await transact(this.db)).state;
        this.onChange();
      } catch {
        this.useMemory();
      }
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {});
    return result;
  }

  private useMemory() {
    this.db?.close();
    this.db = undefined;
    this.channel?.close();
    this.channel = undefined;
    this.warning = 'Хранилище недоступно или переполнено. Новые изменения сохраняются только до закрытия этой вкладки.';
    this.onChange();
  }
}
