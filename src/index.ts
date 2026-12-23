/**
 * Untis+ Dev Server
 * Simulates the WebUntis API for the Untis+ app.
 * All school data lives in a persistent, validated store (data/db.json).
 */
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino, { type LoggerOptions } from 'pino';

import { getStore, saveStore, nextId } from './store.js';
import { createAdminRouter } from './admin.js';
import {
  JsonRpcRequestSchema,
  AuthenticateParamsSchema,
  TimetableOptionsSchema,
  HomeworkParamsSchema,
  HolidaysParamsSchema,
  type SessionData,
  type JsonRpcRequest,
  type AuthenticateParams,
  type TimetableOptions,
  type HomeworkParams,
} from './schemas.js';

dotenv.config();

// ============================================================================
// Configuration
// ============================================================================
const PORT = Number(process.env['PORT'] || 3000);
const SCHOOL_NAME = process.env['SCHOOL_NAME'] || 'demo';
const VALID_USER = process.env['UNTIS_USER'] || 'testuser';
const VALID_PASS = process.env['UNTIS_PASSWORD'] || 'testpass';
const TEST_STUDENT_ID = 123;
const TEST_CLASS_ID = 45;

// ============================================================================
// Structured logging (Pino)
// ============================================================================
const isDev = process.env['NODE_ENV'] !== 'production';
const loggerOptions: LoggerOptions = {
  level: process.env['LOG_LEVEL'] || (isDev ? 'debug' : 'info'),
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  base: { service: 'untisplus-dev-server', version: '1.0.0' },
};
if (isDev) {
  loggerOptions.transport = { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard', ignore: 'pid,hostname' } };
}
const logger = pino(loggerOptions);

function redactSecrets(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj;
  if (Buffer.isBuffer(obj)) return `(buffer ${obj.length} bytes)`;
  const seen = new WeakSet<object>();
  function walk(v: unknown): unknown {
    if (!v || typeof v !== 'object') return v;
    if (seen.has(v as object)) return '[Circular]';
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(walk);
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (/password|otp|secret|key|token/i.test(k)) {
        out[k] = '***';
      } else {
        out[k] = walk(val);
      }
    }
    return out;
  }
  return walk(obj);
}

// ============================================================================
// Express app
// ============================================================================
const app = express();
const sessions = new Map<string, SessionData>();
const rawBodies = new WeakMap<any, Buffer>();

// Request ID middleware (correlation)
app.use((req: Request, _res: Response, next: NextFunction) => {
  const requestId = (req.headers['x-request-id'] as string) || crypto.randomBytes(8).toString('hex');
  req.id = requestId;
  next();
});

// CORS + cookies
app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());

// Body parsing: accept JSON and text/plain (Untis+ sends text/plain)
app.use(express.json({
  type: (req) => {
    const ct = req.headers['content-type'] || '';
    return ct.includes('application/json') || ct.includes('text/plain') || ct.endsWith('+json');
  },
  verify: (req, _res, buf) => rawBodies.set(req, buf),
}));

// Multipart for message sending (raw body needed)
app.post(['/WebUntis/api/rest/view/v1/messages', '/WebUntis/api/rest/view/v2/messages'],
  express.raw({ type: () => true, limit: '25mb' }), (_req, _res, next) => next());

// Structured request/response logging
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = process.hrtime.bigint();
  const cookie = req.headers.cookie ?? '';
  const raw = rawBodies.get(req);
  const rawStr = raw ? raw.toString('utf8') : '';

  logger.debug({
    reqId: req.id,
    method: req.method,
    url: req.originalUrl || req.url,
    ip: req.ip,
    ua: req.headers['user-agent'],
    contentType: req.headers['content-type'],
    contentLength: req.headers['content-length'],
    cookie: cookie || undefined,
    rawBody: rawStr ? rawStr.slice(0, 1500) : undefined,
    parsedBody: req.body ? redactSecrets(req.body) : undefined,
  }, '→ request');

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    const setCookie = res.getHeaders()['set-cookie'];
    logger.info({
      reqId: req.id,
      status: res.statusCode,
      durationMs: Math.round(durationMs),
      setCookie: setCookie ? (setCookie as string[]).map((c) => c.split(';')[0]) : undefined,
    }, '← response');
  });
  next();
});

