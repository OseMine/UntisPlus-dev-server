/**
 * Admin panel — ES module for Vite HMR.
 * Loaded by admin.html as <script type="module" src="/admin.ts">.
 */
const $ = <T extends Element>(s: string, root: Element | Document = document): T | null => root.querySelector(s);
const $$ = <T extends Element>(s: string, root: Element | Document = document): T[] => Array.from(root.querySelectorAll(s));

interface DB {
  classes: Class[];
  teachers: Teacher[];
  subjects: Subject[];
  rooms: Room[];
  students: Student[];
  lessons: Lesson[];
  homework: Homework[];
  absences: Absence[];
  messages: Message[];
  school: { name: string; longName: string };
  schoolYear: { id: number; name: string; startDate: number; endDate: number };
}

interface Class { id: number; name: string; longName: string; teacherId: number; roomId: number; }
interface Teacher { id: number; name: string; longName: string; email: string; initials: string; }
interface Subject { id: number; name: string; longName: string; color: string; }
interface Room { id: number; name: string; longName: string; }
interface Student { id: number; classId: number; firstName: string; lastName: string; }
interface Lesson { id: number; classId: number; weekday: number; period: number; startTime: number; endTime: number; subjectId: number; teacherId: number; roomId: number; }
interface Homework { id: number; classId: number; subjectId: number; teacherId: number; lessonId: number; text: string; dueDate: number; isDone: boolean; }
interface Absence { id: number; classId: number; studentId: number; subjectId: number; date: number; startTime: number; endTime: number; reason: string; excused: boolean; text: string; }
interface Message { id: number; scope: 'news' | 'inbox'; subject: string; content: string; sender: string; sent: number; read: boolean; recipients: Array<{ id: number; type: 'CLASS' | 'STUDENT' | 'TEACHER' }>; attachments: Array<{ fileId: string; fileRegularName: string }>; }

let DB: DB = { classes: [], teachers: [], subjects: [], rooms: [], students: [], lessons: [], homework: [], absences: [], messages: [], school: { name: '', longName: '' }, schoolYear: { id: 0, name: '', startDate: 0, endDate: 0 } };

// State for inline editors
let ttClass: number | null = null;
let ttEdit: number | null = null;
let hwClass: number | null = null;
let absClass: number | null = null;

function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function toast(msg: string, isErr = false): void {
  const t = $('#toast') as HTMLElement;
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  t.style.display = 'block';
  clearTimeout((t as any)._h);
  (t as any)._h = setTimeout(() => { t.style.display = 'none'; }, 2600);
}

