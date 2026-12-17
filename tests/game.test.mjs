import assert from 'node:assert/strict';
import test from 'node:test';
import { ratePuzzle } from '../src/difficulty.ts';
import { canPlay, checkpointClock, completeDigit, defaults, enterDigit, erase, finish, hint, migrateGame, newGame, pause, pauseLostClock, runClock, secondsPlayed, stopClock, undo } from '../src/game.ts';
import { countSolutions, generatePuzzle, minimumBlanks } from '../src/generator.ts';
import { chooseDigit, newInput, selectCell } from '../src/input.ts';
import { recordStart, recordWin, summarize } from '../src/statistics.ts';
import { cellPeers, digitBit, digits, levels, units } from '../src/sudoku.ts';

function randomFrom(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

const requiredTechniques = ['Одиночный кандидат', 'Скрытая одиночка', 'Пересечение кандидатов', 'Открытая пара'];
for (const [index, level] of levels.entries()) {
  test(`${level}: exact rating, unique solution and minimum blanks, including bounded fallback`, () => {
    const random = randomFrom(5201);
    const designs = new Set();
    for (const attempts of [0, 0, 0, 0, 24, 24, 24, 24]) {
      const { level: actual, puzzle, solution } = generatePuzzle(level, random, attempts);
      const rating = ratePuzzle(puzzle);
      assert.equal(actual, level);
      assert.equal(rating.solved, true);
      assert.equal(rating.level, index);
      assert.ok(rating.techniques.includes(requiredTechniques[index]));
      assert.ok(puzzle.filter(value => !value).length >= minimumBlanks[index]);
      assert.equal(countSolutions(puzzle), 1);
      assert.ok(puzzle.every((value, cell) => !value || value === solution[cell]));
      for (const unit of units) assert.deepEqual(unit.map(cell => solution[cell]).sort(), [...digits]);
      designs.add(puzzle.join(''));
    }
    assert.ok(designs.size > 1);
  });
}

test('solver rejects contradictory grids and bounds the count of ambiguous grids', () => {
  const ambiguous = Array(81).fill(0);
  assert.equal(countSolutions(ambiguous), 2);
  assert.equal(ratePuzzle(ambiguous).solved, false);
  const { solution } = generatePuzzle(levels[0]);
  solution[0] = solution[1];
  assert.equal(countSolutions(solution), 0);
  assert.equal(ratePuzzle(solution).solved, false);
});

const fixture = generatePuzzle(levels[0], randomFrom(123), 0);
const sample = () => newGame(fixture, 'test');
function wrongDigit(game, index) {
  return digits.find(digit => digit !== game.solution[index] && !completeDigit(game, digit));
}

test('notes only affect empty cells and undo restores exactly the affected peer notes', () => {
  const game = sample();
  const index = game.puzzle.findIndex(value => !value);
  const peer = cellPeers[index].find(cell => !game.puzzle[cell]);
  const neighbor = game.puzzle.findIndex((value, cell) => !value && cell !== index && !cellPeers[index].includes(cell));
  const answer = game.solution[index];
  enterDigit(game, defaults, peer, answer, true);
  enterDigit(game, defaults, neighbor, answer, true);
  enterDigit(game, defaults, index, answer, false);
  assert.equal(game.notes[peer], 0);
  assert.equal(game.notes[neighbor], digitBit(answer));
  assert.equal(game.history.at(-1).length, 2);
  assert.equal(enterDigit(game, defaults, index, wrongDigit(game, index), true), false);
  assert.equal(game.board[index], answer);
  assert.equal(game.errors, 0);
  assert.equal(undo(game), true);
  assert.equal(game.board[index], 0);
  assert.equal(game.notes[peer], digitBit(answer));
  assert.equal(enterDigit(game, defaults, peer, answer, true), true);
  assert.equal(game.notes[peer], 0);
});

test('wrong entries, erase, settings and hints preserve game rules', () => {
  const game = sample();
  const index = game.puzzle.findIndex(value => !value);
  const given = game.puzzle.findIndex(Boolean);
  const wrong = wrongDigit(game, index);
  assert.equal(enterDigit(game, defaults, given, wrong, false), false);
  assert.equal(erase(game, index), false);
  assert.equal(enterDigit(game, { ...defaults, check: false }, index, wrong, false), true);
  assert.equal(game.errors, 0);
  assert.equal(erase(game, index), true);
  assert.equal(enterDigit(game, defaults, index, wrong, false), true);
  assert.equal(enterDigit(game, defaults, index, wrong, false), false);
  assert.equal(game.errors, 1);
  assert.equal(hint(game, defaults, index), index);
  assert.equal(game.board[index], game.solution[index]);
  assert.equal(undo(game), true);
  assert.equal(game.board[index], wrong);
  assert.equal(game.errors, 1);
});

test('digit mode uses selection, long holds toggle it and undo releases a completed digit', () => {
  const game = sample();
  const input = newInput();
  const index = game.puzzle.findIndex(value => !value);
  const digit = game.solution[index];
  assert.equal(chooseDigit(input, game, digit), true);
  assert.equal(chooseDigit(input, game, digit, true), false);
  assert.equal(input.digitMode, true);
  assert.equal(selectCell(input, game, index), digit);
  assert.equal(chooseDigit(input, game, digit, true), false);
  assert.equal(input.digitMode, false);
  input.digitMode = true;
  chooseDigit(input, game, digit);
  assert.equal(input.digit, digit);
  assert.equal(selectCell(input, game, game.puzzle.findIndex(Boolean)), 0);
  game.solution.forEach((value, cell) => {
    if (value === digit && !game.board[cell]) enterDigit(game, defaults, cell, digit, false);
  });
  assert.equal(completeDigit(game, digit), true);
  assert.equal(chooseDigit(input, game, digit), false);
  assert.equal(selectCell(input, game, index), 0);
  assert.equal(undo(game), true);
  assert.equal(completeDigit(game, digit), false);
});

test('clock transfers between tabs and preserves paused and finished times', () => {
  const game = sample();
  runClock(game, 'first', 1000);
  assert.equal(secondsPlayed(game, 3100), 2);
  runClock(game, 'second', 3200);
  assert.equal(pause(game, 4000, 'first'), false);
  assert.equal(pause(game, 4100, 'second'), true);
  assert.equal(secondsPlayed(game, 6000), 3);
  assert.equal(canPlay(game), false);
  assert.equal(runClock(game, 'first', 7000), false);
  game.paused = false;
  runClock(game, 'first', 7000);
  stopClock(game, 7900);
  assert.equal(secondsPlayed(game, 9000), 4);
  assert.equal(finish(game, 10000), false);
  while (hint(game, defaults, -1) >= 0) {}
  assert.equal(finish(game, 10000), true);
  assert.equal(finish(game, 10000), false);
  assert.equal(undo(game), false);
});

test('a lost clock restores the checkpoint and ignores all time until resume', () => {
  const game = sample();
  runClock(game, 'original-tab', 1000);
  assert.equal(checkpointClock(game, 'another-tab', 6000), false);
  assert.equal(checkpointClock(game, 'original-tab', 6000), true);
  assert.equal(game.elapsedMs, 5000);
  assert.equal(secondsPlayed(game, 7200), 6);
  assert.equal(pauseLostClock(game, 'another-tab'), false);
  assert.equal(pauseLostClock(game, 'original-tab'), true);
  assert.equal(secondsPlayed(game, 86400000), 5);
  assert.equal(game.paused, true);
  assert.equal(game.clock, null);
  game.paused = false;
  assert.equal(runClock(game, 'new-tab', 86400000), true);
  assert.equal(secondsPlayed(game, 86401000), 6);
});

test('migrates historic moves in order and includes prior statistics', () => {
  const game = sample();
  const index = game.puzzle.findIndex(value => !value);
  const first = { board: [...game.board], notes: Array.from({ length: 81 }, () => []) };
  const second = structuredClone(first);
  second.notes[index].push(3);
  const legacy = { ...fixture, board: [...first.board], notes: structuredClone(first.notes),
    history: [first, second], seconds: 45, errors: 2, paused: true, won: false };
  legacy.board[index] = game.solution[index];
  const migrated = migrateGame(legacy);
  assert.equal(secondsPlayed(migrated), 45);
  assert.equal(migrated.errors, 2);
  assert.equal(migrated.paused, true);
  assert.equal(migrated.history.flat().length, 2);
  migrated.paused = false;
  undo(migrated);
  assert.equal(migrated.board[index], 0);
  assert.equal(migrated.notes[index], digitBit(3));
  undo(migrated);
  assert.equal(migrated.notes[index], 0);

  const stats = { [game.level]: { started: 4, won: 2, times: [23, 45] } };
  recordStart(stats, game.level);
  recordWin(stats, game.level, 9);
  assert.deepEqual(summarize(stats[game.level]), { started: 5, won: 3, percentage: 60, best: '00:09', average: '00:26' });
});
