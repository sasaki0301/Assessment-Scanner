import { SHEET, decodeSheetBits, bubblePosition } from './sheet-layout.js';

const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
}[char]));

async function request(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The scan could not be processed.');
  return data;
}

function solve(matrix) {
  const size = matrix.length;
  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < size; row += 1) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
    }
    [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
    const divisor = matrix[col][col];
    if (Math.abs(divisor) < 1e-10) throw new Error('Corner points do not form a readable page.');
    for (let i = col; i <= size; i += 1) matrix[col][i] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = matrix[row][col];
      for (let i = col; i <= size; i += 1) matrix[row][i] -= factor * matrix[col][i];
    }
  }
  return matrix.map((row) => row[size]);
}

function homography(source, destination) {
  const equations = [];
  source.forEach(({ x, y }, index) => {
    const { x: u, y: v } = destination[index];
    equations.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    equations.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  return solve(equations);
}

function project(h, x, y) {
  const scale = h[6] * x + h[7] * y + 1;
  return {
    x: (h[0] * x + h[1] * y + h[2]) / scale,
    y: (h[3] * x + h[4] * y + h[5]) / scale
  };
}

function darknessAt(imageData, transform, cx, cy, radius = 6) {
  let dark = 0;
  let count = 0;
  for (let oy = -radius; oy <= radius; oy += 2) {
    for (let ox = -radius; ox <= radius; ox += 2) {
      if (ox * ox + oy * oy > radius * radius) continue;
      const point = project(transform, cx + ox, cy + oy);
      const x = Math.round(point.x);
      const y = Math.round(point.y);
      if (x < 0 || y < 0 || x >= imageData.width || y >= imageData.height) continue;
      const offset = (y * imageData.width + x) * 4;
      const luminance = imageData.data[offset] * .299 + imageData.data[offset + 1] * .587 + imageData.data[offset + 2] * .114;
      dark += 1 - luminance / 255;
      count += 1;
    }
  }
  return count ? dark / count : 0;
}

function percentile(values, amount) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * amount)))] || 0;
}

function findMarkers(canvas) {
  const max = 620;
  const scale = Math.min(1, max / Math.max(canvas.width, canvas.height));
  const width = Math.round(canvas.width * scale);
  const height = Math.round(canvas.height * scale);
  const probe = document.createElement('canvas');
  probe.width = width; probe.height = height;
  const context = probe.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const black = new Uint8Array(width * height);
  const seen = new Uint8Array(width * height);
  for (let i = 0; i < black.length; i += 1) {
    const offset = i * 4;
    const light = pixels[offset] * .299 + pixels[offset + 1] * .587 + pixels[offset + 2] * .114;
    black[i] = light < 70 ? 1 : 0;
  }
  const candidates = [];
  const minSide = Math.max(5, Math.round(Math.min(width, height) * .009));
  const maxSide = Math.round(Math.min(width, height) * .065);
  for (let start = 0; start < black.length; start += 1) {
    if (!black[start] || seen[start]) continue;
    const stack = [start]; seen[start] = 1;
    let area = 0, minX = width, maxX = 0, minY = height, maxY = 0;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index / width) | 0;
      area += 1; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      const neighbors = [index - 1, index + 1, index - width, index + width];
      for (const next of neighbors) {
        if (next < 0 || next >= black.length || seen[next] || !black[next]) continue;
        const nx = next % width;
        if (Math.abs(nx - x) > 1) continue;
        seen[next] = 1; stack.push(next);
      }
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const ratio = w / h;
    const fill = area / (w * h);
    if (w >= minSide && h >= minSide && w <= maxSide && h <= maxSide && ratio > .72 && ratio < 1.38 && fill > .62) {
      candidates.push({ x: (minX + maxX) / 2 / scale, y: (minY + maxY) / 2 / scale, area: area / (scale * scale) });
    }
  }
  if (candidates.length < 4) return null;
  const largest = candidates.sort((a, b) => b.area - a.area).slice(0, 24);
  const targets = [{ x: 0, y: 0 }, { x: canvas.width, y: 0 }, { x: 0, y: canvas.height }, { x: canvas.width, y: canvas.height }];
  const selected = [];
  for (const target of targets) {
    const choices = largest.filter((candidate) => !selected.includes(candidate));
    const best = choices.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y))[0];
    selected.push(best);
  }
  const pageArea = Math.abs((selected[1].x - selected[0].x) * (selected[2].y - selected[0].y));
  return pageArea > canvas.width * canvas.height * .2 ? selected.map(({ x, y }) => ({ x, y })) : null;
}

