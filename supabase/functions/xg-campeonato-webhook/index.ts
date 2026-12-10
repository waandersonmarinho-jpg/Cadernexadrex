// Xadrez de Guerra · Webhook da Woovi para inscrições de campeonato
// Cadastre na Woovi (evento OPENPIX:CHARGE_COMPLETED) a URL:
//   https://pwmnczoiybktyxavjbjl.supabase.co/functions/v1/xg-campeonato-webhook
// Não confia no corpo recebido: reconsulta a cobrança na Woovi antes de marcar como paga.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const ok = (b: unknown = { ok: true }) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok();
  let body: any = {};
  try { body = await req.json(); } catch { return ok({ ignored: "json" }); }
  const corr: string | undefined = body?.charge?.correlationID || body?.pix?.charge?.correlationID;
  if (!corr || !corr.startsWith("xg-") || corr.startsWith("xg-premio-")) return ok({ ignored: true });

  const { data: e } = await db.from("xg_tournament_entries").select("id,status").eq("correlation_id", corr).maybeSingle();
  if (!e || e.status !== "pending") return ok({ ignored: "state" });

  const r = await fetch(`https://api.woovi.com/api/v1/charge/${encodeURIComponent(corr)}`, {
    headers: { Authorization: Deno.env.get("WOOVI_APP_ID")!, Accept: "application/json" },
  });
  if (!r.ok) return ok({ ignored: "lookup" });
  const d = await r.json();
  if (d?.charge?.status === "COMPLETED") {
    await db.from("xg_tournament_entries")
      .update({ status: "paid", paid_at: d.charge.paidAt || new Date().toISOString() })
      .eq("id", e.id).eq("status", "pending");
    return ok({ paid: true });
  }
  return ok({ status: d?.charge?.status });
});
