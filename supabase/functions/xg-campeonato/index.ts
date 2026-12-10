// Xadrez de Guerra · API de campeonatos (inscrição por Pix Woovi + premiação)
// Ações (POST JSON { action, ... }):
//   checkout  → cria/reaproveita a cobrança Pix da inscrição do jogador logado
//   status    → consulta a Woovi e confirma o pagamento da inscrição
//   premiar   → (admin, header x-admin-key) encerra o campeonato e cria o Pix do prêmio
//               para o campeão = prize_pct% (padrão 50%) do pote; o resto fica com o app.
//               O Pix do prêmio só sai depois de aprovado no painel da Woovi.
// Segredos usados: WOOVI_APP_ID (já existe no projeto), XG_ADMIN_KEY (criar), SUPABASE_*.
// verify_jwt desligado porque o admin chama sem JWT; jogadores são validados por db.auth.getUser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const API = "https://api.woovi.com/api/v1";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function woovi(path: string, init: RequestInit = {}) {
  const r = await fetch(API + path, {
    ...init,
    headers: { Authorization: Deno.env.get("WOOVI_APP_ID")!, "Content-Type": "application/json", Accept: "application/json" },
  });
  const t = await r.text();
  let d: any = {};
  try { d = JSON.parse(t); } catch { d = { raw: t }; }
  if (!r.ok) throw new Error(d?.error || d?.message || `Woovi ${r.status}`);
  return d;
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/[<>]/g, "").trim().slice(0, max);

function pixType(k: string) {
  if (k.includes("@")) return "EMAIL";
  if (k.startsWith("+")) return "PHONE";
  const d = k.replace(/\D/g, "");
  if (d.length === 11 && /^[\d.\-\s]+$/.test(k)) return "CPF";
  if (d.length === 14 && /^[\d.\-\/\s]+$/.test(k)) return "CNPJ";
  return "RANDOM";
}

async function syncEntry(e: any) {
  if (e.status !== "pending") return e;
  const d = await woovi(`/charge/${encodeURIComponent(e.correlation_id)}`);
  const st = d?.charge?.status;
  if (st === "COMPLETED") {
    const { data } = await db.from("xg_tournament_entries")
      .update({ status: "paid", paid_at: d.charge.paidAt || new Date().toISOString() })
      .eq("id", e.id).eq("status", "pending").select().single();
    return data || { ...e, status: "paid" };
  }
  if (st === "EXPIRED") {
    await db.from("xg_tournament_entries").update({ status: "expired" }).eq("id", e.id).eq("status", "pending");
    return { ...e, status: "expired" };
  }
  return e;
}

