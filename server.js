import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const DATA = join(ROOT, 'data');
await mkdir(DATA, { recursive: true });

const db = new DatabaseSync(join(DATA, 'scanner.db'));
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
db.exec(`
  CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    school_year TEXT NOT NULL DEFAULT '',
    semester TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    student_number TEXT NOT NULL,
    student_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    section TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(subject_id, student_number)
  );

  CREATE TABLE IF NOT EXISTS tests (
    id TEXT PRIMARY KEY,
    subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    item_count INTEGER NOT NULL CHECK(item_count BETWEEN 1 AND 100),
    choice_count INTEGER NOT NULL CHECK(choice_count BETWEEN 2 AND 5),
    answer_key TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS answer_sheets (
    id TEXT PRIMARY KEY,
    sheet_code INTEGER NOT NULL UNIQUE,
    test_id TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    scanned_at TEXT,
    UNIQUE(test_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS scores (
    id TEXT PRIMARY KEY,
    subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    test_id TEXT NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    answer_sheet_id TEXT NOT NULL REFERENCES answer_sheets(id) ON DELETE CASCADE,
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    answers TEXT NOT NULL,
    scanned_at TEXT NOT NULL,
    UNIQUE(test_id, student_id)
  );

  CREATE INDEX IF NOT EXISTS idx_students_subject ON students(subject_id);
  CREATE INDEX IF NOT EXISTS idx_tests_subject ON tests(subject_id);
  CREATE INDEX IF NOT EXISTS idx_scores_subject ON scores(subject_id);
`);

const now = () => new Date().toISOString();
const json = (res, status, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
};

const fail = (res, status, message) => json(res, status, { error: message });

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new Error('Request is too large.');
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error('Invalid JSON request.');
  }
}

function clean(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function deriveStudentId(studentNumber) {
  const digits = clean(studentNumber, 80).replace(/\D/g, '');
  if (digits.length < 6) throw new Error('Student number must contain at least 6 digits.');
  return digits.slice(-6);
}

function parseKey(value, itemCount, choiceCount) {
  if (!Array.isArray(value) || value.length !== itemCount) {
    throw new Error(`The answer key must contain exactly ${itemCount} answers.`);
  }
  return value.map((answer, index) => {
    const parsed = Number(answer);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed >= choiceCount) {
      throw new Error(`Answer ${index + 1} is invalid.`);
    }
    return parsed;
  });
}

function subjectOverview(subjectId) {
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId);
  if (!subject) return null;
  const students = db.prepare(`
    SELECT id, student_number, student_id, name, section
    FROM students WHERE subject_id = ?
    ORDER BY section COLLATE NOCASE, name COLLATE NOCASE, student_number
  `).all(subjectId);
  const tests = db.prepare(`
    SELECT id, name, item_count, choice_count, created_at
    FROM tests WHERE subject_id = ? ORDER BY created_at
  `).all(subjectId);
  const scores = db.prepare(`
    SELECT test_id, student_id, score, total, scanned_at
    FROM scores WHERE subject_id = ?
  `).all(subjectId);
  return { subject, students, tests, scores };
}

function makeSheetCode() {
  const exists = db.prepare('SELECT 1 FROM answer_sheets WHERE sheet_code = ?');
  for (let i = 0; i < 50; i += 1) {
    const code = randomInt(1, 0x1000000);
    if (!exists.get(code)) return code;
  }
  throw new Error('Could not allocate a unique sheet code.');
}

