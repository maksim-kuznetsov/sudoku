import './style.css';
import { registerClockOwner } from './clock-presence.ts';
import {
  canPlay, checkpointClock, clockCheckpointMs, completeDigit, defaults, enterDigit, erase,
  finish, hint, newGame, pause, pauseLostClock, runClock, secondsPlayed, stopClock, undo,
} from './game.ts';
import type { Game, Settings } from './game.ts';
import { bindDigitHold, chooseDigit, newInput, selectCell } from './input.ts';
import { requestPuzzle } from './puzzle-request.ts';
import { recordStart, recordWin } from './statistics.ts';
import { StateStore } from './storage.ts';
import { levels } from './sudoku.ts';
import type { Level } from './sudoku.ts';
import { View } from './view.ts';
import type { Screen } from './view.ts';

const app = document.querySelector<HTMLElement>('#app')!;
const view = new View(app);
const store = new StateStore(render);
const newId = () => Array.from(
  crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0'),
).join('');
const owner = newId();
const clockPresence = registerClockOwner(owner);
let screen: Screen = 'opening';
let previous: Screen = 'home';
let input = newInput();
let inputGame: string | undefined;
let message = '';

function render() {
  const { game } = store.state;
  if (game?.id !== inputGame) {
    inputGame = game?.id;
    input = newInput();
  }
  if (game && input.digit && completeDigit(game, input.digit)) input.digit = 0;
  view.render(screen, store.state, input, [message, store.warning].filter(Boolean).join(' '));
}

async function start(level: Level) {
  const game = store.state.game;
  if (game && !game.won && !confirm('Начать новую игру? Текущая незавершённая партия будет заменена.')) return;
  screen = 'loading';
  message = '';
  render();
  try {
    const puzzle = await requestPuzzle(level);
    const id = newId();
    await store.update(state => {
      if (state.game?.id !== game?.id) return false;
      const next = newGame(puzzle, id);
      if (document.hidden) next.paused = true;
      else runClock(next, owner, Date.now());
      state.game = next;
      recordStart(state.stats, level);
      return true;
    });
    if (store.state.game?.id === id) screen = 'game';
    else {
      screen = 'home';
      message = 'Партия изменилась в другой вкладке. Можно продолжить её с главной страницы.';
    }
  } catch {
    screen = 'home';
    message = 'Не удалось создать головоломку. Попробуйте ещё раз.';
  }
  render();
  if (document.hidden) pauseOwnedGame();
}

function navigate(next: Screen) {
  const wasGame = screen === 'game';
  screen = next;
  message = '';
  render();
  const id = store.state.game?.id;
  if (!id || (next !== 'game' && !wasGame)) return;
  const ready = next === 'game' ? recoverLostClock() : Promise.resolve();
  void ready.then(() => store.update(({ game }) => {
    if (game?.id !== id) return false;
    const now = Date.now();
    if (next === 'game') return screen === 'game' && !document.hidden && runClock(game, owner, now);
    if (game.clock?.owner !== owner) return false;
    stopClock(game, now);
    return true;
  })).then(() => {
    if (document.hidden) pauseOwnedGame();
  });
}

function updateGame(apply: (game: Game, settings: Settings) => boolean, checkWin = false) {
  const id = store.state.game?.id;
  if (!id) return;
  void store.update(state => {
    const { game } = state;
    if (game?.id !== id || !apply(game, state.settings)) return false;
    const now = Date.now();
    checkpointClock(game, owner, now);
    if (checkWin && finish(game, now)) recordWin(state.stats, game.level, secondsPlayed(game));
    return true;
  });
}

function enter(digit: number) {
  const { selected, noteMode } = input;
  updateGame((game, settings) => enterDigit(game, settings, selected, digit, noteMode), true);
}

function handleDigit(digit: number, held = false) {
  if (screen !== 'game') return;
  if (chooseDigit(input, store.state.game, digit, held)) enter(digit);
  else render();
}

