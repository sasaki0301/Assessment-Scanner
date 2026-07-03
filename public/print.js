import { SHEET, encodeSheetCode, bubblePosition } from './sheet-layout.js';

const escapeXml = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
}[char]));

function fitText(value, max = 38) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function marker({ x, y }) {
  return `<rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="1" fill="#000"/>`;
}

function codeGrid(sheetCode) {
  const bits = encodeSheetCode(sheetCode);
  const { x, y, cell, columns } = SHEET.code;
  return bits.map((bit, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    return `<rect x="${x + col * cell}" y="${y + row * cell}" width="${cell}" height="${cell}" fill="${bit ? '#000' : '#fff'}" stroke="#bbb" stroke-width="1"/>`;
  }).join('');
}

function answerRows(sheet) {
  const letters = Array.from({ length: sheet.choice_count }, (_, index) => String.fromCharCode(65 + index));
  return Array.from({ length: sheet.item_count }, (_, item) => {
    const column = Math.floor(item / 25);
    const row = item % 25;
    const baseX = SHEET.answers.x + column * SHEET.answers.columnWidth;
    const y = SHEET.answers.y + row * SHEET.answers.rowHeight;
    const bubbles = letters.map((letter, choice) => {
      const point = bubblePosition(item, choice);
      return `<circle cx="${point.x}" cy="${point.y}" r="10" fill="#fff" stroke="#242424" stroke-width="2"/><text x="${point.x}" y="${point.y + 3.5}" text-anchor="middle" font-size="9" font-weight="700" fill="#222">${letter}</text>`;
    }).join('');
    return `<text x="${baseX + SHEET.answers.numberX}" y="${y + 4}" text-anchor="end" font-size="13" font-weight="700">${item + 1}</text>${bubbles}`;
  }).join('');
}

function renderSheet(sheet) {
  const displayName = sheet.student_name || '________________________________';
  const shortId = sheet.id.slice(0, 8).toUpperCase();
  const dividers = [1, 2, 3].map((col) => `<line x1="${SHEET.answers.x + col * SHEET.answers.columnWidth - 19}" y1="286" x2="${SHEET.answers.x + col * SHEET.answers.columnWidth - 19}" y2="1290" stroke="#ddd" stroke-width="1"/>`).join('');
  return `<svg class="sheet-page" viewBox="0 0 ${SHEET.width} ${SHEET.height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Answer sheet for ${escapeXml(displayName)}">
    <rect width="1000" height="1414" fill="#fff"/>
    ${SHEET.markers.map(marker).join('')}
    <text x="70" y="92" font-family="Georgia,serif" font-size="18" fill="#1e5b43" font-weight="700">MARKSHEET</text>
    <text x="70" y="137" font-family="Georgia,serif" font-size="35" fill="#111">${escapeXml(fitText(sheet.test_name, 42))}</text>
    <text x="70" y="168" font-size="14" fill="#555">${escapeXml(sheet.subject_code)} · ${escapeXml(fitText(sheet.subject_name, 45))}</text>
    <line x1="70" y1="197" x2="930" y2="197" stroke="#1e5b43" stroke-width="3"/>
    <text x="70" y="226" font-size="12" fill="#777" font-weight="700">STUDENT NAME</text>
    <text x="190" y="226" font-size="16" fill="#111">${escapeXml(fitText(displayName, 39))}</text>
    <text x="70" y="258" font-size="12" fill="#777" font-weight="700">STUDENT NO.</text>
    <text x="190" y="258" font-size="15" font-family="monospace">${escapeXml(sheet.student_number)}</text>
    <text x="490" y="226" font-size="12" fill="#777" font-weight="700">SECTION</text>
    <text x="570" y="226" font-size="15">${escapeXml(fitText(sheet.section || '—', 18))}</text>
    <rect x="490" y="239" width="210" height="31" rx="5" fill="#e8f0e9"/>
    <text x="503" y="260" font-size="12" fill="#1e5b43" font-weight="700">STUDENT ID</text>
    <text x="607" y="261" font-size="18" font-family="monospace" font-weight="700" text-anchor="middle">${escapeXml(sheet.student_code)}</text>
    <text x="768" y="82" font-size="9" fill="#666" font-weight="700">OPTICAL SHEET IDENTIFIER</text>
    ${codeGrid(sheet.sheet_code)}
    <text x="768" y="202" font-size="9" fill="#777">Sheet ${shortId} · ${sheet.sheet_code}</text>
    <text x="930" y="258" text-anchor="end" font-size="11" fill="#555">${sheet.item_count} items · ${sheet.choice_count} choices</text>
    <line x1="55" y1="286" x2="945" y2="286" stroke="#bbb" stroke-width="1"/>
    ${dividers}
    ${answerRows(sheet)}
    <line x1="70" y1="1323" x2="930" y2="1323" stroke="#aaa"/>
    <text x="70" y="1348" font-size="10" fill="#555">Fill one bubble completely using a dark pen or pencil. Erase stray marks cleanly.</text>
    <text x="70" y="1364" font-size="10" fill="#555">Keep the four black corner squares and optical identifier clean and unobstructed.</text>
    <text x="930" y="1357" text-anchor="end" font-size="10" fill="#777">${shortId}</text>
  </svg>`;
}

async function load() {
  const testId = new URLSearchParams(location.search).get('test');
  if (!testId) throw new Error('No test was selected.');
  const response = await fetch(`/api/tests/${encodeURIComponent(testId)}/sheets`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load answer sheets.');
  if (!data.sheets.length) throw new Error('No sheets were generated for this test.');
  document.querySelector('#pages').innerHTML = data.sheets.map(renderSheet).join('');
  document.querySelector('#print-summary').textContent = `${data.sheets[0].test_name} · ${data.sheets.length} page${data.sheets.length === 1 ? '' : 's'}`;
  document.querySelector('#print-button').disabled = false;
}

document.querySelector('#print-button').addEventListener('click', () => window.print());
load().catch((error) => {
  document.querySelector('#pages').innerHTML = `<div class="print-loading">${escapeXml(error.message)}</div>`;
  document.querySelector('#print-summary').textContent = 'Could not prepare pages';
});

