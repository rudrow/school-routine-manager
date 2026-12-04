-- !!!! DO NOT RUN THIS FILE — SUPERSEDED !!!!
-- It only deletes duplicate rows and keeps whichever version was loaded
-- first, which is the OLD routine, not the sheet. Running it would lock
-- in the old routine and delete the sheet's version.
-- Run Supabase_Reseed_From_Sheet.sql instead.
--
-- School Routine Manager — remove the duplicate routine entries from Supabase
-- Run this in Supabase: left menu > SQL Editor > New query, paste, Run.
-- It only touches routine_entries. Nothing else changes.
--
-- Why: seed.sql was run twice. routine_entries had no unique rule on a slot,
-- so the second run added every period a second time (980 rows instead of 490).
-- The app now drops the copies on load, but the table itself should be cleaned
-- so every other check counts correctly too.

-- STEP 1 — Check first (no changes). Expect 980 rows before the fix.
select count(*) as routine_entries_now from routine_entries;

select count(*) as slots_with_duplicates
from (
  select version_id, class_id, day, period
  from routine_entries
  group by version_id, class_id, day, period
  having count(*) > 1
) d;

-- STEP 2 — Delete the copies. Keeps the lowest id for each
-- (version, class, day, period) and deletes the rest.
delete from routine_entries a
using routine_entries b
where a.version_id = b.version_id
  and a.class_id = b.class_id
  and a.day = b.day
  and a.period = b.period
  and a.id > b.id;

-- STEP 3 — Stop it happening again: one period per class per slot.
create unique index if not exists uq_entries_slot
  on routine_entries (version_id, class_id, day, period);

-- STEP 4 — Verify. Expect 490 rows and 0 duplicate slots.
select count(*) as routine_entries_after from routine_entries;

select count(*) as slots_with_duplicates_after
from (
  select version_id, class_id, day, period
  from routine_entries
  group by version_id, class_id, day, period
  having count(*) > 1
) d;