// Serve static admin assets (built by Vite into dist-public)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'dist-public');
const key = fs.readFileSync(path.join(__dirname, '..', 'key.pem'));
const cert = fs.readFileSync(path.join(__dirname, '..', 'cert.pem'));
const httpsOptions = { key, cert };

// ============================================================================
// Helpers
// ============================================================================
function generateSessionId(): string {
  return uuidv4();
}

function jsonRpcResponse(id: JsonRpcRequest['id'], result: unknown) {
  return { jsonrpc: '2.0' as const, id, result };
}

function jsonRpcError(id: JsonRpcRequest['id'], code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0' as const, id, error: { code, message, data } };
}

function validateSession(req: Request): SessionData | null {
  const sessionId = req.cookies?.[ 'JSESSIONID' ];
  return sessionId && sessions.has(sessionId) ? sessions.get(sessionId)! : null;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const session = validateSession(req);
  if (!session) {
    res.status(401).json({ error: 'Unauthorized', code: -32600 });
    return;
  }
  (req as Request & { session: SessionData }).session = session;
  next();
}

function setSessionCookies(res: Response, sessionId: string): void {
  res.cookie('JSESSIONID', sessionId, { httpOnly: true, sameSite: 'lax', secure: true });
  res.cookie('schoolname', SCHOOL_NAME, { httpOnly: true, sameSite: 'lax', secure: true });
}

function extractCredentials(params: unknown): AuthenticateParams {
  const parsed = AuthenticateParamsSchema.safeParse(params);
  if (parsed.success) return parsed.data;
  // Fallback for array format: [user, password, client]
  if (Array.isArray(params) && params.length >= 2) {
    return { user: String(params[0]), password: String(params[1]), client: params[2] as string | undefined, otp: params[3] as string | undefined };
  }
  return { user: '', password: '', client: undefined, otp: undefined };
}

function normalizeParams(params: unknown): Record<string, unknown> {
  if (Array.isArray(params)) return (params[0] as Record<string, unknown>) || {};
  if (params && typeof params === 'object') return params as Record<string, unknown>;
  return {};
}

function optionsOf(params: unknown): TimetableOptions {
  const normalized = normalizeParams(params);
  const opts = normalized['options'] as TimetableOptions | undefined;
  if (opts && typeof opts === 'object' && opts !== null) return opts;
  return normalized as TimetableOptions;
}

// ============================================================================
// Date + timetable helpers
// ============================================================================
function dateToInt(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

function todayInt(): number {
  return dateToInt(new Date());
}

function addDays(dateInt: number, days: number): number {
  const s = String(dateInt);
  const d = new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  d.setDate(d.getDate() + days);
  return dateToInt(d);
}

function weekdayOf(dateInt: number): number {
  const s = String(dateInt);
  const jsDay = new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))).getDay();
  return jsDay === 0 ? 7 : jsDay; // 1=Mon .. 7=Sun
}

function entityRef<T extends { id: number; name: string; longName?: string }>(
  list: T[],
  id: number
): { id: number; name: string; longName: string } | null {
  const item = list.find((e) => e.id === id);
  return item ? { id: item.id, name: item.name, longName: item.longName || item.name } : null;
}

interface TimetableLesson {
  id: string;
  date: number;
  startTime: number;
  endTime: number;
  period: number;
  lsnumber: number;
  kl: Array<{ id: number; name: string; longName: string }>;
  te: Array<{ id: number; name: string; longName: string }>;
  su: Array<{ id: number; name: string; longName: string; color: string }>;
  ro: Array<{ id: number; name: string; longName: string }>;
  type: string;
  lstext: string;
  info: string;
  substText: string;
  statflags: string;
  activityType: number;
}

