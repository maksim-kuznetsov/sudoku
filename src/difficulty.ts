import { allDigits, cellPeers, digitBit, digits, maskSize, singleDigit, units } from './sudoku.ts';

const techniques = ['Одиночный кандидат', 'Скрытая одиночка', 'Пересечение кандидатов', 'Открытая пара'];
export type Rating = { level: number; solved: boolean; techniques: string[] };

const intersections = units.flatMap(from => units.flatMap(to => {
  const overlap = from.filter(index => to.includes(index));
  return overlap.length === 3 ? [{
    overlap,
    outside: from.filter(index => !overlap.includes(index)),
    targets: to.filter(index => !overlap.includes(index)),
  }] : [];
}));

export function ratePuzzle(puzzle: readonly number[]): Rating {
  const board = [...puzzle];
  const masks = board.map((digit, index) => digit ? 0 : cellPeers[index].reduce(
    (mask, peer) => board[peer] ? mask & ~digitBit(board[peer]) : mask, allDigits,
  ));
  const used = new Set<string>();
  let level = 0;

  function place(index: number, bit: number) {
    board[index] = singleDigit(bit);
    masks[index] = 0;
    for (const peer of cellPeers[index]) masks[peer] &= ~bit;
  }

  function nakedSingle() {
    const index = masks.findIndex(mask => maskSize[mask] === 1);
    if (index < 0) return false;
    place(index, masks[index]);
    return true;
  }

  function hiddenSingle() {
    for (const unit of units) {
      for (const digit of digits) {
        const bit = digitBit(digit);
        const positions = unit.filter(index => masks[index] & bit);
        if (positions.length !== 1) continue;
        place(positions[0], bit);
        return true;
      }
    }
    return false;
  }

  function lockedCandidates() {
    for (const { overlap, outside, targets } of intersections) {
      const insideMask = overlap.reduce((mask, index) => mask | masks[index], 0);
      const outsideMask = outside.reduce((mask, index) => mask | masks[index], 0);
      const targetMask = targets.reduce((mask, index) => mask | masks[index], 0);
      const confined = insideMask & ~outsideMask & targetMask;
      if (!confined) continue;
      const bit = digitBit(singleDigit(confined & -confined));
      for (const index of targets) masks[index] &= ~bit;
      return true;
    }
    return false;
  }

  function nakedPair() {
    for (const unit of units) {
      for (const index of unit) {
        const mask = masks[index];
        if (maskSize[mask] !== 2) continue;
        const pair = unit.filter(other => masks[other] === mask);
        if (pair.length !== 2) continue;
        const targets = unit.filter(other => masks[other] !== mask && (masks[other] & mask));
        if (!targets.length) continue;
        for (const target of targets) masks[target] &= ~mask;
        return true;
      }
    }
    return false;
  }

  const steps = [nakedSingle, hiddenSingle, lockedCandidates, nakedPair];
  while (board.some((digit, index) => !digit && masks[index])) {
    if (board.some((digit, index) => !digit && !masks[index])) break;
    const step = steps.findIndex(apply => apply());
    if (step < 0) break;
    level = Math.max(level, step);
    used.add(techniques[step]);
  }
  const solved = board.every(Boolean)
    && units.every(unit => new Set(unit.map(index => board[index])).size === 9);
  return { level, solved, techniques: [...used] };
}