const pub = (e: any) => ({
  status: e.status, amount: e.amount_cents, brCode: e.br_code, qrImage: e.qr_image,
  paymentLink: e.payment_link, expiresAt: e.expires_at, paidAt: e.paid_at,
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  if (!Deno.env.get("WOOVI_APP_ID")) return json({ error: "Pagamento indisponível (WOOVI_APP_ID não configurado)" }, 503);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
  const action = body.action;

  try {
    if (action === "premiar") {
      const key = Deno.env.get("XG_ADMIN_KEY");
      if (!key || req.headers.get("x-admin-key") !== key) return json({ error: "Não autorizado" }, 401);
      const { data: t } = await db.from("xg_tournaments").select("*").eq("id", body.tournamentId).single();
      if (!t) return json({ error: "Campeonato não encontrado" }, 404);
      if (t.payout_status) return json({ ok: true, already: true, prize: t.prize_cents, app: t.app_cents, payout: t.payout_status });
      const { data: w } = await db.from("xg_tournament_entries").select("*")
        .eq("id", body.winnerEntryId).eq("tournament_id", t.id).eq("status", "paid").single();
      if (!w) return json({ error: "Campeão precisa ser um inscrito com pagamento confirmado" }, 400);
      if (!w.pix_key) return json({ error: "Campeão sem chave Pix cadastrada" }, 400);
      const { data: pool } = await db.rpc("xg_tournament_pool", { p_tournament: t.id });
      const p = pool?.[0] || { pot_cents: 0, prize_cents: 0, app_cents: 0 };
      if (p.prize_cents < 1) return json({ error: "Pote vazio" }, 400);
      const corr = `xg-premio-${t.id}`;
      await woovi("/payment", {
        method: "POST",
        body: JSON.stringify({
          value: p.prize_cents, destinationAlias: w.pix_key, destinationAliasType: pixType(w.pix_key),
          correlationID: corr, comment: `Prêmio ${t.name}`.slice(0, 140),
        }),
      });
      await db.from("xg_tournaments").update({
        status: "finished", winner_entry_id: w.id, pot_cents: p.pot_cents, prize_cents: p.prize_cents,
        app_cents: p.app_cents, payout_status: "requested", payout_correlation: corr,
      }).eq("id", t.id);
      return json({ ok: true, champion: w.player_name, pot: p.pot_cents, prize: p.prize_cents, app: p.app_cents,
        note: "Pix do prêmio criado na Woovi. Aprove o pagamento no painel da Woovi para enviar." });
    }

    const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: u } = await db.auth.getUser(jwt);
    const user = u?.user;
    if (!user) return json({ error: "Entre para se inscrever" }, 401);

    const { data: t } = await db.from("xg_tournaments").select("*").eq("id", body.tournamentId).single();
    if (!t) return json({ error: "Campeonato não encontrado" }, 404);

    const { data: cur } = await db.from("xg_tournament_entries").select("*")
      .eq("tournament_id", t.id).eq("user_id", user.id).maybeSingle();

    if (action === "status") {
      if (!cur) return json({ status: "none" });
      return json(pub(await syncEntry(cur)));
    }

    if (action === "checkout") {
      if (cur) {
        const e = await syncEntry(cur);
        if (e.status === "paid") return json(pub(e));
        if (e.status === "pending" && new Date(e.expires_at) > new Date()) return json(pub(e));
      }
      if (t.status !== "open") return json({ error: "Inscrições encerradas" }, 400);
      const { data: used } = await db.rpc("xg_tournament_spots", { p_tournament: t.id });
      if ((used ?? 0) >= t.max_players) return json({ error: "Campeonato lotado" }, 400);

      const name = clean(body.playerName, 30);
      if (name.length < 2) return json({ error: "Informe seu nome de jogador" }, 400);
      const pix = clean(body.pixKey, 77);
      if (pix.length < 5) return json({ error: "Informe sua chave Pix para receber o prêmio" }, 400);
      const nation = clean(body.nation, 4) || null;

      const corr = `xg-${t.id.slice(0, 8)}-${crypto.randomUUID()}`;
      const expiresIn = 30 * 60;
      const d = await woovi("/charge", {
        method: "POST",
        body: JSON.stringify({
          correlationID: corr, value: t.entry_fee_cents, expiresIn,
          comment: `Inscrição ${t.name}`.slice(0, 140),
          additionalInfo: [{ key: "Jogador", value: name }],
        }),
      });
      const c = d.charge || {};
      const row = {
        tournament_id: t.id, user_id: user.id, player_name: name, nation, pix_key: pix,
        status: "pending", amount_cents: t.entry_fee_cents, correlation_id: corr,
        br_code: d.brCode || c.brCode, qr_image: c.qrCodeImage, payment_link: c.paymentLinkUrl,
        expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(), paid_at: null,
      };
      if (cur) await db.from("xg_tournament_entries").delete().eq("id", cur.id).neq("status", "paid");
      const { data: e, error } = await db.from("xg_tournament_entries").insert(row).select().single();
      if (error) return json({ error: "Não foi possível registrar a inscrição" }, 500);
      return json(pub(e));
    }

    return json({ error: "Ação inválida" }, 400);
  } catch (err) {
    return json({ error: (err as Error).message || "Erro" }, 502);
  }
});
