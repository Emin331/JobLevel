// Service role ilə Supabase client (yalnız bu kompüterdə/serverdə).
// Node 20-də daxili WebSocket yoxdur və supabase-js başlayanda çökür: onda "ws" paketi verilir.
import { createClient } from "@supabase/supabase-js";

export async function createAdmin(url, key) {
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  if (typeof globalThis.WebSocket === "undefined") {
    const { default: ws } = await import("ws");
    opts.realtime = { transport: ws };
  }
  return createClient(url, key, opts);
}
