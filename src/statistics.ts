import type { Level } from './sudoku.ts';

export type RecordForLevel = { started: number; won: number; times: number[] };
export type Statistics = Partial<Record<Level, RecordForLevel>>;

export const emptyRecord = (): RecordForLevel => ({ started: 0, won: 0, times: [] });

export function recordStart(stats: Statistics, level: Level) {
  (stats[level] ??= emptyRecord()).started++;
}

export function recordWin(stats: Statistics, level: Level, seconds: number) {
  const record = stats[level] ??= { ...emptyRecord(), started: 1 };
  record.won++;
  record.times.push(seconds);
}

export function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export function summarize(record: RecordForLevel) {
  const { started, won, times } = record;
  return {
    started,
    won,
    percentage: started ? Math.round(won / started * 100) : 0,
    best: times.length ? formatTime(times.reduce((best, time) => Math.min(best, time))) : '—',
    average: times.length ? formatTime(Math.round(times.reduce((total, time) => total + time, 0) / times.length)) : '—',
  };
}