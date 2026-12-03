# School Routine Manager

Weekly class routines for a school — rebuilt as a standalone Next.js app
from the Routine Manager 2026 Google Sheet (Sun–Thu, Assembly 8:10, P1–P7
with Tiffin 10:45–11:00). 17 classes, 19 teachers, 490 routine entries
in 2026 · Version 1.

## What it does

- **View-only landing page** — Class routine with a live Timetable health
  card (A–F grade, computed from clashes, unassigned periods, same-day
  repeats, missing form teachers, room clashes, long runs), six status
  cards, colour-coded period tiles, striped Tiffin column, Thu/Today
  highlight and a Periods/week legend.
- **Views by class / teacher / subject / room**, Whole school print view.
- **Free teachers & proxy** — pick a day + period, see free vs busy
  teachers, best cover by subject, and classes with no teacher.
- **Principal view** — period-wise class/teacher table, health breakdown,
  Warnings & suggestions with free-teacher fixes, Improve button.
  **Coordinator view** — separate period-wise view. **Form teachers** view.
- **Create routine** — click “Create new” first, then mapping + Manual
  (live conditions: double-booking warning with tap-to-pick available
  teachers, same-day repeat warning, over weekly-limit warning with the
  classes-of-the-week list, teacher auto-filled from mapping, drag-and-drop
  with legal-slot checks and swap suggestions) and Auto-create (form
  teacher 1st period, same subject same period on all weekdays, priority
  classes in order, BV+EV pairing, time-off + strict rules, preview,
  save as a new version).
- **Reports** — class-wise weekly class count, class-wise weekly subject
  count matrix, subject-wise weekly limits.
- **Manage, in the standard order** — Step 1 Classes & teachers
  (add/remove with confirm), Step 2 Teacher subjects + time-off,
  Step 3 Class mapping (subject first, then teacher, then periods/week;
  duplicate subject rejected), Step 4 Form teachers, Step 5 Overlap rules
  (separate: per-subject merged overlap, and multiple-classes any-subject,
  e.g. PE; BV+EV of the same class is always merged), Step 6 Years &
  versions (create/copy/rename/activate/delete, duplicate a class),
  Step 7 Timetable rules (26 plain-language rules, Strict/Preference/Off,
  scoped to everyone or one teacher/class/subject).

## Local development

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build check
npm start
```

Without Supabase credentials the app runs in **demo mode** on the seeded
2026 data, saved in the browser (localStorage), so every feature works
offline.

## Supabase setup (database)

1. Create a project at https://supabase.com (free tier is enough).
2. In the Supabase dashboard, open **SQL Editor → New query** and run
   `supabase/schema.sql` (tables + RLS policies), then
   `supabase/seed.sql` (2026 Version 1: 17 classes, 19 teachers,
   119 class-subject mappings, 490 routine entries).
3. Copy **Project URL** and **anon public key** from
   Settings → API. (The service-role key is only needed for server-side
   bulk writes; keep it secret.)
4. Set the environment variables (see `.env.example`):

```bash
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key   # optional, server only
```

Tables: `classes`, `teachers`, `subjects`, `rooms`, `routine_versions`,
`routine_entries`, `class_subject_mapping`, `teacher_subjects`,
`teacher_overlap`, `teacher_unavailable`, `subject_limits`,
`timetable_rules`. RLS is enabled with open read/write policies — tighten
them (e.g. `auth.uid()` checks) once Supabase Auth is added.

## Deploy to Vercel (from GitHub)

1. Push this repo to GitHub.
2. In Vercel: **Add New → Project → Import** the GitHub repo.
3. Add the three environment variables above (the first two are enough
   to start; without them the app deploys in demo mode).
4. Deploy. Every push to `main` redeploys automatically.

No domain is bought and no paid plan is required for this setup.
