/**
 * Zod schemas — single source of truth for:
 *  - Runtime validation (imports, admin CRUD, JSON-RPC params)
 *  - TypeScript types (inferred via z.infer)
 *  - OpenAPI generation
 */
import { z } from 'zod';

// ============================================================================
// Primitive helpers (refinements instead of brands for compatibility)
// ============================================================================
const YmdInt = z.number().int().min(10000101).max(99991231);
const HmInt = z.number().int().min(0).max(2359);
const PositiveId = z.number().int().positive();
const NonEmptyString = z.string().min(1).max(200);
const ColorHex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

// ============================================================================
// Core domain models (match db.json structure exactly)
// ============================================================================
export const SchoolSchema = z.object({
  name: NonEmptyString,
  longName: NonEmptyString,
});

export const SchoolYearSchema = z.object({
  id: PositiveId,
  name: NonEmptyString,           // "2026/27"
  startDate: YmdInt,
  endDate: YmdInt,
});

export const ClassSchema = z.object({
  id: PositiveId,
  name: NonEmptyString,           // "5A"
  longName: NonEmptyString,       // "Klasse 5A"
  teacherId: PositiveId,
  roomId: PositiveId,
});

export const TeacherSchema = z.object({
  id: PositiveId,
  name: NonEmptyString,           // "Weber, Anna"
  longName: NonEmptyString,       // "Frau Weber"
  email: z.string().email(),
  initials: z.string().min(1).max(4),
});

export const SubjectSchema = z.object({
  id: PositiveId,
  name: NonEmptyString,           // "M"
  longName: NonEmptyString,       // "Mathematik"
  color: ColorHex,
});

export const RoomSchema = z.object({
  id: PositiveId,
  name: NonEmptyString,           // "R101"
  longName: NonEmptyString,       // "Raum 101"
});

export const StudentSchema = z.object({
  id: PositiveId,
  classId: PositiveId,
  firstName: NonEmptyString,
  lastName: NonEmptyString,
});

export const LessonSchema = z.object({
  id: PositiveId,
  classId: PositiveId,
  weekday: z.number().int().min(1).max(5),        // 1=Mon .. 5=Fri
  period: z.number().int().min(1).max(7),
  startTime: HmInt,
  endTime: HmInt,
  subjectId: PositiveId,
  teacherId: PositiveId,
  roomId: PositiveId,
});

export const HomeworkSchema = z.object({
  id: PositiveId,
  classId: PositiveId,
  subjectId: PositiveId,
  teacherId: PositiveId,
  lessonId: PositiveId,
  text: NonEmptyString,
  dueDate: YmdInt,
  isDone: z.boolean(),
});

export const AbsenceSchema = z.object({
  id: PositiveId,
  classId: PositiveId,
  studentId: PositiveId,
  subjectId: PositiveId,
  date: YmdInt,
  startTime: HmInt,
  endTime: HmInt,
  reason: z.string().max(200).optional().default(''),
  excused: z.boolean(),
  text: z.string().max(500).optional().default(''),
});

export const MessageRecipientSchema = z.object({
  id: PositiveId,
  type: z.enum(['CLASS', 'STUDENT', 'TEACHER']),
});

export const MessageAttachmentSchema = z.object({
  fileId: z.string().uuid(),
  fileRegularName: NonEmptyString,
});

export const MessageSchema = z.object({
  id: PositiveId,
  scope: z.enum(['news', 'inbox']),
  subject: NonEmptyString,
  content: NonEmptyString,
  sender: NonEmptyString,
  sent: z.number().int().positive(),              // epoch ms
  read: z.boolean(),
  recipients: z.array(MessageRecipientSchema).default([]),
  attachments: z.array(MessageAttachmentSchema).default([]),
});

export const ExamSchema = z.object({
  id: PositiveId,
  classIds: z.array(PositiveId).min(1),
  subjectId: PositiveId,
  subject: NonEmptyString,
  examType: NonEmptyString,
  date: YmdInt,
  startTime: HmInt,
  endTime: HmInt,
  teachers: z.array(NonEmptyString).default([]),
  teacherIds: z.array(PositiveId).default([]),
  rooms: z.array(NonEmptyString).default([]),
  roomIds: z.array(PositiveId).default([]),
  description: z.string().max(1000).optional().default(''),
});

export const HolidaySchema = z.object({
  id: PositiveId,
  name: NonEmptyString,
  longName: NonEmptyString,
  startTime: YmdInt,
  endTime: YmdInt,
});

// ============================================================================
// Full store schema (root of db.json)
// ============================================================================
export const StoreSchema = z.object({
  schema: z.literal(1),
  school: SchoolSchema,
  schoolYear: SchoolYearSchema,
  classes: z.array(ClassSchema),
  teachers: z.array(TeacherSchema),
  subjects: z.array(SubjectSchema),
  rooms: z.array(RoomSchema),
  students: z.array(StudentSchema),
  lessons: z.array(LessonSchema),
  homework: z.array(HomeworkSchema),
  absences: z.array(AbsenceSchema),
  messages: z.array(MessageSchema),
  exams: z.array(ExamSchema),
  holidays: z.array(HolidaySchema),
});