function defaultMarkers(canvas) {
  return SHEET.markers.map((marker) => ({
    x: marker.x / SHEET.width * canvas.width,
    y: marker.y / SHEET.height * canvas.height
  }));
}

export function mountScanner(container, onSaved = () => {}) {
  container.innerHTML = `
    <div class="page">
      <header class="page-head"><div><p class="eyebrow">Optical scanner</p><h1>Scan answer sheets</h1><p>Photograph one completed sheet at a time. Marksheet identifies the student and test, reads the bubbles, and lets you review before saving.</p></div></header>
      <div class="scanner-grid">
        <section class="scan-card">
          <div id="scan-drop" class="scan-drop">
            <div class="scan-prompt"><div class="scan-icon">⌗</div><h3>Add a sheet photo</h3><p>Use a clear, upright photo with all four black corner squares visible. A flat, evenly lit sheet works best.</p><label class="button primary" for="scan-file">Choose photo or camera</label><input id="scan-file" type="file" accept="image/*" capture="environment"></div>
          </div>
          <p id="scan-tip" class="scan-tip">Tip: avoid shadows crossing the answer area. You can adjust the four orange registration handles after loading.</p>
        </section>
        <aside class="scan-side">
          <section class="step-card"><h3><span class="step-number">1</span> Align the corners</h3><p>Each orange handle should sit in the center of a black corner square.</p><div class="scan-actions"><button id="analyze-scan" class="button primary" disabled>Read identifier & bubbles</button><button id="reset-scan" class="button secondary" disabled>Choose another photo</button></div></section>
          <section class="step-card"><h3><span class="step-number">2</span> Identifier fallback</h3><p>If glare covers the optical identifier, enter the numeric code printed below it.</p><div class="scan-actions"><input id="manual-code" inputmode="numeric" pattern="[0-9]*" placeholder="Printed sheet code"><button id="use-code" class="button small secondary" disabled>Use printed code</button></div></section>
          <section id="scan-output" class="step-card"><h3><span class="step-number">3</span> Review & save</h3><p>The identified student and detected answers will appear here.</p></section>
        </aside>
      </div>
    </div>`;

  const drop = container.querySelector('#scan-drop');
  const fileInput = container.querySelector('#scan-file');
  const analyzeButton = container.querySelector('#analyze-scan');
  const resetButton = container.querySelector('#reset-scan');
  const manualInput = container.querySelector('#manual-code');
  const manualButton = container.querySelector('#use-code');
  const output = container.querySelector('#scan-output');
  let canvas, context, imageData, points = [], transform, sheet;

  function drawOverlay() {
    if (!canvas || !imageData) return;
    context.putImageData(imageData, 0, 0);
    context.save();
    context.strokeStyle = '#d56d3c'; context.lineWidth = Math.max(2, canvas.width / 500);
    context.setLineDash([10, 7]);
    context.beginPath();
    context.moveTo(points[0].x, points[0].y); context.lineTo(points[1].x, points[1].y);
    context.lineTo(points[3].x, points[3].y); context.lineTo(points[2].x, points[2].y); context.closePath(); context.stroke();
    context.restore();
    drop.querySelectorAll('.corner-handle').forEach((handle, index) => {
      handle.style.left = `${points[index].x / canvas.width * 100}%`;
      handle.style.top = `${points[index].y / canvas.height * 100}%`;
    });
  }

  function attachHandles(wrap) {
    points.forEach((_, index) => {
      const handle = document.createElement('button');
      handle.type = 'button'; handle.className = 'corner-handle'; handle.setAttribute('aria-label', `Registration point ${index + 1}`);
      handle.addEventListener('pointerdown', (event) => {
        handle.setPointerCapture(event.pointerId);
        const move = (moveEvent) => {
          const rect = canvas.getBoundingClientRect();
          points[index] = {
            x: Math.max(0, Math.min(canvas.width, (moveEvent.clientX - rect.left) / rect.width * canvas.width)),
            y: Math.max(0, Math.min(canvas.height, (moveEvent.clientY - rect.top) / rect.height * canvas.height))
          };
          drawOverlay();
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', () => handle.removeEventListener('pointermove', move), { once: true });
      });
      wrap.append(handle);
    });
  }

  async function loadFile(file) {
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    points = findMarkers(canvas) || defaultMarkers(canvas);
    drop.classList.add('has-image');
    drop.innerHTML = '<div class="scan-canvas-wrap"></div>';
    const wrap = drop.firstElementChild; wrap.append(canvas); attachHandles(wrap); drawOverlay();
    analyzeButton.disabled = false; resetButton.disabled = false; manualButton.disabled = false;
    output.innerHTML = '<h3><span class="step-number">3</span> Review & save</h3><p>Ready to read. Adjust the orange handles if they missed a corner square.</p>';
  }

  function computeTransform() {
    transform = homography(SHEET.markers, points);
    return transform;
  }

  function readCode() {
    computeTransform();
    const { x, y, cell, columns, rows } = SHEET.code;
    const bits = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        const darkness = darknessAt(imageData, transform, x + col * cell + cell / 2, y + row * cell + cell / 2, 6);
        bits.push(darkness > .48 ? 1 : 0);
      }
    }
    return decodeSheetBits(bits);
  }

  function readAnswers(meta) {
    computeTransform();
    const matrix = Array.from({ length: meta.item_count }, (_, item) => Array.from({ length: meta.choice_count }, (_, choice) => {
      const point = bubblePosition(item, choice);
      return darknessAt(imageData, transform, point.x, point.y, 7);
    }));
    const baselines = Array.from({ length: meta.choice_count }, (_, choice) => percentile(matrix.map((row) => row[choice]), .2));
    return matrix.map((row) => {
      const adjusted = row.map((value, choice) => value - baselines[choice]);
      const ranked = adjusted.map((value, choice) => ({ value, choice })).sort((a, b) => b.value - a.value);
      const marked = ranked[0].value > .105;
      const certain = marked && ranked[0].value - ranked[1].value > .04;
      return { answer: marked ? ranked[0].choice : null, uncertain: !certain, strengths: row };
    });
  }

  function renderReview(meta, detected) {
    const letters = Array.from({ length: meta.choice_count }, (_, index) => String.fromCharCode(65 + index));
    output.innerHTML = `<h3><span class="step-number">3</span> Review & save</h3>
      <div class="scan-result">
        <div class="identity"><strong>${esc(meta.student_name || 'Name not provided')}</strong><span>${esc(meta.student_code)} · ${esc(meta.section || 'No section')} · ${esc(meta.test_name)}</span></div>
        <p>Orange items were blank or ambiguous. Correct any answer before saving.</p>
        <div class="review-grid">${detected.map((result, index) => `<label class="review-item ${result.uncertain ? 'uncertain' : ''}"><span>${index + 1}</span><select data-answer="${index}"><option value="">—</option>${letters.map((letter, choice) => `<option value="${choice}" ${result.answer === choice ? 'selected' : ''}>${letter}</option>`).join('')}</select></label>`).join('')}</div>
        <button id="save-score" class="button primary">Save score to gradebook</button>
      </div>`;
    output.querySelectorAll('select').forEach((select) => select.addEventListener('change', () => select.closest('.review-item').classList.remove('uncertain')));
    output.querySelector('#save-score').addEventListener('click', async (event) => {
      const button = event.currentTarget; button.disabled = true; button.textContent = 'Saving…';
      const answers = [...output.querySelectorAll('[data-answer]')].map((select) => select.value === '' ? null : Number(select.value));
      try {
        const result = await request('/api/scans', { method: 'POST', body: JSON.stringify({ sheetCode: meta.sheet_code, answers }) });
        await onSaved();
        output.innerHTML = `<h3><span class="step-number">✓</span> Score saved</h3><div class="result-score"><strong>${result.score}/${result.total}</strong><span>${esc(meta.student_name || meta.student_code)} · ${esc(meta.test_name)}</span></div><button id="scan-next" class="button secondary">Scan another sheet</button>`;
        output.querySelector('#scan-next').addEventListener('click', reset);
      } catch (error) {
        button.disabled = false; button.textContent = 'Save score to gradebook';
        output.insertAdjacentHTML('beforeend', `<p style="color:#9a4938">${esc(error.message)}</p>`);
      }
    });
  }

  async function identifyAndRead(code) {
    if (!canvas) throw new Error('Choose a sheet photo first.');
    const { sheet: identified } = await request(`/api/sheets/code/${code}`);
    sheet = identified;
    renderReview(sheet, readAnswers(sheet));
  }

  async function analyze() {
    analyzeButton.disabled = true; analyzeButton.textContent = 'Reading…';
    output.innerHTML = '<h3><span class="step-number">3</span> Reading sheet</h3><p>Checking the optical identifier and bubble marks…</p>';
    try {
      const code = readCode();
      if (!code) throw new Error('Identifier checksum failed. Re-center the four orange handles, or enter the printed code.');
      manualInput.value = code;
      await identifyAndRead(code);
    } catch (error) {
      output.innerHTML = `<h3><span class="step-number">!</span> Needs adjustment</h3><p style="color:#934a35">${esc(error.message)}</p>`;
    } finally {
      analyzeButton.disabled = false; analyzeButton.textContent = 'Read identifier & bubbles';
    }
  }

  function reset() {
    canvas = null; context = null; imageData = null; points = []; transform = null; sheet = null;
    drop.classList.remove('has-image');
    drop.innerHTML = '<div class="scan-prompt"><div class="scan-icon">⌗</div><h3>Add a sheet photo</h3><p>Use a clear, upright photo with all four black corner squares visible. A flat, evenly lit sheet works best.</p><label class="button primary" for="scan-file">Choose photo or camera</label><input id="scan-file" type="file" accept="image/*" capture="environment"></div>';
    fileInput.value = ''; analyzeButton.disabled = true; resetButton.disabled = true; manualButton.disabled = true; manualInput.value = '';
    output.innerHTML = '<h3><span class="step-number">3</span> Review & save</h3><p>The identified student and detected answers will appear here.</p>';
    drop.querySelector('input').addEventListener('change', (event) => loadFile(event.target.files[0]).catch((error) => { output.innerHTML = `<p>${esc(error.message)}</p>`; }));
  }

  fileInput.addEventListener('change', (event) => loadFile(event.target.files[0]).catch((error) => { output.innerHTML = `<p>${esc(error.message)}</p>`; }));
  analyzeButton.addEventListener('click', analyze);
  resetButton.addEventListener('click', reset);
  manualInput.addEventListener('input', () => { manualButton.disabled = !canvas || !manualInput.value.trim(); });
  manualButton.addEventListener('click', async () => {
    manualButton.disabled = true;
    try { await identifyAndRead(Number(manualInput.value)); }
    catch (error) { output.innerHTML = `<h3><span class="step-number">!</span> Could not identify</h3><p style="color:#934a35">${esc(error.message)}</p>`; }
    finally { manualButton.disabled = false; }
  });
}

