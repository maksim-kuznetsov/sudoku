import { ratePuzzle } from './difficulty.ts';
import { allDigits, box, cellIndices, column, digitBit, digits, levels, maskSize, row, singleDigit } from './sudoku.ts';
import type { Level } from './sudoku.ts';

export type Puzzle = { level: Level; puzzle: number[]; solution: number[] };
export const minimumBlanks = [36, 40, 44, 46] as const;

export function countSolutions(puzzle: readonly number[], limit = 2): number {
  const board = [...puzzle];
  const rows = new Uint16Array(9);
  const columns = new Uint16Array(9);
  const boxes = new Uint16Array(9);
  for (const index of cellIndices) {
    if (!board[index]) continue;
    const bit = digitBit(board[index]);
    const r = row(index), c = column(index), b = box(index);
    if (bit & (rows[r] | columns[c] | boxes[b])) return 0;
    rows[r] |= bit;
    columns[c] |= bit;
    boxes[b] |= bit;
  }

  function search(remaining: number): number {
    let best = -1;
    let options = allDigits;
    for (const index of cellIndices) {
      if (board[index]) continue;
      const mask = allDigits & ~(rows[row(index)] | columns[column(index)] | boxes[box(index)]);
      if (!mask) return 0;
      if (best >= 0 && maskSize[mask] >= maskSize[options]) continue;
      best = index;
      options = mask;
      if (maskSize[mask] === 1) break;
    }
    if (best < 0) return 1;

    const r = row(best), c = column(best), b = box(best);
    let count = 0;
    while (options && count < remaining) {
      const bit = options & -options;
      options ^= bit;
      board[best] = singleDigit(bit);
      rows[r] |= bit;
      columns[c] |= bit;
      boxes[b] |= bit;
      count += search(remaining - count);
      rows[r] ^= bit;
      columns[c] ^= bit;
      boxes[b] ^= bit;
    }
    board[best] = 0;
    return count;
  }

  return search(limit);
}

function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

const patternSolution = cellIndices.map(index => (row(index) * 3 + Math.floor(row(index) / 3) + column(index)) % 9 + 1);

function transform(random: () => number) {
  const groups = () => shuffle([0, 1, 2], random).flatMap(group =>
    shuffle([0, 1, 2], random).map(index => group * 3 + index),
  );
  const rows = groups(), columns = groups();
  const values = [0, ...shuffle(digits, random)];
  const transpose = random() < 0.5;
  return (grid: readonly number[]) => cellIndices.map(index => {
    const r = rows[row(index)], c = columns[column(index)];
    return values[grid[transpose ? c * 9 + r : r * 9 + c]];
  });
}

function qualifies(puzzle: number[], desired: number, blanks: number) {
  if (blanks < minimumBlanks[desired]) return false;
  const rating = ratePuzzle(puzzle);
  return rating.solved && rating.level === desired;
}

export function searchPuzzle(level: Level, random: () => number, attempts: number): Puzzle | undefined {
  const desired = levels.indexOf(level);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const solution = transform(random)(patternSolution);
    const puzzle = [...solution];
    let blanks = 0;
    for (const index of shuffle(cellIndices, random)) {
      puzzle[index] = 0;
      if (countSolutions(puzzle) !== 1) {
        puzzle[index] = solution[index];
        continue;
      }
      blanks++;
      if (qualifies(puzzle, desired, blanks)) return { level, puzzle, solution };
    }
  }
}

// Verified seeds keep generation bounded even when random removals miss the requested techniques.
const seeds = [
  [
    '004030859200980640000010307050641702046200905372590060700850410089064200400307590',
    '614732859237985641895416327958641732146273985372598164723859416589164273461327598',
  ],
  [
    '050400000027010600060200000000060070200150400040000001800000702090000060400920015',
    '158436927927815643364279158581364279279158436643792581815643792792581364436927815',
  ],
  [
    '600090100005400000000000079700049023000570000000008600007820005500000400080600000',
    '632795148975481236841362579756149823328576914419238657197824365563917482284653791',
  ],
  [
    '200008104850000200060300008000000000070401003032000000000600000000050600100002087',
    '293578164857146239461329758614293875578461923932785416785614392329857641146932587',
  ],
];

export function generatePuzzle(level: Level, random = Math.random, attempts = 24): Puzzle {
  const desired = levels.indexOf(level);
  if (desired < 0) throw new Error('Неизвестный уровень сложности.');
  const generated = searchPuzzle(level, random, attempts);
  if (generated) return generated;

  const [base, answer] = seeds[desired].map(grid => Array.from(grid, Number));
  const remodel = transform(random);
  const puzzle = remodel(base);
  const blanks = base.filter(value => !value).length;
  // Unit order can change the technique chosen by the grader after a transformation.
  if (qualifies(puzzle, desired, blanks)) return { level, puzzle, solution: remodel(answer) };
  if (qualifies(base, desired, blanks)) return { level, puzzle: base, solution: answer };
  throw new Error('Не удалось создать судоку выбранного уровня.');
}
