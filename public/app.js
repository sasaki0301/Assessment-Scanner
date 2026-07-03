import { mountScanner } from './scanner.js';

const app = document.querySelector('#app');
const subjectNav = document.querySelector('#subject-nav');
const dialogs = {
  subject: document.querySelector('#subject-dialog'),
  students: document.querySelector('#students-dialog'),
  test: document.querySelector('#test-dialog')
};
const state = { subjects: [], activeSubject: null };

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"]/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
}[char]));

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function toast(message, kind = '') {
  const item = document.createElement('div');
  item.className = `toast ${kind}`;
  item.textContent = message;
  document.querySelector('#toast-stack').append(item);
  setTimeout(() => item.remove(), 4200);
}

function setBusy(form, busy) {
  form.querySelectorAll('button, input, select, textarea').forEach((control) => {
    control.disabled = busy;
  });
}

async function loadSubjects() {
  const data = await api('/api/subjects');
  state.subjects = data.subjects;
  renderSubjectNav();
}

function currentRoute() {
  const value = location.hash.slice(1) || '/';
  const match = value.match(/^\/subject\/([^/]+)$/);
  if (match) return { name: 'subject', id: match[1] };
  if (value === '/scan') return { name: 'scan' };
  return { name: 'home' };
}

function renderSubjectNav() {
  const route = currentRoute();
  subjectNav.innerHTML = state.subjects.map((subject) => `
    <a href="#/subject/${subject.id}" class="${route.name === 'subject' && route.id === subject.id ? 'active' : ''}">
      <span class="subject-dot"></span><span class="subject-label">${escapeHtml(subject.code)} · ${escapeHtml(subject.name)}</span>
    </a>
  `).join('');
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('active', link.dataset.route === route.name);
  });
}

function emptyArt() {
  return '<span class="empty-art" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>';
}

function renderHome() {
  const totalStudents = state.subjects.reduce((sum, subject) => sum + subject.student_count, 0);
  const totalTests = state.subjects.reduce((sum, subject) => sum + subject.test_count, 0);
  app.innerHTML = `
    <div class="page">
      <section class="hero">
        <div>
          <p class="eyebrow">Your assessment workspace</p>
          <h1>Paper tests,<br>without the paperwork.</h1>
          <p>Create personalized answer sheets, scan completed papers, and let every score land in the right subject column.</p>
        </div>
        <div class="hero-actions">
          <button class="button secondary" data-action="new-subject">+ Add subject</button>
          <a class="button primary" href="#/scan">Scan a sheet →</a>
        </div>
      </section>
      <div class="stat-grid">
        <div class="stat"><span>Subjects</span><strong>${state.subjects.length}</strong><small>active gradebooks</small></div>
        <div class="stat"><span>Students</span><strong>${totalStudents}</strong><small>roster entries</small></div>
        <div class="stat"><span>Tests</span><strong>${totalTests}</strong><small>answer sheets created</small></div>
      </div>
      <div class="section-head"><div><h2>Your subjects</h2><p>Each subject keeps its own roster and test columns.</p></div></div>
      ${state.subjects.length ? `
        <div class="subject-cards">${state.subjects.map((subject) => `
          <a class="subject-card" href="#/subject/${subject.id}">
            <span class="code">${escapeHtml(subject.code)}</span>
            <h3>${escapeHtml(subject.name)}</h3>
            <span class="term">${escapeHtml([subject.semester, subject.school_year].filter(Boolean).join(' · ') || 'Term not specified')}</span>
            <div class="card-meta"><span>${subject.student_count} students</span><span>${subject.test_count} tests</span></div>
          </a>`).join('')}</div>` : `
        <div class="empty-state">${emptyArt()}<h3>Start with a subject</h3><p>Add a class, paste in its roster, then build your first personalized answer sheet.</p><button class="button primary" data-action="new-subject">Create your first subject</button></div>`}
    </div>`;
}

function scoreSummary(data) {
  if (!data.scores.length) return { average: '—', scanned: 0 };
  const average = Math.round(data.scores.reduce((sum, score) => sum + score.score / score.total, 0) / data.scores.length * 100);
  return { average: `${average}%`, scanned: data.scores.length };
}