const routes = {
  async listSubjects(_req, res) {
    const subjects = db.prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM students st WHERE st.subject_id = s.id) AS student_count,
        (SELECT COUNT(*) FROM tests t WHERE t.subject_id = s.id) AS test_count
      FROM subjects s ORDER BY s.created_at DESC
    `).all();
    json(res, 200, { subjects });
  },

  async createSubject(req, res) {
    const body = await readJson(req);
    const code = clean(body.code, 40);
    const name = clean(body.name);
    if (!code || !name) return fail(res, 400, 'Subject code and name are required.');
    const subject = {
      id: randomUUID(), code, name,
      school_year: clean(body.schoolYear, 30),
      semester: clean(body.semester, 40),
      created_at: now()
    };
    db.prepare(`INSERT INTO subjects
      (id, code, name, school_year, semester, created_at)
      VALUES (@id, @code, @name, @school_year, @semester, @created_at)`
    ).run(subject);
    json(res, 201, { subject });
  },

  async getSubject(_req, res, id) {
    const overview = subjectOverview(id);
    if (!overview) return fail(res, 404, 'Subject not found.');
    json(res, 200, overview);
  },

  async addStudents(req, res, subjectId) {
    if (!db.prepare('SELECT 1 FROM subjects WHERE id = ?').get(subjectId)) {
      return fail(res, 404, 'Subject not found.');
    }
    const body = await readJson(req);
    if (!Array.isArray(body.students) || !body.students.length) {
      return fail(res, 400, 'Add at least one student.');
    }
    const insert = db.prepare(`INSERT INTO students
      (id, subject_id, student_number, student_id, name, section, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subject_id, student_number) DO UPDATE SET
        student_id = excluded.student_id,
        name = excluded.name,
        section = excluded.section`);
    const saved = [];
    db.exec('BEGIN');
    try {
      for (const row of body.students.slice(0, 1000)) {
        const studentNumber = clean(row.studentNumber, 80);
        if (!studentNumber) throw new Error('Every student needs a student number.');
        const student = {
          id: randomUUID(),
          studentNumber,
          studentId: deriveStudentId(studentNumber),
          name: clean(row.name),
          section: clean(row.section, 80)
        };
        insert.run(student.id, subjectId, student.studentNumber, student.studentId,
          student.name, student.section, now());
        saved.push(student);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    json(res, 201, { students: saved });
  },

  async createTest(req, res, subjectId) {
    if (!db.prepare('SELECT 1 FROM subjects WHERE id = ?').get(subjectId)) {
      return fail(res, 404, 'Subject not found.');
    }
    const body = await readJson(req);
    const name = clean(body.name);
    const itemCount = Number(body.itemCount);
    const choiceCount = Number(body.choiceCount);
    if (!name) return fail(res, 400, 'Answer sheet name is required.');
    if (!Number.isInteger(itemCount) || itemCount < 1 || itemCount > 100) {
      return fail(res, 400, 'Item count must be from 1 to 100.');
    }
    if (!Number.isInteger(choiceCount) || choiceCount < 2 || choiceCount > 5) {
      return fail(res, 400, 'Choice count must be from 2 to 5.');
    }
    const answerKey = parseKey(body.answerKey, itemCount, choiceCount);
    const test = {
      id: randomUUID(), subject_id: subjectId, name, item_count: itemCount,
      choice_count: choiceCount, answer_key: JSON.stringify(answerKey), created_at: now()
    };
    db.prepare(`INSERT INTO tests
      (id, subject_id, name, item_count, choice_count, answer_key, created_at)
      VALUES (@id, @subject_id, @name, @item_count, @choice_count, @answer_key, @created_at)`
    ).run(test);
    json(res, 201, { test: { ...test, answer_key: answerKey } });
  },

  async generateSheets(req, res, testId) {
    const test = db.prepare(`SELECT t.*, s.code AS subject_code, s.name AS subject_name
      FROM tests t JOIN subjects s ON s.id = t.subject_id WHERE t.id = ?`).get(testId);
    if (!test) return fail(res, 404, 'Test not found.');
    const body = await readJson(req);
    let students;
    if (Array.isArray(body.studentIds) && body.studentIds.length) {
      const allowed = new Set(body.studentIds.map(String));
      students = db.prepare('SELECT * FROM students WHERE subject_id = ? ORDER BY section, name')
        .all(test.subject_id).filter((student) => allowed.has(student.id));
    } else {
      students = db.prepare('SELECT * FROM students WHERE subject_id = ? ORDER BY section, name')
        .all(test.subject_id);
    }
    if (!students.length) return fail(res, 400, 'This subject has no students to print sheets for.');

    const existing = db.prepare('SELECT * FROM answer_sheets WHERE test_id = ? AND student_id = ?');
    const insert = db.prepare(`INSERT INTO answer_sheets
      (id, sheet_code, test_id, student_id, created_at) VALUES (?, ?, ?, ?, ?)`);
    const sheets = [];
    db.exec('BEGIN');
    try {
      for (const student of students) {
        let sheet = existing.get(testId, student.id);
        if (!sheet) {
          sheet = {
            id: randomUUID(), sheet_code: makeSheetCode(), test_id: testId,
            student_id: student.id, created_at: now(), scanned_at: null
          };
          insert.run(sheet.id, sheet.sheet_code, sheet.test_id, sheet.student_id, sheet.created_at);
        }
        sheets.push({
          ...sheet,
          student_number: student.student_number,
          student_code: student.student_id,
          student_name: student.name,
          section: student.section,
          test_name: test.name,
          item_count: test.item_count,
          choice_count: test.choice_count,
          subject_code: test.subject_code,
          subject_name: test.subject_name
        });
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    json(res, 200, { sheets });
  },

  async getSheets(_req, res, testId) {
    const test = db.prepare(`SELECT t.*, s.code AS subject_code, s.name AS subject_name
      FROM tests t JOIN subjects s ON s.id = t.subject_id WHERE t.id = ?`).get(testId);
    if (!test) return fail(res, 404, 'Test not found.');
    const sheets = db.prepare(`
      SELECT a.*, st.student_number, st.student_id AS student_code, st.name AS student_name, st.section
      FROM answer_sheets a JOIN students st ON st.id = a.student_id
      WHERE a.test_id = ? ORDER BY st.section, st.name, st.student_number
    `).all(testId).map((sheet) => ({
      ...sheet,
      test_name: test.name,
      item_count: test.item_count,
      choice_count: test.choice_count,
      subject_code: test.subject_code,
      subject_name: test.subject_name
    }));
    json(res, 200, { sheets });
  },

  async identifySheet(_req, res, code) {
    const sheet = db.prepare(`
      SELECT a.id, a.sheet_code, a.scanned_at,
        t.id AS test_id, t.name AS test_name, t.item_count, t.choice_count, t.answer_key,
        s.id AS subject_id, s.code AS subject_code, s.name AS subject_name,
        st.id AS student_id, st.student_number, st.student_id AS student_code,
        st.name AS student_name, st.section
      FROM answer_sheets a
      JOIN tests t ON t.id = a.test_id
      JOIN subjects s ON s.id = t.subject_id
      JOIN students st ON st.id = a.student_id
      WHERE a.sheet_code = ?
    `).get(Number(code));
    if (!sheet) return fail(res, 404, 'The sheet identifier is not registered.');
    sheet.answer_key = JSON.parse(sheet.answer_key);
    json(res, 200, { sheet });
  },

  async submitScan(req, res) {
    const body = await readJson(req);
    const code = Number(body.sheetCode);
    const sheet = db.prepare(`
      SELECT a.*, t.subject_id, t.item_count, t.choice_count, t.answer_key
      FROM answer_sheets a JOIN tests t ON t.id = a.test_id WHERE a.sheet_code = ?
    `).get(code);
    if (!sheet) return fail(res, 404, 'The sheet identifier is not registered.');
    if (!Array.isArray(body.answers) || body.answers.length !== sheet.item_count) {
      return fail(res, 400, `Expected ${sheet.item_count} answers.`);
    }
    const answers = body.answers.map((answer) => {
      if (answer === null || answer === '' || answer === undefined) return null;
      const parsed = Number(answer);
      return Number.isInteger(parsed) && parsed >= 0 && parsed < sheet.choice_count ? parsed : null;
    });
    const key = JSON.parse(sheet.answer_key);
    const score = key.reduce((total, correct, index) => total + (answers[index] === correct ? 1 : 0), 0);
    const scannedAt = now();
    db.exec('BEGIN');
    try {
      db.prepare(`INSERT INTO scores
        (id, subject_id, test_id, student_id, answer_sheet_id, score, total, answers, scanned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(test_id, student_id) DO UPDATE SET
          answer_sheet_id = excluded.answer_sheet_id,
          score = excluded.score,
          total = excluded.total,
          answers = excluded.answers,
          scanned_at = excluded.scanned_at`
      ).run(randomUUID(), sheet.subject_id, sheet.test_id, sheet.student_id, sheet.id,
        score, sheet.item_count, JSON.stringify(answers), scannedAt);
      db.prepare('UPDATE answer_sheets SET scanned_at = ? WHERE id = ?').run(scannedAt, sheet.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    json(res, 200, { score, total: sheet.item_count, scannedAt });
  },

  async exportSubject(_req, res, subjectId) {
    const overview = subjectOverview(subjectId);
    if (!overview) return fail(res, 404, 'Subject not found.');
    const scoreMap = new Map(overview.scores.map((score) => [`${score.student_id}:${score.test_id}`, score]));
    const escape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const header = ['Student Number', 'Student Name', 'Section', 'Student ID',
      ...overview.tests.map((test) => test.name)];
    const lines = [header.map(escape).join(',')];
    for (const student of overview.students) {
      const row = [student.student_number, student.name, student.section, student.student_id];
      for (const test of overview.tests) {
        const score = scoreMap.get(`${student.id}:${test.id}`);
        row.push(score ? `${score.score}/${score.total}` : '');
      }
      lines.push(row.map(escape).join(','));
    }
    const csv = `\uFEFF${lines.join('\r\n')}`;
    const filename = `${overview.subject.code.replace(/[^a-z0-9_-]/gi, '_')}-scores.csv`;
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': Buffer.byteLength(csv)
    });
    res.end(csv);
  }
};

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function serveStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  const safe = normalize(requested).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(PUBLIC, safe);
  if (!filePath.startsWith(PUBLIC) || !existsSync(filePath)) return false;
  const body = await readFile(filePath);
  res.writeHead(200, {
    'Content-Type': mime[extname(filePath)] || 'application/octet-stream',
    'Content-Length': body.length
  });
  res.end(body);
  return true;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;
    let match;

    if (req.method === 'GET' && path === '/api/subjects') return routes.listSubjects(req, res);
    if (req.method === 'POST' && path === '/api/subjects') return routes.createSubject(req, res);
    if (req.method === 'GET' && (match = path.match(/^\/api\/subjects\/([^/]+)$/))) {
      return routes.getSubject(req, res, match[1]);
    }
    if (req.method === 'POST' && (match = path.match(/^\/api\/subjects\/([^/]+)\/students$/))) {
      return routes.addStudents(req, res, match[1]);
    }
    if (req.method === 'POST' && (match = path.match(/^\/api\/subjects\/([^/]+)\/tests$/))) {
      return routes.createTest(req, res, match[1]);
    }
    if (req.method === 'GET' && (match = path.match(/^\/api\/subjects\/([^/]+)\/export\.csv$/))) {
      return routes.exportSubject(req, res, match[1]);
    }
    if (req.method === 'POST' && (match = path.match(/^\/api\/tests\/([^/]+)\/sheets$/))) {
      return routes.generateSheets(req, res, match[1]);
    }
    if (req.method === 'GET' && (match = path.match(/^\/api\/tests\/([^/]+)\/sheets$/))) {
      return routes.getSheets(req, res, match[1]);
    }
    if (req.method === 'GET' && (match = path.match(/^\/api\/sheets\/code\/(\d+)$/))) {
      return routes.identifySheet(req, res, match[1]);
    }
    if (req.method === 'POST' && path === '/api/scans') return routes.submitScan(req, res);
    if (path.startsWith('/api/')) return fail(res, 404, 'API route not found.');
    if (await serveStatic(req, res, path)) return;
    fail(res, 404, 'Page not found.');
  } catch (error) {
    console.error(error);
    const expected = /required|invalid|must|expected|contain|large/i.test(error.message);
    fail(res, expected ? 400 : 500, error.message || 'Unexpected server error.');
  }
});

const port = Number(process.env.PORT || 4173);
server.listen(port, '127.0.0.1', () => {
  console.log(`Marksheet is ready at http://127.0.0.1:${port}`);
});

