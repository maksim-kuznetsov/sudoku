import { canPlay, completeDigit } from './game.ts';
import type { Game } from './game.ts';

export type InputState = { selected: number; digit: number; digitMode: boolean; noteMode: boolean };
export const newInput = (): InputState => ({ selected: -1, digit: 0, digitMode: false, noteMode: false });

export function chooseDigit(input: InputState, game: Game | null, digit: number, held = false): boolean {
  if (!canPlay(game) || completeDigit(game, digit)) return false;
  if (held) {
    input.digitMode = !(input.digitMode && input.digit === digit);
    input.digit = input.digitMode ? digit : 0;
    return false;
  }
  if (input.digitMode) {
    input.digit = input.digit === digit ? 0 : digit;
    return false;
  }
  return true;
}

export function selectCell(input: InputState, game: Game | null, index: number): number {
  if (!canPlay(game)) return 0;
  input.selected = index;
  return input.digitMode && input.digit && !game.board[index] && !completeDigit(game, input.digit) ? input.digit : 0;
}

export function bindDigitHold(app: HTMLElement, onHold: (digit: number) => void) {
  let press: { button: HTMLButtonElement; id: number; x: number; y: number; since: number } | null = null;
  let suppressClick: HTMLButtonElement | null = null;
  const digitButton = (target: EventTarget | null) =>
    (target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-digit]');

  app.addEventListener('pointerdown', event => {
    suppressClick = null;
    const button = digitButton(event.target);
    if (!button || button.disabled || event.button !== 0 || !event.isPrimary) return;
    press = { button, id: event.pointerId, x: event.clientX, y: event.clientY, since: performance.now() };
  });
  window.addEventListener('pointermove', event => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press = null;
  });
  window.addEventListener('pointercancel', () => { press = null; });
  window.addEventListener('pointerup', event => {
    const current = press;
    press = null;
    if (current?.id !== event.pointerId || current.button !== digitButton(event.target)
        || Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10
        || performance.now() - current.since < 500) return;
    suppressClick = current.button;
    onHold(Number(current.button.dataset.digit));
  });
  app.addEventListener('click', event => {
    if (event.detail > 0 && suppressClick && digitButton(event.target) === suppressClick) {
      event.stopImmediatePropagation();
      suppressClick = null;
    }
  }, true);
  app.addEventListener('contextmenu', event => {
    if (digitButton(event.target)) event.preventDefault();
  });
}
