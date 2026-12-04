// Shared types + timetable logic (health, clashes, merged BV+EV, free teachers).
import { DAYS, PERIODS, SEED_CLASSES, SEED_ENTRIES, SEED_MAPPING, SEED_OVERLAP, SEED_TEACHER_SUBJECTS, SEED_TEACHERS, SEED_VERSIONS } from "./seed";

export type Entry = { id: number; versionId: number; classId: number; day: number; period: number; subject: string; teacher: string; room: string };
export type ProxyEntry = { id: number; date: string; day: number; period: number; classId: number; subject: string; absentTeacher: string; coverTeacher: string; note: string };
export type LeaveEntry = { id: number; teacher: string; date: string };
export type ClassRow = { id: number; name: string; formTeacher: string };
export type MappingRow = { classId: number; subject: string; teacher: string; periodsPerWeek: number; maxWeekly: number };
export type RuleMode = "strict" | "preference" | "off";
export type Rule = { id: string; label: string; mode: RuleMode; scope: string };
export type VersionRow = { id: number; year: number; label: string; isActive: boolean };

export type TeacherContact = { phone: string; email: string };
export type State = {
  classes: ClassRow[]; teachers: string[]; entries: Entry[]; versions: VersionRow[];
  activeVersionId: number; mapping: MappingRow[]; proxyLog: ProxyEntry[]; teacherLeave: LeaveEntry[];
  teacherSubjects: { teacher: string; subjects: string[] }[];
  overlap: { teacher: string; subjects: string[]; allowMultiple: boolean }[];
  subjectLimits: { subject: string; maxWeekly: number }[];
  rules: Rule[]; rooms: string[]; unavailable: { teacher: string; day: number; period: number }[];
  priority: number[]; // classIds in priority order
  /** Teacher contacts for the free WhatsApp/email proxy notification:
   *  keyed by teacher name. Empty for everyone until filled in Manage —
   *  the app never invents a phone or email. Saved in the browser with
   *  the rest of state. */
  teacherContacts: Record<string, TeacherContact>;
};

export const RULES_DEFAULT: { id: string; label: string }[] = [
  { id: "teacher-clash", label: "A teacher cannot teach two classes at once" },
  { id: "room-clash", label: "A room cannot be used by two classes at once" },
  { id: "class-clash", label: "A class cannot have two subjects in one period" },
  { id: "time-off", label: "Respect teacher time-off" },
  { id: "max-row", label: "Max periods in a row for a teacher" },
  { id: "max-day", label: "Max periods per day for a teacher" },
  { id: "max-week", label: "Max periods per week for a teacher" },
  { id: "same-day-repeat", label: "Same subject should not repeat in a day for a class" },
  { id: "subject-spread", label: "Spread a subject across the week, not in one day" },
  { id: "double-period", label: "Allow double periods for a subject" },
  { id: "free-afternoon", label: "Keep one free afternoon per week for a class" },
  { id: "form-p1", label: "Form teacher takes the 1st period with their own class" },
  { id: "same-slot-weekdays", label: "Keep the same subject in the same period on all weekdays" },
  { id: "no-first-last", label: "No teacher starts and ends every day" },
  { id: "break-after-3", label: "Every teacher gets a break after 3 periods in a row" },
  { id: "pe-not-first", label: "PE should not be the first period" },
  { id: "core-morning", label: "Core subjects (Bangla, English, Math) in the morning" },
  { id: "max-gap-teacher", label: "Limit idle gaps in a teacher's day" },
  { id: "max-gap-class", label: "Limit idle gaps in a class's day" },
  { id: "religion-spread", label: "Religion periods spread across the week" },
  { id: "ict-lab", label: "ICT needs a lab room" },
  { id: "science-lab", label: "Science needs a lab room" },
  { id: "no-repeat-teacher-day", label: "A teacher should not repeat the same class twice a day" },
  { id: "balanced-load", label: "Balance weekly load across teachers" },
  { id: "assembly-first", label: "Assembly is first, before P1" },
  { id: "tiffin-fixed", label: "Tiffin stays 10:45-11:00, between P3 and P4" },
];

/** Remove duplicate entries for the same class + day + period (same slot).
 *  Keeps the lowest id per slot. Supabase has no unique constraint on the
 *  slot, so running seed.sql twice used to double every period in the app. */