function makeLessonInstance(lesson: any, date: number): TimetableLesson {
  const store = getStore();
  const klass = entityRef(store.classes, lesson.classId);
  const teacher = entityRef(store.teachers, lesson.teacherId);
  const subject = store.subjects.find((x) => x.id === lesson.subjectId);
  const room = entityRef(store.rooms, lesson.roomId);
  return {
    id: `${lesson.id}-${date}`,
    date,
    startTime: lesson.startTime,
    endTime: lesson.endTime,
    period: lesson.period,
    lsnumber: lesson.period,
    kl: klass ? [klass] : [],
    te: teacher ? [teacher] : [],
    su: subject ? [{ id: subject.id, name: subject.name, longName: subject.longName, color: subject.color }] : [],
    ro: room ? [room] : [],
    type: 'ls',
    lstext: '',
    info: '',
    substText: '',
    statflags: 'H',
    activityType: 1,
  };
}

function matchesElement(lesson: any, element: { type: number; id: number } | null | undefined): boolean {
  if (!element || !Number.isFinite(element.id)) return true;
  const type = Number(element.type);
  const id = Number(element.id);
  if (type === 2) return lesson.teacherId === id;
  if (type === 3) return lesson.roomId === id;
  if (type === 4) return lesson.subjectId === id;
  if (type === 5) {
    const student = getStore().students.find((s) => s.id === id);
    return student ? lesson.classId === student.classId : false;
  }
  return lesson.classId === id; // 1 = class (and fallback)
}

function buildLessonInstances(element: { type: number; id: number } | null | undefined, startDate: number, endDate: number): TimetableLesson[] {
  const store = getStore();
  const instances: TimetableLesson[] = [];
  for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
    const day = weekdayOf(d);
    for (const lesson of store.lessons) {
      if (lesson.weekday !== day) continue;
      if (!matchesElement(lesson, element)) continue;
      instances.push(makeLessonInstance(lesson, d));
    }
  }
  instances.sort((a, b) => a.date - b.date || a.startTime - b.startTime);
  return instances;
}

