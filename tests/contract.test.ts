/**
 * Contract tests — verify the WebUntis simulation matches what the Untis+ app expects.
 * These run against a real server instance (started per test file).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetch, Agent } from 'undici';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.join(__dirname, '..');

const PORT = 3456;
const BASE_URL = `https://localhost:${PORT}`;
const SCHOOL = 'demo';

// Test certificates (reuse project certs)
const KEY_PATH = path.join(PROJECT_ROOT, 'key.pem');
const CERT_PATH = path.join(PROJECT_ROOT, 'cert.pem');

// fetch with self-signed cert acceptance
const httpsAgent = new Agent({
  connect: {
    rejectUnauthorized: false,
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CERT_PATH),
  },
});

const cookieJar = new Map<string, string>();

function setCookieFromHeader(cookieHeader: string | null): void {
  if (!cookieHeader) return;
  for (const cookie of cookieHeader.split(',')) {
    const [nameValue] = cookie.split(';');
    const [name, value] = nameValue.split('=');
    if (name && value) cookieJar.set(name.trim(), value.trim());
  }
}

function getCookieHeader(): string {
  return Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function fetchJson(url: string, options: RequestInit = {}): Promise<any> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  const cookieHeader = getCookieHeader();
  if (cookieHeader) headers.set('Cookie', cookieHeader);

  const res = await fetch(url, {
    ...options,
    dispatcher: httpsAgent,
    headers,
  });
  setCookieFromHeader(res.headers.get('set-cookie'));
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return { status: res.status, data: text };
  }
}

function jsonRpc(method: string, params: any, id: number | string = 1): Promise<any> {
  return fetchJson(`${BASE_URL}/WebUntis/jsonrpc.do?school=${SCHOOL}`, {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
  });
}

let server: ChildProcess;

beforeAll(async () => {
  // Build first
  const { spawnSync } = await import('node:child_process');
  const build = spawnSync('npm', ['run', 'build'], { cwd: PROJECT_ROOT, stdio: 'inherit', shell: true });
  if (build.status !== 0) throw new Error('Build failed');

  // Start server
  server = spawn('node', ['dist/index.js'], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      UNTIS_USER: 'testuser',
      UNTIS_PASSWORD: 'testpass',
      SCHOOL_NAME: SCHOOL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  server.stdout?.on('data', (d) => process.stdout.write(d));
  server.stderr?.on('data', (d) => process.stderr.write(d));

  // Wait for server ready
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server start timeout')), 10_000);
    server.stdout?.on('data', (chunk) => {
      if (chunk.toString().includes('Untis+ Dev Server started')) {
        clearTimeout(timeout);
        // Give it a moment to fully bind
        setTimeout(resolve, 500);
      }
    });
    server.on('error', reject);
  });
});

afterAll(async () => {
  if (server) {
    server.kill('SIGTERM');
    await once(server, 'exit');
  }
});

beforeEach(async () => {
  // Reset store before each test
  await fetchJson(`${BASE_URL}/api/admin/reset`, { method: 'POST', dispatcher: httpsAgent });
  cookieJar.clear();
});

describe('Health endpoints', () => {
  it('GET /healthz returns ok', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/healthz`);
    expect(status).toBe(200);
    expect(data.status).toBe('ok');
  });

  it('GET /readyz returns ready', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/readyz`);
    expect(status).toBe(200);
    expect(data.status).toBe('ready');
  });
});

describe('JSON-RPC: authenticate', () => {
  it('returns sessionId and person info on valid credentials', async () => {
    const { status, data } = await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
    expect(status).toBe(200);
    expect(data.result).toBeDefined();
    expect(data.result.sessionId).toBeDefined();
    expect(data.result.personType).toBe(5);
    expect(data.result.personId).toBe(123);
    expect(data.result.klasseId).toBe(45);
  });

  it('sets JSESSIONID and schoolname cookies', async () => {
    const { status, data } = await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' }, 1);
    expect(status).toBe(200);
    expect(data.result).toBeDefined();
    // Cookies are now handled automatically by cookieJar
    expect(cookieJar.has('JSESSIONID')).toBe(true);
    expect(cookieJar.has('schoolname')).toBe(true);
  });

  it('rejects invalid credentials', async () => {
    const { status, data } = await jsonRpc('authenticate', { user: 'wrong', password: 'wrong' });
    expect(status).toBe(200);
    expect(data.error).toBeDefined();
    expect(data.error.code).toBe(-32600);
    expect(data.error.message).toBe('Invalid credentials');
  });

  it('rejects missing school parameter', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/jsonrpc.do`, {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', method: 'authenticate', params: { user: 'testuser', password: 'testpass' }, id: 1 }),
    });
    expect(status).toBe(200);
    expect(data.error.code).toBe(-32600);
    expect(data.error.message).toBe('Invalid school');
  });
});

describe('JSON-RPC: getUserData2017', () => {
  it('returns user data with valid session', async () => {
    // First authenticate
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
    const { status, data } = await jsonRpc('getUserData2017', {}, 2);
    expect(status).toBe(200);
    expect(data.result).toBeDefined();
    expect(data.result.personType).toBe(5);
    expect(data.result.personId).toBe(123);
    expect(data.result.klasseId).toBe(45);
    expect(data.result.className).toBe('5A');
    expect(data.result.firstName).toBe('Test');
    expect(data.result.lastName).toBe('User');
    expect(data.result.email).toBe('test@demo.schule');
  });

  it('rejects without session', async () => {
    const { status, data } = await jsonRpc('getUserData2017', {}, 1);
    expect(status).toBe(200);
    expect(data.error.code).toBe(-32600);
    expect(data.error.message).toBe('Not authenticated');
  });
});

describe('JSON-RPC: getCurrentSchoolyear', () => {
  it('returns school year with valid session', async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
    const { status, data } = await jsonRpc('getCurrentSchoolyear', {}, 1);
    expect(status).toBe(200);
    expect(data.result).toBeDefined();
    expect(data.result.id).toBe(1);
    expect(data.result.name).toBe('2026/27');
    expect(data.result.startDate).toBe(20260831);
    expect(data.result.endDate).toBe(20270630);
  });
});

describe('JSON-RPC: getHolidays', () => {
  it('returns holidays within date range', async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
    const { status, data } = await jsonRpc('getHolidays', { startDate: 20261001, endDate: 20261101 }, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBeGreaterThan(0);
    const herbst = data.result.find((h: any) => h.name === 'Herbstferien');
    expect(herbst).toBeDefined();
    expect(herbst.startTime).toBe(20261026);
    expect(herbst.endTime).toBe(20261030);
  });
});

describe('JSON-RPC: Master data (getKlassen, getTeachers, getSubjects, getRooms)', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('getKlassen returns classes', async () => {
    const { status, data } = await jsonRpc('getKlassen', {}, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBe(4);
    expect(data.result[0]).toHaveProperty('id');
    expect(data.result[0]).toHaveProperty('name');
    expect(data.result[0]).toHaveProperty('longName');
    expect(data.result[0]).toHaveProperty('teacherId');
    expect(data.result[0]).toHaveProperty('roomId');
  });

  it('getTeachers returns teachers', async () => {
    const { status, data } = await jsonRpc('getTeachers', {}, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBe(8);
    expect(data.result[0]).toHaveProperty('id');
    expect(data.result[0]).toHaveProperty('name');
    expect(data.result[0]).toHaveProperty('longName');
    expect(data.result[0]).toHaveProperty('email');
    expect(data.result[0]).toHaveProperty('initials');
  });

  it('getSubjects returns subjects with colors', async () => {
    const { status, data } = await jsonRpc('getSubjects', {}, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBe(9);
    expect(data.result[0]).toHaveProperty('id');
    expect(data.result[0]).toHaveProperty('name');
    expect(data.result[0]).toHaveProperty('longName');
    expect(data.result[0]).toHaveProperty('color');
    expect(data.result[0].color).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('getRooms returns rooms', async () => {
    const { status, data } = await jsonRpc('getRooms', {}, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBe(9);
    expect(data.result[0]).toHaveProperty('id');
    expect(data.result[0]).toHaveProperty('name');
    expect(data.result[0]).toHaveProperty('longName');
  });
});

describe('JSON-RPC: getTimetable', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('returns timetable for student (class 5A)', async () => {
    const { status, data } = await jsonRpc('getTimetable', {}, 1);
    expect(status).toBe(200);
    expect(data.result).toHaveProperty('timetable');
    expect(Array.isArray(data.result.timetable)).toBe(true);
    expect(data.result.timetable.length).toBeGreaterThan(0);
    const lesson = data.result.timetable[0];
    expect(lesson).toHaveProperty('id');
    expect(lesson).toHaveProperty('date');
    expect(lesson).toHaveProperty('startTime');
    expect(lesson).toHaveProperty('endTime');
    expect(lesson).toHaveProperty('period');
    expect(lesson).toHaveProperty('kl');
    expect(lesson).toHaveProperty('te');
    expect(lesson).toHaveProperty('su');
    expect(lesson).toHaveProperty('ro');
    expect(lesson.type).toBe('ls');
  });

  it('filters by element (class)', async () => {
    const { status, data } = await jsonRpc('getTimetable', {
      options: { element: { type: 1, id: 45 }, startDate: 20260831, endDate: 20260906 },
    }, 1);
    expect(status).toBe(200);
    expect(data.result.timetable.every((l: any) => l.kl[0]?.id === 45)).toBe(true);
  });

  it('filters by element (teacher)', async () => {
    const { status, data } = await jsonRpc('getTimetable', {
      options: { element: { type: 2, id: 1 }, startDate: 20260831, endDate: 20260906 },
    }, 1);
    expect(status).toBe(200);
    expect(data.result.timetable.every((l: any) => l.te[0]?.id === 1)).toBe(true);
  });

  it('filters by element (subject)', async () => {
    const { status, data } = await jsonRpc('getTimetable', {
      options: { element: { type: 4, id: 1 }, startDate: 20260831, endDate: 20260906 },
    }, 1);
    expect(status).toBe(200);
    expect(data.result.timetable.every((l: any) => l.su[0]?.id === 1)).toBe(true);
  });
});

describe('JSON-RPC: getTimetableWithAbsences', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('returns absences for the student class', async () => {
    const { status, data } = await jsonRpc('getTimetableWithAbsences', {}, 1);
    expect(status).toBe(200);
    expect(data.result).toHaveProperty('periodsWithAbsences');
    expect(Array.isArray(data.result.periodsWithAbsences)).toBe(true);
    // Should have seeded absences for class 45, student 123
    expect(data.result.periodsWithAbsences.length).toBeGreaterThanOrEqual(2);
    const absence = data.result.periodsWithAbsences[0];
    expect(absence).toHaveProperty('id');
    expect(absence).toHaveProperty('date');
    expect(absence).toHaveProperty('startTime');
    expect(absence).toHaveProperty('endTime');
    expect(absence).toHaveProperty('excused');
    expect(absence).toHaveProperty('status');
    expect(absence).toHaveProperty('reason');
    expect(absence).toHaveProperty('subject');
  });
});

describe('JSON-RPC: getHomeWork2017', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('returns homework for student', async () => {
    const { status, data } = await jsonRpc('getHomeWork2017', { id: 123, type: 'STUDENT' }, 1);
    expect(status).toBe(200);
    expect(data.result).toHaveProperty('homeworks');
    expect(Array.isArray(data.result.homeworks)).toBe(true);
    expect(data.result.homeworks.length).toBeGreaterThan(0);
    const hw = data.result.homeworks[0];
    expect(hw).toHaveProperty('id');
    expect(hw).toHaveProperty('lessonId');
    expect(hw).toHaveProperty('date');
    expect(hw).toHaveProperty('text');
    expect(hw).toHaveProperty('dueDate');
    expect(hw).toHaveProperty('isDone');
    expect(hw).toHaveProperty('subject');
    expect(hw).toHaveProperty('teacher');
    expect(data.result).toHaveProperty('lessons');
    expect(Array.isArray(data.result.lessons)).toBe(true);
  });

  it('returns homework for teacher', async () => {
    const { status, data } = await jsonRpc('getHomeWork2017', { id: 1, type: 'TEACHER' }, 1);
    expect(status).toBe(200);
    expect(data.result).toHaveProperty('homeworks');
    expect(Array.isArray(data.result.homeworks)).toBe(true);
  });
});

describe('JSON-RPC: getMessages (news fallback)', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('returns news messages', async () => {
    const { status, data } = await jsonRpc('getMessagesOfDay2017', {}, 1);
    expect(status).toBe(200);
    expect(Array.isArray(data.result)).toBe(true);
    expect(data.result.length).toBeGreaterThan(0);
    const msg = data.result[0];
    expect(msg).toHaveProperty('id');
    expect(msg).toHaveProperty('subject');
    expect(msg).toHaveProperty('headline');
    expect(msg).toHaveProperty('text');
    expect(msg).toHaveProperty('author');
    expect(msg).toHaveProperty('date');
  });
});

describe('REST: MessageCenter token', () => {
  beforeEach(async () => {
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
  });

  it('GET /api/token/new returns pseudo-JWT', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/api/token/new`);
    expect(status).toBe(200);
    expect(data.accessToken).toBeDefined();
    expect(typeof data.accessToken).toBe('string');
    // Verify it looks like a JWT (3 parts separated by .)
    expect(data.accessToken.split('.').length).toBe(3);
  });
});

describe('REST: Public news widget', () => {
  it('GET /api/public/news/newsWidgetData returns news without auth', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/api/public/news/newsWidgetData`);
    expect(status).toBe(200);
    expect(data.data).toHaveProperty('messagesOfDay');
    expect(Array.isArray(data.data.messagesOfDay)).toBe(true);
  });
});

describe('REST: Public weekly timetable', () => {
  it('GET /api/public/timetable/weekly/data returns week data', async () => {
    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/api/public/timetable/weekly/data?elementType=1&elementId=45&date=${dateStr}`);
    expect(status).toBe(200);
    expect(data.data).toHaveProperty('result');
    expect(data.data.result.data).toHaveProperty('lessons');
    expect(Array.isArray(data.data.result.data.lessons)).toBe(true);
  });
});

describe('REST: Exams', () => {
  it('GET /api/exams returns exams', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/api/exams?startDate=20260801&endDate=20270701`);
    expect(status).toBe(200);
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
    const exam = data[0];
    expect(exam).toHaveProperty('id');
    expect(exam).toHaveProperty('date');
    expect(exam).toHaveProperty('startTime');
    expect(exam).toHaveProperty('endTime');
    expect(exam).toHaveProperty('subject');
    expect(exam).toHaveProperty('examType');
    expect(exam).toHaveProperty('teachers');
    expect(exam).toHaveProperty('rooms');
  });

  it('GET /api/exams/student/:id filters by student', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/WebUntis/api/exams/student/123?startDate=20260801&endDate=20270701`);
    expect(status).toBe(200);
    expect(Array.isArray(data)).toBe(true);
    // All exams should be for class 45 (student 123's class)
    expect(data.every((e: any) => e.classIds?.includes(45))).toBe(true);
  });
});

describe('Admin API: bootstrap & CRUD', () => {
  it('GET /api/admin/bootstrap returns full store', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/api/admin/bootstrap`);
    expect(status).toBe(200);
    expect(data).toHaveProperty('schema');
    expect(data).toHaveProperty('school');
    expect(data).toHaveProperty('schoolYear');
    expect(data).toHaveProperty('classes');
    expect(data).toHaveProperty('teachers');
    expect(data).toHaveProperty('subjects');
    expect(data).toHaveProperty('rooms');
    expect(data).toHaveProperty('students');
    expect(data).toHaveProperty('lessons');
    expect(data).toHaveProperty('homework');
    expect(data).toHaveProperty('absences');
    expect(data).toHaveProperty('messages');
    expect(data).toHaveProperty('exams');
    expect(data).toHaveProperty('holidays');
  });

  it('POST /api/admin/classes creates a class with validation', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/api/admin/classes`, {
      method: 'POST',
      body: JSON.stringify({
        name: '8A',
        longName: 'Klasse 8A',
        teacherId: 1,
        roomId: 1,
      }),
    });
    expect(status).toBe(201);
    expect(data.id).toBeDefined();
    expect(data.name).toBe('8A');
    expect(data.teacherId).toBe(1);
    expect(data.roomId).toBe(1);
  });

  it('POST /api/admin/classes rejects invalid input', async () => {
    const { status, data } = await fetchJson(`${BASE_URL}/api/admin/classes`, {
      method: 'POST',
      body: JSON.stringify({
        name: '', // invalid: empty
        longName: 'Klasse 8A',
        teacherId: 1,
        roomId: 1,
      }),
    });
    expect(status).toBe(400);
    expect(data.error).toBe('Validation failed');
  });

  it('PUT /api/admin/classes/:id updates a class', async () => {
    // Create first
    const createRes = await fetchJson(`${BASE_URL}/api/admin/classes`, {
      method: 'POST',
      body: JSON.stringify({ name: '8B', longName: 'Klasse 8B', teacherId: 2, roomId: 2 }),
    });
    const id = createRes.data.id;

    const { status, data } = await fetchJson(`${BASE_URL}/api/admin/classes/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name: '8C', longName: 'Klasse 8C' }),
    });
    expect(status).toBe(200);
    expect(data.name).toBe('8C');
    expect(data.longName).toBe('Klasse 8C');
    expect(data.id).toBe(id);
  });

  it('DELETE /api/admin/classes/:id deletes a class', async () => {
    const createRes = await fetchJson(`${BASE_URL}/api/admin/classes`, {
      method: 'POST',
      body: JSON.stringify({ name: '9A', longName: 'Klasse 9A', teacherId: 3, roomId: 3 }),
    });
    const id = createRes.data.id;

    const delRes = await fetchJson(`${BASE_URL}/api/admin/classes/${id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    expect(delRes.data.ok).toBe(true);

    // Verify gone
    const bootstrap = await fetchJson(`${BASE_URL}/api/admin/bootstrap`);
    expect(bootstrap.data.classes.find((c: any) => c.id === id)).toBeUndefined();
  });
});

describe('Data persistence', () => {
  it('changes via admin API are visible to WebUntis simulation', async () => {
    // Add a new subject via admin
    const createRes = await fetchJson(`${BASE_URL}/api/admin/subjects`, {
      method: 'POST',
      body: JSON.stringify({ name: 'INF', longName: 'Informatik', color: '#FF0000' }),
    });
    const subjectId = createRes.data.id;

    // Add a lesson using that subject
    await fetchJson(`${BASE_URL}/api/admin/lessons`, {
      method: 'POST',
      body: JSON.stringify({
        classId: 45,
        weekday: 1,
        period: 5,
        startTime: 1120,
        endTime: 1205,
        subjectId,
        teacherId: 1,
        roomId: 1,
      }),
    });

    // Authenticate and fetch timetable
    await jsonRpc('authenticate', { user: 'testuser', password: 'testpass' });
    const { status, data } = await jsonRpc('getTimetable', { options: { startDate: 20260831, endDate: 20260831 } }, 1);

    expect(status).toBe(200);
    const infLesson = data.result.timetable.find((l: any) => l.su[0]?.name === 'INF');
    expect(infLesson).toBeDefined();
  });
});