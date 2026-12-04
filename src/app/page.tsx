"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { DAYS, PERIODS, SUBJECTS } from "../lib/seed";
import {
  seedState, dedupeState,
  State, Entry, MappingRow, RuleMode, clashGroups, colorFor, coverCandidates, displayClass, entriesForVersion,
  entryAt, freeTeachers, busyTeachers, gradeOf, health, isBvEvPair, isMerged, isOverlapAllowed,
  leavesForDate, maxWeeklyFor, proxyCountsForMonth, proxyLogForMonth, roomClashes, sameDayRepeats, subjectTotal, swapSuggestions, weeklySubjectCounts,
} from "../lib/logic";
import { supabaseConfigured, loadFromSupabase } from "../lib/supabase";

const LS_KEY = "srm-state-v1";
/** Download a routine card as a JPG (Share JPG). Uses html-to-image on the
 *  visible routine element, white background, 2x for sharp text. */
async function downloadJpg(el: HTMLElement | null, filename: string) {
  if (!el) return;
  const { toJpeg } = await import("html-to-image");
  const dataUrl = await toJpeg(el, { quality: 0.92, pixelRatio: 2, backgroundColor: "#ffffff" });
  const a = document.createElement("a");
  a.download = filename;
  a.href = dataUrl;
  a.click();
}
const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/** Display dates as day-month-year, e.g. "3 December 2026" / "Thu, 3 December 2026".
 *  Input is an ISO "YYYY-MM-DD" string or a Date. Stored dates stay ISO — display only. */
function formatDMY(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso + "T12:00:00") : iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
function formatWeekdayDMY(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso + "T12:00:00") : iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
}
/** Free proxy notification (no API, no cost): a Send button opens WhatsApp
 *  (wa.me) or email (mailto) with the message prefilled — the user taps Send
 *  in WhatsApp / their email app. The app cannot know if it was sent. */
/** Normalise a phone number for wa.me: strip +, spaces, dashes. A Bangladesh
 *  mobile starting with 0 (01XXXXXXXXX) becomes 8801XXXXXXXXX; a number
 *  already starting with 880 (or another country code) is used as-is. */