function dateRangeOf(options: TimetableOptions): { start: number; end: number } {
  const store = getStore();
  const start = options.startDate || store.schoolYear.startDate || todayInt();
  const end = options.endDate || store.schoolYear.endDate || addDays(start, 7);
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

function makePseudoJwt(sessionUserData: SessionData): string {
  const enc = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const payload = {
    sub: String(TEST_STUDENT_ID),
    name: `${sessionUserData.firstName} ${sessionUserData.lastName}`,
    tenant_id: 'dev',
    personType: 5,
    iat: Math.floor(Date.now() / 1000),
  };
  return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(payload)}.${crypto.randomBytes(18).toString('base64url')}`;
}

// Minimal multipart/form-data parser (no external dependency)
function parseMultipart(buffer: Buffer, contentType: string): Array<{ headers: string; body: Buffer }> {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!match) return [];
  const boundary = match[1] || match[2];
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: Array<{ headers: string; body: Buffer }> = [];
  let pos = 0;
  for (;;) {
    const idx = buffer.indexOf(delimiter, pos);
    if (idx === -1) break;
    let start = idx + delimiter.length;
    if (buffer[start] === 0x2d && buffer[start + 1] === 0x2d) break; // trailing "--"
    start += 2; // CRLF after boundary
    const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), start);
    if (headerEnd === -1) break;
    const headers = buffer.slice(start, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const marker = Buffer.from(`\r\n--${boundary}`);
    const next = buffer.indexOf(marker, bodyStart);
    const body = next === -1 ? buffer.slice(bodyStart) : buffer.slice(bodyStart, next);
    parts.push({ headers, body });
    pos = next === -1 ? buffer.length : next + 2;
  }
  return parts;
}

function newsItems(): any[] {
  return getStore().messages.filter((m) => m.scope === 'news');
}

function newsItemPayload(m: any) {
  return {
    id: m.id,
    subject: m.subject,
    headline: m.subject,
    title: m.subject,
    text: m.content,
    message: m.content,
    content: m.content,
    author: m.sender,
    date: m.sent,
  };
}

function subjectRef(subjectId: number) {
  const s = getStore().subjects.find((x) => x.id === subjectId);
  return s ? { id: s.id, name: s.name, longName: s.longName, color: s.color } : null;
}

function teacherRef(teacherId: number) {
  const t = getStore().teachers.find((x) => x.id === teacherId);
  return t ? { id: t.id, name: t.name, longName: t.longName } : null;
}

function subjectName(subjectId: number): string {
  const s = getStore().subjects.find((x) => x.id === subjectId);
  return s ? s.longName : '';
}

function sessionUser(): SessionData {
  const store = getStore();
  const student = store.students.find((s) => s.id === TEST_STUDENT_ID) || null;
  const klass = student
    ? store.classes.find((c) => c.id === student.classId)
    : store.classes.find((c) => c.id === TEST_CLASS_ID);
  const klassId = klass ? klass.id : TEST_CLASS_ID;
  const firstName = student ? student.firstName : 'Test';
  const lastName = student ? student.lastName : 'User';
  return {
    username: VALID_USER,
    school: SCHOOL_NAME,
    client: undefined,
    authMethod: undefined,
    personType: 5,
    personId: TEST_STUDENT_ID,
    klasseId: klassId,
    className: klass ? klass.name : '5A',
    firstName,
    lastName,
  };
}

function userData(session: SessionData) {
  return {
    personType: session.personType,
    personId: session.personId,
    klasseId: session.klasseId,
    className: session.className,
    firstName: session.firstName,
    lastName: session.lastName,
    email: 'test@demo.schule',
  };
}

// ============================================================================
// Health endpoints
// ============================================================================
app.get('/healthz', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/readyz', (_req: Request, res: Response) => {
  try {
    getStore(); // validates store loads
    res.json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'not ready', timestamp: new Date().toISOString() });
  }
});

// ============================================================================
// JSON-RPC: /WebUntis/jsonrpc.do
// ============================================================================
app.post('/WebUntis/jsonrpc.do', (req: Request, res: Response) => {
  const parsed = JsonRpcRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.json(jsonRpcError(null, -32700, 'Parse error', parsed.error.flatten()));
  }

  const { method, params, id } = parsed.data;
  const school = req.query['school'];

  if (school !== SCHOOL_NAME) {
    return res.json(jsonRpcError(id, -32600, 'Invalid school'));
  }

  try {
    switch (method) {
      case 'authenticate': {
        const { user: username, password, client } = extractCredentials(params);
        if (username === VALID_USER && password === VALID_PASS) {
          const sessionId = generateSessionId();
          const user = sessionUser();
          sessions.set(sessionId, { ...user, client, authMethod: 'password' });
          setSessionCookies(res, sessionId);
          return res.json(jsonRpcResponse(id, {
            sessionId,
            personType: user.personType,
            personId: user.personId,
            klasseId: user.klasseId,
          }));
        }
        return res.json(jsonRpcError(id, -32600, 'Invalid credentials'));
      }

      case 'getUserData2017': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        return res.json(jsonRpcResponse(id, userData(session)));
      }

      case 'getCurrentSchoolyear': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        return res.json(jsonRpcResponse(id, getStore().schoolYear));
      }

      case 'getHolidays': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        const optsParsed = HolidaysParamsSchema.safeParse(normalizeParams(params));
        const { start, end } = dateRangeOf(optsParsed.success ? optsParsed.data : {});
        const holidays = getStore().holidays.filter((h) => h.startTime <= end && h.endTime >= start);
        return res.json(jsonRpcResponse(id, holidays));
      }

      case 'getSubjects':
      case 'getTeachers':
      case 'getRooms':
      case 'getKlassen': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        const store = getStore();
        const map: Record<string, any> = {
          getSubjects: store.subjects,
          getTeachers: store.teachers,
          getRooms: store.rooms,
          getKlassen: store.classes,
        };
        return res.json(jsonRpcResponse(id, map[method]));
      }

      case 'getTimetable': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        const optsParsed = TimetableOptionsSchema.safeParse(optionsOf(params));
        const options = optsParsed.success ? optsParsed.data : optionsOf(params);
        const element = (options.element && Array.isArray(options.element))
          ? options.element[0]
          : options.element ?? null;
        const { start, end } = dateRangeOf(options);
        return res.json(jsonRpcResponse(id, { timetable: buildLessonInstances(element, start, end) }));
      }

      case 'getTimetableWithAbsences': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        const options = optionsOf(params);
        const { start, end } = dateRangeOf(options);
        const user = sessionUser();
        const store = getStore();
        const absences = store.absences.filter(
          (a) => a.classId === user.klasseId && a.date >= start && a.date <= end,
        );
        return res.json(jsonRpcResponse(id, {
          periodsWithAbsences: absences.map((a) => ({
            id: a.id,
            date: a.date,
            startTime: a.startTime,
            endTime: a.endTime,
            excused: !!a.excused,
            status: a.excused ? 'excused' : 'unexcused',
            reason: a.reason || '',
            subject: subjectName(a.subjectId),
            text: a.text || '',
            checked: false,
          })),
        }));
      }

      case 'getHomeWork2017': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        const raw = Array.isArray(params) ? params[0] : normalizeParams(params);
        const hwParsed = HomeworkParamsSchema.safeParse(raw);
        const hp = hwParsed.success ? hwParsed.data : raw as HomeworkParams;
        const personId = Number(hp.id);
        const hwType = String(hp.type || '').toUpperCase();
        const { start, end } = dateRangeOf(hp);
        const store = getStore();

        const user = sessionUser();
        const classIds = new Set<number>();
        const teacherIds = new Set<number>();
        if (hwType === 'TEACHER' && Number.isFinite(personId)) {
          teacherIds.add(personId);
        } else {
          const student = store.students.find((s) => s.id === personId) || null;
          classIds.add(student ? student.classId : user.klasseId);
        }

        const homeworks = store.homework.filter(
          (h) =>
            (classIds.has(h.classId) || teacherIds.has(h.teacherId)) &&
            h.dueDate >= start &&
            h.dueDate <= end,
        );

        const lessonsMap: Record<string, TimetableLesson> = {};
        for (const h of homeworks) {
          const lesson = store.lessons.find((l) => l.id === Number(h.lessonId)) || {
            id: h.lessonId,
            classId: h.classId,
            weekday: weekdayOf(h.dueDate),
            period: 1,
            startTime: 800,
            endTime: 845,
            subjectId: h.subjectId,
            teacherId: h.teacherId,
            roomId: store.rooms[0]?.id || 1,
          };
          const instance = makeLessonInstance(lesson, h.dueDate);
          lessonsMap[instance.id] = instance;
        }

        return res.json(jsonRpcResponse(id, {
          homeworks: homeworks.map((h) => {
            const lessonId = `${h.lessonId}-${h.dueDate}`;
            return {
              id: h.id,
              lessonId,
              date: h.dueDate,
              text: h.text,
              dueDate: h.dueDate,
              isDone: !!h.isDone,
              subject: subjectRef(h.subjectId),
              teacher: teacherRef(h.teacherId),
            };
          }),
          lessonNotes: [],
          lessonInfos: [],
          lessons: Object.values(lessonsMap),
        }));
      }

      // School-info fallbacks (newsfeed) used by the app when the REST news widget returns nothing.
      case 'getMessagesOfDay2017':
      case 'getMessagesOfDay':
      case 'getMessages': {
        const session = validateSession(req);
        if (!session) return res.json(jsonRpcError(id, -32600, 'Not authenticated'));
        return res.json(jsonRpcResponse(id, newsItems().map(newsItemPayload)));
      }

      default:
        return res.json(jsonRpcError(id, -32601, `Method ${method} not found`));
    }
  } catch (err) {
    logger.error({ reqId: req.id, err, method }, 'JSON-RPC handler error');
    return res.json(jsonRpcError(id, -32603, 'Internal error', (err as Error).message));
  }
});

// ============================================================================
// JSON-RPC (internal): /WebUntis/jsonrpc_intern.do (login-key auth)
// ============================================================================
app.post('/WebUntis/jsonrpc_intern.do', (req: Request, res: Response) => {
  const parsed = JsonRpcRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.json(jsonRpcError(null, -32700, 'Parse error', parsed.error.flatten()));
  }

  const { method, params, id } = parsed.data;
  const school = req.query['school'];

  if (school !== SCHOOL_NAME) {
    return res.json(jsonRpcError(id, -32600, 'Invalid school'));
  }

  if (method !== 'getUserData2017') {
    return res.json(jsonRpcError(id, -32601, `Method ${method} not found`));
  }

  const raw = Array.isArray(params) ? params[0] : normalizeParams(params);
  const auth = (raw?.auth as { user?: string; otp?: string }) || {};
  const user = auth.user;
  const otp = auth.otp;

  if (user !== VALID_USER || typeof otp !== 'string' || otp.length === 0) {
    return res.json(jsonRpcError(id, -32600, 'Invalid login key'));
  }

  const sessionId = generateSessionId();
  const data = userData({} as SessionData);
  sessions.set(sessionId, { username: user, school: SCHOOL_NAME, client: undefined, authMethod: 'loginKey', ...data });
  setSessionCookies(res, sessionId);
  return res.json(jsonRpcResponse(id, data));
});

// ============================================================================
// REST: app config / login-key identity
// ============================================================================
app.get('/WebUntis/api/app/config', (req: Request, res: Response) => {
  const session = validateSession(req);
  if (!session) return res.status(401).json({ error: 'Unauthorized' });
  const user = sessionUser();
  return res.json({
    data: {
      loginServiceConfig: {
        user: {
          personId: user.personId,
          persons: [
            {
              id: user.personId,
              type: user.personType,
              name: `${user.firstName} ${user.lastName}`,
              longName: `${user.firstName} ${user.lastName}`,
            },
          ],
        },
      },
    },
  });
});

// ============================================================================
// REST: MessageCenter 2021
// ============================================================================
app.get('/WebUntis/api/token/new', requireAuth, (_req: Request, res: Response) => {
  const user = sessionUser();
  return res.json({ accessToken: makePseudoJwt(user) });
});

app.get('/WebUntis/api/rest/view/v1/messages', requireAuth, (_req: Request, res: Response) => {
  const user = sessionUser();
  const store = getStore();
  const incoming = store.messages
    .filter((m) => {
      if (m.scope !== 'inbox') return false;
      if (!m.recipients || m.recipients.length === 0) return true;
      return m.recipients.some(
        (r) =>
          (r.type === 'CLASS' && r.id === user.klasseId) ||
          (r.type === 'STUDENT' && r.id === user.personId),
      );
    })
    .map((m) => ({
      id: m.id,
      subject: m.subject,
      content: m.content,
      contentPreview: m.content.slice(0, 140),
      sender: { displayName: m.sender },
      sentDateTime: m.sent,
      read: !!m.read,
      recipientOption: 'CLASS',
      recipientGroups: [],
      attachments: m.attachments || [],
    }));
  res.json({ incomingMessages: incoming });
});

app.post('/WebUntis/api/rest/view/v2/messages', requireAuth, (req: Request, res: Response) => {
  return handleMessageSend(req, res);
});

app.post('/WebUntis/api/rest/view/v1/messages', requireAuth, (req: Request, res: Response) => {
  return handleMessageSend(req, res);
});

function handleMessageSend(req: Request, res: Response): void {
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ errorMessage: 'Expected multipart/form-data body' });
    return;
  }
  const parts = parseMultipart(req.body, req.headers['content-type'] || '');
  const requestPart = parts.find((p) => /name="request"/.test(p.headers));
  if (!requestPart) {
    res.status(400).json({ errorMessage: 'Missing "request" part' });
    return;
  }
  let meta: { subject?: string; content?: string; recipientPersons?: Array<{ id: number }> };
  try {
    meta = JSON.parse(requestPart.body.toString('utf8'));
  } catch {
    res.status(400).json({ errorMessage: 'Invalid "request" JSON' });
    return;
  }
  const store = getStore();
  const attachments = parts
    .filter((p) => /name="attachments"/.test(p.headers))
    .map((p) => {
      const m = /filename="([^"]*)"/i.exec(p.headers);
      return { fileId: uuidv4(), fileRegularName: (m && m[1]) || 'Anhang' };
    });
  const ids = (Array.isArray(meta.recipientPersons) ? meta.recipientPersons : [])
    .map((p) => Number(p && p.id))
    .filter(Number.isFinite);
  const recipients = ids.map((id) => {
    let type = 'STUDENT';
    if (store.teachers.some((t) => t.id === id)) type = 'TEACHER';
    else if (store.classes.some((c) => c.id === id)) type = 'CLASS';
    return { id, type } as const;
  });
  const user = sessionUser();
  const message: any = {
    id: nextId('messages'),
    scope: 'inbox',
    subject: String(meta.subject || '').trim() || '(ohne Betreff)',
    content: String(meta.content || '').trim(),
    sender: `${user.firstName} ${user.lastName}`,
    sent: Date.now(),
    read: false,
    recipients,
    attachments,
  };
  store.messages.push(message);
  saveStore();
  logger.info({ reqId: req.id, messageId: message.id, recipients: recipients.length, attachments: attachments.length }, 'Message from app stored');
  res.status(201).json({ id: message.id, message: 'Message sent' });
}

app.get('/WebUntis/api/rest/view/v1/messages/permissions', requireAuth, (_req: Request, res: Response) => {
  return res.json({
    recipientOptions: ['TEACHER', 'STUDENT', 'CLASS'],
    maxFileSize: 7_000_000,
    maxFileCount: 5,
  });
});

app.get('/WebUntis/api/rest/view/v1/messages/recipients/static/persons', requireAuth, (_req: Request, res: Response) => {
  const store = getStore();
  return res.json([
    {
      type: 'TEACHER',
      persons: store.teachers.map((t) => ({ userId: t.id, displayName: t.longName || t.name, tags: [] })),
    },
    {
      type: 'CLASS',
      persons: store.classes.map((c) => ({ userId: c.id, displayName: c.longName || c.name, tags: [] })),
    },
    {
      type: 'STUDENT',
      persons: store.students.map((s) => ({
        userId: s.id,
        displayName: `${s.firstName} ${s.lastName}`,
        tags: [classOf(s.classId)],
      })),
    },
  ]);
});

function classOf(classId: number): string {
  const c = getStore().classes.find((x) => x.id === classId);
  return c ? c.name : '';
}

app.get('/WebUntis/messageFileRequest.do', requireAuth, (req: Request, res: Response) => {
  const fileId = String(req.query['file'] || '');
  const name = attachmentName(fileId) || (fileId.endsWith('.pdf') ? fileId : 'Datei.pdf');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  return res.send(Buffer.from(`%PDF-1.4\n% Mock-Datei der untisplus-dev-server für Anhang "${name}"\n%%EOF\n`, 'utf8'));
});

function attachmentName(fileId: string): string | null {
  for (const m of getStore().messages) {
    for (const a of m.attachments || []) {
      if (a.fileId === fileId) return a.fileRegularName;
    }
  }
  return null;
}

// ============================================================================
// REST: public news widget + fallbacks
// ============================================================================
app.get('/WebUntis/api/public/news/newsWidgetData', (_req: Request, res: Response) => {
  return res.json({ data: { messagesOfDay: newsItems().map(newsItemPayload) } });
});

app.get(['/WebUntis/api/public/messages', '/WebUntis/api/public/notifications', '/WebUntis/api/public/notices'], (_req: Request, res: Response) => {
  return res.json(newsItems().map(newsItemPayload));
});

// ============================================================================
// REST: public weekly timetable data
// ============================================================================
app.get('/WebUntis/api/public/timetable/weekly/data', (req: Request, res: Response) => {
  const elementType = Number(req.query['elementType'] || 0);
  const elementId = Number(req.query['elementId'] || 0);
  const dateStr = String(req.query['date'] || '');
  const [y, m, d] = dateStr.split('-').map(Number);
  let anchor = dateToInt(new Date());
  if (y && m && d) anchor = y * 10000 + m * 100 + d;
  const weekday = weekdayOf(anchor);
  const monday = addDays(anchor, -(weekday - 1));
  const sunday = addDays(monday, 6);
  const element = elementId ? { id: elementId, type: elementType } : null;
  const lessons = buildLessonInstances(element, monday, sunday);
  return res.json({
    data: {
      result: {
        data: {
          elementType,
          elementId,
          date: dateStr,
          startDate: monday,
          endDate: sunday,
          lessons,
        },
      },
    },
  });
});

// ============================================================================
// REST: exams
// ============================================================================
app.get(['/WebUntis/api/exams', '/WebUntis/api/classreg/exams', '/WebUntis/api/exams/student/:id'], (req: Request, res: Response) => {
  const startDate = Number(req.query['startDate'] || 0);
  const endDate = Number(req.query['endDate'] || 0);

  let exams = getStore().exams || [];

  if (req.params['id'] !== undefined) {
    const studentId = Number(req.params['id']);
    const student = getStore().students.find((s) => s.id === studentId);
    if (!student) return res.json([]);
    exams = exams.filter(
      (e) => (e.classIds || []).includes(student.classId),
    );
  }

  const list = exams
    .filter((e) => (!startDate || Number(e.date) >= startDate) && (!endDate || Number(e.date) <= endDate))
    .map(examPayload)
    .sort((a, b) => Number(a.date) - Number(b.date) || Number(a.startTime) - Number(b.startTime));

  return res.json(list);
});

function examPayload(e: any) {
  const teachers = Array.isArray(e.teachers) && e.teachers.length ? e.teachers : e.teacher ? [e.teacher] : [];
  const rooms = Array.isArray(e.rooms) && e.rooms.length ? e.rooms : e.room ? [e.room] : [];
  return {
    id: e.id,
    date: e.date,
    examDate: e.examDate || e.date,
    startTime: Number(e.startTime) || 0,
    endTime: Number(e.endTime) || Number(e.startTime) || 0,
    subject: e.subject,
    name: e.subject,
    examType: e.examType || '',
    type: e.examType || '',
    classIds: e.classIds || [],
    teachers,
    teacher: teachers.join(', '),
    rooms,
    room: rooms.join(', '),
    description: e.description || '',
  };
}

// ============================================================================
// Admin panel
// ============================================================================
app.use('/api/admin', createAdminRouter());
app.get('/admin', (_req: Request, res: Response) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.use('/admin', express.static(PUBLIC_DIR, { index: 'admin.html' }));
app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets')));

// ============================================================================
// Error handling + startup
// ============================================================================
app.use((err: Error, req: Request, _res: Response, next: NextFunction) => {
  if (err && (err as any).type === 'entity.parse.failed') {
    logger.error({ reqId: req.id, err: err.message }, 'Malformed JSON');
  }
  return next(err);
});

https.createServer(httpsOptions, app).listen(PORT, '0.0.0.0', () => {
  logger.info({ port: PORT, school: SCHOOL_NAME }, 'Untis+ Dev Server started');
  console.log(`Untis+ Dev Server running on https://0.0.0.0:${PORT}`);
  console.log(`School: ${SCHOOL_NAME}`);
  console.log(`Test credentials: ${VALID_USER} / ${VALID_PASS}`);
  console.log(`Data store: ${path.join(__dirname, '..', 'data', 'db.json')}`);
  console.log('\nAdmin panel:');
  console.log(`  https://localhost:${PORT}/admin`);
  console.log('  API: /api/admin/bootstrap | /api/admin/{classes|teachers|...} (POST/PUT/DELETE) | /api/admin/reset | /api/admin/export');
  if (process.env['ADMIN_PASSWORD']) console.log('  Admin login: ADMIN_PASSWORD is set (login page active)');
  console.log('\nWebUntis simulation:');
  console.log(`  JSON-RPC: POST /WebUntis/jsonrpc.do?school=${SCHOOL_NAME}`);
  console.log(`  JSON-RPC: POST /WebUntis/jsonrpc_intern.do?school=${SCHOOL_NAME}`);
  console.log('  REST: /api/token/new, /api/rest/view/v1/messages, /api/public/news/newsWidgetData, /api/public/timetable/weekly/data, /api/exams');
  console.log('\nHealth:');
  console.log(`  GET /healthz  (liveness)`);
  console.log(`  GET /readyz   (readiness)`);
  console.log('\nUse https://YOUR_LOCAL_IP:3000 in Untis+ app (accept self-signed cert)');
});

// Extend Express Request type
declare module 'express-serve-static-core' {
  interface Request {
    id: string;
    session?: SessionData;
  }
}