async function api(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) { location.reload(); throw new Error('Unauthorized'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function load(): Promise<void> {
  DB = await api('GET', '/api/admin/bootstrap');
  renderAll();
}

function show(section: string): void {
  $$('aside button').forEach((b) => {
    const active = b.dataset.sec === section;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $$('main section').forEach((s) => s.classList.toggle('active', s.id === 'sec-' + section));
  const nav = $('aside button[data-sec="' + section + '"]');
  const titleEl = $('#topbar-title');
  if (titleEl && nav && nav.dataset.label) titleEl.textContent = nav.dataset.label;
  renderSection(section);
}

function renderAll(): void {
  $$('main section').forEach((s) => { if (s.classList.contains('active')) renderSection(s.id.replace('sec-', '')); });
}

function renderSection(sec: string): void {
  const fns: Record<string, () => void> = { dashboard, classes, teachers, subjects, rooms, students, timetable, homework, absences, messages, data };
  if (fns[sec]) fns[sec]();
}

function byId<T extends { id: number }>(list: T[], id: number): T | undefined {
  return list.find((x) => x.id === id);
}

function classOf(id: number): string { return byId(DB.classes, id)?.name ?? '?'; }
function teacherName(id: number): string { const t = byId(DB.teachers, id); return t ? (t.longName || t.name) : '?'; }
function subjectName(id: number): string { const s = byId(DB.subjects, id); return s ? s.name : '?'; }
function roomName(id: number): string { const r = byId(DB.rooms, id); return r ? r.name : '?'; }
function studentNameById(id: number): string { const s = byId(DB.students, id); return s ? s.firstName + ' ' + s.lastName : '?'; }

function intToTime(v: number): string { const s = String(v || 0).padStart(4, '0'); return s.slice(0, 2) + ':' + s.slice(2); }
function timeToInt(v: string): number { if (!v) return 0; return parseInt(v.replace(':', ''), 10); }
function intToDate(v: number): string { const s = String(v || ''); if (s.length !== 8) return ''; return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8); }
function dateToInt(v: string): number { if (!v) return 0; return parseInt(v.replace(/-/g, ''), 10); }
function nowInt(): number { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function fmtDate(ms: number): string { if (!ms) return ''; return new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
const PERIOD_TIMES = [[745, 830], [835, 920], [935, 1020], [1025, 1110], [1120, 1205], [1235, 1320], [1325, 1410]];

async function mutate(method: string, path: string, body: unknown, msg?: string): Promise<void> {
  try { await api(method, path, body); await load(); if (msg) toast(msg); }
  catch (e) { toast((e as Error).message, true); }
}

function fld(key: string, label: string, type = 'text', value = '', options: Array<{ v: number | string; t: string }> | null = null, extra = ''): string {
  if (type === 'select') {
    const opts = (options || []).map((o) => `<option value="${esc(o.v)}" ${String(o.v) === String(value) ? 'selected' : ''}>${esc(o.t)}</option>`).join('');
    return `<div class="field"><label>${label}</label><select data-k="${key}" ${extra}>${opts}</select></div>`;
  }
  if (type === 'color') return `<div class="field"><label>${label}</label><input data-k="${key}" type="color" value="${esc(value || '#3B82F6')}"></div>`;
  return `<div class="field"><label>${label}</label><input data-k="${key}" type="${type}" value="${esc(value)}" ${extra}></div>`;
}

function collectForm(root: Element): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  $$('[data-k]', root).forEach((i) => { const k = i.dataset.k!; out[k] = (i as HTMLInputElement).type === 'checkbox' ? (i as HTMLInputElement).checked : (i as HTMLInputElement).value; });
  return out;
}

function tableFormRow(formId: string, onSubmit: string): string {
  return `<div class="row" style="margin-top:12px">${formId}<button class="btn" onclick="${onSubmit}">Hinzufügen</button></div>`;
}

// ---------------------------------------------------------------- Dashboard
function dashboard(): void {
  const el = $('#sec-dashboard')!;
  const counts = {
    Klassen: DB.classes.length, Lehrer: DB.teachers.length, Fächer: DB.subjects.length,
    Räume: DB.rooms.length, Schüler: DB.students.length, 'Unterrichtsstunden (Woche)': DB.lessons.length,
    Hausaufgaben: DB.homework.length, Absenzen: DB.absences.length, Nachrichten: DB.messages.length,
  };
  const cards = Object.entries(counts).map(([l, n]) => `<div class="card"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
  el.innerHTML = `
    <div class="panel">
      <h3>Schule</h3>
      <p style="margin:0"><b>${esc(DB.school.longName || DB.school.name)}</b> · Schuljahr <b>${esc(DB.schoolYear.name || '')}</b> · Daten-Pfad: <code>data/db.json</code></p>
    </div>
    <div class="cards">${cards}</div>
    <div class="panel">
      <h3>Schnellzugriff</h3>
      <div class="actions">
        <button class="btn" onclick="show('timetable')">🗓 Stundenplan bearbeiten</button>
        <button class="btn" onclick="show('messages')">✉️ Nachricht erstellen</button>
        <button class="btn ghost" onclick="exportDb()">⬇️ Export (db.json)</button>
        <button class="btn danger" onclick="resetDb()">♻️ Daten zurücksetzen</button>
      </div>
    </div>
    <div class="panel">
      <h3>Wie funktioniert es?</h3>
      <p class="muted" style="line-height:1.6;margin:0">
        Alle Änderungen hier werden sofort in <code>data/db.json</code> gespeichert und von der simulierten WebUntis-API ausgeliefert.
        Der Test-Account <b>testuser</b> ist Schüler <b>Max Mustermann (id 123)</b> aus der <b>${esc(classOf(45))}</b>.
        Melde dich in der Untis+ App an und wechsle ggf. die Klasse, um deine Änderungen zu sehen.
      </p>
    </div>`;
}

// ------------------------------------------------------------ generische Tabellen
function classes(): void {
  const el = $('#sec-classes')!;
  const options = DB.teachers.map((t) => ({ v: t.id, t: t.longName || t.name }));
  const roomOptions = DB.rooms.map((r) => ({ v: r.id, t: r.name }));
  const rows = DB.classes.map((c) => `
    <tr>
      <td><b>${esc(c.name)}</b></td><td>${esc(c.longName)}</td>
      <td>${teacherName(c.teacherId)}</td><td>${roomName(c.roomId)}</td>
      <td>${DB.students.filter((s) => s.classId === c.id).length}</td>
      <td><button class="btn danger" onclick="del('classes',${c.id})">✕</button></td>
    </tr>`).join('');
  el.innerHTML = `
    <div class="panel"><h3>Neue Klasse</h3>${tableFormRow(
      fld('name', 'Kürzel', 'text', '', null, 'placeholder="5A"') +
      fld('longName', 'Name', 'text', '', null, 'placeholder="Klasse 5A"') +
      fld('teacherId', 'Klassenlehrer', 'select', '', options) +
      fld('roomId', 'Kassenraum', 'select', '', roomOptions),
      "add('classes')")}
    </div>
    <div class="panel"><h3>Alle Klassen</h3>
      <table><thead><tr><th scope="col">Kürzel</th><th scope="col">Name</th><th scope="col">Klassenlehrer</th><th scope="col">Raum</th><th scope="col">Schüler</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="empty">Keine Klassen vorhanden</td></tr>'}</tbody></table>
    </div>`;
}

function teachers(): void {
  const el = $('#sec-teachers')!;
  const rows = DB.teachers.map((t) => `
    <tr><td>${esc(t.name)}</td><td>${esc(t.longName)}</td><td>${esc(t.email)}</td><td>${esc(t.initials)}</td>
    <td><button class="btn danger" onclick="del('teachers',${t.id})">✕</button></td></tr>`).join('');
  el.innerHTML = `
    <div class="panel"><h3>Neuer Lehrer</h3>${tableFormRow(
      fld('name', 'Name (Nachname, Vorname)', 'text', '', null, 'placeholder="Weber, Anna"') +
      fld('longName', 'Anrede/Anzeigename', 'text', '', null, 'placeholder="Frau Weber"') +
      fld('email', 'E-Mail', 'text', '', null, 'placeholder="a.weber@demo.schule"') +
      fld('initials', 'Kürzel', 'text', '', null, 'placeholder="AW"'),
      "add('teachers')")}
    </div>
    <div class="panel"><h3>Alle Lehrer</h3>
      <table><thead><tr><th scope="col">Name</th><th scope="col">Anzeigename</th><th scope="col">E-Mail</th><th scope="col">Kürzel</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="empty">Keine Lehrer vorhanden</td></tr>'}</tbody></table>
    </div>`;
}

function subjects(): void {
  const el = $('#sec-subjects')!;
  const rows = DB.subjects.map((s) => `
    <tr><td><span class="dot" style="background:${esc(s.color || '#3B82F6')}"></span><b>${esc(s.name)}</b></td>
    <td>${esc(s.longName)}</td><td>${esc(s.color)}</td>
    <td><button class="btn danger" onclick="del('subjects',${s.id})">✕</button></td></tr>`).join('');
  el.innerHTML = `
    <div class="panel"><h3>Neues Fach</h3>${tableFormRow(
      fld('name', 'Kürzel', 'text', '', null, 'placeholder="M"') +
      fld('longName', 'Name', 'text', '', null, 'placeholder="Mathematik"') +
      fld('color', 'Farbe', 'color'), "add('subjects')")}
    </div>
    <div class="panel"><h3>Alle Fächer</h3>
      <table><thead><tr><th scope="col">Fach</th><th scope="col">Name</th><th scope="col">Farbe</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="empty">Keine Fächer vorhanden</td></tr>'}</tbody></table>
    </div>`;
}

function rooms(): void {
  const el = $('#sec-rooms')!;
  const rows = DB.rooms.map((r) => `
    <tr><td><b>${esc(r.name)}</b></td><td>${esc(r.longName)}</td>
    <td><button class="btn danger" onclick="del('rooms',${r.id})">✕</button></td></tr>`).join('');
  el.innerHTML = `
    <div class="panel"><h3>Neuer Raum</h3>${tableFormRow(
      fld('name', 'Kürzel', 'text', '', null, 'placeholder="R101"') +
      fld('longName', 'Name', 'text', '', null, 'placeholder="Raum 101"'), "add('rooms')")}
    </div>
    <div class="panel"><h3>Alle Räume</h3>
      <table><thead><tr><th scope="col">Kürzel</th><th scope="col">Name</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3" class="empty">Keine Räume vorhanden</td></tr>'}</tbody></table>
    </div>`;
}

function students(): void {
  const el = $('#sec-students')!;
  const classOpts = DB.classes.map((c) => ({ v: c.id, t: c.name }));
  const rows = DB.students.map((s) => `
    <tr><td>${esc(s.lastName)}, ${esc(s.firstName)}</td><td>${esc(classOf(s.classId))}</td><td>#${s.id}</td>
    <td><button class="btn danger" onclick="del('students',${s.id})">✕</button></td></tr>`).join('');
  el.innerHTML = `
    <div class="panel"><h3>Neuer Schüler</h3>${tableFormRow(
      fld('firstName', 'Vorname', 'text', '', null, 'placeholder="Emma"') +
      fld('lastName', 'Nachname', 'text', '', null, 'placeholder="Braun"') +
      fld('classId', 'Klasse', 'select', '', classOpts), "add('students')")}
    </div>
    <div class="panel"><h3>Alle Schüler</h3>
      <table><thead><tr><th scope="col">Name</th><th scope="col">Klasse</th><th scope="col">ID</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="empty">Keine Schüler vorhanden</td></tr>'}</tbody></table>
    </div>`;
}

// ------------------------------------------------------------- Stundenplan
function timetable(): void {
  const el = $('#sec-timetable')!;
  const classOpts = DB.classes.map((c) => ({ v: c.id, t: c.name }));
  el.innerHTML = `
    <div class="panel">
      <div class="row">
        ${fld('tt-class', 'Klasse', 'select', ttClass ?? '', classOpts)}
        <button class="btn" onclick="ttClass=Number($('#tt-class').value); timetable()">Anzeigen</button>
      </div>
    </div>
    <div id="tt-body">${ttClass ? timetableBody() : '<div class="empty">Bitte zuerst eine Klasse wählen.</div>'}</div>`;
}

function timetableBody(): string {
  const lessons = DB.lessons.filter((l) => l.classId === ttClass);
  const byKey: Record<string, Lesson[]> = {};
  lessons.forEach((l) => { const k = l.weekday + '-' + l.period; (byKey[k] = byKey[k] || []).push(l); });
  const head = ['Zeit', ...WEEKDAYS.map((d) => `<div class="head">${d}</div>`)].join('');
  const cells: string[] = [];
  for (let p = 1; p <= 7; p++) {
    cells.push(`<div class="head">${p}. Std.<br><small class="muted">${intToTime(PERIOD_TIMES[p - 1][0])}–${intToTime(PERIOD_TIMES[p - 1][1])}</small></div>`);
    for (let wd = 1; wd <= 5; wd++) {
      const list = byKey[wd + '-' + p] || [];
      const html = list.map((l) => {
        const subj = byId(DB.subjects, l.subjectId);
        return `<div class="lesson" style="background:${esc(subj ? subj.color : '#3B82F6')}" onclick="ttEdit=${l.id}; timetable()" title="Klicken zum Bearbeiten">
          <b>${esc(subjectName(l.subjectId))}</b><small>${esc(teacherName(l.teacherId))} · ${esc(roomName(l.roomId))}</small>
        </div>`;
      }).join('');
      cells.push(`<div>${html || '<div class="empty">—</div>'}</div>`);
    }
  }
  const form = ttForm();
  return `
    <div class="panel">
      <h3>${ttClass ? 'Klasse ' + esc(classOf(ttClass)) : 'Stundenplan'}</h3>
      <div class="grid">${head}${cells.join('')}</div>
    </div>
    ${form}
    <div class="panel"><h3>Alle Stunden dieser Klasse</h3>
      <table><thead><tr><th scope="col">Tag</th><th scope="col">Zeit</th><th scope="col">Fach</th><th scope="col">Lehrer</th><th scope="col">Raum</th><th scope="col"></th></tr></thead>
      <tbody>${lessons.sort((a, b) => a.weekday - b.weekday || a.startTime - b.startTime).map((l) => `
        <tr><td>${WEEKDAYS[l.weekday - 1]}</td><td>${intToTime(l.startTime)}–${intToTime(l.endTime)}</td>
        <td>${esc(subjectName(l.subjectId))}</td><td>${esc(teacherName(l.teacherId))}</td><td>${esc(roomName(l.roomId))}</td>
        <td><button class="btn ghost" onclick="ttEdit=${l.id}; timetable()">✏️</button> <button class="btn danger" onclick="del('lessons',${l.id})">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Noch keine Stunden</td></tr>'}
      </tbody></table>
    </div>`;
}

function ttForm(): string {
  const l = ttEdit ? byId(DB.lessons, ttEdit) : null;
  const weekday = l ? l.weekday : 1;
  const period = l ? l.period : 1;
  const periodOpts = PERIOD_TIMES.map((p, i) => ({ v: i + 1, t: `${i + 1}. Std. (${intToTime(p[0])}–${intToTime(p[1])})` }));
  return `<div class="panel" id="tt-form"><h3>${ttEdit ? 'Stunde bearbeiten (#' + ttEdit + ')' : 'Neue Stunde'}</h3><div class="row">
    ${fld('weekday', 'Wochentag', 'select', weekday || '', WEEKDAYS.map((d, i) => ({ v: i + 1, t: d })))}
    ${fld('period', 'Stunde', 'select', period || '', periodOpts)}
    ${fld('subjectId', 'Fach', 'select', l && l.subjectId || '', DB.subjects.map((s) => ({ v: s.id, t: s.name })))}
    ${fld('teacherId', 'Lehrer', 'select', l && l.teacherId || '', DB.teachers.map((t) => ({ v: t.id, t: t.longName || t.name })))}
    ${fld('roomId', 'Raum', 'select', l && l.roomId || '', DB.rooms.map((r) => ({ v: r.id, t: r.name })))}
    <button class="btn" onclick="saveLesson()">${ttEdit ? 'Speichern' : 'Hinzufügen'}</button>
    ${ttEdit ? '<button class="btn ghost" onclick="ttEdit=null; timetable()">Abbrechen</button>' : ''}
  </div></div>`;
}

async function saveLesson(): Promise<void> {
  const form = $('#tt-form')!;
  const wd = Number(($('[data-k="weekday"]', form) as HTMLSelectElement).value);
  const period = Number(($('[data-k="period"]', form) as HTMLSelectElement).value);
  const base = { classId: ttClass!, weekday: wd, period, startTime: PERIOD_TIMES[period - 1][0], endTime: PERIOD_TIMES[period - 1][1] };
  const extra = collectForm(form);
  delete extra.weekday; delete extra.period;
  const item = { ...base, ...extra };
  if (ttEdit) { await mutate('PUT', '/api/admin/lessons/' + ttEdit, item, 'Stunde aktualisiert'); ttEdit = null; }
  else { (item as any).id = undefined; await mutate('POST', '/api/admin/lessons', item, 'Stunde hinzugefügt'); }
  timetable();
}

// ------------------------------------------------------------ Hausaufgaben
function homework(): void {
  const el = $('#sec-homework')!;
  const classOpts = DB.classes.map((c) => ({ v: c.id, t: c.name }));
  el.innerHTML = `
    <div class="panel"><div class="row">
      ${fld('hw-class', 'Klasse', 'select', hwClass ?? '', classOpts)}
      <button class="btn" onclick="hwClass=Number($('#hw-class').value); homework()">Anzeigen</button>
    </div></div>
    <div id="hw-body">${hwClass ? homeworkBody() : '<div class="empty">Bitte zuerst eine Klasse wählen.</div>'}</div>`;
}

function homeworkBody(): string {
  const list = DB.homework.filter((h) => h.classId === hwClass).sort((a, b) => a.dueDate - b.dueDate);
  const rows = list.map((h) => `
    <tr>
      <td>${intToDate(h.dueDate)}</td><td>${esc(subjectName(h.subjectId))}</td><td>${esc(teacherName(h.teacherId))}</td>
      <td>${esc(h.text)}</td>
      <td>${h.isDone ? '<span class="badge ok">erledigt</span>' : '<span class="badge">offen</span>'}</td>
      <td><button class="btn danger" onclick="del('homework',${h.id})">✕</button></td>
    </tr>`).join('');
  return `
    <div class="panel" id="hw-form"><h3>Neue Hausaufgabe für ${esc(classOf(hwClass!))}</h3>
      <div class="row">
        ${fld('subjectId', 'Fach', 'select', '', DB.subjects.map((s) => ({ v: s.id, t: s.name })))}
        ${fld('teacherId', 'Lehrer', 'select', '', DB.teachers.map((t) => ({ v: t.id, t: t.longName || t.name })))}
        ${fld('dueDate', 'Fällig am', 'date', intToDate(nowInt() + 3))}
        ${fld('text', 'Aufgabe', 'text', '', null, 'placeholder="Bearbeite die Aufgaben…"')}
        <button class="btn" onclick="addHomework()">Hinzufügen</button>
      </div>
    </div>
    <div class="panel"><h3>Hausaufgaben der ${esc(classOf(hwClass!))}</h3>
      <table><thead><tr><th scope="col">Fällig</th><th scope="col">Fach</th><th scope="col">Lehrer</th><th scope="col">Aufgabe</th><th scope="col">Status</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="empty">Keine Hausaufgaben</td></tr>'}</tbody></table>
    </div>`;
}

async function addHomework(): Promise<void> {
  const form = $('#hw-form')!;
  const item = { classId: hwClass!, ...collectForm(form) };
  const lesson = DB.lessons.find((l) => l.classId === hwClass && l.subjectId === Number(item.subjectId)) || DB.lessons.find((l) => l.classId === hwClass);
  item.lessonId = lesson ? lesson.id : 1;
  item.dueDate = dateToInt(item.dueDate as string);
  await mutate('POST', '/api/admin/homework', item, 'Hausaufgabe hinzugefügt');
  homework();
}

// --------------------------------------------------------------- Absenzen
function absences(): void {
  const el = $('#sec-absences')!;
  const classOpts = DB.classes.map((c) => ({ v: c.id, t: c.name }));
  el.innerHTML = `
    <div class="panel"><div class="row">
      ${fld('abs-class', 'Klasse', 'select', absClass ?? '', classOpts)}
      <button class="btn" onclick="absClass=Number($('#abs-class').value); absences()">Anzeigen</button>
    </div></div>
    <div id="abs-body">${absClass ? absencesBody() : '<div class="empty">Bitte zuerst eine Klasse wählen.</div>'}</div>`;
}

function absencesBody(): string {
  const list = DB.absences.filter((a) => a.classId === absClass).sort((a, b) => a.date - b.date);
  const rows = list.map((a) => `
    <tr>
      <td>${intToDate(a.date)}</td><td>${intToTime(a.startTime)}–${intToTime(a.endTime)}</td>
      <td>${esc(classOf(a.classId))} · ${esc(studentNameById(a.studentId))}</td>
      <td>${esc(subjectName(a.subjectId))}</td><td>${esc(a.reason)}</td>
      <td>${a.excused ? '<span class="badge ok">entschuldigt</span>' : '<span class="badge warn">unentschuldigt</span>'}</td>
      <td><button class="btn danger" onclick="del('absences',${a.id})">✕</button></td>
    </tr>`).join('');
  const studentOpts = DB.students.filter((s) => s.classId === absClass).map((s) => ({ v: s.id, t: s.firstName + ' ' + s.lastName }));
  return `
    <div class="panel" id="abs-form"><h3>Neue Absenz für ${esc(classOf(absClass!))}</h3>
      <div class="row">
        ${fld('studentId', 'Schüler', 'select', '', studentOpts)}
        ${fld('date', 'Datum', 'date', intToDate(nowInt() + 1))}
        ${fld('startTime', 'Beginn', 'time', '08:35')}
        ${fld('endTime', 'Ende', 'time', '09:20')}
        ${fld('subjectId', 'Fach', 'select', '', DB.subjects.map((s) => ({ v: s.id, t: s.name })))}
        ${fld('reason', 'Grund', 'text', '', null, 'placeholder="Krankheit"')}
        <div class="field"><label>Entschuldigt</label><input data-k="excused" type="checkbox" checked></div>
        <button class="btn" onclick="addAbsence()">Hinzufügen</button>
      </div>
    </div>
    <div class="panel"><h3>Absenzen der ${esc(classOf(absClass!))}</h3>
      <table><thead><tr><th scope="col">Datum</th><th scope="col">Zeit</th><th scope="col">Schüler</th><th scope="col">Fach</th><th scope="col">Grund</th><th scope="col">Status</th><th scope="col"></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="7" class="empty">Keine Absenzen</td></tr>'}</tbody></table>
    </div>`;
}

async function addAbsence(): Promise<void> {
  const form = $('#abs-form')!;
  const item = collectForm(form);
  item.classId = absClass!;
  item.date = dateToInt(item.date as string);
  item.startTime = timeToInt(item.startTime as string);
  item.endTime = timeToInt(item.endTime as string);
  await mutate('POST', '/api/admin/absences', item, 'Absenz hinzugefügt');
  absences();
}

// -------------------------------------------------------------- Nachrichten
function messages(): void {
  const el = $('#sec-messages')!;
  const inbox = DB.messages.filter((m) => m.scope === 'inbox');
  const news = DB.messages.filter((m) => m.scope === 'news');
  const classOpts = DB.classes.map((c) => ({ v: c.id, t: c.name }));
  const listHtml = (list: Message[]) => list.map((m) => `
    <div class="msg" style="${m.read ? 'opacity:.65' : ''}">
      <div class="mfrom">📨 ${esc(m.sender)} · ${fmtDate(m.sent)} · ${m.scope === 'news' ? '<span class="badge news">News</span>' : '<span class="badge inbox">Inbox</span>'}
      ${m.recipients && m.recipients.length ? ' → ' + esc(m.recipients.map((r) => classOf(r.id)).join(', ')) : ' → <i>alle</i>'}
      </div>
      <b>${esc(m.subject)}</b><br>${esc(m.content)}
      <div class="actions">
        <button class="btn ghost" onclick="toggleRead(${m.id}, ${!m.read})">${m.read ? 'Als ungelesen' : 'Als gelesen'}</button>
        <button class="btn danger" onclick="del('messages',${m.id})">✕</button>
      </div>
    </div>`).join('') || '<div class="empty">Keine Nachrichten</div>';
  el.innerHTML = `
    <div class="panel" id="msg-form"><h3>Neue Nachricht</h3>
      <div class="row">
        ${fld('subject', 'Betreff', 'text', '', null, 'placeholder="Elternabend am…"')}
        ${fld('sender', 'Absender', 'text', 'Schulleitung')}
      </div>
      <div style="margin-top:10px"><textarea data-k="content" rows="3" style="width:100%" placeholder="Nachrichtentext…"></textarea></div>
      <div class="row" style="margin-top:10px">
        <div class="field"><label>Sichtbarkeit</label>
          <select data-k="scope"><option value="news">News (für alle sichtbar)</option><option value="inbox">Inbox (an Klassen)</option></select>
        </div>
        <div class="field"><label>Empfänger-Klassen (leer = an alle)</label>
          <div class="chips" id="msg-chips">${classOpts.map((o) => `<label><input type="checkbox" value="${o.v}"> ${esc(o.t)}</label>`).join('') || '<span class="empty">Keine Klassen</span>'}</div>
        </div>
        <button class="btn" onclick="addMessage()">Senden</button>
      </div>
    </div>
    <div class="panel"><h3>📥 Inbox (${inbox.length})</h3>${listHtml(inbox)}</div>
    <div class="panel"><h3>📢 News (${news.length})</h3>${listHtml(news)}</div>`;
}

async function addMessage(): Promise<void> {
  const form = $('#msg-form')!;
  const item = collectForm(form);
  const selected = $$('#msg-chips input:checked').map((c) => ({ id: Number(c.value), type: 'CLASS' as const }));
  item.recipients = selected;
  item.sent = Date.now();
  item.read = false;
  item.attachments = [];
  delete item['']; // safety
  if (!item.subject || !item.content) { toast('Betreff und Inhalt dürfen nicht leer sein', true); return; }
  await mutate('POST', '/api/admin/messages', item, 'Nachricht gesendet');
  messages();
}

async function toggleRead(id: number, read: boolean): Promise<void> {
  await mutate('PUT', '/api/admin/messages/' + id, { read }, read ? 'Als gelesen markiert' : 'Als ungelesen markiert');
}

// ------------------------------------------------------------------- Daten
function data(): void {
  const el = $('#sec-data')!;
  el.innerHTML = `
    <div class="panel">
      <h3>Datenspeicher</h3>
      <p class="muted" style="margin:0">Alle Schuldaten liegen in <code>data/db.json</code> und werden bei jeder Änderung sofort gespeichert.</p>
      <div class="actions">
        <button class="btn" onclick="exportDb()">⬇️ Exportieren (db.json)</button>
        <label class="btn" style="cursor:pointer">⬆️ Importieren<input type="file" accept="application/json" style="display:none" onchange="importDb(event)"></label>
        <button class="btn danger" onclick="resetDb()">♻️ Auf Startdaten zurücksetzen</button>
      </div>
    </div>
    <div class="panel">
      <h3>Rohdaten-Vorschau</h3>
      <pre class="raw">${esc(JSON.stringify(DB, null, 2).slice(0, 8000))}</pre>
    </div>`;
}

async function exportDb(): Promise<void> {
  const res = await fetch('/api/admin/export');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'db.json';
  a.click();
  toast('Export gestartet');
}

async function resetDb(): Promise<void> {
  if (!confirm('Wirklich alle Daten auf die Startdaten zurücksetzen?')) return;
  await mutate('POST', '/api/admin/reset', null, 'Daten zurückgesetzt');
}

async function importDb(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    await mutate('POST', '/api/admin/import', JSON.parse(text), 'Daten importiert');
  } catch (e) { toast('Import fehlgeschlagen: ' + (e as Error).message, true); }
}

// ------------------------------------------------------------- gemeinsame CRUD
async function add(collection: string): Promise<void> {
  const sec = document.querySelector('section.active')!;
  const item = collectForm(sec);
  delete item[''];
  await mutate('POST', '/api/admin/' + collection, item, 'Hinzugefügt');
}

async function del(collection: string, id: number): Promise<void> {
  if (!confirm('Wirklich löschen?')) return;
  await mutate('DELETE', '/api/admin/' + collection + '/' + id, null, 'Gelöscht');
}

// ------------------------------------------------------------------- Login
async function doLogin(): Promise<void> {
  try {
    await api('POST', '/api/admin/login', { password: ($('#login-pass') as HTMLInputElement).value });
    location.reload();
  } catch (e) { toast('Falsches Passwort', true); }
}

async function init(): Promise<void> {
  try {
    const res = await fetch('/api/admin/auth');
    if (res.status === 404) { ($('#app') as HTMLElement).hidden = false; return load(); }
    const auth = await res.json();
    if (!auth.authed) { ($('#login') as HTMLElement).hidden = false; return; }
  } catch { ($('#login') as HTMLElement).hidden = false; return; }
  ($('#login') as HTMLElement).hidden = true;
  ($('#app') as HTMLElement).hidden = false;
  await load();
}

// ------------------------------------------------------ Theme (Hell/Dunkel)
function effectiveTheme(): string {
  if (document.documentElement.dataset.theme) return document.documentElement.dataset.theme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeButton(): void {
  const btn = $('#theme-toggle');
  if (btn) btn.textContent = effectiveTheme() === 'dark' ? '☀️' : '🌙';
}

function toggleTheme(): void {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('md3-theme', next);
  syncThemeButton();
}

(function initTheme(): void {
  const saved = localStorage.getItem('md3-theme');
  if (saved) document.documentElement.dataset.theme = saved;
  syncThemeButton();
})();

// Expose to global for inline onclick handlers
declare global {
  interface Window {
    show: typeof show;
    add: typeof add;
    del: typeof del;
    saveLesson: typeof saveLesson;
    addHomework: typeof addHomework;
    addAbsence: typeof addAbsence;
    addMessage: typeof addMessage;
    toggleRead: typeof toggleRead;
    exportDb: typeof exportDb;
    resetDb: typeof resetDb;
    importDb: typeof importDb;
    doLogin: typeof doLogin;
    toggleTheme: typeof toggleTheme;
    ttClass: number | null;
    ttEdit: number | null;
    hwClass: number | null;
    absClass: number | null;
    load: typeof load;
  }
}

Object.assign(window, {
  show, add, del, saveLesson, addHomework, addAbsence, addMessage, toggleRead,
  exportDb, resetDb, importDb, doLogin, toggleTheme,
  get ttClass() { return ttClass; }, set ttClass(v: number | null) { ttClass = v; },
  get ttEdit() { return ttEdit; }, set ttEdit(v: number | null) { ttEdit = v; },
  get hwClass() { return hwClass; }, set hwClass(v: number | null) { hwClass = v; },
  get absClass() { return absClass; }, set absClass(v: number | null) { absClass = v; },
  load,
});

init();