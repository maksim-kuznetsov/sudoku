import type { Puzzle } from './generator.ts';
import type { Level } from './sudoku.ts';

export function requestPuzzle(level: Level): Promise<Puzzle> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' });
    const fail = () => {
      cleanUp();
      reject(new Error('Не удалось создать головоломку. Попробуйте ещё раз.'));
    };
    const timeout = window.setTimeout(fail, 15000);
    function cleanUp() {
      clearTimeout(timeout);
      worker.terminate();
    }

    worker.onmessage = ({ data }: MessageEvent<{ puzzle?: Puzzle }>) => {
      if (data.puzzle?.level !== level) return fail();
      cleanUp();
      resolve(data.puzzle);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    try {
      worker.postMessage(level);
    } catch {
      fail();
    }
  });
}
