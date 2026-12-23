/**
 * Persistent data store for the Untis+ Dev Server.
 * Validated against Zod schemas on every load/save.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StoreSchema, type Store, type Class, type Teacher, type Subject, type Room, type Student, type Lesson, type Homework, type Absence, type Message, type Exam, type Holiday } from './schemas.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

// ============================================================================
// Seed data (identical to original, but typed)
// ============================================================================
const PERIODS: [number, number][] = [
  [745, 830],
  [835, 920],
  [935, 1020],
  [1025, 1110],
  [1120, 1205],
  [1235, 1320],
  [1325, 1410],
];

const SUBJECTS: Omit<Subject, 'id'>[] = [
  { name: 'M', longName: 'Mathematik', color: '#3B82F6' },
  { name: 'D', longName: 'Deutsch', color: '#EF4444' },
  { name: 'E', longName: 'Englisch', color: '#10B981' },
  { name: 'B', longName: 'Biologie', color: '#8B5CF6' },
  { name: 'G', longName: 'Geschichte', color: '#F59E0B' },
  { name: 'S', longName: 'Sport', color: '#06B6D4' },
  { name: 'KU', longName: 'Kunst', color: '#EC4899' },
  { name: 'MU', longName: 'Musik', color: '#84CC16' },
  { name: 'PH', longName: 'Physik', color: '#6366F1' },
];

const TEACHERS: Omit<Teacher, 'id'>[] = [
  { name: 'Weber, Anna', longName: 'Frau Weber', email: 'a.weber@demo.schule', initials: 'AW' },
  { name: 'Schmidt, Jonas', longName: 'Herr Schmidt', email: 'j.schmidt@demo.schule', initials: 'JS' },
  { name: 'Müller, Lena', longName: 'Frau Müller', email: 'l.mueller@demo.schule', initials: 'LM' },
  { name: 'Fischer, Tim', longName: 'Herr Fischer', email: 't.fischer@demo.schule', initials: 'TF' },
  { name: 'Becker, Sarah', longName: 'Frau Becker', email: 's.becker@demo.schule', initials: 'SB' },
  { name: 'Hoffmann, Paul', longName: 'Herr Hoffmann', email: 'p.hoffmann@demo.schule', initials: 'PH' },
  { name: 'Koch, Marie', longName: 'Frau Koch', email: 'm.koch@demo.schule', initials: 'MK' },
  { name: 'Richter, David', longName: 'Herr Richter', email: 'd.richter@demo.schule', initials: 'DR' },
];

const ROOMS: Omit<Room, 'id'>[] = [
  { name: 'R101', longName: 'Raum 101' },
  { name: 'R102', longName: 'Raum 110' },
  { name: 'R110', longName: 'Raum 110' },
  { name: 'R201', longName: 'Raum 201' },
  { name: 'R202', longName: 'Raum 202' },
  { name: 'SP1', longName: 'Sporthalle 1' },
  { name: 'MU1', longName: 'Musikraum' },
  { name: 'KU1', longName: 'Kunstraum' },
  { name: 'PC1', longName: 'PC-Raum 1' },
];

const CLASSES: Omit<Class, 'id'>[] = [
  { name: '5A', longName: 'Klasse 5A', teacherId: 1, roomId: 1 },
  { name: '5B', longName: 'Klasse 5B', teacherId: 3, roomId: 2 },
  { name: '6A', longName: 'Klasse 6A', teacherId: 5, roomId: 4 },
  { name: '7A', longName: 'Klasse 7A', teacherId: 7, roomId: 5 },
];

const STUDENTS: Omit<Student, 'id'>[] = [
  { classId: 45, firstName: 'Test', lastName: 'User' },
  { classId: 45, firstName: 'Emma', lastName: 'Braun' },
  { classId: 45, firstName: 'Noah', lastName: 'Stein' },
  { classId: 46, firstName: 'Mia', lastName: 'Wolf' },
  { classId: 46, firstName: 'Leon', lastName: 'Hahn' },
  { classId: 47, firstName: 'Lena', lastName: 'Voß' },
  { classId: 47, firstName: 'Finn', lastName: 'Brandt' },
  { classId: 48, firstName: 'Lina', lastName: 'Kruger' },
  { classId: 48, firstName: 'Tom', lastName: 'Berger' },
];

// [classId, weekday, period, subjectId, teacherId, roomId]
const LESSON_PLAN: [number, number, number, number, number, number][] = [
  // 5A
  [45, 1, 1, 1, 2, 1], [45, 1, 2, 2, 1, 1], [45, 1, 3, 3, 3, 2], [45, 1, 4, 4, 4, 3],
  [45, 2, 1, 2, 1, 2], [45, 2, 2, 3, 3, 3], [45, 2, 3, 1, 2, 1], [45, 2, 4, 6, 6, 6],
  [45, 3, 1, 3, 3, 3], [45, 3, 2, 4, 4, 3], [45, 3, 3, 2, 1, 1], [45, 3, 5, 7, 7, 8],
  [45, 4, 1, 1, 2, 1], [45, 4, 2, 6, 6, 6], [45, 4, 3, 5, 5, 4], [45, 4, 4, 8, 8, 7],
  [45, 5, 1, 5, 5, 4], [45, 5, 2, 1, 2, 1], [45, 5, 3, 3, 3, 3], [45, 5, 4, 8, 8, 7],
  // 5B
  [46, 1, 1, 3, 3, 3], [46, 1, 2, 2, 1, 2], [46, 1, 3, 1, 6, 1],
  [46, 2, 1, 4, 4, 3], [46, 2, 2, 3, 3, 3], [46, 2, 3, 5, 5, 5],
  [46, 3, 1, 1, 6, 1], [46, 3, 2, 6, 2, 6], [46, 3, 3, 8, 8, 7],
  [46, 4, 1, 5, 5, 5], [46, 4, 2, 2, 1, 2], [46, 5, 1, 3, 3, 3], [46, 5, 2, 1, 6, 1],
  // 6A
  [47, 1, 1, 5, 5, 5], [47, 1, 2, 9, 6, 9], [47, 1, 3, 3, 3, 3],
  [47, 2, 1, 1, 2, 1], [47, 2, 2, 3, 3, 3], [47, 2, 4, 6, 4, 6],
  [47, 3, 1, 2, 1, 2], [47, 3, 2, 9, 6, 9], [47, 3, 3, 5, 5, 5],
  [47, 4, 1, 3, 3, 3], [47, 4, 2, 7, 7, 8], [47, 5, 1, 1, 2, 1], [47, 5, 2, 4, 4, 3],
  // 7A
  [48, 1, 1, 3, 3, 3], [48, 1, 2, 9, 2, 9], [48, 1, 3, 1, 6, 1],
  [48, 2, 1, 2, 1, 2], [48, 2, 2, 5, 5, 5], [48, 2, 3, 7, 7, 8],
  [48, 3, 1, 4, 4, 3], [48, 3, 2, 1, 6, 1], [48, 3, 3, 8, 8, 7],
  [48, 4, 1, 5, 5, 5], [48, 4, 2, 9, 2, 9], [48, 5, 1, 1, 6, 1], [48, 5, 2, 2, 1, 2],
];

const HOLIDAYS: Omit<Holiday, 'id'>[] = [
  { name: 'Herbstferien', longName: 'Herbstferien 2026', startTime: 20261026, endTime: 20261030 },
  { name: 'Weihnachtsferien', longName: 'Weihnachtsferien 2026/27', startTime: 20261223, endTime: 20270104 },
  { name: 'Osterferien', longName: 'Osterferien 2027', startTime: 20270329, endTime: 20270409 },
  { name: 'Pfingstferien', longName: 'Pfingstferien 2027', startTime: 20270517, endTime: 20270521 },
];

// ============================================================================
// Helpers
// ============================================================================
function dateInt(year: number, month: number, day: number): number {
  return year * 10000 + month * 100 + day;
}

function offsetDateInt(offsetDays: number): number {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return dateInt(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function buildSeedExams(): Omit<Exam, 'id'>[] {
  const day = (offset: number) => offsetDateInt(offset);
  return [
    {
      classIds: [45], subjectId: 1, subject: 'Mathematik', examType: 'Schularbeit',
      date: day(18), startTime: 850, endTime: 940,
      teachers: ['Frau Weber'], teacherIds: [2], rooms: ['R101'], roomIds: [1],
      description: 'Kapitel 1–3: Natürliche Zahlen, Grundrechenarten',
    },
    {
      classIds: [45], subjectId: 3, subject: 'Englisch', examType: 'Vokabeltest',
      date: day(26), startTime: 935, endTime: 1020,
      teachers: ['Frau Müller'], teacherIds: [3], rooms: ['R102'], roomIds: [2],
      description: 'Unit 2: Wortschatz und Smalltalk',
    },
    {
      classIds: [45], subjectId: 2, subject: 'Deutsch', examType: 'Diktat',
      date: day(34), startTime: 745, endTime: 830,
      teachers: ['Frau Weber'], teacherIds: [1], rooms: ['R101'], roomIds: [1],
      description: 'Diktat „Der herbstliche Wald“',
    },
    {
      classIds: [45], subjectId: 4, subject: 'Biologie', examType: 'Stegreif',
      date: day(-10), startTime: 1025, endTime: 1110,
      teachers: ['Herr Fischer'], teacherIds: [4], rooms: ['R201'], roomIds: [4],
      description: 'Aufbau von Blütenpflanzen',
    },
    {
      classIds: [47], subjectId: 9, subject: 'Physik', examType: 'Schularbeit',
      date: day(52), startTime: 850, endTime: 940,
      teachers: ['Herr Hoffmann'], teacherIds: [6], rooms: ['PC1'], roomIds: [9],
      description: 'Elektrizitätslehre: Schaltungen',
    },
    {
      classIds: [48], subjectId: 5, subject: 'Geschichte', examType: 'Referat',
      date: day(74), startTime: 935, endTime: 1020,
      teachers: ['Frau Becker'], teacherIds: [5], rooms: ['R202'], roomIds: [5],
      description: 'Präsentation: Das Mittelalter',
    },
    {
      classIds: [46], subjectId: 3, subject: 'Englisch', examType: 'Schularbeit',
      date: day(40), startTime: 1120, endTime: 1205,
      teachers: ['Frau Müller'], teacherIds: [3], rooms: ['R110'], roomIds: [3],
      description: 'Unit 1–2: Grammar and Writing',
    },
  ];
}

function buildSeed(): Store {
  const lessons: Lesson[] = LESSON_PLAN.map(([classId, weekday, period, subjectId, teacherId, roomId], index) => {
    const periodTimes = PERIODS[period - 1] ?? [800, 845];
    return {
      id: index + 1,
      classId,
      weekday,
      period,
      startTime: periodTimes[0],
      endTime: periodTimes[1],
      subjectId,
      teacherId,
      roomId,
    };
  }) as Lesson[];

  const thisWeekDays = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return dateInt(d.getFullYear(), d.getMonth() + 1, d.getDate());
  };

  const homework: Homework[] = [
    { id: 1, classId: 45, subjectId: 1, teacherId: 2, lessonId: 1, text: 'Bearbeite Aufgaben 1–10 auf Seite 45.', dueDate: thisWeekDays(3), isDone: false },
    { id: 2, classId: 45, subjectId: 3, teacherId: 3, lessonId: 5, text: 'Lies Kapitel 3 und schreibe eine Zusammenfassung.', dueDate: thisWeekDays(5), isDone: false },
    { id: 3, classId: 45, subjectId: 4, teacherId: 4, lessonId: 8, text: 'Erstelle ein Plakat über den Frosch.', dueDate: thisWeekDays(8), isDone: false },
    { id: 4, classId: 45, subjectId: 2, teacherId: 1, lessonId: 3, text: 'Übungsblatt 4 bearbeiten.', dueDate: thisWeekDays(1), isDone: true },
    { id: 5, classId: 46, subjectId: 3, teacherId: 3, lessonId: 30, text: 'Vokabeln Unit 2 lernen.', dueDate: thisWeekDays(4), isDone: false },
    { id: 6, classId: 47, subjectId: 1, teacherId: 2, lessonId: 44, text: 'Bruchrechnung: Aufgaben 1–8.', dueDate: thisWeekDays(6), isDone: false },
  ] as Homework[];

  const absences: Absence[] = [
    { id: 1, classId: 45, studentId: 123, subjectId: 1, date: thisWeekDays(-2), startTime: 835, endTime: 920, reason: 'Krankheit', excused: true, text: 'Attest liegt vor' },
    { id: 2, classId: 45, studentId: 123, subjectId: 3, date: thisWeekDays(-1), startTime: 745, endTime: 830, reason: 'Arzttermin', excused: true, text: '' },
    { id: 3, classId: 46, studentId: 126, subjectId: 2, date: thisWeekDays(1), startTime: 835, endTime: 920, reason: 'Bus verpasst', excused: false, text: '' },
  ] as Absence[];

  const now = Date.now();
  const messages: Message[] = [
    { id: 1, scope: 'news', subject: 'Willkommen im neuen Schuljahr 2026/27', content: 'Liebe Schülerinnen und Schüler, das neue Schuljahr beginnt am Montag um 07:45 Uhr. Wir freuen uns auf euch!', sender: 'Schulleitung', sent: now - 3 * 86400000, read: false, recipients: [], attachments: [] },
    { id: 2, scope: 'news', subject: 'Mathematik-Olympiade 2026', content: 'Anmeldungen für die Mathematik-Olympiade sind bis zum 31. Oktober möglich. Weitere Infos bei Frau Weber.', sender: 'Fachschaft Mathematik', sent: now - 1 * 86400000, read: false, recipients: [], attachments: [] },
    { id: 3, scope: 'inbox', subject: 'Herzlich willkommen, Test User!', content: 'Dein Zugang wurde erfolgreich eingerichtet. Der Stundenplan und die Hausaufgaben sind verfügbar.', sender: 'Schulverwaltung', sent: now - 2 * 86400000, read: false, recipients: [{ id: 45, type: 'CLASS' }], attachments: [] },
    { id: 4, scope: 'inbox', subject: 'Englisch-Zusatztraining am Dienstag', content: 'Für alle Interessierten: Zusatztraining Englisch dienstags, 7. Stunde, Raum 101.', sender: 'Frau Müller', sent: now - 5 * 3600000, read: false, recipients: [{ id: 45, type: 'CLASS' }], attachments: [] },
  ] as Message[];

  const exams: Exam[] = buildSeedExams().map((e, i) => ({ ...e, id: i + 1 })) as Exam[];

  return {
    schema: 1,
    school: { name: 'demo', longName: 'Demo-Gymnasium Musterstadt' },
    schoolYear: { id: 1, name: '2026/27', startDate: 20260831, endDate: 20270630 },
    classes: CLASSES.map((c, i) => ({ ...c, id: i + 45 })) as Class[],
    teachers: TEACHERS.map((t, i) => ({ ...t, id: i + 1 })) as Teacher[],
    subjects: SUBJECTS.map((s, i) => ({ ...s, id: i + 1 })) as Subject[],
    rooms: ROOMS.map((r, i) => ({ ...r, id: i + 1 })) as Room[],
    students: STUDENTS.map((s, i) => ({ ...s, id: i + 123 })) as Student[],
    lessons,
    homework,
    absences,
    messages,
    exams,
    holidays: HOLIDAYS.map((h, i) => ({ ...h, id: i + 1 })) as Holiday[],
  };
}

// ============================================================================
// Store singleton with validation
// ============================================================================
let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;

  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      store = StoreSchema.parse(raw);
    } catch (err) {
      console.error(`\n!!! Could not parse ${DB_PATH} (${(err as Error).message}) – reseeding fresh data.`);
      store = null;
    }
  }

  if (!store) {
    store = buildSeed();
    saveStore();
  }

  // Backfill exams if missing (schema upgrade)
  if (!Array.isArray(store.exams)) {
    store.exams = buildSeedExams().map((e, i) => ({ ...e, id: i + 1 })) as Exam[];
    saveStore();
  }

  return store;
}

export function saveStore(): void {
  if (!store) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Validate before write (defense in depth)
  StoreSchema.parse(store);
  fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2));
}

export function resetStore(): Store {
  store = buildSeed();
  saveStore();
  return store;
}

export function replaceStore(data: unknown): Store {
  store = StoreSchema.parse(data);
  saveStore();
  return store;
}

export function nextId(collection: keyof Omit<Store, 'schema' | 'school' | 'schoolYear'>): number {
  const s = getStore();
  const list = s[collection] as Array<{ id: number }>;
  return list.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

export const storePath = DB_PATH;

// ============================================================================
// Collection type map for admin router
// ============================================================================
export const COLLECTIONS = [
  'classes',
  'teachers',
  'subjects',
  'rooms',
  'students',
  'lessons',
  'homework',
  'absences',
  'messages',
  'exams',
] as const;

export type CollectionName = (typeof COLLECTIONS)[number];