function renderSubject(data) {
  state.activeSubject = data;
  const { subject, students, tests, scores } = data;
  const scoreMap = new Map(scores.map((score) => [`${score.student_id}:${score.test_id}`, score]));
  const summary = scoreSummary(data);
  const term = [subject.semester, subject.school_year].filter(Boolean).join(' · ');
  app.innerHTML = `
    <div class="page">
      <header class="page-head">
        <div><p class="eyebrow">${escapeHtml(subject.code)}${term ? ` · ${escapeHtml(term)}` : ''}</p><h1>${escapeHtml(subject.name)}</h1><p>Manage the class roster, prepare answer sheets, and review every recorded score.</p></div>
        <div class="head-actions">
          <a class="button secondary" href="/api/subjects/${subject.id}/export.csv">⇩ Export CSV</a>
          <button class="button secondary" data-action="add-students">+ Students</button>
          <button class="button primary" data-action="new-test">+ Create test</button>
        </div>
      </header>
      <div class="stat-grid">
        <div class="stat"><span>Students</span><strong>${students.length}</strong><small>in this roster</small></div>
        <div class="stat"><span>Tests</span><strong>${tests.length}</strong><small>gradebook columns</small></div>
        <div class="stat"><span>Average scanned score</span><strong>${summary.average}</strong><small>${summary.scanned} recorded sheet${summary.scanned === 1 ? '' : 's'}</small></div>
      </div>
      <div class="section-head"><div><h2>Tests & answer sheets</h2><p>Print one uniquely identified sheet for each student.</p></div><button class="button small secondary" data-action="new-test">+ New test</button></div>
      ${tests.length ? `<div class="panel test-list">${tests.map((test) => {
        const scanned = scores.filter((score) => score.test_id === test.id).length;
        return `<div class="test-row">
          <div><strong>${escapeHtml(test.name)}</strong><small>Created ${new Date(test.created_at).toLocaleDateString()}</small></div>
          <span class="test-count">${test.item_count} items · ${test.choice_count} choices</span>
          <span class="test-status ${scanned ? 'live' : ''}"><i></i>${scanned} of ${students.length} scanned</span>
          <div class="row-actions"><button class="button small secondary" data-action="print-sheets" data-test-id="${test.id}">Print / PDF</button><a class="button small primary" href="#/scan">Scan</a></div>
        </div>`;
      }).join('')}</div>` : `<div class="empty-state">${emptyArt()}<h3>No tests yet</h3><p>Choose the number of items and choices, set the answer key, and Marksheet will build the printable sheets.</p><button class="button primary" data-action="new-test">Create a test</button></div>`}

      <div class="section-head"><div><h2>Gradebook</h2><p>Each new test appears as a score column automatically.</p></div><button class="button small secondary" data-action="add-students">+ Add students</button></div>
      ${students.length ? `<div class="panel table-wrap"><table>
        <thead><tr><th>Student number</th><th>Student name</th><th>Section</th><th>Student ID</th>${tests.map((test) => `<th class="score-cell">${escapeHtml(test.name)}</th>`).join('')}</tr></thead>
        <tbody>${students.map((student) => `<tr>
          <td class="student-number">${escapeHtml(student.student_number)}</td>
          <td class="student-name">${escapeHtml(student.name || '—')}</td>
          <td>${escapeHtml(student.section || '—')}</td>
          <td><span class="student-id-pill">${escapeHtml(student.student_id)}</span></td>
          ${tests.map((test) => { const score = scoreMap.get(`${student.id}:${test.id}`); return `<td class="score-cell">${score ? `<span class="score-pill">${score.score}/${score.total}</span>` : '<span class="score-empty">—</span>'}</td>`; }).join('')}
        </tr>`).join('')}</tbody>
      </table></div>` : `<div class="empty-state">${emptyArt()}<h3>Your roster is empty</h3><p>Paste student number, name, and section. Six-digit Student IDs are generated for you.</p><button class="button primary" data-action="add-students">Add students</button></div>`}
    </div>`;
}

async function route() {
  renderSubjectNav();
  const route = currentRoute();
  if (route.name === 'home') return renderHome();
  if (route.name === 'scan') {
    state.activeSubject = null;
    mountScanner(app, async () => { await loadSubjects(); });
    return;
  }
  app.innerHTML = '<div class="loading-page"><span class="spinner"></span>Loading subject…</div>';
  try {
    const data = await api(`/api/subjects/${route.id}`);
    renderSubject(data);
  } catch (error) {
    toast(error.message, 'error');
    location.hash = '#/';
  }
}

