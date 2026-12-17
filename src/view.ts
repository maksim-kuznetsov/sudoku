import { completeDigit, secondsPlayed } from './game.ts';
import type { Game, Settings } from './game.ts';
import type { InputState } from './input.ts';
import { emptyRecord, formatTime, summarize } from './statistics.ts';
import type { State } from './storage.ts';
import { cellIndices, cellPeers, column, digitBit, digits, levels, row } from './sudoku.ts';

export type Screen = 'opening' | 'home' | 'game' | 'settings' | 'stats' | 'loading';
const settingsLabels = [
  ['check', 'Автоматическая проверка'],
  ['conflicts', 'Подсветка конфликтов'],
  ['autoNotes', 'Обновлять заметки'],
  ['dark', 'Тёмная тема'],
] as const;

function home(game: Game | null) {
  return `
    <div class="hero"><h1>Судоку</h1><p>Немного времени для себя</p></div>
    <div class="card">
      ${game && !game.won ? '<button class="primary wide" data-action="continue">Продолжить игру</button>' : ''}
      <h2>Новая игра</h2><p class="muted">Выберите уровень сложности</p>
      <div class="levels">${levels.map(level => `<button data-level="${level}">${level}<span>›</span></button>`).join('')}</div>
    </div>
    <div class="home-links">
      <button data-action="stats">▥ Статистика</button>
      <button data-action="settings">⚙ Настройки</button>
    </div>`;
}

function header(title: string, back: string, trailing = '<span></span>') {
  return `<header><button class="back" data-action="${back}" aria-label="Назад">‹</button><strong>${title}</strong>${trailing}</header>`;
}

function settingsPage() {
  return header('Настройки', 'return') + `<div class="card settings">${settingsLabels.map(([key, label]) =>
    `<label>${label}<input type="checkbox" data-setting="${key}"></label>`,
  ).join('')}</div>`;
}

function statsPage(stats: State['stats']) {
  return header('Статистика', 'home') + levels.map(level => {
    const { started, won, percentage, best, average } = summarize(stats[level] ?? emptyRecord());
    return `<div class="card stat"><h2>${level}</h2>
      <div>Начато <b>${started}</b></div>
      <div>Побед <b>${won} (${percentage}%)</b></div>
      <div>Лучшее время <b>${best}</b></div>
      <div>Среднее время <b>${average}</b></div>
    </div>`;
  }).join('');
}

function gamePage() {
  const cells = cellIndices.map(index => {
    const separators = `${column(index) % 3 === 2 && column(index) < 8 ? ' br' : ''}${
      row(index) % 3 === 2 && row(index) < 8 ? ' bb' : ''}`;
    return `<button class="cell${separators}" data-cell="${index}" aria-label="Строка ${row(index) + 1}, столбец ${column(index) + 1}">
      <span class="value"></span><span class="notes">${digits.map(() => '<span></span>').join('')}</span>
    </button>`;
  }).join('');
  return header('Судоку', 'home', '<button class="back" data-action="settings" aria-label="Настройки">⚙</button>') + `
    <div class="meta"><span data-level-name></span><span data-errors></span><button data-action="pause"></button></div>
    <div class="board-wrap">
      <div class="board">${cells}</div>
      <div class="overlay" data-paused hidden><strong>Пауза</strong><button class="primary" data-action="pause">Продолжить</button></div>
      <div class="overlay" data-won hidden><strong>Отличная работа!</strong><p></p><button class="primary" data-action="home">На главную</button></div>
    </div>
    <div class="tools">
      <button data-action="undo"><i>↶</i>Отменить</button>
      <button data-action="erase"><i>⌫</i>Стереть</button>
      <button data-action="notes"><i>✎</i>Заметки <small></small></button>
      <button data-action="hint"><i>♧</i>Подсказка</button>
    </div>
    <div class="digits">${digits.map(digit => `<button data-digit="${digit}">${digit}</button>`).join('')}</div>
    <button class="mode-button" data-action="digit-mode"></button>`;
}