// ============================================================================
// JSON-RPC parameter schemas (what the Untis+ app sends)
// ============================================================================
export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number().int(), z.null()]),
  method: z.string(),
  params: z.unknown().optional(),
});

export const AuthenticateParamsSchema = z.object({
  user: NonEmptyString,
  password: z.string().min(1),
  client: z.string().optional(),
  otp: z.string().optional(),
});

// getTimetable / getTimetableWithAbsences options
export const TimetableOptionsSchema = z.object({
  element: z
    .union([
      z.object({ type: z.number().int().min(1).max(5), id: PositiveId }),
      z.array(z.object({ type: z.number().int().min(1).max(5), id: PositiveId })),
    ])
    .optional(),
  startDate: YmdInt.optional(),
  endDate: YmdInt.optional(),
});

// getHomeWork2017 params
export const HomeworkParamsSchema = z.object({
  id: PositiveId,
  type: z.enum(['STUDENT', 'TEACHER']).optional().default('STUDENT'),
  startDate: YmdInt.optional(),
  endDate: YmdInt.optional(),
});

// getHolidays params
export const HolidaysParamsSchema = z.object({
  startDate: YmdInt.optional(),
  endDate: YmdInt.optional(),
});

// ============================================================================
// Admin API input schemas (validated on every mutation)
// ============================================================================
export const AdminCreateClassSchema = ClassSchema.omit({ id: true });
export const AdminUpdateClassSchema = AdminCreateClassSchema.partial();

export const AdminCreateTeacherSchema = TeacherSchema.omit({ id: true });
export const AdminUpdateTeacherSchema = AdminCreateTeacherSchema.partial();

export const AdminCreateSubjectSchema = SubjectSchema.omit({ id: true });
export const AdminUpdateSubjectSchema = AdminCreateSubjectSchema.partial();

export const AdminCreateRoomSchema = RoomSchema.omit({ id: true });
export const AdminUpdateRoomSchema = AdminCreateRoomSchema.partial();

export const AdminCreateStudentSchema = StudentSchema.omit({ id: true });
export const AdminUpdateStudentSchema = AdminCreateStudentSchema.partial();

export const AdminCreateLessonSchema = LessonSchema.omit({ id: true });
export const AdminUpdateLessonSchema = AdminCreateLessonSchema.partial();

export const AdminCreateHomeworkSchema = HomeworkSchema.omit({ id: true });
export const AdminUpdateHomeworkSchema = AdminCreateHomeworkSchema.partial();

export const AdminCreateAbsenceSchema = AbsenceSchema.omit({ id: true });
export const AdminUpdateAbsenceSchema = AdminCreateAbsenceSchema.partial();

export const AdminCreateMessageSchema = z.object({
  scope: z.enum(['news', 'inbox']),
  subject: NonEmptyString,
  content: NonEmptyString,
  sender: NonEmptyString,
  recipients: z.array(MessageRecipientSchema).default([]),
  attachments: z.array(MessageAttachmentSchema).default([]),
});
export const AdminUpdateMessageSchema = AdminCreateMessageSchema.partial().extend({
  read: z.boolean().optional(),
});

export const AdminCreateExamSchema = ExamSchema.omit({ id: true });
export const AdminUpdateExamSchema = AdminCreateExamSchema.partial();

// ============================================================================
// Session type (used by index.ts)
// ============================================================================
export interface SessionData {
  username: string;
  school: string;
  client: string | undefined;
  authMethod: 'password' | 'loginKey' | undefined;
  personType: 5;
  personId: number;
  klasseId: number;
  className: string;
  firstName: string;
  lastName: string;
}

// ============================================================================
// Type exports (inferred from schemas)
// ============================================================================
export type School = z.infer<typeof SchoolSchema>;
export type SchoolYear = z.infer<typeof SchoolYearSchema>;
export type Class = z.infer<typeof ClassSchema>;
export type Teacher = z.infer<typeof TeacherSchema>;
export type Subject = z.infer<typeof SubjectSchema>;
export type Room = z.infer<typeof RoomSchema>;
export type Student = z.infer<typeof StudentSchema>;
export type Lesson = z.infer<typeof LessonSchema>;
export type Homework = z.infer<typeof HomeworkSchema>;
export type Absence = z.infer<typeof AbsenceSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type Exam = z.infer<typeof ExamSchema>;
export type Holiday = z.infer<typeof HolidaySchema>;
export type Store = z.infer<typeof StoreSchema>;
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;
export type AuthenticateParams = z.infer<typeof AuthenticateParamsSchema>;
export type TimetableOptions = z.infer<typeof TimetableOptionsSchema>;
export type HomeworkParams = z.infer<typeof HomeworkParamsSchema>;
export type HolidaysParams = z.infer<typeof HolidaysParamsSchema>;