function normalizeWaPhone(phone: string): string {
  const digits = (phone || "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("880")) return digits;
  if (digits.startsWith("0")) return "880" + digits.slice(1);
  if (digits.length === 10 && digits.startsWith("1")) return "880" + digits;
  return digits;
}
type NotifySlot = { coverTeacher: string; absentTeacher: string; className: string; subject: string; date: string; period: number };
function notifyTexts(slot: NotifySlot): { waText: string; emailSubject: string; emailBody: string } {
  const p = PERIODS.find(x => x.n === slot.period);
  const when = `${formatWeekdayDMY(slot.date)}, Period P${slot.period}${p ? ` (${p.time})` : ""}`;
  const covering = slot.absentTeacher ? `covering for ${slot.absentTeacher}` : "covering an unstaffed class";
  const waText = `Hello ${slot.coverTeacher}, you are assigned as proxy for ${slot.className} ${slot.subject} on ${when}, ${covering}. — School Routine Manager`;
  const emailSubject = `Proxy assignment — ${slot.className} ${slot.subject}, ${formatWeekdayDMY(slot.date)} P${slot.period}`;
  const emailBody = [
    `Hello ${slot.coverTeacher},`,
    ``,
    `You are assigned as proxy for ${slot.className} ${slot.subject} on ${formatWeekdayDMY(slot.date)}, Period P${slot.period}${p ? ` (${p.time})` : ""}, ${covering}.`,
    ``,
    `Date: ${formatWeekdayDMY(slot.date)}`,
    `Period: P${slot.period}${p ? ` (${p.time})` : ""}`,
    `Class: ${slot.className}`,
    `Subject: ${slot.subject}`,
    `Absent teacher: ${slot.absentTeacher || "— unstaffed —"}`,
    `Cover teacher: ${slot.coverTeacher}`,
    ``,
    `— School Routine Manager`,
  ].join("\n");
  return { waText, emailSubject, emailBody };
}
/** Today, computed fresh from getDay() (0=Sun … 6=Sat) — no locale-string parsing.
 *  School days are Sun–Thu (0–4). On Fri/Sat there is no "Today" highlight
 *  (todayIdx = -1) and the mobile day list defaults to Sunday, the next school day. */
function todayInfo() {
  const now = new Date();
  const jsDay = now.getDay();
  const isSchoolDay = jsDay >= 0 && jsDay <= 4;
  return { now, jsDay, isSchoolDay, todayIdx: isSchoolDay ? jsDay : -1, defaultDayIdx: isSchoolDay ? jsDay : 0 };
}
function todayNote(): string | null {
  const { now, isSchoolDay } = todayInfo();
  if (isSchoolDay) return null;
  return `Today is ${formatWeekdayDMY(now)} — no school. Showing Sunday, the next school day.`;
}

/** "Send" button for a proxy assignment. Opens a small chooser: WhatsApp
 *  (wa.me link, prefilled) or Email (mailto, prefilled). Either option is
 *  disabled with "Add phone/email in Manage" when that contact is missing —
 *  a link is never opened with no recipient. The app cannot know whether
 *  the user tapped Send in WhatsApp/email, so nothing is marked "notified". */
function NotifyButton({ slot, contact }: { slot: NotifySlot; contact?: { phone: string; email: string } }) {
  const [open, setOpen] = useState(false);
  const phone = normalizeWaPhone(contact?.phone || "");
  const email = (contact?.email || "").trim();
  const { waText, emailSubject, emailBody } = notifyTexts(slot);
  const waUrl = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(waText)}` : "";
  const mailUrl = email ? `mailto:${email}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}` : "";
  return (
    <span className="relative inline-block no-print">
      <button onClick={() => setOpen(v => !v)} className="shrink-0 border border-green-800 text-green-800 rounded-full px-2 py-0.5 text-[11px] font-semibold hover:bg-green-50">✉ Send</button>
      {open && (
        <span className="absolute right-0 z-20 mt-1 w-72 rounded-xl border bg-white shadow-lg p-3 text-left text-xs space-y-2 block">
          <span className="block font-bold text-sm">Notify {slot.coverTeacher}</span>
          <span className="block text-slate-500">Opens WhatsApp or your email app with the message ready — tap Send there. Free; the app itself sends nothing.</span>
          {waUrl ? (
            <a href={waUrl} target="_blank" rel="noreferrer" className="block bg-green-800 text-white rounded-lg px-3 py-2 font-semibold text-center">WhatsApp — {contact?.phone}</a>
          ) : (
            <span className="block bg-slate-100 text-slate-500 rounded-lg px-3 py-2 text-center">WhatsApp — no phone saved · add it in Manage</span>
          )}
          {mailUrl ? (
            <a href={mailUrl} className="block border rounded-lg px-3 py-2 font-semibold text-center">Email — {email}</a>
          ) : (
            <span className="block bg-slate-100 text-slate-500 rounded-lg px-3 py-2 text-center">Email — no email saved · add it in Manage</span>
          )}
          <span className="block text-slate-400">“{waText}”</span>
          <button onClick={() => setOpen(false)} className="block w-full text-center text-slate-500 underline">Close</button>
        </span>
      )}
    </span>
  );
}

type View = "class" | "teacher" | "subject" | "room" | "whole" | "proxy" | "form" | "principal" | "coordinator" | "create" | "reports" | "manage";

function loadState(): State {
  try {
    const raw = localStorage.getItem(LS_KEY);
    // Browsers that saved the doubled state before the fix get cleaned here.
    if (raw) { const s = JSON.parse(raw); if (s && s.entries && s.classes) return dedupeState(s); }
  } catch {}
  return seedState();
}

export default function Home() {
  const [state, setState] = useState<State>(() => seedState());
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<View>("class");
  const [createAutoStart, setCreateAutoStart] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Go to a view. Sidebar "Create routine" shows the start screen; the
  // header "Edit routine" button opens the current routine directly.
  function goView(v: View) { if (v === "create") setCreateAutoStart(false); setMoreOpen(false); setView(v); }
  const [selClass, setSelClass] = useState(1);
  const [selTeacher, setSelTeacher] = useState("Setara");
  const [selSubject, setSelSubject] = useState("Bangla");
  const [selRoom, setSelRoom] = useState("");
  const [sbStatus, setSbStatus] = useState(supabaseConfigured ? "Supabase: connecting…" : "Demo mode — Supabase not set up yet");
  const [dragEntry, setDragEntry] = useState<Entry | null>(null);
  const [dragMsg, setDragMsg] = useState("");
  // ---------- installable app (PWA): beforeinstallprompt -> "Install app" ----------
  type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installHint, setInstallHint] = useState(false);
  const [installed, setInstalled] = useState(false);
  // Mobile install banner: shown once on small/touch devices until dismissed.
  const [installBanner, setInstallBanner] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  useEffect(() => {
    try {
      if (!localStorage.getItem("srm-install-dismissed")) {
        const mobile = window.matchMedia("(max-width: 768px)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
        if (mobile) setInstallBanner(true);
      }
      setIsIOS(/iPhone|iPad|iPod/i.test(navigator.userAgent));
    } catch {}
  }, []);
  function dismissInstallBanner() {
    try { localStorage.setItem("srm-install-dismissed", "1"); } catch {}
    setInstallBanner(false); setInstallHint(false);
  }
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallPrompt(e as InstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setInstallPrompt(null); setInstallBanner(false); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  async function installApp() {
    if (installPrompt) {
      await installPrompt.prompt();
      const r = await installPrompt.userChoice;
      if (r?.outcome === "accepted") { setInstallPrompt(null); setInstallBanner(false); }
    } else setInstallHint(v => !v);
  }

  useEffect(() => {
    setState(loadState());
    setHydrated(true);
    if (supabaseConfigured) {
      loadFromSupabase().then(r => {
        if (r && r.entries && r.entries.length) {
          const dayIdx = (d: string) => ["Sun", "Mon", "Tue", "Wed", "Thu"].indexOf(d);
          setState(prev => {
            const s = structuredClone(prev);
            if (r.classes?.length) s.classes = r.classes.map((c: { id: number; name: string; form_teacher?: string }) => ({ id: c.id, name: c.name, formTeacher: c.form_teacher || "" }));
            if (r.teachers?.length) s.teachers = r.teachers.map((t: { name: string }) => t.name);
            if (r.versions?.length) { s.versions = r.versions.map((v: { id: number; year: number; label: string; is_active?: boolean }) => ({ id: v.id, year: v.year, label: v.label, isActive: !!v.is_active })); s.activeVersionId = s.versions.find(v => v.isActive)?.id || s.versions[0].id; }
            s.entries = r.entries.map((e: { id?: number; version_id: number; class_id: number; day: string; period: number; subject: string; teacher_name?: string; room?: string }, i: number) => ({ id: e.id || i + 1, versionId: e.version_id, classId: e.class_id, day: dayIdx(e.day), period: e.period, subject: e.subject, teacher: e.teacher_name || "", room: e.room || "" }));
            if (r.mapping?.length) s.mapping = r.mapping.map((m: { class_id: number; subject: string; teacher?: string; periods_per_week?: number; max_weekly?: number }) => ({ classId: m.class_id, subject: m.subject, teacher: m.teacher || "", periodsPerWeek: m.periods_per_week || 0, maxWeekly: m.max_weekly || 0 }));
            // The Supabase table can hold each slot twice (seed.sql ran twice
            // with no unique constraint). Drop the copies so nothing counts twice.
            const clean = dedupeState(s);
            return clean;
          });
          setSbStatus("Supabase: connected — data loaded from Supabase");
        } else setSbStatus("Supabase: configured, using local data (check tables)");
      });
    }
  }, []);
  useEffect(() => {
    if (hydrated) { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch {} }
  }, [state, hydrated]);

  const active = state.versions.find(v => v.id === state.activeVersionId) || state.versions[0];
  const h = useMemo(() => health(state), [state]);
  const entries = useMemo(() => entriesForVersion(state), [state]);
  const update = (fn: (s: State) => State) => setState(prev => fn(structuredClone(prev)));

  const setEntry = (classId: number, day: number, period: number, subject: string, teacher: string, room: string) => {
    update(s => {
      const ex = s.entries.find(e => e.versionId === s.activeVersionId && e.classId === classId && e.day === day && e.period === period);
      if (ex) { if (!subject && !teacher) s.entries = s.entries.filter(e => e.id !== ex.id); else { ex.subject = subject; ex.teacher = teacher; ex.room = room; } }
      else if (subject || teacher) s.entries.push({ id: Math.max(0, ...s.entries.map(e => e.id)) + 1, versionId: s.activeVersionId, classId, day, period, subject, teacher, room });
      return s;
    });
  };

  // Today, computed on each render (getDay, no locale parsing; -1 on Fri/Sat).
  const today = todayInfo();
  const todayIdx = today.todayIdx;

  // ---------- shared grid ----------
  // schoolOver: this class finishes at 12:30, so P6/P7 are "School over", not "Free".
  function Grid({ rows, editable, onCell, schoolOver, showTodayNote }: { rows: { day: number; period: number; entry?: Entry; label?: string; sub?: string; clash?: boolean; merged?: boolean }[][]; editable?: boolean; onCell?: (day: number, period: number, e?: Entry) => void; schoolOver?: boolean; showTodayNote?: boolean }) {
    return (
      <div className="overflow-x-auto">
        {!today.isSchoolDay && showTodayNote && <p className="text-xs text-slate-500 mb-2">{todayNote()}</p>}
        <table className="w-full min-w-[760px] border-separate" style={{ borderSpacing: 6 }}>
          <thead><tr>
            <th className="text-left text-xs text-slate-500 w-14">Day</th>
            {PERIODS.slice(0, 3).map(p => <th key={p.n} className="text-left text-xs"><div className="font-semibold">{p.label}</div><div className="text-slate-400 font-normal">{p.time}</div></th>)}
            <th className="text-left text-xs text-slate-400 w-10">Tiffin<br /><span className="font-normal">10:45-11:00</span></th>
            {PERIODS.slice(3).map(p => <th key={p.n} className="text-left text-xs"><div className="font-semibold">{p.label}</div><div className="text-slate-400 font-normal">{p.time}</div></th>)}
          </tr></thead>
          <tbody>{rows.map((row, di) => (
            <tr key={di}>
              <td className={`rounded-lg px-2 py-3 text-sm font-semibold ${di === todayIdx ? "bg-green-800 text-white" : ""}`}>{DAYS[di]} {di === todayIdx ? <span className="block text-[10px] font-normal">Today</span> : ""}</td>
              {row.slice(0, 3).map(c => <Cell key={c.period} c={c} editable={editable} onCell={onCell} schoolOver={schoolOver} />)}
              <td className="rounded-lg text-center text-[10px] text-slate-500" style={{ background: "repeating-linear-gradient(45deg,#eef2ee,#eef2ee 6px,#e2e8e2 6px,#e2e8e2 12px)", writingMode: "vertical-rl" }}>TIFFIN 10:45-11:00</td>
              {row.slice(3).map(c => <Cell key={c.period} c={c} editable={editable} onCell={onCell} schoolOver={schoolOver} />)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    );
  }
  function Cell({ c, editable, onCell, schoolOver }: { c: { day: number; period: number; entry?: Entry; label?: string; sub?: string; clash?: boolean; merged?: boolean }; editable?: boolean; onCell?: (day: number, period: number, e?: Entry) => void; schoolOver?: boolean }) {
    const e = c.entry;
    if (!e || !e.subject) {
      if (schoolOver && c.period >= 6) return <td><div className="w-full h-[62px] rounded-xl bg-slate-100 text-slate-400 text-xs flex items-center justify-center">School over</div></td>;
      return <td><button disabled={!editable} onClick={() => onCell?.(c.day, c.period, e)} className="w-full h-[62px] rounded-xl border border-dashed border-slate-300 text-slate-400 text-xs">{editable ? "+ Add" : "—"}</button></td>;
    }
    const col = colorFor(e.subject);
    const clash = c.clash; const merged = c.merged;
    return (
      <td>
        <div draggable={!!editable} onDragStart={() => editable && setDragEntry(e)} onDragEnd={() => setDragEntry(null)}
          onDragOver={ev => { if (editable) ev.preventDefault(); }}
          onDrop={() => { if (editable && dragEntry && dragEntry.id !== e.id) moveEntry(dragEntry, c.day, c.period); }}
          onClick={() => editable && onCell?.(c.day, c.period, e)}
          className={`rounded-xl px-3 py-2 h-[62px] text-left cursor-pointer ${clash ? "ring-2 ring-red-500 bg-red-50" : ""}`}
          style={{ background: clash ? "#fef2f2" : col.bg, borderLeft: `4px solid ${clash ? "#dc2626" : col.bar}` }}>
          <div className="font-semibold text-sm" style={{ color: col.text }}>{c.label || e.subject}</div>
          <div className="text-xs text-slate-600">{c.sub ?? e.teacher}{e.room ? ` · ${e.room}` : ""}</div>
          {merged && <div className="text-[11px] font-semibold text-green-700">Merged BV+EV</div>}
          {clash && <div className="text-[11px] font-semibold text-red-600 underline">Clash · resolve</div>}
        </div>
      </td>
    );
  }
  function moveEntry(e: Entry, day: number, period: number) {
    const target = entryAt(state, e.classId, day, period);
    const teacherBusy = entries.some(o => o.teacher === e.teacher && o.day === day && o.period === period && o.classId !== e.classId);
    const off = state.unavailable.some(u => u.teacher === e.teacher && u.day === day && u.period === period);
    if (target) { setDragMsg(`Cannot drop here — ${displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} already has a period there. Try a swap: ${swapSuggestions(state, e).map(s => s.label).join(", ") || "no free slot"}.`); return; }
    if (teacherBusy && !isOverlapAllowed(state, e)) { setDragMsg(`${e.teacher} is already teaching in ${DAYS[day]} P${period}. Swap suggestions: ${swapSuggestions(state, e).map(s => s.label).join(", ") || "none"}.`); return; }
    if (off) { setDragMsg(`${e.teacher} is off in ${DAYS[day]} P${period} (time-off rule).`); return; }
    setDragMsg(`Moved ${e.subject} to ${DAYS[day]} P${period}.`);
    update(s => { const x = s.entries.find(en => en.id === e.id); if (x) { x.day = day; x.period = period; } return s; });
  }
  function classRows(classId: number) {
    return DAYS.map((_, di) => PERIODS.map(p => {
      const e = entryAt(state, classId, di, p.n);
      const clash = !!e && clashGroups(state).some(g => !g.merged && g.entries.some(x => x.id === e.id));
      return { day: di, period: p.n, entry: e, clash, merged: !!e && isMerged(state, e) };
    }));
  }
  const cls = state.classes.find(c => c.id === selClass) || state.classes[0];
  const clsEntries = entries.filter(e => e.classId === cls.id);
  const clsCounts = weeklySubjectCounts(state, cls.id);
  const freeSlots = 35 - clsEntries.length;
  // Junior classes (One, Two, Nine) have no P6/P7 all week — school ends 12:30.
  const clsSchoolOver = !entries.some(e => e.classId === cls.id && (e.period === 6 || e.period === 7) && e.subject);

  // ---------- printing: old top-bar button prints the current view;
  // new per-view "Print routine" buttons print just that routine ----------
  const [printTitle, setPrintTitle] = useState("");
  const [printScope, setPrintScope] = useState<"class" | "teacher" | "all" | "leave">("all");
  function printRoutine(title: string, scope: "class" | "teacher" | "all" | "leave") {
    setPrintTitle(title);
    setPrintScope(scope);
    // let React re-render the print header before opening the dialog
    setTimeout(() => window.print(), 80);
  }
  function currentPrint(): { title: string; scope: "class" | "teacher" | "all" | "leave" } {
    if (view === "class") return { title: `Class ${displayClass(cls.name)} routine — ${active?.year} · ${active?.label}`, scope: "class" };
    if (view === "teacher") return { title: `Teacher routine — ${selTeacher} — ${active?.year} · ${active?.label}`, scope: "teacher" };
    if (view === "whole") return { title: `Whole school routine — ${active?.year} · ${active?.label}`, scope: "all" };
    if (view === "proxy") return { title: `Free teachers & proxy — ${active?.year} · ${active?.label}`, scope: "leave" };
    return { title: `Routine Manager — ${active?.year} · ${active?.label}`, scope: "all" };
  }
  // Share JPG for the class routine card.
  const classRef = useRef<HTMLDivElement>(null);
  const [sharingClass, setSharingClass] = useState(false);
  async function shareClassJpg() {
    setSharingClass(true);
    try { await downloadJpg(classRef.current, `Class-${slug(displayClass(cls.name))}-routine.jpg`); }
    catch { alert("Could not make the JPG — try Print / PDF instead."); }
    setSharingClass(false);
  }

  // ---------- period editor (manual creation) ----------
  const [editing, setEditing] = useState<{ classId: number; day: number; period: number } | null>(null);
  const [edSubject, setEdSubject] = useState(""); const [edTeacher, setEdTeacher] = useState(""); const [edRoom, setEdRoom] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [replaceAll, setReplaceAll] = useState(false);
  function closeEditor() { setEditing(null); setConfirmDelete(false); setReplaceAll(false); }
  function openEditor(classId: number, day: number, period: number) {
    const e = entryAt(state, classId, day, period);
    setEditing({ classId, day, period });
    setEdSubject(e?.subject || ""); setEdTeacher(e?.teacher || ""); setEdRoom(e?.room || "");
    setConfirmDelete(false); setReplaceAll(false);
  }
  const edEntry = editing ? entryAt(state, editing.classId, editing.day, editing.period) : undefined;
  const edMapping = editing ? state.mapping.filter(m => m.classId === editing.classId) : [];
  const edSubjects = edMapping.length ? edMapping.map(m => m.subject) : [...new Set(entries.filter(e => e.classId === editing?.classId).map(e => e.subject))];
  const edMappedTeacher = edMapping.find(m => m.subject === edSubject)?.teacher || "";
  const edAvailable = editing ? freeTeachers(state, editing.day, editing.period).filter(t => t !== edTeacher) : [];
  const edBusy = editing ? busyTeachers(state, editing.day, editing.period).find(b => b.teacher === edTeacher) : undefined;
  const edRepeat = editing && edSubject ? sameDayRepeats(state).find(r => r.classId === editing.classId && r.day === editing.day && r.subject === edSubject) : undefined;
  const edLimit = editing && edSubject ? maxWeeklyFor(state, editing.classId, edSubject) : null;
  const edCount = editing && edSubject ? subjectTotal(state, edSubject) : 0;
  const edClassesWith = editing && edSubject ? state.classes.map(c => ({ name: c.name, count: entries.filter(e => e.classId === c.id && e.subject === edSubject).length })).filter(x => x.count > 0) : [];

  const nav: { group: string; items: { id: View; label: string; badge?: string }[] }[] = [
    { group: "VIEW ROUTINE", items: [{ id: "class", label: "By class" }, { id: "teacher", label: "By teacher" }, { id: "subject", label: "By subject" }, { id: "room", label: "By room" }, { id: "whole", label: "Whole school" }] },
    { group: "DAILY TASKS", items: [{ id: "proxy", label: "Free teachers & proxy" }, { id: "form", label: "Form teachers", badge: String(state.classes.filter(c => !c.formTeacher).length) }] },
    { group: "PLAN & REVIEW", items: [{ id: "principal", label: "Principal view", badge: h.grade }, { id: "coordinator", label: "Coordinator view" }, { id: "create", label: "Create routine" }, { id: "reports", label: "Reports" }, { id: "manage", label: "Manage" }] },
  ];

  return (
    <div className={`min-h-screen${printScope === "class" ? " print-scope-class" : ""}${printScope === "leave" ? " print-scope-leave" : ""}`}>
      <header className="no-print sticky top-0 z-20 bg-white border-b flex flex-wrap items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4 sm:py-3">
        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-green-800 text-white flex items-center justify-center text-lg sm:text-xl shrink-0">📅</div>
        <div className="min-w-0"><div className="font-bold text-base sm:text-lg leading-tight truncate">Routine Manager</div><div className="text-[11px] sm:text-xs text-slate-500 truncate">{active?.year} · {active?.label} · {active?.isActive ? "Active" : ""} · {sbStatus}</div></div>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          <label className="text-sm text-slate-500 hidden sm:inline">Routine</label>
          <select className="border rounded-lg px-2 py-2" value={state.activeVersionId} onChange={e => update(s => { s.activeVersionId = Number(e.target.value); s.versions.forEach(v => v.isActive = v.id === Number(e.target.value)); return s; })}>
            {state.versions.map(v => <option key={v.id} value={v.id}>{v.year} · {v.label}{v.isActive ? " (active)" : ""}</option>)}
          </select>
          <button className="border rounded-lg px-3 py-2" onClick={() => { const p = currentPrint(); printRoutine(p.title, p.scope); }}>Print / PDF</button>
          {!installed && <button className="border rounded-lg px-3 py-2 no-print" onClick={installApp}>⬇ Install app</button>}
          {installHint && <span className="no-print text-xs text-slate-500 max-w-[220px]">To install: on Android/Chrome tap ⋮ → “Install app”; on iPhone/iPad tap Share → “Add to Home Screen”.</span>}
          <button className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => { setCreateAutoStart(true); setView("create"); }}>Edit routine</button>
        </div>
      </header>
      <div className="print-only">
        <div style={{ fontSize: 20, fontWeight: 800 }}>{printTitle || `Routine Manager — ${active?.year} · ${active?.label}`}</div>
        <div style={{ fontSize: 13, color: "#475569" }}>Printed {formatDMY(new Date())} · Sun–Thu · Assembly 8:10</div>
      </div>

      {installBanner && !installed && (
        <div className="no-print md:hidden bg-green-800 text-white px-3 py-3 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-sm">Install Routine Manager on your phone</div>
            <div className="text-xs text-green-100 mt-0.5">{installPrompt ? "Get quick access — no need to open the browser each time." : isIOS ? "Tap Share, then \u201cAdd to Home Screen\u201d." : "Tap \u22ee in your browser, then \u201cInstall app\u201d."}</div>
            {installPrompt && <button className="mt-2 bg-white text-green-800 rounded-lg px-3 py-1.5 text-sm font-bold" onClick={installApp}>Install app</button>}
          </div>
          <button aria-label="Dismiss install banner" className="text-xl px-1 leading-none shrink-0" onClick={dismissInstallBanner}>×</button>
        </div>
      )}
      <div className="flex flex-col md:flex-row">
        <aside className="no-print w-56 shrink-0 p-4 hidden md:block">
          {nav.map(g => (
            <div key={g.group} className="mb-5">
              <div className="text-[11px] tracking-wider text-slate-400 font-semibold mb-2">{g.group}</div>
              {g.items.map(it => (
                <button key={it.id} onClick={() => goView(it.id)} className={`w-full text-left px-3 py-2 rounded-lg mb-1 flex justify-between ${view === it.id ? "bg-green-100 font-semibold text-green-900" : "hover:bg-slate-100"}`}>
                  <span>{it.label}</span>{it.badge && <span className="bg-amber-100 text-amber-800 text-xs rounded-full px-2 py-0.5">{it.badge}</span>}
                </button>
              ))}
            </div>
          ))}
        </aside>
        <main className="flex-1 p-3 pb-24 sm:p-4 md:pb-4 max-w-6xl min-w-0">
          {view === "class" && (
            <div>
              <section className="bg-white rounded-2xl p-5 mb-4 flex flex-wrap gap-4 items-center hide-on-class-print">
                <div className="w-20 h-20 rounded-full border-4 border-pink-200 flex items-center justify-center text-4xl font-bold text-red-600">{h.grade}</div>
                <div><div className="font-bold text-lg">Timetable health</div><div className="text-slate-500">{h.score} / 100 · {h.issues} issues</div><button className="text-green-700 underline text-sm" onClick={() => setView("principal")}>Fix in Principal view →</button></div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 flex-1 min-w-[280px]">
                  <Stat dot="bg-red-500" title={`${h.clashes.length} double-booking`} sub={h.clashes[0] ? `${h.clashes[0].teacher} · ${DAYS[h.clashes[0].day]} P${h.clashes[0].period}` : "None"} />
                  <Stat dot="bg-red-500" title={`${h.unassigned} unassigned periods`} sub="No teacher set" />
                  <Stat dot="bg-amber-500" title={`${h.repeats.length} same-day repeats`} sub="Subject twice in a day" />
                  <Stat dot="bg-amber-500" title={`${state.classes.length} classes`} sub={`${h.noForm} no form teacher`} />
                  <Stat dot="bg-green-500" title={`${clashGroups(state).filter(g => g.merged).length} merged classes`} sub="Allowed overlap" />
                  <Stat dot="" title={`${state.classes.length} classes · ${state.teachers.length} teachers`} sub="Sun–Thu · Assembly 8:10" />
                </div>
              </section>

              <section ref={classRef} className="bg-white rounded-2xl p-5">
                <div className="flex flex-wrap items-center gap-3 mb-3">
                  <button className="border rounded-lg px-3 py-2 no-print" onClick={() => setSelClass(prev => { const i = state.classes.findIndex(c => c.id === prev); return state.classes[(i - 1 + state.classes.length) % state.classes.length].id; })}>‹</button>
                  <h1 className="text-2xl font-bold">Class {displayClass(cls.name)}</h1>
                  <button className="border rounded-lg px-3 py-2 no-print" onClick={() => setSelClass(prev => { const i = state.classes.findIndex(c => c.id === prev); return state.classes[(i + 1) % state.classes.length].id; })}>›</button>
                  <select className="border rounded-lg px-2 py-2 no-print" value={selClass} onChange={e => setSelClass(Number(e.target.value))}>{state.classes.map(c => <option key={c.id} value={c.id}>{displayClass(c.name)}</option>)}</select>
                  <span className="text-slate-500 text-sm no-print">{clsEntries.length} periods · {freeSlots} free slots · ends {clsEntries.length <= 25 ? "12:30" : clsEntries.length <= 30 ? "1:15" : "2:00"}</span>
                  <button className="border rounded-lg px-3 py-2 no-print" onClick={() => printRoutine(`Class ${displayClass(cls.name)} routine — ${active?.year} · ${active?.label}`, "class")}>🖨 Print routine</button>
                  <button className="border rounded-lg px-3 py-2 no-print" disabled={sharingClass} onClick={shareClassJpg}>📤 {sharingClass ? "Making JPG…" : "Share JPG"}</button>
                  <span className="ml-auto bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-sm">{cls.formTeacher ? `Form teacher: ${cls.formTeacher}` : `No form teacher for ${displayClass(cls.name)}`}
                    <button className="ml-2 underline text-green-800 no-print" onClick={() => goView("manage")}>Assign in Manage →</button></span>
                </div>
                <p className="text-xs text-slate-400 mb-2 no-print">View only — to change a period, use Edit routine above.</p>
                <div className="hidden md:block print-table"><Grid rows={classRows(cls.id)} schoolOver={clsSchoolOver} showTodayNote /></div>
                <DayList cells={classRows(cls.id)} schoolOver={clsSchoolOver} />
                <div className="mt-3 flex flex-wrap gap-2 text-sm"><span className="font-semibold">Periods / week</span>
                  {clsCounts.map(c => <span key={c.subject} className="rounded-full px-3 py-1" style={{ background: colorFor(c.subject).bg }}><span style={{ color: colorFor(c.subject).bar }}>●</span> {c.subject} {c.count}</span>)}
                  <span className="rounded-full px-3 py-1 bg-slate-100">No class {freeSlots}</span>
                </div>
              </section>
            </div>
          )}

          {view === "teacher" && <TeacherView state={state} sel={selTeacher} setSel={setSelTeacher} onPrint={(title: string) => printRoutine(title, "teacher")} />}
          {view === "subject" && <SubjectView state={state} sel={selSubject} setSel={setSelSubject} />}
          {view === "room" && <RoomView state={state} sel={selRoom} setSel={setSelRoom} />}
          {view === "whole" && (
            <div className="bg-white rounded-2xl p-5">
              <h1 className="text-2xl font-bold mb-1">Whole school — {active?.year} · {active?.label}</h1>
              <p className="text-sm text-slate-500 mb-4">Print / PDF: use your browser print dialog.</p>
              {state.classes.map(c => (
                <div key={c.id} className="mb-6 break-inside-avoid whole-class-print">
                  <h2 className="font-bold text-lg mb-2">Class {displayClass(c.name)}{c.formTeacher ? ` · Form teacher ${c.formTeacher}` : ""}</h2>
                  <Grid rows={classRows(c.id)} schoolOver={!entries.some(e => e.classId === c.id && (e.period === 6 || e.period === 7) && e.subject)} />
                </div>
              ))}
            </div>
          )}
          {view === "proxy" && <ProxyView state={state} update={update} onPrint={(title: string) => printRoutine(title, "leave")} />}
          {view === "form" && <FormView state={state} setView={setView} />}
          {view === "principal" && <PrincipalView state={state} update={update} setView={(v) => { if (v === "create") setCreateAutoStart(true); setView(v); }} />}
          {view === "coordinator" && <CoordinatorView state={state} />}
          {view === "create" && <CreateView state={state} update={update} setEntry={setEntry} openEditor={openEditor} dragMsg={dragMsg} setDragMsg={setDragMsg} moveEntry={moveEntry} classRows={classRows} startOpen={createAutoStart} />}
          {view === "reports" && <ReportsView state={state} update={update} />}
          {view === "manage" && <ManageView state={state} update={update} />}
        </main>
      </div>

      {/* Mobile bottom bar: 4 main views + More. Replaces the sideways-scrolling tabs. */}
      <nav className="no-print md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t flex shadow-[0_-2px_10px_rgba(0,0,0,0.06)]">
        {([
          { id: "class" as View, label: "Class", icon: "📅" },
          { id: "teacher" as View, label: "Teacher", icon: "👤" },
          { id: "proxy" as View, label: "Free", icon: "🔄" },
          { id: "create" as View, label: "Edit", icon: "✏️" },
        ]).map(b => (
          <button key={b.id} onClick={() => { if (b.id === "create") setCreateAutoStart(true); setMoreOpen(false); setView(b.id); }} className={`flex-1 py-2.5 text-center ${view === b.id ? "text-green-800 font-bold" : "text-slate-500"}`}>
            <span className="block text-lg leading-none">{b.icon}</span><span className="block text-[11px] mt-1">{b.label}</span>
          </button>
        ))}
        <button onClick={() => setMoreOpen(true)} className="flex-1 py-2.5 text-center text-slate-500">
          <span className="block text-lg leading-none">☰</span><span className="block text-[11px] mt-1">More</span>
        </button>
      </nav>
      {moreOpen && (
        <div className="no-print md:hidden fixed inset-0 z-40 bg-black/40" onClick={() => setMoreOpen(false)}>
          <div className="absolute bottom-0 left-0 right-0 bg-white rounded-t-2xl p-4 max-h-[70vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-2"><h2 className="font-bold text-lg">All views</h2><button onClick={() => setMoreOpen(false)} className="text-xl px-2">×</button></div>
            {nav.map(g => (
              <div key={g.group} className="mb-3">
                <div className="text-[11px] tracking-wider text-slate-400 font-semibold mb-1">{g.group}</div>
                {g.items.map(it => (
                  <button key={it.id} onClick={() => goView(it.id)} className={`w-full text-left px-3 py-2.5 rounded-lg mb-1 flex justify-between ${view === it.id ? "bg-green-100 font-semibold text-green-900" : "hover:bg-slate-100"}`}>
                    <span>{it.label}</span>{it.badge && <span className="bg-amber-100 text-amber-800 text-xs rounded-full px-2 py-0.5">{it.badge}</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end md:items-center justify-center p-3" onClick={closeEditor}>
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start"><h2 className="font-bold text-lg">{displayClass(state.classes.find(c => c.id === editing.classId)?.name || "")} · {DAYS[editing.day]} · P{editing.period}</h2><button onClick={closeEditor} className="text-xl px-2">×</button></div>
            {edEntry && edMapping.length > 0 && !edMapping.some(m => m.subject === edEntry.subject) && <p className="text-amber-700 bg-amber-50 rounded-lg p-2 text-sm mt-2">This period currently has {edEntry.subject} with {edEntry.teacher}, which is not in {displayClass(state.classes.find(c => c.id === editing.classId)?.name || "")}&apos;s saved mapping.</p>}
            <label className="block text-sm font-semibold mt-3">1 · Subject — set first</label>
            <select className="w-full border rounded-lg px-2 py-2 mt-1" value={edSubject} onChange={e => { const s = e.target.value; setEdSubject(s); const t = edMapping.find(m => m.subject === s)?.teacher; setEdTeacher(t || ""); }}>
              <option value="">— Choose a subject —</option>
              {edSubjects.map(s => <option key={s} value={s}>{s}{edMapping.find(m => m.subject === s) ? ` (${edMapping.find(m => m.subject === s)?.periodsPerWeek}/week)` : ""}</option>)}
            </select>
            {!edMapping.length && <p className="text-xs text-slate-500 mt-1">No saved mapping for this class yet — create it in Manage → Class subjects &amp; mapping first.</p>}
            <label className="block text-sm font-semibold mt-3">2 · Teacher — for that subject</label>
            <select className="w-full border rounded-lg px-2 py-2 mt-1" value={edTeacher} onChange={e => setEdTeacher(e.target.value)}>
              <option value="">No teacher</option>
              {edMappedTeacher && <option value={edMappedTeacher}>{edMappedTeacher} — mapped for {edSubject}</option>}
              {state.teachers.filter(t => t !== edMappedTeacher).map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            {edMappedTeacher && edTeacher === edMappedTeacher && <p className="text-xs text-green-700 mt-1">{edMappedTeacher} is the teacher mapped for {edSubject} in {displayClass(state.classes.find(c => c.id === editing.classId)?.name || "")}.</p>}
            {edEntry?.teacher && (
              <div className="mt-3">
                <div className="text-sm font-semibold">3 · Replace teacher</div>
                <p className="text-xs text-slate-500 mt-1">Now: <b>{edEntry.teacher}</b>. Tap a free teacher below to replace them in this period, or pick any teacher in step 2.</p>
                {edAvailable.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{edAvailable.slice(0, 12).map(t => <button key={t} className="bg-green-50 border rounded-full px-3 py-1.5 text-sm font-semibold" onClick={() => setEdTeacher(t)}>{t}</button>)}</div>}
                {edAvailable.length === 0 && <p className="text-xs text-slate-500 mt-1">No teacher is free in this period — pick any teacher in step 2, or move the period.</p>}
                {edTeacher && edTeacher !== edEntry.teacher && (
                  <label className="flex gap-2 items-start border rounded-lg px-3 py-2 mt-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={replaceAll} onChange={e => setReplaceAll(e.target.checked)} />
                    <span>Also replace {edEntry.teacher} with {edTeacher} in every other period of this class this week</span>
                  </label>
                )}
              </div>
            )}
            <label className="block text-sm font-semibold mt-3">Room</label>
            <input className="w-full border rounded-lg px-2 py-2 mt-1" value={edRoom} onChange={e => setEdRoom(e.target.value)} placeholder="e.g. Room 12 (optional)" />
            {edBusy && <div className="bg-red-50 border border-red-200 rounded-xl p-3 mt-3 text-sm"><b>{edTeacher} already teaches {edBusy.entries.map(x => displayClass(state.classes.find(c => c.id === x.classId)?.name || "")).join(", ")} ({edBusy.entries[0]?.subject}) in this period — saving will double-book them.</b><div className="mt-2 flex flex-wrap gap-2">{edAvailable.map(t => <button key={t} className="bg-white border rounded-full px-3 py-1" onClick={() => setEdTeacher(t)}>{t}</button>)}</div></div>}
            {!edEntry?.teacher && !edBusy && edAvailable.length > 0 && <div className="mt-3 text-sm"><b>Available teachers in this period ({DAYS[editing.day]} · P{editing.period}) — tap to pick</b><div className="mt-2 flex flex-wrap gap-2">{edAvailable.slice(0, 12).map(t => <button key={t} className="bg-green-50 border rounded-full px-3 py-1" onClick={() => setEdTeacher(t)}>{t}</button>)}</div></div>}
            {edRepeat && <p className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-sm mt-3">⚠ {edSubject} already appears {edRepeat.count}× in this class on {DAYS[editing.day]} — same-day repeat.</p>}
            {edLimit !== null && edCount >= edLimit && <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mt-3 text-sm"><b>{edSubject} already has {edCount} periods this week — its max weekly count is {edLimit}. Saving takes it to {edCount + 1}, over the limit.</b><div className="mt-2"><b>Classes with {edSubject} this week</b>{edClassesWith.map(c => <div key={c.name} className="flex justify-between"><span>{displayClass(c.name)}</span><span>{c.count}</span></div>)}</div></div>}
            <div className="sticky bottom-0 bg-white pt-3 mt-4 flex flex-wrap gap-2">
              <button className="flex-1 bg-green-800 text-white rounded-lg py-2.5 font-semibold min-w-[120px]" onClick={() => { const oldTeacher = edEntry?.teacher || ""; setEntry(editing.classId, editing.day, editing.period, edSubject, edTeacher, edRoom); if (replaceAll && oldTeacher && edTeacher && edTeacher !== oldTeacher) update(s => { s.entries.forEach(en => { if (en.versionId === s.activeVersionId && en.classId === editing.classId && en.teacher === oldTeacher && !(en.day === editing.day && en.period === editing.period)) en.teacher = edTeacher; }); return s; }); closeEditor(); }}>Save</button>
              <button className="border rounded-lg px-4 py-2.5" onClick={closeEditor}>Cancel</button>
              <button className={`border rounded-lg px-4 py-2.5 font-semibold ${confirmDelete ? "bg-red-600 text-white border-red-600" : "text-red-600"}`} onClick={() => { if (confirmDelete) { setEntry(editing.classId, editing.day, editing.period, "", "", ""); closeEditor(); } else { setConfirmDelete(true); setTimeout(() => setConfirmDelete(false), 3000); } }}>{confirmDelete ? "Tap again to delete" : "Delete period"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ dot, title, sub }: { dot: string; title: string; sub: string }) {
  return <div className="border rounded-xl p-3"><div className="flex gap-2 items-start"><span className={`w-2.5 h-2.5 rounded-full mt-1.5 ${dot}`} /><div><div className="font-bold text-sm">{title}</div><div className="text-xs text-slate-500">{sub}</div></div></div></div>;
}

/* ---------- mobile day list: one day at a time, no sideways scroll ---------- */
function DayList({ cells, onEdit, onDelete, allowAdd = true, schoolOver }: {
  cells: { day: number; period: number; entry?: Entry; clash?: boolean; merged?: boolean }[][];
  onEdit?: (day: number, period: number) => void;
  onDelete?: (day: number, period: number) => void;
  allowAdd?: boolean;
  schoolOver?: boolean;
}) {
  const info = todayInfo();
  const [day, setDay] = useState(info.defaultDayIdx);
  const rows = cells[day] || [];
  return (
    <div className="md:hidden print-daylist">
      {!info.isSchoolDay && <p className="text-xs text-slate-500 mb-2">{todayNote()}</p>}
      <div className="flex gap-1.5 mb-3 overflow-x-auto pb-1">
        {DAYS.map((d, i) => (
          <button key={d} onClick={() => setDay(i)} className={`shrink-0 px-3.5 py-2 rounded-full text-sm font-semibold border ${day === i ? "bg-green-800 text-white border-green-800" : "bg-white"}`}>{d}</button>
        ))}
      </div>
      <div className="space-y-2">
        {rows.map((c, idx) => (
          <div key={c.period}>
            {idx === 3 && <div className="text-center text-[11px] font-semibold tracking-wide text-slate-400 py-1">— TIFFIN 10:45–11:00 —</div>}
            <DayRow c={c} day={day} onEdit={onEdit} onDelete={onDelete} allowAdd={allowAdd} schoolOver={schoolOver} />
          </div>
        ))}
      </div>
    </div>
  );
}
function DayRow({ c, day, onEdit, onDelete, allowAdd = true, schoolOver }: {
  c: { day: number; period: number; entry?: Entry; clash?: boolean; merged?: boolean };
  day: number; onEdit?: (day: number, period: number) => void; onDelete?: (day: number, period: number) => void; allowAdd?: boolean; schoolOver?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const e = c.entry;
  const p = PERIODS.find(x => x.n === c.period) || PERIODS[0];
  const editable = !!onEdit;
  if (!e || !e.subject) {
    const canAdd = editable && allowAdd;
    if (schoolOver && c.period >= 6) {
      return (
        <div className="w-full flex items-center gap-3 rounded-xl bg-slate-100 px-3 py-2.5">
          <span className="w-12 shrink-0 font-bold text-sm">{p.label}<span className="block text-[10px] font-normal text-slate-400">{p.time}</span></span>
          <span className="text-slate-400 text-sm">School over</span>
        </div>
      );
    }
    return (
      <button disabled={!canAdd} onClick={() => onEdit?.(day, c.period)} className="w-full flex items-center gap-3 rounded-xl border border-dashed border-slate-300 px-3 py-2.5 text-left disabled:opacity-70">
        <span className="w-12 shrink-0 font-bold text-sm">{p.label}<span className="block text-[10px] font-normal text-slate-400">{p.time}</span></span>
        <span className="text-slate-400 text-sm">{canAdd ? "+ Add period" : "Free"}</span>
      </button>
    );
  }
  const col = colorFor(e.subject);
  return (
    <div className="flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: c.clash ? "#fef2f2" : col.bg, borderLeft: `4px solid ${c.clash ? "#dc2626" : col.bar}` }}>
      <span className="w-12 shrink-0 font-bold text-sm">{p.label}<span className="block text-[10px] font-normal text-slate-500">{p.time}</span></span>
      <button className="flex-1 text-left min-w-0 disabled:cursor-default" disabled={!editable} onClick={() => onEdit?.(day, c.period)}>
        <div className="font-semibold text-sm truncate">{e.subject}</div>
        <div className="text-xs text-slate-600 truncate">{e.teacher || "No teacher"}{e.room ? ` · ${e.room}` : ""}</div>
        {c.merged && <div className="text-[11px] font-semibold text-green-700">Merged BV+EV</div>}
        {c.clash && <div className="text-[11px] font-semibold text-red-600">Clash · resolve</div>}
      </button>
      {editable && (
        <span className="flex gap-1 shrink-0">
          <button className="border rounded-lg px-2.5 py-1.5 text-xs bg-white font-semibold" onClick={() => onEdit?.(day, c.period)}>Edit</button>
          <button className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${confirming ? "bg-red-600 text-white" : "bg-white border text-red-600"}`} onClick={() => { if (confirming) { onDelete?.(day, c.period); setConfirming(false); } else { setConfirming(true); setTimeout(() => setConfirming(false), 3000); } }}>{confirming ? "Delete?" : "×"}</button>
        </span>
      )}
    </div>
  );
}