export function dedupeEntries(entries: Entry[]): Entry[] {
  const seen = new Set<string>();
  return [...entries].sort((a, b) => a.id - b.id).filter(e => {
    const k = `${e.versionId}|${e.classId}|${e.day}|${e.period}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Dedupe a whole state: entries by slot, classes by id, teachers by name. */
export function dedupeState(s: State): State {
  const classes: ClassRow[] = [];
  const seenClasses = new Set<number>();
  for (const c of s.classes) if (!seenClasses.has(c.id)) { seenClasses.add(c.id); classes.push(c); }
  return { ...s, classes, teachers: [...new Set(s.teachers)], entries: dedupeEntries(s.entries), teacherContacts: s.teacherContacts || {} };
}

export function seedState(): State {
  return {
    classes: SEED_CLASSES.map(c => ({ ...c })),
    teachers: [...SEED_TEACHERS],
    entries: SEED_ENTRIES.map((e, i) => ({ id: i + 1, versionId: 1, classId: e[0], day: e[1], period: e[2], subject: e[3], teacher: e[4], room: e[5] })),
    versions: SEED_VERSIONS.map(v => ({ ...v })),
    activeVersionId: 1,
    proxyLog: [],
    teacherLeave: [],
    mapping: SEED_MAPPING.map(m => ({ ...m })),
    teacherSubjects: SEED_TEACHER_SUBJECTS.map(t => ({ ...t, subjects: [...t.subjects] })),
    overlap: SEED_OVERLAP.map(o => ({ ...o, subjects: [...o.subjects] })),
    subjectLimits: [],
    rules: RULES_DEFAULT.map(r => ({ ...r, mode: "strict" as RuleMode, scope: "Everyone" })),
    rooms: [], unavailable: [], priority: [1, 2, 3, 4],
    teacherContacts: {},
  };
}

export const SUBJECT_COLORS: Record<string, { bg: string; bar: string; text: string }> = {
  Bangla: { bg: "#e8f5e9", bar: "#2e7d32", text: "#1b5e20" },
  English: { bg: "#fff3e0", bar: "#ef6c00", text: "#7a3c00" },
  Math: { bg: "#e3f2fd", bar: "#1565c0", text: "#0d47a1" },
  Science: { bg: "#f3e8fd", bar: "#7e57c2", text: "#4a148c" },
  BGS: { bg: "#e0f2f1", bar: "#00897b", text: "#004d40" },
  ICT: { bg: "#eceff1", bar: "#546e7a", text: "#263238" },
  "PA&VA": { bg: "#fce4ec", bar: "#c2185b", text: "#880e4f" },
  PA: { bg: "#fce4ec", bar: "#c2185b", text: "#880e4f" },
  PE: { bg: "#ffebee", bar: "#c62828", text: "#b71c1c" },
  Religion: { bg: "#fff8e1", bar: "#f9a825", text: "#7a5c00" },
  Agri: { bg: "#f1f8e9", bar: "#689f38", text: "#33691e" },
  Biology: { bg: "#e8f5e9", bar: "#43a047", text: "#1b5e20" },
  Chemistry: { bg: "#e0f7fa", bar: "#00838f", text: "#006064" },
  Physics: { bg: "#e8eaf6", bar: "#3949ab", text: "#1a237e" },
  "G. Math": { bg: "#e3f2fd", bar: "#1565c0", text: "#0d47a1" },
  "H. Math": { bg: "#ede7f6", bar: "#5e35b1", text: "#311b92" },
  Bangla1: { bg: "#e8f5e9", bar: "#2e7d32", text: "#1b5e20" },
  Bangla2: { bg: "#e8f5e9", bar: "#66bb6a", text: "#1b5e20" },
  English1: { bg: "#fff3e0", bar: "#ef6c00", text: "#7a3c00" },
  English2: { bg: "#fff3e0", bar: "#ffa726", text: "#7a3c00" },
};
export function colorFor(subject: string) {
  return SUBJECT_COLORS[subject] || { bg: "#f1f5f9", bar: "#64748b", text: "#334155" };
}
export function displayClass(name: string) { return name.replace("_", " "); }
export function gradeOf(name: string) { return name.replace(/_[BE]$/, ""); }
export function isBvEvPair(a: string, b: string) {
  return gradeOf(a) === gradeOf(b) && a !== b && /_[BE]$/.test(a) && /_[BE]$/.test(b);
}
export function entriesForVersion(s: State, vid?: number) {
  const v = vid ?? s.activeVersionId;
  return s.entries.filter(e => e.versionId === v);
}
export function entryAt(s: State, classId: number, day: number, period: number, vid?: number) {
  return entriesForVersion(s, vid).find(e => e.classId === classId && e.day === day && e.period === period);
}
export function overlapFor(s: State, teacher: string) {
  return s.overlap.find(o => o.teacher === teacher);
}
export function isMerged(s: State, e: Entry): boolean {
  // BV+EV: same grade, same subject, same day/period, same teacher in the sibling class
  const cls = s.classes.find(c => c.id === e.classId); if (!cls || !e.teacher) return false;
  return entriesForVersion(s, e.versionId).some(o => o.id !== e.id && o.day === e.day && o.period === e.period && o.subject === e.subject && o.teacher === e.teacher && isBvEvPair(cls.name, s.classes.find(c => c.id === o.classId)?.name || ""));
}
export function isOverlapAllowed(s: State, e: Entry): boolean {
  if (!e.teacher) return false;
  const o = overlapFor(s, e.teacher);
  if (o?.allowMultiple) return true;
  if (o?.subjects.includes(e.subject)) return true;
  return isMerged(s, e);
}
export type ClashGroup = { teacher: string; day: number; period: number; entries: Entry[]; merged: boolean };
export function clashGroups(s: State, vid?: number): ClashGroup[] {
  const by = new Map<string, Entry[]>();
  for (const e of entriesForVersion(s, vid)) {
    if (!e.teacher) continue;
    const k = `${e.day}|${e.period}|${e.teacher}`;
    by.set(k, [...(by.get(k) || []), e]);
  }
  const out: ClashGroup[] = [];
  for (const [k, es] of by) {
    if (es.length < 2) continue;
    const [day, period] = k.split("|").map(Number);
    const merged = es.every(e => isMerged(s, e)) || es.every(e => isOverlapAllowed(s, e));
    out.push({ teacher: es[0].teacher, day, period, entries: es, merged });
  }
  return out;
}
export function roomClashes(s: State, vid?: number) {
  const by = new Map<string, Entry[]>();
  for (const e of entriesForVersion(s, vid)) {
    if (!e.room) continue;
    const k = `${e.day}|${e.period}|${e.room}`;
    by.set(k, [...(by.get(k) || []), e]);
  }
  return [...by.values()].filter(es => es.length > 1);
}
export function sameDayRepeats(s: State, vid?: number) {
  const out: { classId: number; day: number; subject: string; count: number }[] = [];
  const by = new Map<string, number>();
  for (const e of entriesForVersion(s, vid)) {
    const k = `${e.classId}|${e.day}|${e.subject}`;
    by.set(k, (by.get(k) || 0) + 1);
  }
  for (const [k, n] of by) if (n > 1) {
    const [classId, day, subject] = k.split("|");
    out.push({ classId: Number(classId), day: Number(day), subject, count: n });
  }
  return out;
}
export function unassignedCount(s: State, vid?: number) {
  return entriesForVersion(s, vid).filter(e => !e.teacher).length;
}
export function health(s: State) {
  const clashes = clashGroups(s).filter(g => !g.merged);
  const unassigned = unassignedCount(s);
  const repeats = sameDayRepeats(s);
  const noForm = s.classes.filter(c => !c.formTeacher).length;
  const roomC = roomClashes(s).length;
  // long runs: teacher teaching 4+ in a row in a day
  let longRuns = 0;
  for (const t of s.teachers) for (let d = 0; d < 5; d++) {
    const ps = entriesForVersion(s).filter(e => e.teacher === t && e.day === d).map(e => e.period).sort((a, b) => a - b);
    let run = 1; for (let i = 1; i < ps.length; i++) { if (ps[i] === ps[i - 1] + 1) { run++; if (run === 4) longRuns++; } else run = 1; }
  }
  // Weighted so the score means something: a double-booking is the worst
  // problem (10 points each), a subject twice in a day is the least (0.25).
  // On the clean 2026 data this gives 62 / 100 (grade C): no clashes, but
  // 100 unstaffed periods and 10 classes still need a form teacher.
  const deductions = [
    { label: "Double-bookings", count: clashes.length, detail: clashes.map(g => `${g.teacher} · ${DAYS[g.day]} P${g.period}`).join("; ") || "None", points: Math.min(60, clashes.length * 10) },
    { label: "Unassigned periods", count: unassigned, detail: "No teacher set", points: Math.min(20, Math.round(unassigned * 0.2)) },
    { label: "Same-day repeats", count: repeats.length, detail: "Subject twice in a day", points: Math.min(5, Math.round(repeats.length * 0.25)) },
    { label: "Classes with no form teacher", count: noForm, detail: "No form teacher", points: Math.min(10, noForm * 1) },
    { label: "Room clashes", count: roomC, detail: roomC ? "Same room, same period" : "None", points: Math.min(15, roomC * 5) },
    { label: "Long teacher runs (4+ in a row)", count: longRuns, detail: "4+ consecutive periods", points: Math.min(5, Math.round(longRuns * 0.25)) },
  ];
  const score = Math.max(0, 100 - deductions.reduce((a, d) => a + d.points, 0));
  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 45 ? "D" : "F";
  const issues = deductions.filter(d => d.count > 0).length;
  return { score, grade, issues, deductions, clashes, unassigned, repeats, noForm, roomClashes: roomC, longRuns };
}
/** Proxy log: covers in one calendar month, newest first. Month is 0-based. */
export function proxyLogForMonth(s: State, year: number, month: number): ProxyEntry[] {
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
  return (s.proxyLog || []).filter(e => e.date.startsWith(prefix)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

/** Monthly cover counts per teacher, most covers first. Includes teachers with 0. */
export function proxyCountsForMonth(s: State, year: number, month: number): { teacher: string; count: number }[] {
  const counts = new Map<string, number>(s.teachers.map(t => [t, 0]));
  for (const e of proxyLogForMonth(s, year, month)) counts.set(e.coverTeacher, (counts.get(e.coverTeacher) || 0) + 1);
  return [...counts.entries()].map(([teacher, count]) => ({ teacher, count })).sort((a, b) => b.count - a.count || a.teacher.localeCompare(b.teacher));
}

export function freeTeachers(s: State, day: number, period: number, vid?: number) {
  const busy = new Set(entriesForVersion(s, vid).filter(e => e.day === day && e.period === period && e.teacher).map(e => e.teacher));
  return s.teachers.filter(t => !busy.has(t));
}
/** Teachers marked on leave on a given date (ISO). */
export function leavesForDate(s: State, dateISO: string): string[] {
  return [...new Set((s.teacherLeave || []).filter(l => l.date === dateISO).map(l => l.teacher))].sort();
}
export function isOnLeave(s: State, teacher: string, dateISO: string): boolean {
  return (s.teacherLeave || []).some(l => l.teacher === teacher && l.date === dateISO);
}
/** Cover candidates for one period of an absent teacher's day: teachers free
 *  that slot, excluding anyone on leave that date. "Best" teaches the subject. */
export function coverCandidates(s: State, day: number, period: number, subject: string, dateISO: string): { best: string[]; others: string[] } {
  const free = freeTeachers(s, day, period).filter(t => !isOnLeave(s, t, dateISO));
  const teaches = (t: string) => (s.teacherSubjects.find(x => x.teacher === t)?.subjects || []).includes(subject);
  return { best: free.filter(teaches), others: free.filter(t => !teaches(t)) };
}
export function busyTeachers(s: State, day: number, period: number, vid?: number) {
  const m = new Map<string, Entry[]>();
  for (const e of entriesForVersion(s, vid)) if (e.day === day && e.period === period && e.teacher) m.set(e.teacher, [...(m.get(e.teacher) || []), e]);
  return [...m.entries()].map(([teacher, es]) => ({ teacher, entries: es }));
}
export function weeklySubjectCounts(s: State, classId: number, vid?: number) {
  const m = new Map<string, number>();
  for (const e of entriesForVersion(s, vid)) if (e.classId === classId && e.subject) m.set(e.subject, (m.get(e.subject) || 0) + 1);
  return [...m.entries()].map(([subject, count]) => ({ subject, count })).sort((a, b) => b.count - a.count);
}
export function subjectTotal(s: State, subject: string, vid?: number) {
  return entriesForVersion(s, vid).filter(e => e.subject === subject).length;
}
export function maxWeeklyFor(s: State, classId: number, subject: string) {
  const lim = s.subjectLimits.find(l => l.subject === subject);
  const map = s.mapping.find(m => m.classId === classId && m.subject === subject);
  return lim?.maxWeekly ?? map?.maxWeekly ?? null;
}
export function swapSuggestions(s: State, e: Entry): { day: number; period: number; label: string }[] {
  // free slots in the same class's week where the teacher is free
  const out: { day: number; period: number; label: string }[] = [];
  for (let d = 0; d < 5; d++) for (const p of PERIODS) {
    if (d === e.day && p.n === e.period) continue;
    if (entryAt(s, e.classId, d, p.n, e.versionId)) continue;
    const teacherBusy = entriesForVersion(s, e.versionId).some(o => o.teacher === e.teacher && o.day === d && o.period === p.n);
    if (!teacherBusy) out.push({ day: d, period: p.n, label: `${DAYS[d]} · P${p.n}` });
    if (out.length >= 6) return out;
  }
  return out;
}
export { DAYS, PERIODS };