function setText(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export class View {
  private readonly content: HTMLElement;
  private readonly notice: HTMLElement;
  private markup = '';
  private board: { button: HTMLButtonElement; value: Element; notes: HTMLElement; slots: Element[] }[] = [];
  private digitButtons: HTMLButtonElement[] = [];

  constructor(app: HTMLElement) {
    app.innerHTML = '<main><p class="notice" role="status" hidden></p><div data-content></div></main>';
    this.content = app.querySelector('[data-content]')!;
    this.notice = app.querySelector('.notice')!;
  }

  render(screen: Screen, state: State, input: InputState, message: string) {
    document.documentElement.classList.toggle('dark', state.settings.dark);
    setText(this.notice, message);
    this.notice.hidden = !message;

    let markup: string;
    switch (screen) {
      case 'opening': markup = '<div class="card" role="status">Загружаем игру…</div>'; break;
      case 'home': markup = home(state.game); break;
      case 'settings': markup = settingsPageMarkup; break;
      case 'stats': markup = statsPage(state.stats); break;
      case 'loading': markup = '<div class="card" role="status">Создаём головоломку…</div>'; break;
      case 'game': markup = gamePageMarkup; break;
    }
    if (markup !== this.markup) {
      this.markup = markup;
      this.content.innerHTML = markup;
      this.board = Array.from(this.content.querySelectorAll<HTMLButtonElement>('[data-cell]')).map(button => ({
        button,
        value: button.querySelector('.value')!,
        notes: button.querySelector('.notes')!,
        slots: Array.from(button.querySelectorAll('.notes > span')),
      }));
      this.digitButtons = Array.from(this.content.querySelectorAll('[data-digit]'));
    }
    if (screen === 'game' && state.game) this.updateGame(state.game, state.settings, input);
    if (screen === 'settings') {
      for (const [key] of settingsLabels) {
        this.content.querySelector<HTMLInputElement>(`[data-setting="${key}"]`)!.checked = state.settings[key];
      }
    }
  }

  updateTime(game: Game | null) {
    const button = this.content.querySelector('.meta [data-action="pause"]');
    if (button && game) setText(button, `${formatTime(secondsPlayed(game))} ${game.clock || game.won ? 'Ⅱ' : '▶'}`);
  }

  private updateGame(game: Game, settings: Settings, input: InputState) {
    const { selected, digit, digitMode, noteMode } = input;
    const focus = digit || (selected >= 0 ? game.board[selected] : 0);
    for (const [index, { button, value, notes, slots }] of this.board.entries()) {
      const current = game.board[index];
      const given = Boolean(game.puzzle[index]);
      const conflict = current && settings.conflicts && cellPeers[index].some(peer => game.board[peer] === current);
      const wrong = settings.check && !given && current !== game.solution[index];
      button.classList.toggle('given', given);
      button.classList.toggle('selected', !digitMode && index === selected);
      button.classList.toggle('related', !digitMode && selected >= 0 && cellPeers[selected].includes(index));
      button.classList.toggle('same', Boolean(focus) && current === focus);
      button.classList.toggle('wrong', Boolean(current) && (conflict || wrong));
      setText(value, current ? String(current) : '');
      notes.hidden = Boolean(current);
      for (const [offset, slot] of slots.entries()) {
        const present = Boolean(game.notes[index] & digitBit(offset + 1));
        setText(slot, present ? String(offset + 1) : '');
        slot.classList.toggle('note-focus', present && focus === offset + 1);
      }
    }

    setText(this.content.querySelector('[data-level-name]')!, game.level);
    setText(this.content.querySelector('[data-errors]')!, `Ошибки: ${game.errors}`);
    this.updateTime(game);
    this.content.querySelector<HTMLButtonElement>('.meta button')!.disabled = game.won;
    this.content.querySelector<HTMLElement>('[data-paused]')!.hidden = !game.paused;
    this.content.querySelector<HTMLElement>('[data-won]')!.hidden = !game.won;
    if (game.won) {
      setText(this.content.querySelector('[data-won] p')!,
        `Время: ${formatTime(secondsPlayed(game))} · Ошибок: ${game.errors}`);
    }

    for (const [offset, button] of this.digitButtons.entries()) {
      const number = offset + 1;
      const complete = completeDigit(game, number);
      button.disabled = complete || game.paused || game.won;
      button.setAttribute('aria-label', complete ? `Цифра ${number} заполнена` : String(number));
      button.classList.toggle('active', digit === number);
    }
    const notesButton = this.content.querySelector('[data-action="notes"]')!;
    notesButton.classList.toggle('active', noteMode);
    setText(notesButton.querySelector('small')!, noteMode ? 'ВКЛ' : 'ВЫКЛ');
    const mode = this.content.querySelector('[data-action="digit-mode"]')!;
    mode.classList.toggle('active', digitMode);
    setText(mode, `Режим одной цифры: ${digitMode ? 'включён' : 'выключен'}`);
  }
}

const gamePageMarkup = gamePage();
const settingsPageMarkup = settingsPage();
