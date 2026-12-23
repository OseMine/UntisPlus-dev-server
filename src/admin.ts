/**
 * Admin panel API — mounted under /api/admin.
 * Every mutation validates input via Zod and writes through to the shared store.
 */
import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import {
  getStore,
  saveStore,
  resetStore,
  replaceStore,
  nextId,
  storePath,
  COLLECTIONS,
  type CollectionName,
} from './store.js';
import {
  AdminCreateClassSchema,
  AdminUpdateClassSchema,
  AdminCreateTeacherSchema,
  AdminUpdateTeacherSchema,
  AdminCreateSubjectSchema,
  AdminUpdateSubjectSchema,
  AdminCreateRoomSchema,
  AdminUpdateRoomSchema,
  AdminCreateStudentSchema,
  AdminUpdateStudentSchema,
  AdminCreateLessonSchema,
  AdminUpdateLessonSchema,
  AdminCreateHomeworkSchema,
  AdminUpdateHomeworkSchema,
  AdminCreateAbsenceSchema,
  AdminUpdateAbsenceSchema,
  AdminCreateMessageSchema,
  AdminUpdateMessageSchema,
  AdminCreateExamSchema,
  AdminUpdateExamSchema,
} from './schemas.js';

const ADMIN_PASSWORD = process.env['ADMIN_PASSWORD'] || '';
const TOKEN = crypto.randomBytes(16).toString('hex');
const COOKIE = 'admin_token';

const CreateSchemaMap: Record<CollectionName, z.ZodSchema> = {
  classes: AdminCreateClassSchema,
  teachers: AdminCreateTeacherSchema,
  subjects: AdminCreateSubjectSchema,
  rooms: AdminCreateRoomSchema,
  students: AdminCreateStudentSchema,
  lessons: AdminCreateLessonSchema,
  homework: AdminCreateHomeworkSchema,
  absences: AdminCreateAbsenceSchema,
  messages: AdminCreateMessageSchema,
  exams: AdminCreateExamSchema,
};

const UpdateSchemaMap: Record<CollectionName, z.ZodSchema> = {
  classes: AdminUpdateClassSchema,
  teachers: AdminUpdateTeacherSchema,
  subjects: AdminUpdateSubjectSchema,
  rooms: AdminUpdateRoomSchema,
  students: AdminUpdateStudentSchema,
  lessons: AdminUpdateLessonSchema,
  homework: AdminUpdateHomeworkSchema,
  absences: AdminUpdateAbsenceSchema,
  messages: AdminUpdateMessageSchema,
  exams: AdminUpdateExamSchema,
};

function adminAuthed(req: Request): boolean {
  return !ADMIN_PASSWORD || (req.cookies && req.cookies[COOKIE] === TOKEN);
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!adminAuthed(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

export function createAdminRouter(): Router {
  const router = Router();

  if (ADMIN_PASSWORD) {
    router.post('/login', (req, res) => {
      const parsed = z.object({ password: z.string() }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      if (parsed.data.password === ADMIN_PASSWORD) {
        res.cookie(COOKIE, TOKEN, { httpOnly: true, sameSite: 'lax', secure: true });
        res.json({ ok: true });
        return;
      }
      res.status(401).json({ error: 'Wrong password' });
    });

    router.post('/logout', (_req, res) => {
      res.clearCookie(COOKIE);
      res.json({ ok: true });
    });

    router.get('/auth', (req, res) => res.json({ authed: adminAuthed(req) }));
  }

  // All routes below require password when configured
  router.use(requireAdmin);

  router.get('/bootstrap', (_req, res) => {
    res.json(getStore());
  });

  router.get('/export', (_req, res) => {
    const store = getStore();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="db.json"');
    res.send(JSON.stringify(store, null, 2));
  });

  router.post('/reset', (_req, res) => {
    res.json(resetStore());
  });

  router.post('/import', (req, res) => {
    try {
      res.json(replaceStore(req.body));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Generic CRUD with per-collection validation
  router.post('/:collection', (req, res, next) => {
    const collection = req.params.collection as CollectionName;
    if (!COLLECTIONS.includes(collection)) return next();

    const schema = CreateSchemaMap[collection];
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', issues: parsed.error.flatten() });
      return;
    }

    const item = { ...parsed.data, id: nextId(collection) };
    getStore()[collection].push(item);
    saveStore();
    res.status(201).json(item);
  });

  router.put('/:collection/:id', (req, res, next) => {
    const collection = req.params.collection as CollectionName;
    if (!COLLECTIONS.includes(collection)) return next();

    const schema = UpdateSchemaMap[collection];
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', issues: parsed.error.flatten() });
      return;
    }

    const list = getStore()[collection];
    const id = Number(req.params.id);
    const index = list.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    // Preserve immutable id
    const existing = list[index]!;
    const updated = { ...existing, ...parsed.data, id: existing.id };
    list[index] = updated;
    saveStore();
    res.json(updated);
  });

  router.delete('/:collection/:id', (req, res, next) => {
    const collection = req.params.collection as CollectionName;
    if (!COLLECTIONS.includes(collection)) return next();

    const list = getStore()[collection];
    const id = Number(req.params.id);
    const index = list.findIndex((item) => item.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    list.splice(index, 1);
    saveStore();
    res.json({ ok: true });
  });

  router.get('/store-path', (_req, res) => res.json({ path: storePath }));

  return router;
}