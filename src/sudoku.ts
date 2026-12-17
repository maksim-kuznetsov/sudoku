export const levels = ['Лёгкий', 'Средний', 'Сложный', 'Эксперт'] as const;
export type Level = typeof levels[number];

export const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export const cellIndices = Array.from({ length: 81 }, (_, index) => index);
export const row = (index: number) => Math.floor(index / 9);
export const column = (index: number) => index % 9;
export const box = (index: number) => Math.floor(row(index) / 3) * 3 + Math.floor(column(index) / 3);

export const units = [row, column, box].flatMap(group =>
  digits.map(digit => cellIndices.filter(index => group(index) === digit - 1)),
);
export const cellPeers = cellIndices.map(index =>
  cellIndices.filter(other => other !== index
    && (row(other) === row(index) || column(other) === column(index) || box(other) === box(index))),
);

export const digitBit = (digit: number) => 1 << (digit - 1);
export const allDigits = (1 << digits.length) - 1;
export const maskSize = Array.from({ length: allDigits + 1 }, (_, mask) =>
  digits.reduce((size, digit) => size + Number(Boolean(mask & digitBit(digit))), 0),
);
export const singleDigit = (bit: number) => 32 - Math.clz32(bit);
