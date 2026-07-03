export const SHEET = Object.freeze({
  width: 1000,
  height: 1414,
  markers: [
    { x: 45, y: 45 },
    { x: 955, y: 45 },
    { x: 45, y: 1369 },
    { x: 955, y: 1369 }
  ],
  code: { x: 768, y: 96, cell: 18, columns: 8, rows: 5 },
  answers: { x: 55, y: 320, columnWidth: 235, rowHeight: 39, numberX: 14, firstChoiceX: 55, choiceGap: 31 }
});

export function crc8(value) {
  let crc = 0;
  for (let byteIndex = 2; byteIndex >= 0; byteIndex -= 1) {
    crc ^= (value >> (byteIndex * 8)) & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

function byteBits(value) {
  return Array.from({ length: 8 }, (_, index) => (value >> (7 - index)) & 1);
}

export function encodeSheetCode(value) {
  const code = Number(value) & 0xffffff;
  return [
    ...byteBits(0xad),
    ...byteBits((code >> 16) & 0xff),
    ...byteBits((code >> 8) & 0xff),
    ...byteBits(code & 0xff),
    ...byteBits(crc8(code))
  ];
}

export function decodeSheetBits(bits) {
  if (!Array.isArray(bits) || bits.length !== 40) return null;
  const bytes = Array.from({ length: 5 }, (_, row) => bits.slice(row * 8, row * 8 + 8)
    .reduce((value, bit) => (value << 1) | (bit ? 1 : 0), 0));
  if (bytes[0] !== 0xad) return null;
  const code = (bytes[1] << 16) | (bytes[2] << 8) | bytes[3];
  return crc8(code) === bytes[4] ? code : null;
}

export function bubblePosition(itemIndex, choiceIndex) {
  const column = Math.floor(itemIndex / 25);
  const row = itemIndex % 25;
  return {
    x: SHEET.answers.x + column * SHEET.answers.columnWidth + SHEET.answers.firstChoiceX + choiceIndex * SHEET.answers.choiceGap,
    y: SHEET.answers.y + row * SHEET.answers.rowHeight
  };
}

