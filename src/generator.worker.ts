import { generatePuzzle } from './generator.ts';
import type { Level } from './sudoku.ts';

self.addEventListener('message', (event: MessageEvent<Level>) => {
  try {
    self.postMessage({ puzzle: generatePuzzle(event.data) });
  } catch {
    self.postMessage({ error: 'Не удалось создать головоломку. Попробуйте ещё раз.' });
  }
});