function handleAction(action: string) {
  switch (action) {
    case 'home': navigate('home'); break;
    case 'continue': navigate('game'); break;
    case 'settings':
      previous = screen;
      navigate('settings');
      break;
    case 'return': navigate(previous); break;
    case 'stats': navigate('stats'); break;
    case 'pause': {
      const current = store.state.game;
      const shouldPause = Boolean(current?.clock && !current.paused);
      updateGame(game => {
        if (game.won) return false;
        if (shouldPause) return Boolean(game.clock) && pause(game, Date.now());
        if (game.clock) return false;
        if (document.hidden) return false;
        game.paused = false;
        return runClock(game, owner, Date.now());
      });
      break;
    }
    case 'digit-mode':
      if (!canPlay(store.state.game)) break;
      input.digitMode = !input.digitMode;
      input.digit = 0;
      render();
      break;
    case 'notes':
      if (!canPlay(store.state.game)) break;
      input.noteMode = !input.noteMode;
      render();
      break;
    case 'undo': updateGame(undo); break;
    case 'erase': {
      const { selected } = input;
      updateGame(game => erase(game, selected));
      break;
    }
    case 'hint': {
      const { selected } = input;
      const currentInput = input;
      updateGame((game, settings) => {
        const index = hint(game, settings, selected);
        if (index < 0) return false;
        currentInput.selected = index;
        return true;
      }, true);
      break;
    }
  }
}

bindDigitHold(app, digit => handleDigit(digit, true));

app.addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button || button.disabled) return;
  const { level, cell, digit, action } = button.dataset;
  if (level && levels.includes(level as Level)) void start(level as Level);
  if (cell !== undefined && screen === 'game') {
    const chosen = selectCell(input, store.state.game, Number(cell));
    render();
    if (chosen) enter(chosen);
  }
  if (digit) handleDigit(Number(digit));
  if (action) handleAction(action);
});

app.addEventListener('change', event => {
  const checkbox = event.target as HTMLInputElement;
  const key = checkbox.dataset.setting as keyof Settings | undefined;
  if (!key || !Object.hasOwn(defaults, key)) return;
  const { checked } = checkbox;
  void store.update(({ settings }) => {
    if (settings[key] === checked) return false;
    settings[key] = checked;
    return true;
  });
});

const arrows: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 };
document.addEventListener('keydown', event => {
  if (screen !== 'game' || !canPlay(store.state.game) || event.altKey || event.ctrlKey || event.metaKey) return;
  if (/^[1-9]$/.test(event.key)) {
    if (!event.repeat) handleDigit(Number(event.key));
  } else if (event.key === 'Backspace' || event.key === 'Delete') {
    handleAction('erase');
  } else if (Object.hasOwn(arrows, event.key)) {
    input.selected = Math.max(0, Math.min(80, Math.max(0, input.selected) + arrows[event.key]));
    render();
  } else return;
  event.preventDefault();
});

function pauseOwnedGame() {
  if (screen === 'game' && store.state.game?.clock?.owner === owner) {
    const now = Date.now();
    updateGame(game => pause(game, now, owner));
  }
}

async function recoverLostClock() {
  const game = store.state.game;
  const previousOwner = game?.clock?.owner;
  if (!game || !previousOwner || previousOwner === owner) return;
  const isPresent = await clockPresence;
  if (await isPresent(previousOwner)) return;
  await store.update(state => state.game?.id === game.id && pauseLostClock(state.game, previousOwner));
}

async function refreshOnFocus() {
  await store.refresh();
  await recoverLostClock();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseOwnedGame();
  else if (screen !== 'opening') void refreshOnFocus();
});
window.addEventListener('pagehide', pauseOwnedGame);
window.addEventListener('focus', () => {
  if (screen !== 'opening') void refreshOnFocus();
});

let checkingClock = false;
setInterval(() => {
  const game = store.state.game;
  view.updateTime(game);
  if (!game?.clock || document.hidden || screen !== 'game' || checkingClock) return;
  const now = Date.now();
  const isOwner = game.clock.owner === owner;
  const interval = isOwner ? clockCheckpointMs : clockCheckpointMs * 2;
  if (now - game.clock.since < interval) return;
  checkingClock = true;
  const check = isOwner ? store.checkpoint(game.id, owner, now) : recoverLostClock();
  void check.finally(() => { checkingClock = false; });
}, 250);

render();
void Promise.all([store.open(), clockPresence]).then(async () => {
  await recoverLostClock();
  navigate('home');
});
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    if (navigator.serviceWorker.controller) return;
    message = 'Не удалось подготовить приложение для игры без интернета.';
    render();
  });
}