/* ---------- sub-views ---------- */
function TeacherView({ state, sel, setSel, onPrint }: { state: State; sel: string; setSel: (s: string) => void; onPrint: (title: string) => void }) {
  const es = entriesForVersion(state).filter(e => e.teacher === sel);
  const free = 35 - new Set(es.map(e => `${e.day}|${e.period}`)).size;
  const ver = state.versions.find(v => v.id === state.activeVersionId) || state.versions[0];
  const cells = DAYS.map((_, di) => PERIODS.map(p => ({ day: di, period: p.n, entry: es.find(x => x.day === di && x.period === p.n) })));
  const ref = useRef<HTMLDivElement>(null);
  const [sharing, setSharing] = useState(false);
  async function shareJpg() {
    setSharing(true);
    try { await downloadJpg(ref.current, `Teacher-${slug(sel)}-routine.jpg`); }
    catch { alert("Could not make the JPG — try Print / PDF instead."); }
    setSharing(false);
  }
  return (
    <div ref={ref} className="bg-white rounded-2xl p-5">
      <div className="flex gap-3 items-center flex-wrap"><h1 className="text-2xl font-bold">Teacher routine</h1>
        <select className="border rounded-lg px-2 py-2 no-print" value={sel} onChange={e => setSel(e.target.value)}>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select>
        <span className="text-slate-500 text-sm no-print">{es.length} periods / week · {free} free slots</span>
        <button className="border rounded-lg px-3 py-2 no-print" onClick={() => onPrint(`Teacher routine — ${sel} — ${ver?.year} · ${ver?.label}`)}>🖨 Print routine</button>
        <button className="border rounded-lg px-3 py-2 no-print" disabled={sharing} onClick={shareJpg}>📤 {sharing ? "Making JPG…" : "Share JPG"}</button></div>
      <p className="text-sm text-slate-500 mt-1">Subjects: {(state.teacherSubjects.find(t => t.teacher === sel)?.subjects || []).join(", ") || "—"}</p>
      {!todayInfo().isSchoolDay && <p className="text-xs text-slate-500 mt-1">{todayNote()}</p>}
      <DayList cells={cells} allowAdd={false} />
      <div className="overflow-x-auto mt-3 hidden md:block print-table"><table className="w-full min-w-[700px] border-separate" style={{ borderSpacing: 6 }}>
        <thead><tr><th className="text-left text-xs">Day</th>{PERIODS.map(p => <th key={p.n} className="text-left text-xs">{p.label}<div className="text-slate-400 font-normal">{p.time}</div></th>)}</tr></thead>
        <tbody>{DAYS.map((d, di) => <tr key={d}><td className={`rounded-lg px-2 py-3 text-sm font-semibold ${di === todayInfo().todayIdx ? "bg-green-800 text-white" : ""}`}>{d} {di === todayInfo().todayIdx ? <span className="block text-[10px] font-normal">Today</span> : ""}</td>{PERIODS.map(p => {
          const e = es.find(x => x.day === di && x.period === p.n);
          return <td key={p.n}>{e ? <div className="rounded-xl px-3 py-2 h-[62px]" style={{ background: colorFor(e.subject).bg, borderLeft: `4px solid ${colorFor(e.subject).bar}` }}><div className="font-semibold text-sm">{e.subject}</div><div className="text-xs text-slate-600">{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")}</div></div> : <div className="h-[62px] rounded-xl border border-dashed border-slate-200 text-xs text-slate-400 flex items-center justify-center">Free</div>}</td>;
        })}</tr>)}</tbody></table></div>
    </div>
  );
}
function SubjectView({ state, sel, setSel }: { state: State; sel: string; setSel: (s: string) => void }) {
  const subjects = [...new Set(entriesForVersion(state).map(e => e.subject))].sort();
  const es = entriesForVersion(state).filter(e => e.subject === sel);
  const classes = [...new Set(es.map(e => e.classId))].length;
  const teachers = [...new Set(es.map(e => e.teacher).filter(Boolean))];

  return (
    <div className="bg-white rounded-2xl p-5">
      <div className="flex gap-3 items-center flex-wrap"><h1 className="text-2xl font-bold">Subject routine</h1>
        <select className="border rounded-lg px-2 py-2" value={sel} onChange={e => setSel(e.target.value)}>{subjects.map(s => <option key={s} value={s}>{s}</option>)}</select>
        <span className="text-slate-500 text-sm">{es.length} periods · {classes} classes · {teachers.length} teachers</span></div>
      <div className="overflow-x-auto mt-3"><table className="w-full min-w-[700px] border-separate" style={{ borderSpacing: 6 }}>
        <thead><tr><th className="text-left text-xs">Day</th>{PERIODS.map(p => <th key={p.n} className="text-left text-xs">{p.label}</th>)}</tr></thead>
        <tbody>{DAYS.map((d, di) => <tr key={d}><td className="font-semibold text-sm">{d}</td>{PERIODS.map(p => {
          const list = es.filter(x => x.day === di && x.period === p.n);
          return <td key={p.n}>{list.length ? <div className="rounded-xl px-2 py-2 text-xs" style={{ background: colorFor(sel).bg }}>{list.map(e => <div key={e.id}>{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} · {e.teacher}</div>)}</div> : <div className="text-slate-300 text-center">—</div>}</td>;
        })}</tr>)}</tbody></table></div>
    </div>
  );
}
function RoomView({ state, sel, setSel }: { state: State; sel: string; setSel: (s: string) => void }) {
  const rooms = [...new Set(entriesForVersion(state).map(e => e.room).filter(Boolean)), ...state.rooms];
  if (!rooms.length) return <div className="bg-white rounded-2xl p-5"><h1 className="text-2xl font-bold">Room routine</h1><p className="text-slate-500 mt-2">No rooms set yet. Add a room in Manage → Step 1, or set a room on a period in Create routine. Room clashes will be flagged here and in the Principal view.</p></div>;
  const es = entriesForVersion(state).filter(e => e.room === sel);
  return (
    <div className="bg-white rounded-2xl p-5">
      <div className="flex gap-3 items-center flex-wrap"><h1 className="text-2xl font-bold">Room routine</h1>
        <select className="border rounded-lg px-2 py-2" value={sel || rooms[0]} onChange={e => setSel(e.target.value)}>{rooms.map(r => <option key={r} value={r}>{r}</option>)}</select>
        <span className="text-slate-500 text-sm">{es.length} periods / week</span></div>
      <div className="overflow-x-auto mt-3"><table className="w-full min-w-[700px] border-separate" style={{ borderSpacing: 6 }}>
        <thead><tr><th className="text-left text-xs">Day</th>{PERIODS.map(p => <th key={p.n} className="text-left text-xs">{p.label}</th>)}</tr></thead>
        <tbody>{DAYS.map((d, di) => <tr key={d}><td className="font-semibold text-sm">{d}</td>{PERIODS.map(p => {
          const e = es.find(x => x.day === di && x.period === p.n);
          return <td key={p.n}>{e ? <div className="rounded-xl px-2 py-2 text-xs" style={{ background: colorFor(e.subject).bg }}><b>{e.subject}</b><br />{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} · {e.teacher}</div> : <div className="text-slate-300 text-center">—</div>}</td>;
        })}</tr>)}</tbody></table></div>
    </div>
  );
}
const toISODate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Most recent school day (Sun–Thu) on or before today. */
function recentSchoolDay(): string { const d = new Date(); while (d.getDay() === 5 || d.getDay() === 6) d.setDate(d.getDate() - 1); return toISODate(d); }
/** Most recent date with this weekday (0 = Sun … 4 = Thu). */
function dateForWeekday(idx: number): string { const d = new Date(); while (d.getDay() !== idx) d.setDate(d.getDate() - 1); return toISODate(d); }
/** Routine day index for a calendar date, or -1 on Fri/Sat. */
function dayIdxOf(dateStr: string): number { const g = new Date(dateStr + "T12:00:00").getDay(); return g >= 0 && g <= 4 ? g : -1; }

function ProxyView({ state, update, onPrint }: { state: State; update: (fn: (s: State) => State) => void; onPrint: (title: string) => void }) {
  const [tab, setTab] = useState<"find" | "log" | "leave">("find");
  const [day, setDay] = useState(2); const [period, setPeriod] = useState(3); const [needClass, setNeedClass] = useState("");
  const free = freeTeachers(state, day, period);
  const busy = busyTeachers(state, day, period);
  const unstaffed = entriesForVersion(state).filter(e => e.day === day && e.period === period && !e.teacher);
  const needSubject = unstaffed.find(e => String(e.classId) === needClass)?.subject || unstaffed[0]?.subject || "";
  const best = free.filter(t => (state.teacherSubjects.find(x => x.teacher === t)?.subjects || []).includes(needSubject));

  // --- proxy log ---
  const now = new Date();
  const [logYear, setLogYear] = useState(now.getFullYear());
  const [logMonth, setLogMonth] = useState(now.getMonth());
  const [showForm, setShowForm] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(0);
  const [fDate, setFDate] = useState(recentSchoolDay());
  const [fClass, setFClass] = useState(state.classes[0]?.id || 1);
  const [fPeriod, setFPeriod] = useState(1);
  const [fSubject, setFSubject] = useState("");
  const [fAbsent, setFAbsent] = useState("");
  const [fCover, setFCover] = useState("");
  const [fNote, setFNote] = useState("");
  const fDay = dayIdxOf(fDate);
  const routineEntry = fDay >= 0 ? entryAt(state, fClass, fDay, fPeriod) : undefined;
  // Prefill subject + absent teacher from the routine whenever the form opens
  // or the slot changes. (showForm must be a dependency: opening the form
  // alone does not change the date/class/period, so without it the fields
  // stayed blank on first open even though the hint showed the routine.)
  useEffect(() => {
    if (!showForm) return;
    setFSubject(routineEntry?.subject || "");
    setFAbsent(routineEntry?.teacher || "");
  }, [showForm, fDate, fClass, fPeriod]);
  function shiftMonth(delta: number) { let y = logYear, m = logMonth + delta; while (m < 0) { m += 12; y--; } while (m > 11) { m -= 12; y++; } setLogYear(y); setLogMonth(m); }
  const monthName = new Date(logYear, logMonth, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const counts = proxyCountsForMonth(state, logYear, logMonth);
  const logEntries = proxyLogForMonth(state, logYear, logMonth);
  const total = logEntries.length;
  const avg = total ? total / state.teachers.length : 0;
  const maxCount = counts[0]?.count || 0;
  function quickLog(cover: string, slot?: { date: string; classId: number; period: number }) {
    if (slot) {
      setFDate(slot.date); setFClass(slot.classId); setFPeriod(slot.period);
    } else {
      const entry = needClass ? unstaffed.find(e => String(e.classId) === needClass) : unstaffed[0];
      setFDate(dateForWeekday(day));
      setFClass(entry ? entry.classId : (state.classes[0]?.id || 1));
      setFPeriod(period);
    }
    setFCover(cover); setFNote("");
    setSavedMsg("");
    setShowForm(true); setTab("log");
  }
  // --- teacher leave ---
  const [markTeacher, setMarkTeacher] = useState(state.teachers[0] || "");
  const [markDate, setMarkDate] = useState(recentSchoolDay());
  const [leaveDate, setLeaveDate] = useState(recentSchoolDay());
  const [leaveTeacher, setLeaveTeacher] = useState("");
  const onLeaveToday = leavesForDate(state, leaveDate);
  const selLeave = onLeaveToday.includes(leaveTeacher) ? leaveTeacher : (onLeaveToday[0] || "");
  const leaveDayIdx = dayIdxOf(leaveDate);
  const leaveEntries = selLeave && leaveDayIdx >= 0 ? entriesForVersion(state).filter(e => e.teacher === selLeave && e.day === leaveDayIdx).sort((a, b) => a.period - b.period) : [];
  function markLeave() {
    if (!markTeacher || !markDate) return;
    update(s => {
      if (!s.teacherLeave) s.teacherLeave = [];
      if (s.teacherLeave.some(l => l.teacher === markTeacher && l.date === markDate)) return s;
      s.teacherLeave.push({ id: Math.max(0, ...s.teacherLeave.map(l => l.id)) + 1, teacher: markTeacher, date: markDate });
      return s;
    });
    setLeaveDate(markDate); setLeaveTeacher(markTeacher);
  }
  function removeLeave(id: number) {
    update(s => { s.teacherLeave = (s.teacherLeave || []).filter(l => l.id !== id); return s; });
  }
  function saveCover() {
    if (!fClass || !fCover) return;
    update(s => {
      if (!s.proxyLog) s.proxyLog = [];
      s.proxyLog.push({ id: Math.max(0, ...s.proxyLog.map(e => e.id)) + 1, date: fDate, day: fDay, period: fPeriod, classId: fClass, subject: fSubject, absentTeacher: fAbsent, coverTeacher: fCover, note: fNote.trim() });
      return s;
    });
    setSavedMsg(`Logged — ${fCover} covered ${displayClass(state.classes.find(c => c.id === fClass)?.name || "")} ${fSubject || ""} on ${formatDMY(fDate)}.`);
    setShowForm(false);
  }

  // --- on-leave day: print + share JPG (same routine card as TeacherView) ---
  const leaveRef = useRef<HTMLDivElement>(null);
  const [sharingLeave, setSharingLeave] = useState(false);
  const leaveTitle = selLeave ? `On leave — ${selLeave} — ${formatWeekdayDMY(leaveDate)}` : "";
  async function shareLeaveJpg() {
    setSharingLeave(true);
    try { await downloadJpg(leaveRef.current, `On-leave-${slug(selLeave)}-${leaveDate}.jpg`); }
    catch { alert("Could not make the JPG — try Print / PDF instead."); }
    setSharingLeave(false);
  }

  // --- on-leave day as a column grid: one cell per period, cover names inside ---
  function leaveCell(p: { n: number; label: string; time: string }) {
    const e = leaveEntries.find(x => x.period === p.n);
    if (!e) return <td key={p.n}><div className="w-full rounded-xl border border-dashed border-slate-300 text-slate-400 text-xs flex items-center justify-center" style={{ minHeight: 96 }}>Free</div></td>;
    const cands = coverCandidates(state, leaveDayIdx, e.period, e.subject, leaveDate);
    const col = colorFor(e.subject);
    return (
      <td key={p.n}>
        <div className="rounded-xl px-2 py-2" style={{ background: col.bg, borderLeft: `4px solid ${col.bar}`, minHeight: 96 }}>
          <div className="font-semibold text-xs">{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")}</div>
          <div className="font-semibold text-sm">{e.subject}</div>
          {cands.best.length > 0 && (
            <div className="mt-1">
              <div className="text-[11px] font-bold text-green-800">May cover — Best:</div>
              <div className="flex flex-wrap gap-1 mt-0.5">{cands.best.map(t => <span key={t} className="inline-flex items-center gap-1 bg-green-100 rounded-full pl-2 pr-1 py-0.5"><button onClick={() => quickLog(t, { date: leaveDate, classId: e.classId, period: e.period })} className="leave-cover-btn text-[11px] font-semibold hover:bg-green-200">{t} · Log cover</button><NotifyButton slot={{ coverTeacher: t, absentTeacher: selLeave, className: displayClass(state.classes.find(c => c.id === e.classId)?.name || ""), subject: e.subject, date: leaveDate, period: e.period }} contact={(state.teacherContacts || {})[t]} /></span>)}<span className="hidden print:inline text-[11px]">{cands.best.join(", ")}</span></div>
            </div>
          )}
          {cands.others.length > 0 && (
            <div className="mt-1">
              <div className="text-[11px] font-semibold text-slate-600">Also free:</div>
              <div className="flex flex-wrap gap-1 mt-0.5">{cands.others.map(t => <span key={t} className="inline-flex items-center gap-1 border rounded-full pl-2 pr-1 py-0.5"><button onClick={() => quickLog(t, { date: leaveDate, classId: e.classId, period: e.period })} className="leave-cover-btn text-[11px] hover:bg-slate-50">{t} · Log cover</button><NotifyButton slot={{ coverTeacher: t, absentTeacher: selLeave, className: displayClass(state.classes.find(c => c.id === e.classId)?.name || ""), subject: e.subject, date: leaveDate, period: e.period }} contact={(state.teacherContacts || {})[t]} /></span>)}<span className="hidden print:inline text-[11px]">{cands.others.join(", ")}</span></div>
            </div>
          )}
          {cands.best.length === 0 && cands.others.length === 0 && <p className="text-[11px] text-slate-500 mt-1">No teacher free</p>}
        </div>
      </td>
    );
  }

  return (
    <div className="bg-white rounded-2xl p-5">
      <h1 className="text-2xl font-bold">Free teachers &amp; proxy</h1>
      <div className="flex gap-2 mt-3 no-print hide-on-leave-print">
        <button className={`px-4 py-2 rounded-lg font-semibold ${tab === "find" ? "bg-green-800 text-white" : "border"}`} onClick={() => setTab("find")}>Find a cover</button>
        <button className={`px-4 py-2 rounded-lg font-semibold ${tab === "log" ? "bg-green-800 text-white" : "border"}`} onClick={() => setTab("log")}>Proxy log {total > 0 && <span className="ml-1 bg-amber-100 text-amber-800 text-xs rounded-full px-2 py-0.5">{total} this month</span>}</button>
        <button className={`px-4 py-2 rounded-lg font-semibold ${tab === "leave" ? "bg-green-800 text-white" : "border"}`} onClick={() => setTab("leave")}>On leave {onLeaveToday.length > 0 && <span className="ml-1 bg-amber-100 text-amber-800 text-xs rounded-full px-2 py-0.5">{onLeaveToday.length} today</span>}</button>
      </div>

      {tab === "find" && (
        <div>
          <p className="text-sm text-slate-500 mt-3">Pick a day and period to see who is free to cover.</p>
          <div className="flex gap-2 mt-3 flex-wrap">
            <select className="border rounded-lg px-2 py-2" value={day} onChange={e => setDay(Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
            <select className="border rounded-lg px-2 py-2" value={period} onChange={e => setPeriod(Number(e.target.value))}>{PERIODS.map(p => <option key={p.n} value={p.n}>{p.label} {p.time}</option>)}</select>
            <select className="border rounded-lg px-2 py-2" value={needClass} onChange={e => setNeedClass(e.target.value)}>
              <option value="">Cover for… (unstaffed class)</option>
              {unstaffed.map(e => <option key={e.id} value={e.classId}>{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} · {e.subject}</option>)}
            </select>
          </div>
          {needSubject && <div className="mt-4"><h2 className="font-bold">Best cover — teaches {needSubject}</h2><div className="flex flex-wrap gap-2 mt-2">{best.length ? best.map(t => { const slotEntry = needClass ? unstaffed.find(e => String(e.classId) === needClass) : unstaffed[0]; return <span key={t} className="inline-flex items-center gap-1 bg-green-100 rounded-full pl-3 pr-1 py-1 text-sm font-semibold"><span>{t}</span><button onClick={() => quickLog(t)} className="hover:underline">· Log cover</button><NotifyButton slot={{ coverTeacher: t, absentTeacher: slotEntry?.teacher || "", className: displayClass(state.classes.find(c => c.id === (slotEntry?.classId || 1))?.name || ""), subject: needSubject, date: dateForWeekday(day), period }} contact={(state.teacherContacts || {})[t]} /></span>; }) : <span className="text-slate-500 text-sm">No free teacher assigned to {needSubject}.</span>}</div></div>}
          <div className="grid md:grid-cols-2 gap-4 mt-4">
            <div><h2 className="font-bold text-green-700">Free ({free.length})</h2><ul className="mt-2 space-y-1">{free.map(t => { const slotEntry = needClass ? unstaffed.find(e => String(e.classId) === needClass) : unstaffed[0]; return <li key={t} className="border rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-2"><span>{t} <span className="text-slate-400">· {(state.teacherSubjects.find(x => x.teacher === t)?.subjects || []).join(", ")}</span></span><span className="flex items-center gap-2 shrink-0"><NotifyButton slot={{ coverTeacher: t, absentTeacher: slotEntry?.teacher || "", className: displayClass(state.classes.find(c => c.id === (slotEntry?.classId || 1))?.name || ""), subject: needSubject, date: dateForWeekday(day), period }} contact={(state.teacherContacts || {})[t]} /><button onClick={() => quickLog(t)} className="shrink-0 text-green-800 underline text-xs">Log cover</button></span></li>; })}</ul></div>
            <div><h2 className="font-bold text-red-600">Busy ({busy.length})</h2><ul className="mt-2 space-y-1">{busy.map(b => <li key={b.teacher} className="border rounded-lg px-3 py-2 text-sm">{b.teacher} — {b.entries.map(e => `${displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} ${e.subject}`).join(", ")}</li>)}</ul>
              <h2 className="font-bold mt-4">No teacher in this period ({unstaffed.length})</h2><ul className="mt-2 space-y-1">{unstaffed.map(e => <li key={e.id} className="border rounded-lg px-3 py-2 text-sm">{displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} · {e.subject}</li>)}</ul></div>
          </div>
        </div>
      )}

      {tab === "log" && (
        <div>
          <div className="flex flex-wrap gap-3 items-center mt-3">
            <button className="border rounded-lg px-3 py-2" onClick={() => shiftMonth(-1)}>‹</button>
            <h2 className="font-bold text-lg">{monthName}</h2>
            <button className="border rounded-lg px-3 py-2" onClick={() => shiftMonth(1)}>›</button>
            <span className="text-slate-500 text-sm">{total} cover{total === 1 ? "" : "s"} this month · average {avg.toFixed(1)} per teacher</span>
            <button className="ml-auto bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => { setFDate(recentSchoolDay()); setFNote(""); setSavedMsg(""); setShowForm(v => !v); }}>{showForm ? "Close form" : "+ Log a cover"}</button>
          </div>
          {savedMsg && <p className="text-green-700 text-sm mt-2">{savedMsg}</p>}

          {showForm && (
            <div className="border rounded-xl p-4 mt-3 space-y-3">
              <div className="flex gap-2 flex-wrap">
                <label className="text-sm">Date <input type="date" className="border rounded-lg px-2 py-2 ml-1" value={fDate} onChange={e => setFDate(e.target.value)} /> <span className="text-xs text-slate-500">{formatWeekdayDMY(fDate)}</span></label>
                <label className="text-sm">Period <select className="border rounded-lg px-2 py-2 ml-1" value={fPeriod} onChange={e => setFPeriod(Number(e.target.value))}>{PERIODS.map(p => <option key={p.n} value={p.n}>{p.label} {p.time}</option>)}</select></label>
                <label className="text-sm">Class <select className="border rounded-lg px-2 py-2 ml-1" value={fClass} onChange={e => setFClass(Number(e.target.value))}>{state.classes.map(c => <option key={c.id} value={c.id}>{displayClass(c.name)}</option>)}</select></label>
              </div>
              <p className="text-xs text-slate-500">{fDay >= 0 ? `Routine: ${routineEntry?.subject || "—"} with ${routineEntry?.teacher || "no teacher"} — subject and absent teacher filled in from it.` : "Friday / Saturday — no school routine, so pick the subject and absent teacher yourself."}</p>
              <div className="flex gap-2 flex-wrap">
                <label className="text-sm">Subject <select className="border rounded-lg px-2 py-2 ml-1" value={fSubject} onChange={e => setFSubject(e.target.value)}><option value="">—</option>{SUBJECTS.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
                <label className="text-sm">Absent teacher <select className="border rounded-lg px-2 py-2 ml-1" value={fAbsent} onChange={e => setFAbsent(e.target.value)}><option value="">— unstaffed —</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                <label className="text-sm">Cover teacher <select className="border rounded-lg px-2 py-2 ml-1" value={fCover} onChange={e => setFCover(e.target.value)}><option value="">— pick —</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
                <label className="text-sm flex-1">Note <input className="border rounded-lg px-2 py-2 ml-1 w-full" value={fNote} onChange={e => setFNote(e.target.value)} placeholder="e.g. sick leave" /></label>
              </div>
              <div className="flex gap-2">
                <button disabled={!fClass || !fCover} onClick={saveCover} className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold disabled:opacity-50">Save cover</button>
                <button className="border rounded-lg px-4 py-2" onClick={() => setShowForm(false)}>Cancel</button>
              </div>
            </div>
          )}

          <h2 className="font-bold mt-5">Covers per teacher — {monthName}</h2>
          {total === 0 ? <p className="text-slate-500 text-sm mt-2">No covers logged this month yet.</p> : (
            <div className="mt-2 space-y-1">
              {counts.map(c => (
                <div key={c.teacher} className="flex items-center gap-2 text-sm">
                  <span className="w-24 shrink-0 font-semibold">{c.teacher}</span>
                  <div className="flex-1 h-3 bg-slate-100 rounded overflow-hidden"><div className="h-3 bg-green-700 rounded" style={{ width: `${maxCount ? (c.count / maxCount) * 100 : 0}%` }} /></div>
                  <span className="w-6 text-right font-bold">{c.count}</span>
                  {c.count === maxCount && c.count > avg && c.count > 0 && <span className="text-xs bg-amber-100 text-amber-800 rounded-full px-2 py-0.5">Highest load</span>}
                </div>
              ))}
            </div>
          )}

          <h2 className="font-bold mt-5">Log — {monthName} ({total})</h2>
          {total === 0 ? <p className="text-slate-500 text-sm mt-2">Nothing logged yet. Use “Log cover” next to a free teacher, or “+ Log a cover” above.</p> : (
            <ul className="mt-2 space-y-1">
              {logEntries.map(e => (
                <li key={e.id} className="border rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-2">
                  <span>
                    <b>{formatDMY(e.date)}</b>{e.day >= 0 ? ` · ${DAYS[e.day]}` : ""} · P{e.period} · {displayClass(state.classes.find(c => c.id === e.classId)?.name || "")} {e.subject ? `· ${e.subject}` : ""} — {e.absentTeacher ? `${e.absentTeacher} → ` : ""}<b>{e.coverTeacher}</b>{e.note ? ` · ${e.note}` : ""}
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <NotifyButton slot={{ coverTeacher: e.coverTeacher, absentTeacher: e.absentTeacher, className: displayClass(state.classes.find(c => c.id === e.classId)?.name || ""), subject: e.subject, date: e.date, period: e.period }} contact={(state.teacherContacts || {})[e.coverTeacher]} />
                    <button onClick={() => { if (confirmDelete === e.id) { update(s => { s.proxyLog = (s.proxyLog || []).filter(x => x.id !== e.id); return s; }); setConfirmDelete(0); } else setConfirmDelete(e.id); }} className="shrink-0 text-red-600 text-xs underline">{confirmDelete === e.id ? "Tap again to delete" : "×"}</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === "leave" && (
        <div>
          <p className="text-sm text-slate-500 mt-3 hide-on-leave-print">Mark a teacher on leave, then see their routine for that day with the teachers who could cover each period.</p>
          <div className="flex gap-2 flex-wrap mt-3 items-end hide-on-leave-print">
            <label className="text-sm">Teacher <select className="border rounded-lg px-2 py-2 ml-1" value={markTeacher} onChange={e => setMarkTeacher(e.target.value)}>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
            <label className="text-sm">Date <input type="date" className="border rounded-lg px-2 py-2 ml-1" value={markDate} onChange={e => setMarkDate(e.target.value)} /> <span className="text-xs text-slate-500">{formatWeekdayDMY(markDate)}</span></label>
            <button className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={markLeave}>Mark on leave</button>
          </div>
          {(state.teacherLeave || []).length > 0 && (
            <div className="mt-3 hide-on-leave-print">
              <h2 className="font-bold">Marked leave</h2>
              <ul className="mt-2 space-y-1">
                {[...(state.teacherLeave || [])].sort((a, b) => b.date.localeCompare(a.date) || a.teacher.localeCompare(b.teacher)).map(l => (
                  <li key={l.id} className="border rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-2">
                    <span>{l.teacher} — {formatWeekdayDMY(l.date)}</span>
                    <button className="shrink-0 text-red-600 underline text-xs" onClick={() => removeLeave(l.id)}>Remove</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-3 items-center mt-5">
            <h2 className="font-bold">Who can cover{selLeave ? ` — ${selLeave} · ${formatWeekdayDMY(leaveDate)}` : ""}</h2>
            {selLeave && leaveDayIdx >= 0 && (
              <>
                <button className="border rounded-lg px-3 py-2 no-print" onClick={() => onPrint(leaveTitle)}>🖨 Print routine</button>
                <button className="border rounded-lg px-3 py-2 no-print" disabled={sharingLeave} onClick={shareLeaveJpg}>📤 {sharingLeave ? "Making JPG…" : "Share JPG"}</button>
              </>
            )}
          </div>
          <div className="flex gap-2 flex-wrap mt-2 items-center hide-on-leave-print">
            <label className="text-sm">Date <input type="date" className="border rounded-lg px-2 py-2 ml-1" value={leaveDate} onChange={e => setLeaveDate(e.target.value)} /> <span className="text-xs text-slate-500">{formatWeekdayDMY(leaveDate)}</span></label>
            {onLeaveToday.length ? onLeaveToday.map(t => <button key={t} onClick={() => setLeaveTeacher(t)} className={`px-3 py-1.5 rounded-full text-sm font-semibold border ${selLeave === t ? "bg-green-800 text-white border-green-800" : "bg-white"}`}>{t}</button>) : <span className="text-slate-500 text-sm">No teacher marked on leave on this date.</span>}
          </div>
          {selLeave && leaveDayIdx < 0 && <p className="text-sm text-slate-500 mt-3">Friday / Saturday — no school routine on this date.</p>}
          {selLeave && leaveDayIdx >= 0 && (
            <div ref={leaveRef} className="leave-daylist leave-colgrid mt-3">
              <div className="font-bold text-sm mb-2">{selLeave} — {formatWeekdayDMY(leaveDate)}</div>
              {leaveEntries.length === 0 && <p className="text-sm text-slate-500">No periods for {selLeave} on {DAYS[leaveDayIdx]}.</p>}
              {leaveEntries.length > 0 && (
                <div className="overflow-x-auto print-table">
                  <table className="leave-colgrid-table w-full min-w-[880px] border-separate" style={{ borderSpacing: 6 }}>
                    <colgroup>
                      <col style={{ width: 64 }} />
                      {PERIODS.slice(0, 3).map(p => <col key={p.n} />)}
                      <col style={{ width: 30 }} />
                      {PERIODS.slice(3).map(p => <col key={p.n} />)}
                    </colgroup>
                    <thead><tr>
                      <th className="text-left text-xs text-slate-500">Day</th>
                      {PERIODS.slice(0, 3).map(p => <th key={p.n} className="text-left text-xs"><div className="font-semibold">{p.label}</div><div className="text-slate-400 font-normal">{p.time}</div></th>)}
                      <th className="leave-tiffin-th text-xs text-slate-400">Tiffin</th>
                      {PERIODS.slice(3).map(p => <th key={p.n} className="text-left text-xs"><div className="font-semibold">{p.label}</div><div className="text-slate-400 font-normal">{p.time}</div></th>)}
                    </tr></thead>
                    <tbody><tr>
                      <td className="rounded-lg px-2 py-3 text-sm font-semibold">{DAYS[leaveDayIdx]}<span className="block text-[10px] font-normal text-slate-500">{formatDMY(leaveDate)}</span></td>
                      {PERIODS.slice(0, 3).map(p => leaveCell(p))}
                      <td className="rounded-lg text-center text-[10px] text-slate-500" style={{ background: "repeating-linear-gradient(45deg,#eef2ee,#eef2ee 6px,#e2e8e2 6px,#e2e8e2 12px)", writingMode: "vertical-rl" }}>TIFFIN 10:45-11:00</td>
                      {PERIODS.slice(3).map(p => leaveCell(p))}
                    </tr></tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
function FormView({ state, setView }: { state: State; setView: (v: "principal") => void }) {
  return (
    <div className="bg-white rounded-2xl p-5">
      <h1 className="text-2xl font-bold">Form teachers</h1>
      <p className="text-sm text-slate-500">Per-class oversight for the Principal.</p>
      <div className="overflow-x-auto"><table className="w-full mt-3 text-sm min-w-[560px]"><thead><tr className="text-left border-b"><th className="py-2">Class</th><th>Form teacher</th><th>Periods / week</th><th>Unstaffed</th><th>Teachers in class</th></tr></thead>
        <tbody>{state.classes.map(c => {
          const es = entriesForVersion(state).filter(e => e.classId === c.id);
          return <tr key={c.id} className="border-b"><td className="py-2 font-semibold">{displayClass(c.name)}</td><td>{c.formTeacher || <span className="text-amber-600">Not assigned</span>}</td><td>{es.length}</td><td>{es.filter(e => !e.teacher).length}</td><td>{[...new Set(es.map(e => e.teacher).filter(Boolean))].join(", ")}</td></tr>;
        })}</tbody></table></div>
      <button className="mt-4 text-green-700 underline" onClick={() => setView("principal")}>Open Principal view →</button>
    </div>
  );
}
function PrincipalView({ state, update, setView }: { state: State; update: (fn: (s: State) => State) => void; setView: (v: "create") => void }) {
  const [day, setDay] = useState(2); const [period, setPeriod] = useState(3);
  const h = health(state);
  const clashes = h.clashes;
  return (
    <div className="space-y-4">
      <section className="bg-white rounded-2xl p-5">
        <div className="flex flex-wrap gap-3 items-center"><h1 className="text-2xl font-bold">Principal view</h1><span className="text-2xl font-bold text-red-600 border-4 border-pink-200 rounded-full w-12 h-12 flex items-center justify-center">{h.grade}</span><span className="text-slate-500">{h.score} / 100</span>
          <button className="ml-auto bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => setView("create")}>Improve — auto create</button></div>
        <div className="grid md:grid-cols-3 gap-3 mt-3">{h.deductions.map(d => <div key={d.label} className="border rounded-xl p-3"><div className="font-bold text-sm">{d.label}: {d.count}</div><div className="text-xs text-slate-500">{d.detail}</div><div className="text-xs text-red-600">−{d.points} points</div></div>)}</div>
      </section>
      <section className="bg-white rounded-2xl p-5">
        <h2 className="font-bold text-lg">Warnings &amp; suggestions</h2>
        {clashes.length === 0 && h.repeats.length === 0 && <p className="text-green-700 mt-2">✓ No clashes — no warnings.</p>}
        {clashes.map((g, i) => {
          const free = freeTeachers(state, g.day, g.period).filter(t => (state.teacherSubjects.find(x => x.teacher === t)?.subjects || []).includes(g.entries[0]?.subject || ""));
          return <div key={i} className="border border-red-200 bg-red-50 rounded-xl p-3 mt-2 text-sm"><b>{g.teacher} is double-booked {DAYS[g.day]} P{g.period}</b> — {g.entries.map(e => displayClass(state.classes.find(c => c.id === e.classId)?.name || "")).join(" + ")} ({g.entries[0]?.subject}). {free.length ? `Free teachers who teach ${g.entries[0]?.subject}: ${free.join(", ")}.` : "No free teacher for that subject — move a class, or allow the overlap in Manage → Overlap rules."}</div>;
        })}
        {h.repeats.slice(0, 8).map((r, i) => <div key={i} className="border border-amber-200 bg-amber-50 rounded-xl p-3 mt-2 text-sm"><b>{displayClass(state.classes.find(c => c.id === r.classId)?.name || "")}</b> has {r.subject} {r.count}× on {DAYS[r.day]}. Move the extra lesson to a day that class has no {r.subject}.</div>)}
      </section>
      <section className="bg-white rounded-2xl p-5">
        <h2 className="font-bold text-lg">Period-wise — who is teaching which class</h2>
        <div className="flex gap-2 mt-2"><select className="border rounded-lg px-2 py-2" value={day} onChange={e => setDay(Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
          <select className="border rounded-lg px-2 py-2" value={period} onChange={e => setPeriod(Number(e.target.value))}>{PERIODS.map(p => <option key={p.n} value={p.n}>{p.label} {p.time}</option>)}</select></div>
        <div className="overflow-x-auto"><table className="w-full mt-3 text-sm min-w-[520px]"><thead><tr className="text-left border-b"><th className="py-2">Class</th><th>Subject</th><th>Teacher</th><th>Room</th></tr></thead>
          <tbody>{state.classes.map(c => { const e = entryAt(state, c.id, day, period); return <tr key={c.id} className="border-b"><td className="py-2 font-semibold">{displayClass(c.name)}</td><td>{e?.subject || "—"}</td><td>{e?.teacher || <span className="text-red-600">No teacher</span>}</td><td>{e?.room || "—"}</td></tr>; })}</tbody></table></div>
      </section>
    </div>
  );
}
function CoordinatorView({ state }: { state: State }) {
  const [day, setDay] = useState(2);
  return (
    <div className="bg-white rounded-2xl p-5">
      <h1 className="text-2xl font-bold">Coordinator view</h1>
      <p className="text-sm text-slate-500">Period-wise class-teacher view for the Coordinator — separate from the Principal view.</p>
      <select className="border rounded-lg px-2 py-2 mt-3" value={day} onChange={e => setDay(Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
      <div className="overflow-x-auto mt-3"><table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left border-b"><th className="py-2">Class</th>{PERIODS.map(p => <th key={p.n}>{p.label}</th>)}</tr></thead>
        <tbody>{state.classes.map(c => <tr key={c.id} className="border-b">{[<td key="n" className="py-2 font-semibold">{displayClass(c.name)}</td>, ...PERIODS.map(p => { const e = entryAt(state, c.id, day, p.n); return <td key={p.n} className="py-2">{e ? <span><b>{e.subject}</b><br /><span className="text-slate-500">{e.teacher || "No teacher"}</span></span> : "—"}</td>; })]}</tr>)}</tbody></table></div>
    </div>
  );
}

/* ---------- Create routine ---------- */
function autoCreate(state: State, opts: { formP1: boolean; sameSlot: boolean; bvEv: boolean; timeOff: boolean }): { entries: Entry[]; unplaced: { classId: number; subject: string; teacher: string }[]; merged: number } {
  const vid = Math.max(0, ...state.versions.map(v => v.id)) + 1;
  const placed: Entry[] = []; const unplaced: { classId: number; subject: string; teacher: string }[] = [];
  let merged = 0; let id = Math.max(0, ...state.entries.map(e => e.id)) + 1;
  const ordered = [...state.classes].sort((a, b) => {
    const ra = state.priority.indexOf(a.id); const rb = state.priority.indexOf(b.id);
    return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb);
  });
  const busy = (teacher: string, day: number, period: number) => placed.some(e => e.teacher === teacher && e.day === day && e.period === period);
  const off = (teacher: string, day: number, period: number) => opts.timeOff && state.unavailable.some(u => u.teacher === teacher && u.day === day && u.period === period);
  const allowed = (teacher: string, subject: string, className: string, day: number, period: number) => {
    const o = state.overlap.find(x => x.teacher === teacher);
    if (o?.allowMultiple) return true;
    if (o?.subjects.includes(subject)) return true;
    if (opts.bvEv) {
      const sib = placed.find(e => e.day === day && e.period === period && e.subject === subject && e.teacher === teacher && isBvEvPair(className, state.classes.find(c => c.id === e.classId)?.name || ""));
      if (sib) { merged++; return true; }
    }
    return false;
  };
  for (const cls of ordered) {
    const reqs = state.mapping.filter(m => m.classId === cls.id);
    const rank = state.priority.indexOf(cls.id);
    for (const req of reqs) {
      const max = maxWeeklyFor(state, cls.id, req.subject) ?? req.periodsPerWeek;
      const want = Math.min(req.periodsPerWeek, max);
      // preferred period for same-slot rule: first free period for this subject
      let slotPeriod = -1;
      for (let count = 0; count < want; count++) {
        let placedOne = false;
        const periods = [...PERIODS].sort((a, b) => {
          const pa = rank === -1 ? a.n : a.n + rank; const pb = rank === -1 ? b.n : b.n + rank;
          return (opts.sameSlot && slotPeriod > 0 ? (a.n === slotPeriod ? -1 : 1) : 0) || pa - pb;
        });
        for (let d = 0; d < 5 && !placedOne; d++) for (const p of periods) {
          if (placed.some(e => e.classId === cls.id && e.day === d && e.period === p.n)) continue;
          if (opts.formP1 && p.n === 1 && cls.formTeacher && req.teacher !== cls.formTeacher) continue;
          if (opts.formP1 && p.n === 1 && cls.formTeacher && req.teacher === cls.formTeacher) { /* form teacher gets P1 first — prefer it */ }
          if (off(req.teacher, d, p.n)) continue;
          if (busy(req.teacher, d, p.n) && !allowed(req.teacher, req.subject, cls.name, d, p.n)) continue;
          if (opts.sameSlot && slotPeriod > 0 && p.n !== slotPeriod) continue;
          placed.push({ id: id++, versionId: vid, classId: cls.id, day: d, period: p.n, subject: req.subject, teacher: req.teacher, room: "" });
          if (opts.sameSlot && slotPeriod < 0) slotPeriod = p.n;
          placedOne = true; break;
        }
        if (!placedOne) unplaced.push({ classId: cls.id, subject: req.subject, teacher: req.teacher });
      }
    }
    // form teacher P1: if the form teacher teaches this class but has no P1, note is handled by the loop above (their subject is tried at P1 first via period order)
  }
  return { entries: placed, unplaced, merged };
}

function CreateView({ state, update, setEntry, openEditor, dragMsg, setDragMsg, moveEntry, classRows, startOpen }: {
  state: State; update: (fn: (s: State) => State) => void; setEntry: (c: number, d: number, p: number, s: string, t: string, r: string) => void;
  openEditor: (c: number, d: number, p: number) => void; dragMsg: string; setDragMsg: (s: string) => void;
  moveEntry: (e: Entry, d: number, p: number) => void;
  classRows: (classId: number) => { day: number; period: number; entry?: Entry; clash?: boolean; merged?: boolean }[][];
  startOpen?: boolean;
}) {
  // startOpen: the header "Edit routine" button opens the current routine
  // for editing straight away, instead of the "Create new" start screen.
  const [started, setStarted] = useState(!!startOpen);
  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const [clsId, setClsId] = useState(1);
  const [mapClass, setMapClass] = useState(1);
  const [preview, setPreview] = useState<{ entries: Entry[]; unplaced: { classId: number; subject: string; teacher: string }[]; merged: number } | null>(null);
  const [opts, setOpts] = useState({ formP1: true, sameSlot: true, bvEv: true, timeOff: true });
  const [newVersionLabel, setNewVersionLabel] = useState("Version 2");
  const mapRows = state.mapping.filter(m => m.classId === mapClass);
  const derived = useMemo(() => {
    if (mapRows.length) return mapRows;
    const by = new Map<string, { subject: string; teacher: string; count: number }>();
    for (const e of entriesForVersion(state)) if (e.classId === mapClass && e.subject) {
      const k = e.subject; const cur = by.get(k) || { subject: k, teacher: e.teacher, count: 0 }; cur.count++; by.set(k, cur);
    }
    return [...by.values()].map(x => ({ classId: mapClass, subject: x.subject, teacher: x.teacher, periodsPerWeek: x.count, maxWeekly: x.count }));
  }, [state, mapClass, mapRows]);
  const cls = state.classes.find(c => c.id === clsId) || state.classes[0];
  const liveClashes = clashGroups(state).filter(g => !g.merged).length;
  const liveRepeats = sameDayRepeats(state).length;
  if (!started) return (
    <div className="bg-white rounded-2xl p-8 text-center">
      <h1 className="text-2xl font-bold">Create routine</h1>
      <p className="text-slate-500 mt-2">Start a new routine — mapping first, then manual or auto-create.</p>
      <button className="mt-5 bg-green-800 text-white rounded-lg px-6 py-3 font-semibold" onClick={() => setStarted(true)}>Create new</button>
    </div>
  );
  return (
    <div className="space-y-4">
      <section className="bg-white rounded-2xl p-5">
        <div className="flex gap-2"><button className={`px-4 py-2 rounded-lg font-semibold ${mode === "manual" ? "bg-green-800 text-white" : "border"}`} onClick={() => setMode("manual")}>Manual</button><button className={`px-4 py-2 rounded-lg font-semibold ${mode === "auto" ? "bg-green-800 text-white" : "border"}`} onClick={() => setMode("auto")}>Auto create</button></div>
        <h2 className="font-bold text-lg mt-4">Class-subject mapping</h2>
        <div className="flex gap-2 mt-2 flex-wrap"><select className="border rounded-lg px-2 py-2" value={mapClass} onChange={e => setMapClass(Number(e.target.value))}>{state.classes.map(c => <option key={c.id} value={c.id}>{displayClass(c.name)}</option>)}</select>
          <span className="text-sm text-slate-500 self-center">{derived.reduce((a, m) => a + m.periodsPerWeek, 0)} of 35 periods in the week.</span></div>
        <div className="overflow-x-auto"><table className="w-full mt-3 text-sm min-w-[640px]"><thead><tr className="text-left border-b"><th className="py-2">1 · Subject</th><th>2 · Teacher</th><th>3 · Periods / week</th><th>Overlap — this subject</th><th>Multiple classes — any subject</th></tr></thead>
          <tbody>{derived.map((m, i) => {
            const ov = state.overlap.find(o => o.teacher === m.teacher);
            return <tr key={i} className="border-b"><td className="py-2 font-semibold">{m.subject}</td>
              <td><select className="border rounded px-1 py-1" value={m.teacher} onChange={e => update(s => { const r = s.mapping.find(x => x.classId === mapClass && x.subject === m.subject); if (r) r.teacher = e.target.value; else s.mapping.push({ classId: mapClass, subject: m.subject, teacher: e.target.value, periodsPerWeek: m.periodsPerWeek, maxWeekly: m.maxWeekly }); return s; })}>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></td>
              <td><input type="number" min={0} max={7} className="border rounded px-2 py-1 w-16" value={m.periodsPerWeek} onChange={e => update(s => { const r = s.mapping.find(x => x.classId === mapClass && x.subject === m.subject); if (r) { r.periodsPerWeek = Number(e.target.value); r.maxWeekly = Math.max(r.maxWeekly, Number(e.target.value)); } return s; })} /></td>
              <td><button className={`rounded-full px-3 py-1 text-xs ${ov?.subjects.includes(m.subject) ? "bg-green-100 text-green-800" : "bg-slate-100"}`} onClick={() => update(s => { const o = s.overlap.find(x => x.teacher === m.teacher); if (o) { o.subjects = o.subjects.includes(m.subject) ? o.subjects.filter(x => x !== m.subject) : [...o.subjects, m.subject]; } else s.overlap.push({ teacher: m.teacher, subjects: [m.subject], allowMultiple: false }); return s; })}>{ov?.subjects.includes(m.subject) ? "Allowed" : "Not allowed"}</button></td>
              <td><button className={`rounded-full px-3 py-1 text-xs ${ov?.allowMultiple ? "bg-green-100 text-green-800" : "bg-slate-100"}`} onClick={() => update(s => { const o = s.overlap.find(x => x.teacher === m.teacher); if (o) o.allowMultiple = !o.allowMultiple; else s.overlap.push({ teacher: m.teacher, subjects: [], allowMultiple: true }); return s; })}>{ov?.allowMultiple ? "Allowed" : "Not allowed"}</button></td></tr>;
          })}</tbody></table></div>
        <button className="mt-3 bg-green-800 text-white rounded-lg px-4 py-2 text-sm font-semibold" onClick={() => update(s => { for (const m of derived) { const ex = s.mapping.find(x => x.classId === mapClass && x.subject === m.subject); if (ex) Object.assign(ex, m); else s.mapping.push({ ...m }); } return s; })}>Save mapping for {displayClass(state.classes.find(c => c.id === mapClass)?.name || "")}</button>
        <div className="mt-4"><h3 className="font-bold">Priority classes — set in mapping</h3>
          <div className="flex flex-wrap gap-2 mt-2">{state.classes.map(c => <button key={c.id} onClick={() => update(s => { s.priority = s.priority.includes(c.id) ? s.priority.filter(x => x !== c.id) : [...s.priority, c.id]; return s; })} className={`rounded-full px-3 py-1 text-sm border ${state.priority.includes(c.id) ? "bg-green-800 text-white" : "bg-white"}`}>{displayClass(c.name)}{state.priority.includes(c.id) ? ` #${state.priority.indexOf(c.id) + 1}` : ""}</button>)}</div>
          <div className="flex gap-2 mt-2 flex-wrap">{state.priority.map((id, i) => <span key={id} className="bg-green-100 rounded-full px-3 py-1 text-sm">{i + 1}. {displayClass(state.classes.find(c => c.id === id)?.name || "")}
            <button className="ml-1" onClick={() => update(s => { if (i > 0) { const a = s.priority; [a[i - 1], a[i]] = [a[i], a[i - 1]]; } return s; })}>↑</button>
            <button onClick={() => update(s => { if (i < s.priority.length - 1) { const a = s.priority; [a[i + 1], a[i]] = [a[i], a[i + 1]]; } return s; })}>↓</button>
            <button className="ml-1" onClick={() => update(s => { s.priority = s.priority.filter(x => x !== id); return s; })}>×</button></span>)}</div>
        </div>
        <div className="mt-4"><h3 className="font-bold">Form teacher — class-wise</h3>
          <div className="grid md:grid-cols-3 gap-2 mt-2">{state.classes.map(c => <label key={c.id} className="flex justify-between border rounded-lg px-3 py-2 text-sm"><span>{displayClass(c.name)}</span><select value={c.formTeacher} onChange={e => update(s => { const x = s.classes.find(y => y.id === c.id); if (x) x.formTeacher = e.target.value; return s; })}><option value="">—</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></label>)}</div>
        </div>
      </section>

      {mode === "manual" && (
        <section className="bg-white rounded-2xl p-5">
          <div className="flex gap-3 items-center flex-wrap"><h2 className="font-bold text-lg">Manual creation — {displayClass(cls.name)}</h2>
            <select className="border rounded-lg px-2 py-2" value={clsId} onChange={e => setClsId(Number(e.target.value))}>{state.classes.map(c => <option key={c.id} value={c.id}>{displayClass(c.name)}</option>)}</select>
            <span className="text-sm text-slate-500">Live conditions: {liveClashes} double-bookings · {liveRepeats} same-day repeats · drag a period to move it (desktop) or tap to edit.</span></div>
          {dragMsg && <p className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-sm mt-2">{dragMsg}</p>}
          <div className="mt-2"><DayList cells={classRows(clsId)} onEdit={(d, p) => openEditor(clsId, d, p)} onDelete={(d, p) => setEntry(clsId, d, p, "", "", "")} /></div>
          <div className="overflow-x-auto mt-2 hidden md:block print-table"><table className="w-full min-w-[760px] border-separate" style={{ borderSpacing: 6 }}>
            <thead><tr><th className="text-left text-xs">Day</th>{PERIODS.slice(0, 3).map(p => <th key={p.n} className="text-left text-xs">{p.label}<div className="text-slate-400 font-normal">{p.time}</div></th>)}<th className="text-xs text-slate-400">Tiffin</th>{PERIODS.slice(3).map(p => <th key={p.n} className="text-left text-xs">{p.label}<div className="text-slate-400 font-normal">{p.time}</div></th>)}</tr></thead>
            <tbody>{classRows(clsId).map((row, di) => <tr key={di}><td className="font-semibold text-sm">{DAYS[di]}</td>
              {row.slice(0, 3).map(c => <ManualCell key={c.period} c={c} clsId={clsId} openEditor={openEditor} setDragMsg={setDragMsg} moveEntry={moveEntry} />)}
              <td className="rounded-lg text-center text-[10px] text-slate-500" style={{ background: "repeating-linear-gradient(45deg,#eef2ee,#eef2ee 6px,#e2e8e2 6px,#e2e8e2 12px)" }}>TIFFIN</td>
              {row.slice(3).map(c => <ManualCell key={c.period} c={c} clsId={clsId} openEditor={openEditor} setDragMsg={setDragMsg} moveEntry={moveEntry} />)}
            </tr>)}</tbody></table></div>
        </section>
      )}

      {mode === "auto" && (
        <section className="bg-white rounded-2xl p-5">
          <h2 className="font-bold text-lg">Auto create</h2>
          <div className="flex flex-wrap gap-3 mt-2 text-sm">
            {([["formP1", "Form teacher has the 1st period with their own class"], ["sameSlot", "Same subject, same period on all weekdays"], ["bvEv", "Allow BV + EV overlap (same grade, same subject)"], ["timeOff", "Respect teacher time-off + strict rules"]] as const).map(([k, label]) => (
              <label key={k} className="flex gap-2 items-center border rounded-lg px-3 py-2"><input type="checkbox" checked={opts[k]} onChange={e => setOpts({ ...opts, [k]: e.target.checked })} />{label}</label>
            ))}
          </div>
          <p className="text-sm text-slate-500 mt-2">Priority classes (in order): {state.priority.map(id => displayClass(state.classes.find(c => c.id === id)?.name || "")).join(" → ") || "none — set them above"}. Priority #1 gets the strongest pull to P1.</p>
          <div className="flex gap-2 mt-3"><input className="border rounded-lg px-2 py-2" value={newVersionLabel} onChange={e => setNewVersionLabel(e.target.value)} placeholder="New version label" />
            <button className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => setPreview(autoCreate(state, opts))}>Generate preview</button></div>
          {preview && <div className="mt-3 text-sm">
            <p><b>Preview:</b> placed {preview.entries.length} periods · {preview.unplaced.length} unplaced · {preview.merged} merged-class overlaps placed ({preview.merged} BV + EV).</p>
            {preview.unplaced.length > 0 && <ul className="mt-2 space-y-1">{preview.unplaced.slice(0, 20).map((u, i) => <li key={i} className="border rounded-lg px-3 py-1">{displayClass(state.classes.find(c => c.id === u.classId)?.name || "")} · {u.subject} · {u.teacher} — no free legal slot</li>)}</ul>}
            <button className="mt-3 bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => update(s => {
              const vid = Math.max(0, ...s.versions.map(v => v.id)) + 1;
              s.versions.push({ id: vid, year: 2026, label: newVersionLabel || `Version ${vid}`, isActive: true });
              s.versions.forEach(v => v.isActive = v.id === vid); s.activeVersionId = vid;
              const base = Math.max(0, ...s.entries.map(e => e.id));
              preview.entries.forEach((e, i) => s.entries.push({ ...e, id: base + i + 1, versionId: vid }));
              return s;
            })}>Save as new version</button>
          </div>}
        </section>
      )}
    </div>
  );
}
function ManualCell({ c, clsId, openEditor, setDragMsg, moveEntry }: { c: { day: number; period: number; entry?: Entry; clash?: boolean; merged?: boolean }; clsId: number; openEditor: (c: number, d: number, p: number) => void; setDragMsg: (s: string) => void; moveEntry: (e: Entry, d: number, p: number) => void }) {
  const [drag, setDrag] = useState(false);
  const e = c.entry;
  if (!e || !e.subject) return <td><button className="w-full h-[62px] rounded-xl border border-dashed border-slate-300 text-slate-400 text-xs" onClick={() => openEditor(clsId, c.day, c.period)} onDragOver={ev => ev.preventDefault()} onDrop={() => {}}>—</button></td>;
  const col = colorFor(e.subject);
  return <td><div draggable onDragStart={ev => { ev.dataTransfer.setData("text/plain", String(e.id)); (window as unknown as { __dragEntry?: Entry }).__dragEntry = e; }} onDragOver={ev => { ev.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={() => { const d = (window as unknown as { __dragEntry?: Entry }).__dragEntry; if (d) moveEntry(d, c.day, c.period); setDrag(false); }} onClick={() => openEditor(e.classId, c.day, c.period)} className={`rounded-xl px-3 py-2 h-[62px] cursor-move ${drag ? "ring-2 ring-green-500" : ""}`} style={{ background: c.clash ? "#fef2f2" : col.bg, borderLeft: `4px solid ${c.clash ? "#dc2626" : col.bar}` }}><div className="font-semibold text-sm">{e.subject}</div><div className="text-xs text-slate-600">{e.teacher}</div>{c.merged && <div className="text-[11px] font-semibold text-green-700">Merged BV+EV</div>}{c.clash && <div className="text-[11px] font-semibold text-red-600">Clash</div>}</div></td>;
}

/* ---------- Reports ---------- */
function ReportsView({ state, update }: { state: State; update: (fn: (s: State) => State) => void }) {
  const subjects = [...new Set(entriesForVersion(state).map(e => e.subject))].sort();
  return (
    <div className="space-y-4">
      <section className="bg-white rounded-2xl p-5"><h1 className="text-2xl font-bold">Reports</h1>
        <h2 className="font-bold mt-4">Class-wise weekly class count</h2>
        <div className="overflow-x-auto"><table className="w-full mt-2 text-sm min-w-[560px]"><thead><tr className="text-left border-b"><th className="py-2">Class</th><th>Periods / week</th><th>Staffed</th><th>No teacher</th><th>Free slots</th></tr></thead>
          <tbody>{state.classes.map(c => { const es = entriesForVersion(state).filter(e => e.classId === c.id); return <tr key={c.id} className="border-b"><td className="py-2 font-semibold">{displayClass(c.name)}</td><td>{es.length}</td><td>{es.filter(e => e.teacher).length}</td><td>{es.filter(e => !e.teacher).length}</td><td>{35 - es.length}</td></tr>; })}</tbody></table></div>
      </section>
      <section className="bg-white rounded-2xl p-5"><h2 className="font-bold">Class-wise weekly subject count</h2>
        <div className="overflow-x-auto mt-2"><table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left border-b"><th className="py-2">Class</th>{subjects.map(s => <th key={s} className="py-2">{s}</th>)}</tr></thead>
          <tbody>{state.classes.map(c => <tr key={c.id} className="border-b"><td className="py-2 font-semibold">{displayClass(c.name)}</td>{subjects.map(s => <td key={s} className="py-2 text-center">{entriesForVersion(state).filter(e => e.classId === c.id && e.subject === s).length || ""}</td>)}</tr>)}</tbody></table></div>
      </section>
      <section className="bg-white rounded-2xl p-5"><h2 className="font-bold">Subject-wise weekly limits</h2>
        <table className="w-full mt-2 text-sm"><thead><tr className="text-left border-b"><th className="py-2">Subject</th><th>Periods / week (all classes)</th><th>Max weekly count</th></tr></thead>
          <tbody>{subjects.map(s => { const lim = state.subjectLimits.find(l => l.subject === s); const total = subjectTotal(state, s); return <tr key={s} className="border-b"><td className="py-2 font-semibold">{s}</td><td>{total}</td><td><input type="number" className={`border rounded px-2 py-1 w-20 ${lim && total > lim.maxWeekly ? "border-red-500 bg-red-50" : ""}`} value={lim?.maxWeekly ?? ""} placeholder="—" onChange={e => update(st => { const ex = st.subjectLimits.find(l => l.subject === s); if (ex) ex.maxWeekly = Number(e.target.value); else st.subjectLimits.push({ subject: s, maxWeekly: Number(e.target.value) }); return st; })} />{lim && total > lim.maxWeekly && <span className="text-red-600 text-xs ml-2">Over limit by {total - lim.maxWeekly}</span>}</td></tr>; })}</tbody></table>
      </section>
    </div>
  );
}

/* ---------- Manage ---------- */
function ManageView({ state, update }: { state: State; update: (fn: (s: State) => State) => void }) {
  const [newClass, setNewClass] = useState(""); const [newTeacher, setNewTeacher] = useState(""); const [newRoom, setNewRoom] = useState("");
  const [confirm, setConfirm] = useState<{ kind: "class" | "teacher"; name: string; id: number } | null>(null);
  const [dupClass, setDupClass] = useState(1); const [dupName, setDupName] = useState("Eight_E");
  const [newYear, setNewYear] = useState(2027); const [newLabel, setNewLabel] = useState("Version 1");
  // Step 6 · Years & versions — inline edit + two-tap delete for every version.
  const [editVersionId, setEditVersionId] = useState<number | null>(null);
  const [editYear, setEditYear] = useState(2026); const [editLabel, setEditLabel] = useState("");
  const [confirmVersionId, setConfirmVersionId] = useState<number | null>(null);
  const [versionNotice, setVersionNotice] = useState("");
  const steps = [
    { n: 1, label: "Classes & teachers", done: state.classes.length > 0 && state.teachers.length > 0 },
    { n: 2, label: "Teacher subjects", done: state.teacherSubjects.some(t => t.subjects.length > 0) },
    { n: 3, label: "Class mapping", done: state.mapping.length > 0 },
    { n: 4, label: "Form teachers", done: state.classes.some(c => c.formTeacher) },
    { n: 5, label: "Overlap rules", done: state.overlap.length > 0 },
    { n: 6, label: "Years & versions", done: state.versions.length > 0 },
    { n: 7, label: "Timetable rules", done: state.rules.some(r => r.mode !== "off") },
  ];
  return (
    <div className="space-y-4">
      <section className="bg-white rounded-2xl p-5">
        <h1 className="text-2xl font-bold">Manage</h1>
        <h2 className="font-bold mt-3">School setup — the standard order</h2>
        <div className="grid md:grid-cols-2 gap-2 mt-2">{steps.map(s => <a key={s.n} href={`#step-${s.n}`} className="flex justify-between border rounded-lg px-3 py-2 text-sm"><span>Step {s.n} · {s.label}</span><span className={s.done ? "text-green-700 font-semibold" : "text-slate-400"}>{s.done ? "Done ✓" : "To do"}</span></a>)}</div>
      </section>

      <section id="step-1" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 1 · Classes &amp; teachers</h2>
        <div className="grid md:grid-cols-2 gap-4 mt-3">
          <div><div className="flex gap-2"><input className="border rounded-lg px-2 py-2 flex-1" placeholder="e.g. Eight_E" value={newClass} onChange={e => setNewClass(e.target.value)} /><button className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => { if (!newClass.trim()) return; update(s => { s.classes.push({ id: Math.max(0, ...s.classes.map(c => c.id)) + 1, name: newClass.trim(), formTeacher: "" }); return s; }); setNewClass(""); }}>Add class</button></div>
            <div className="flex flex-wrap gap-2 mt-2">{state.classes.map(c => <span key={c.id} className="bg-green-50 rounded-full px-3 py-1 text-sm">{displayClass(c.name)}<button className="ml-1 text-red-600 font-bold" onClick={() => setConfirm({ kind: "class", name: c.name, id: c.id })}>×</button></span>)}</div></div>
          <div><div className="flex gap-2"><input className="border rounded-lg px-2 py-2 flex-1" placeholder="Teacher's name" value={newTeacher} onChange={e => setNewTeacher(e.target.value)} /><button className="bg-green-800 text-white rounded-lg px-4 py-2 font-semibold" onClick={() => { if (!newTeacher.trim()) return; update(s => { s.teachers.push(newTeacher.trim()); return s; }); setNewTeacher(""); }}>Add teacher</button></div>
            <div className="flex flex-wrap gap-2 mt-2">{state.teachers.map(t => <span key={t} className="bg-green-50 rounded-full px-3 py-1 text-sm">{t}<button className="ml-1 text-red-600 font-bold" onClick={() => setConfirm({ kind: "teacher", name: t, id: 0 })}>×</button></span>)}</div>
            <div className="flex gap-2 mt-3"><input className="border rounded-lg px-2 py-2 flex-1" placeholder="Room name" value={newRoom} onChange={e => setNewRoom(e.target.value)} /><button className="border rounded-lg px-4 py-2" onClick={() => { if (newRoom.trim()) update(s => { s.rooms.push(newRoom.trim()); return s; }); setNewRoom(""); }}>Add room</button></div>
            <div className="flex flex-wrap gap-2 mt-2">{state.rooms.map(r => <span key={r} className="bg-slate-100 rounded-full px-3 py-1 text-sm">{r}</span>)}</div></div>
        </div>
        <div className="mt-4">
          <h3 className="font-bold">Teacher contacts — WhatsApp &amp; email</h3>
          <p className="text-sm text-slate-500">Add each teacher’s mobile (for WhatsApp) and email. The “Send” button in Free teachers &amp; proxy uses these — free, no API. With no phone or email saved for a teacher, that option shows “Add it in Manage” instead of opening a message.</p>
          <div className="grid md:grid-cols-2 gap-2 mt-2">{state.teachers.map(t => { const c = (state.teacherContacts || {})[t] || { phone: "", email: "" }; return (
            <label key={t} className="flex flex-wrap items-center gap-2 border rounded-lg px-3 py-2 text-sm">
              <span className="font-semibold w-24 shrink-0">{t}</span>
              <input className="border rounded px-2 py-1 flex-1 min-w-[120px]" type="tel" placeholder="Mobile, e.g. 01XXXXXXXXX" value={c.phone} onChange={e => update(s => { if (!s.teacherContacts) s.teacherContacts = {}; s.teacherContacts[t] = { phone: e.target.value, email: (s.teacherContacts[t] || { phone: "", email: "" }).email }; return s; })} />
              <input className="border rounded px-2 py-1 flex-1 min-w-[140px]" type="email" placeholder="Email" value={c.email} onChange={e => update(s => { if (!s.teacherContacts) s.teacherContacts = {}; s.teacherContacts[t] = { phone: (s.teacherContacts[t] || { phone: "", email: "" }).phone, email: e.target.value }; return s; })} />
            </label>); })}
          </div>
        </div>
        {confirm && <div className="bg-red-50 border border-red-200 rounded-xl p-3 mt-3 text-sm"><b>Remove {confirm.kind} “{confirm.name}”?</b> {confirm.kind === "class" ? "This deletes the class and its periods in every version, plus its mapping." : "This leaves their periods with no teacher in every version, and clears them as form teacher and mapped teacher."}
          <div className="flex gap-2 mt-2"><button className="bg-red-600 text-white rounded-lg px-4 py-1.5" onClick={() => update(s => {
            if (confirm.kind === "class") { s.entries = s.entries.filter(e => e.classId !== confirm.id); s.mapping = s.mapping.filter(m => m.classId !== confirm.id); s.classes = s.classes.filter(c => c.id !== confirm.id); }
            else { s.entries.forEach(e => { if (e.teacher === confirm.name) e.teacher = ""; }); s.classes.forEach(c => { if (c.formTeacher === confirm.name) c.formTeacher = ""; }); s.mapping.forEach(m => { if (m.teacher === confirm.name) m.teacher = ""; }); s.teachers = s.teachers.filter(t => t !== confirm.name); if (s.teacherContacts) delete s.teacherContacts[confirm.name]; }
            return s;
          })}>Remove</button><button className="border rounded-lg px-4 py-1.5" onClick={() => setConfirm(null)}>Cancel</button></div></div>}
        <div className="mt-4"><h3 className="font-bold">Duplicate a class</h3><div className="flex gap-2 mt-2 flex-wrap"><select className="border rounded-lg px-2 py-2" value={dupClass} onChange={e => setDupClass(Number(e.target.value))}>{state.classes.map(c => <option key={c.id} value={c.id}>{displayClass(c.name)}</option>)}</select><input className="border rounded-lg px-2 py-2" value={dupName} onChange={e => setDupName(e.target.value)} /><button className="border rounded-lg px-4 py-2" onClick={() => update(s => {
          const nid = Math.max(0, ...s.classes.map(c => c.id)) + 1; const src = s.classes.find(c => c.id === dupClass); if (!src) return s;
          s.classes.push({ id: nid, name: dupName.trim() || `${src.name}_copy`, formTeacher: src.formTeacher });
          const base = Math.max(0, ...s.entries.map(e => e.id));
          s.entries.filter(e => e.classId === dupClass).forEach((e, i) => s.entries.push({ ...e, id: base + i + 1, classId: nid }));
          s.mapping.filter(m => m.classId === dupClass).forEach(m => s.mapping.push({ ...m, classId: nid }));
          return s;
        })}>Duplicate with timetable</button></div></div>
      </section>

      <section id="step-2" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 2 · Teacher subjects</h2>
        <p className="text-sm text-slate-500">Assign each teacher the subjects they teach. The period editor only offers mapped teachers first.</p>
        <div className="grid md:grid-cols-2 gap-3 mt-3">{state.teachers.map(t => {
          const subs = state.teacherSubjects.find(x => x.teacher === t)?.subjects || [];
          const all = [...new Set(entriesForVersion(state).map(e => e.subject))].sort();
          return <div key={t} className="border rounded-xl p-3"><b>{t}</b><div className="flex flex-wrap gap-1 mt-2">{all.map(s => <button key={s} onClick={() => update(st => { const row = st.teacherSubjects.find(x => x.teacher === t); if (row) row.subjects = row.subjects.includes(s) ? row.subjects.filter(x => x !== s) : [...row.subjects, s]; else st.teacherSubjects.push({ teacher: t, subjects: [s] }); return st; })} className={`rounded-full px-2 py-0.5 text-xs border ${subs.includes(s) ? "bg-green-800 text-white" : ""}`}>{s}</button>)}</div>
            <div className="mt-2 text-xs"><b>Time-off:</b> {state.unavailable.filter(u => u.teacher === t).map(u => `${["Sun","Mon","Tue","Wed","Thu"][u.day]} P${u.period}`).join(", ") || "none"}
              <select className="ml-2 border rounded px-1" value="" onChange={e => { const [d, p] = e.target.value.split("|").map(Number); if (!isNaN(d)) update(st => { st.unavailable.push({ teacher: t, day: d, period: p }); return st; }); }}><option value="">+ mark off…</option>{[0,1,2,3,4].flatMap(d => [1,2,3,4,5,6,7].map(p => <option key={`${d}-${p}`} value={`${d}|${p}`}>{["Sun","Mon","Tue","Wed","Thu"][d]} P{p}</option>))}</select></div></div>;
        })}</div>
      </section>

      <section id="step-3" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 3 · Class subjects &amp; mapping</h2>
        <p className="text-sm text-slate-500">1 · Subject — set first, 2 · Teacher — for that subject, 3 · Periods / week. Changing a subject re-points the teacher list; a teacher who does not teach the new subject is cleared to Auto. Saving rejects a duplicate subject in a class.</p>
        {state.classes.map(c => (
          <div key={c.id} className="mt-3 border rounded-xl p-3"><b>{displayClass(c.name)}</b>
            <div className="overflow-x-auto"><table className="w-full mt-2 text-sm min-w-[480px]"><thead><tr className="text-left border-b"><th>1 · Subject</th><th>2 · Teacher</th><th>3 · Periods / week</th></tr></thead>
              <tbody>{state.mapping.filter(m => m.classId === c.id).map((m, i) => (
                <tr key={i} className="border-b"><td className="py-1 font-semibold">{m.subject}</td>
                  <td><select className="border rounded px-1 py-1" value={m.teacher} onChange={e => update(s => { const r = s.mapping.find(x => x.classId === c.id && x.subject === m.subject); if (r) r.teacher = e.target.value; return s; })}><option value="">Auto</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></td>
                  <td><input type="number" className="border rounded px-2 py-1 w-16" value={m.periodsPerWeek} onChange={e => update(s => { const r = s.mapping.find(x => x.classId === c.id && x.subject === m.subject); if (r) r.periodsPerWeek = Number(e.target.value); return s; })} /></td></tr>
              ))}</tbody></table></div>
            <div className="flex gap-2 mt-2"><select className="border rounded px-2 py-1" id={`add-sub-${c.id}`} defaultValue=""><option value="">+ Add subject…</option>{[...new Set(entriesForVersion(state).map(e => e.subject))].sort().filter(s => !state.mapping.some(m => m.classId === c.id && m.subject === s)).map(s => <option key={s} value={s}>{s}</option>)}</select>
              <button className="border rounded-lg px-3 py-1 text-sm" onClick={() => { const el = document.getElementById(`add-sub-${c.id}`) as HTMLSelectElement; const s = el?.value; if (!s) return; update(st => { if (st.mapping.some(m => m.classId === c.id && m.subject === s)) return st; st.mapping.push({ classId: c.id, subject: s, teacher: "", periodsPerWeek: 0, maxWeekly: 0 }); return st; }); }}>Add</button></div>
          </div>
        ))}
      </section>

      <section id="step-4" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 4 · Form teachers</h2>
        <div className="grid md:grid-cols-3 gap-2 mt-2">{state.classes.map(c => <label key={c.id} className="flex justify-between border rounded-lg px-3 py-2 text-sm"><span>{displayClass(c.name)}</span><select value={c.formTeacher} onChange={e => update(s => { const x = s.classes.find(y => y.id === c.id); if (x) x.formTeacher = e.target.value; return s; })}><option value="">—</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}</select></label>)}</div>
      </section>

      <section id="step-5" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 5 · Overlap rules — two separate options</h2>
        <div className="grid md:grid-cols-2 gap-4 mt-2">
          <div><h3 className="font-bold">Option 1 · Overlap — specific subjects only (merged classes)</h3><p className="text-xs text-slate-500">BV + EV of the same class, same subject, is always allowed.</p>
            {state.teachers.map(t => { const o = state.overlap.find(x => x.teacher === t); const subs = [...new Set(entriesForVersion(state).map(e => e.subject))].sort(); return <div key={t} className="border rounded-lg p-2 mt-2 text-sm"><b>{t}</b><div className="flex flex-wrap gap-1 mt-1">{subs.map(s => <button key={s} onClick={() => update(st => { const oo = st.overlap.find(x => x.teacher === t); if (oo) oo.subjects = oo.subjects.includes(s) ? oo.subjects.filter(x => x !== s) : [...oo.subjects, s]; else st.overlap.push({ teacher: t, subjects: [s], allowMultiple: false }); return st; })} className={`rounded-full px-2 py-0.5 text-xs border ${o?.subjects.includes(s) ? "bg-green-800 text-white" : ""}`}>{s}</button>)}</div></div>; })}</div>
          <div><h3 className="font-bold">Option 2 · Multiple classes — any subject</h3><p className="text-xs text-slate-500">e.g. PE — one teacher, several classes in the same period.</p>
            {state.teachers.map(t => { const o = state.overlap.find(x => x.teacher === t); return <label key={t} className="flex justify-between border rounded-lg px-3 py-2 text-sm mt-2"><span>{t}</span><input type="checkbox" checked={!!o?.allowMultiple} onChange={() => update(st => { const oo = st.overlap.find(x => x.teacher === t); if (oo) oo.allowMultiple = !oo.allowMultiple; else st.overlap.push({ teacher: t, subjects: [], allowMultiple: true }); return st; })} /></label>; })}</div>
        </div>
      </section>

      <section id="step-6" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 6 · Years &amp; versions</h2>
        <p className="text-sm text-slate-500">Edit or delete any version, including the active one. Deleting a version also deletes all its periods. At least one version is always kept.</p>
        <div className="space-y-2 mt-2">{state.versions.map(v => (
          editVersionId === v.id ? (
            <div key={v.id} className="flex gap-2 items-center flex-wrap border rounded-lg px-3 py-2 text-sm">
              <input type="number" className="border rounded-lg px-2 py-1 w-24" value={editYear} onChange={e => setEditYear(Number(e.target.value))} aria-label="Year" />
              <input className="border rounded-lg px-2 py-1 flex-1 min-w-[120px]" value={editLabel} onChange={e => setEditLabel(e.target.value)} aria-label="Version label" />
              <button className="bg-green-800 text-white rounded px-3 py-1 font-semibold" onClick={() => { if (!editLabel.trim()) return; update(s => { const x = s.versions.find(y => y.id === v.id); if (x) { x.year = editYear; x.label = editLabel.trim(); } return s; }); setEditVersionId(null); }}>Save</button>
              <button className="border rounded px-3 py-1" onClick={() => setEditVersionId(null)}>Cancel</button>
            </div>
          ) : (
            <div key={v.id} className="flex gap-2 items-center border rounded-lg px-3 py-2 text-sm"><span>{v.year} · {v.label} {v.isActive ? "(active)" : ""} · {entriesForVersion(state, v.id).length} periods</span>
              <button className="ml-auto border rounded px-2 py-1" onClick={() => update(s => { s.activeVersionId = v.id; s.versions.forEach(x => x.isActive = x.id === v.id); return s; })}>Make active</button>
              <button className="border rounded px-2 py-1" onClick={() => { setEditVersionId(v.id); setEditYear(v.year); setEditLabel(v.label); setConfirmVersionId(null); }}>Edit</button>
              <button className={`border rounded px-2 py-1 ${confirmVersionId === v.id ? "bg-red-600 text-white border-red-600 font-semibold" : "text-red-600"}`} onClick={() => {
                if (state.versions.length <= 1) { setVersionNotice("At least one version is needed — create another version before deleting this one."); return; }
                if (confirmVersionId === v.id) {
                  update(s => { const wasActive = s.activeVersionId === v.id; s.versions = s.versions.filter(x => x.id !== v.id); s.entries = s.entries.filter(e => e.versionId !== v.id); if (wasActive && s.versions.length) { s.activeVersionId = s.versions[0].id; s.versions.forEach(x => x.isActive = x.id === s.activeVersionId); } return s; });
                  setConfirmVersionId(null); setEditVersionId(null); setVersionNotice("");
                } else { setConfirmVersionId(v.id); setVersionNotice(""); setTimeout(() => setConfirmVersionId(c => c === v.id ? null : c), 4000); }
              }}>{confirmVersionId === v.id ? "Tap again to delete" : "Delete"}</button>
              {confirmVersionId === v.id && <span className="text-xs text-red-600 w-full">Deletes {v.year} · {v.label} and all its {entriesForVersion(state, v.id).length} periods.</span>}
            </div>
          )
        ))}</div>
        {versionNotice && <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-2">{versionNotice}</p>}
        <div className="flex gap-2 mt-3 flex-wrap"><input type="number" className="border rounded-lg px-2 py-2 w-24" value={newYear} onChange={e => setNewYear(Number(e.target.value))} /><input className="border rounded-lg px-2 py-2" value={newLabel} onChange={e => setNewLabel(e.target.value)} />
          <button className="border rounded-lg px-4 py-2" onClick={() => update(s => { const id = Math.max(0, ...s.versions.map(v => v.id)) + 1; s.versions.push({ id, year: newYear, label: newLabel, isActive: false }); return s; })}>Create blank version</button>
          <button className="border rounded-lg px-4 py-2" onClick={() => update(s => { const id = Math.max(0, ...s.versions.map(v => v.id)) + 1; s.versions.push({ id, year: newYear, label: newLabel + " (copy)", isActive: false }); const base = Math.max(0, ...s.entries.map(e => e.id)); entriesForVersion(s).forEach((e, i) => s.entries.push({ ...e, id: base + i + 1, versionId: id })); return s; })}>Copy active version</button></div>
      </section>

      <section id="step-7" className="bg-white rounded-2xl p-5"><h2 className="font-bold text-lg">Step 7 · Timetable rules</h2>
        <p className="text-sm text-slate-500">26 plain-language rules. Each is Strict, Preference or Off, and scoped to Everyone or one teacher / class / subject.</p>
        <div className="grid md:grid-cols-2 gap-2 mt-3">{state.rules.map(r => <div key={r.id} className="border rounded-lg p-3 text-sm"><div className="font-semibold">{r.label}</div>
          <div className="flex gap-2 mt-2"><select className="border rounded px-1 py-1" value={r.mode} onChange={e => update(s => { const x = s.rules.find(y => y.id === r.id); if (x) x.mode = e.target.value as RuleMode; return s; })}><option value="strict">Strict</option><option value="preference">Preference</option><option value="off">Off</option></select>
            <select className="border rounded px-1 py-1" value={r.scope} onChange={e => update(s => { const x = s.rules.find(y => y.id === r.id); if (x) x.scope = e.target.value; return s; })}><option>Everyone</option>{state.teachers.map(t => <option key={t} value={t}>{t}</option>)}{state.classes.map(c => <option key={c.id} value={displayClass(c.name)}>{displayClass(c.name)}</option>)}</select></div></div>)}</div>
      </section>
    </div>
  );
}