function showDialog(name) {
  if (name !== 'subject' && !state.activeSubject) return;
  if (name === 'test') buildAnswerKey();
  dialogs[name].showModal();
  setTimeout(() => dialogs[name].querySelector('input, textarea, select')?.focus(), 50);
}

function buildAnswerKey() {
  const form = document.querySelector('#test-form');
  const count = Math.max(1, Math.min(100, Number(form.elements.itemCount.value) || 1));
  const choices = Number(form.elements.choiceCount.value);
  const previous = [...document.querySelectorAll('#answer-key select')].map((select) => select.value);
  document.querySelector('#answer-key').innerHTML = Array.from({ length: count }, (_, index) => `
    <label class="key-item"><span>${index + 1}</span><select name="key-${index}" required>
      <option value="">—</option>${Array.from({ length: choices }, (_, choice) => `<option value="${choice}" ${previous[index] === String(choice) ? 'selected' : ''}>${String.fromCharCode(65 + choice)}</option>`).join('')}
    </select></label>`).join('');
  updateKeyProgress();
}

function updateKeyProgress() {
  const selects = [...document.querySelectorAll('#answer-key select')];
  const filled = selects.filter((select) => select.value !== '').length;
  document.querySelector('#key-progress').textContent = `${filled} of ${selects.length}`;
}

async function printSheets(testId, trigger) {
  const tab = window.open('', '_blank');
  if (tab) tab.document.write('<p style="font:16px system-ui;padding:30px">Preparing answer sheets…</p>');
  trigger.disabled = true;
  try {
    await api(`/api/tests/${testId}/sheets`, { method: 'POST', body: '{}' });
    const url = `/print.html?test=${encodeURIComponent(testId)}`;
    if (tab) tab.location = url;
    else location.href = url;
  } catch (error) {
    tab?.close();
    toast(error.message, 'error');
  } finally {
    trigger.disabled = false;
  }
}

document.addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const name = action.dataset.action;
  if (name === 'new-subject') showDialog('subject');
  if (name === 'add-students') showDialog('students');
  if (name === 'new-test') showDialog('test');
  if (name === 'print-sheets') printSheets(action.dataset.testId, action);
});

document.querySelector('#subject-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  setBusy(form, true);
  try {
    const { subject } = await api('/api/subjects', { method: 'POST', body: JSON.stringify(values) });
    dialogs.subject.close(); form.reset(); await loadSubjects();
    location.hash = `#/subject/${subject.id}`;
    toast('Subject created.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(form, false); }
});

document.querySelector('#students-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const rows = form.elements.rows.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const students = rows.map((line) => {
    const [studentNumber = '', name = '', section = ''] = line.split(/\t|,|;/).map((part) => part.trim());
    return { studentNumber, name, section };
  }).filter((row) => !/^student\s*(number|no\.?)/i.test(row.studentNumber));
  setBusy(form, true);
  try {
    await api(`/api/subjects/${state.activeSubject.subject.id}/students`, { method: 'POST', body: JSON.stringify({ students }) });
    dialogs.students.close(); form.reset(); await loadSubjects(); await route();
    toast(`${students.length} student${students.length === 1 ? '' : 's'} saved.`);
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(form, false); }
});

const testForm = document.querySelector('#test-form');
testForm.elements.itemCount.addEventListener('input', buildAnswerKey);
testForm.elements.choiceCount.addEventListener('change', buildAnswerKey);
document.querySelector('#answer-key').addEventListener('change', updateKeyProgress);
testForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const answerKey = [...document.querySelectorAll('#answer-key select')].map((select) => select.value === '' ? null : Number(select.value));
  if (answerKey.some((value) => value === null)) return toast('Complete every answer in the key.', 'error');
  const payload = {
    name: form.elements.name.value,
    itemCount: Number(form.elements.itemCount.value),
    choiceCount: Number(form.elements.choiceCount.value),
    answerKey
  };
  setBusy(form, true);
  try {
    await api(`/api/subjects/${state.activeSubject.subject.id}/tests`, { method: 'POST', body: JSON.stringify(payload) });
    dialogs.test.close(); form.reset(); form.elements.itemCount.value = 20; form.elements.choiceCount.value = 4;
    await loadSubjects(); await route(); toast('Test created. It is ready to print.');
  } catch (error) { toast(error.message, 'error'); }
  finally { setBusy(form, false); }
});

window.addEventListener('hashchange', route);
await loadSubjects();
await route();

