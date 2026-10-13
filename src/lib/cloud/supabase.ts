import type { SupabaseClient } from "@supabase/supabase-js";

import { CLOUD_ENABLED, SUPABASE_KEY, SUPABASE_URL } from "./config";

/**
 * Клиент Supabase, один на вкладку. Библиотека подгружается отдельным куском
 * только при первом обращении и только если облако настроено: без адреса и
 * ключа её код даже не скачивается.
 */
let clientPromise: Promise<SupabaseClient | null> | null = null;

export function getSupabase(): Promise<SupabaseClient | null> {
  if (!CLOUD_ENABLED || typeof window === "undefined") return Promise.resolve(null);
  clientPromise ??= import("@supabase/supabase-js")
    .then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // Sign-in is by password only; no magic links land on this site.
          detectSessionInUrl: false,
          storageKey: "qorgau.cloud.auth.v1",
        },
      }),
    )
    .catch((err: unknown) => {
      console.warn("[QORGAU] cloud client not created:", err);
      return null;
    });
  return clientPromise;
}
