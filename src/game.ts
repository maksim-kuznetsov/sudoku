import type { Puzzle } from './generator.ts';
import { cellIndices, cellPeers, digitBit } from './sudoku.ts';

export const defaults = { check: true, conflicts: true, autoNotes: true, dark: false };
export type Settings = typeof defaults;
type CellBefore = [index: number, value: number, notes: number];

export type Game = Puzzle & {
  id: string;
  board: number[];
  notes: number[];
  history: CellBefore[][];
  elapsedMs: number;
  clock: { since: number; owner: string } | null;
  errors: number;
  paused: boolean;
  won: boolean;
};

export function newGame(puzzle: Puzzle, id: string): Game {
  return {
    ...puzzle,
    id,
    board: [...puzzle.puzzle],
    notes: cellIndices.map(() => 0),
    history: [],
    elapsedMs: 0,
    clock: null,
    errors: 0,
    paused: false,
    won: false,
  };
}

export function elapsed(game: Game, now = Date.now()): number {
  return game.elapsedMs + (game.clock ? Math.max(0, now - game.clock.since) : 0);
}

export function secondsPlayed(game: Game, now = Date.now()): number {
  return Math.floor(elapsed(game, now) / 1000);
}

export function stopClock(game: Game, now: number) {
  game.elapsedMs = elapsed(game, now);
  game.clock = null;
}

export const clockCheckpointMs = 5000;

export function checkpointClock(game: Game, owner: string, now: number): boolean {
  const clock = game.clock;
  if (!clock || clock.owner !== owner || now <= clock.since) return false;
  game.elapsedMs += now - clock.since;
  clock.since = now;
  return true;
}

export function pauseLostClock(game: Game, owner: string): boolean {
  if (game.clock?.owner !== owner) return false;
  game.clock = null;
  game.paused = true;
  return true;
}

export function runClock(game: Game, owner: string, now: number): boolean {
  if (game.won || game.paused || game.clock?.owner === owner) return false;
  stopClock(game, now);
  game.clock = { owner, since: now };
  return true;
}

export function pause(game: Game, now: number, owner?: string): boolean {
  if (game.paused || game.won || (owner !== undefined && game.clock?.owner !== owner)) return false;
  stopClock(game, now);
  game.paused = true;
  return true;
}

export function completeDigit(game: Game, digit: number): boolean {
  return game.board.filter((value, index) => value === digit && game.solution[index] === digit).length === 9;
}

export const canPlay = (game: Game | null): game is Game => Boolean(game && !game.paused && !game.won);

function recordMove(game: Game, edit: (set: (index: number, value: number, notes: number) => void) => void) {
  const change: CellBefore[] = [];
  edit((index, value, notes) => {
    if (game.board[index] === value && game.notes[index] === notes) return;
    change.push([index, game.board[index], game.notes[index]]);
    game.board[index] = value;
    game.notes[index] = notes;
  });
  if (change.length) game.history.push(change);
  return change.length > 0;
}

function place(game: Game, index: number, digit: number, autoNotes: boolean) {
  return recordMove(game, set => {
    set(index, digit, 0);
    if (!autoNotes) return;
    for (const peer of cellPeers[index]) set(peer, game.board[peer], game.notes[peer] & ~digitBit(digit));
  });
}

export function enterDigit(game: Game, settings: Settings, index: number, digit: number, noteMode: boolean) {
  if (!canPlay(game) || index < 0 || index >= 81 || game.puzzle[index] || completeDigit(game, digit)) return false;
  if (noteMode) {
    if (game.board[index]) return false;
    return recordMove(game, set => set(index, 0, game.notes[index] ^ digitBit(digit)));
  }
  if (game.board[index] === digit) return false;
  const changed = place(game, index, digit, settings.autoNotes);
  if (settings.check && digit !== game.solution[index]) game.errors++;
  return changed;
}

export function erase(game: Game, index: number) {
  if (!canPlay(game) || index < 0 || index >= 81 || game.puzzle[index]) return false;
  return recordMove(game, set => set(index, 0, 0));
}

export function undo(game: Game) {
  if (!canPlay(game)) return false;
  const change = game.history.pop();
  if (!change) return false;
  for (const [index, value, notes] of change) {
    game.board[index] = value;
    game.notes[index] = notes;
  }
  return true;
}

export function hint(game: Game, settings: Settings, selected: number): number {
  if (!canPlay(game)) return -1;
  const index = selected < 0 || game.board[selected] === game.solution[selected]
    ? game.board.findIndex((value, index) => value !== game.solution[index]) : selected;
  if (index >= 0) place(game, index, game.solution[index], settings.autoNotes);
  return index;
}

export function finish(game: Game, now: number): boolean {
  if (game.won || game.board.some((value, index) => value !== game.solution[index])) return false;
  stopClock(game, now);
  game.won = true;
  return true;
}

type Snapshot = { board: number[]; notes: number[][] };
export type LegacyGame = Snapshot & Omit<Game, keyof Snapshot | 'clock' | 'elapsedMs' | 'history' | 'id'> & {
  history: Snapshot[];
  seconds: number;
};

export function migrateGame(old: LegacyGame): Game {
  const { notes, history, seconds, ...game } = old;
  const mask = (values: number[]) => values.reduce((bits, value) => bits | digitBit(value), 0);
  const snapshots = [...history, { board: old.board, notes }].map(snapshot => ({
    board: snapshot.board,
    notes: snapshot.notes.map(mask),
  }));
  return {
    ...game,
    id: 'legacy',
    notes: snapshots[snapshots.length - 1].notes,
    history: history.map((_, position) => {
      const before = snapshots[position], after = snapshots[position + 1];
      return cellIndices.flatMap<CellBefore>(index =>
        before.board[index] !== after.board[index] || before.notes[index] !== after.notes[index]
          ? [[index, before.board[index], before.notes[index]]] : [],
      );
    }),
    elapsedMs: seconds * 1000,
    clock: null,
  };
}
