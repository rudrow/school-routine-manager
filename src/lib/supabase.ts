// Supabase-first data layer. If NEXT_PUBLIC_SUPABASE_URL / ANON_KEY are not set,
// the app runs in demo mode on the seeded 2026 data, persisted in localStorage.
// No credentials are hard-coded anywhere.
import { createClient, SupabaseClient } from "@supabase/supabase-js";

export const supabaseConfigured =
  typeof process !== "undefined" &&
  !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
  !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!supabaseConfigured) return null;
  if (!client) {
    client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL as string,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
    );
  }
  return client;
}

export async function loadFromSupabase() {
  const sb = supabase();
  if (!sb) return null;
  try {
    const [classes, teachers, versions, entries, mapping] = await Promise.all([
      sb.from("classes").select("*"),
      sb.from("teachers").select("*"),
      sb.from("routine_versions").select("*"),
      sb.from("routine_entries").select("*").limit(5000),
      sb.from("class_subject_mapping").select("*"),
    ]);
    if (classes.error || entries.error) return null;
    return { classes: classes.data, teachers: teachers.data, versions: versions.data, entries: entries.data, mapping: mapping.data };
  } catch {
    return null;
  }
}

export async function saveEntriesToSupabase(versionId: number, entries: { class_id: number; day: string; period: number; subject: string; teacher_name: string; room: string }[]) {
  const sb = supabase();
  if (!sb) return false;
  try {
    await sb.from("routine_entries").delete().eq("version_id", versionId);
    for (let i = 0; i < entries.length; i += 200) {
      const chunk = entries.slice(i, i + 200).map(e => ({ ...e, version_id: versionId }));
      const { error } = await sb.from("routine_entries").insert(chunk);
      if (error) return false;
    }
    return true;
  } catch {
    return false;
  }
}
