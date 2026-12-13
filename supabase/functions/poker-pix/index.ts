// Cadernex Poker · banca de fichas + compra por Pix (Woovi)
// 100 fichas = R$ 1. Saque só por pedido aprovado pelo moderador, por Pix para o CPF da conta.
// Mesas com bot são treino: o app devolve só o que entrou na mesa (fichas de bot não viram saque).
// Ações (POST JSON { action, wid, secret, ... }):
//   wallet  → devolve a banca (cria uma nova com 1.000 fichas se não existir)
//   buy     → cria (ou reaproveita) a cobrança Pix: valor escolhido (mínimo R$ 10), R$ 1 = 100 fichas
//   status  → consulta a Woovi e credita as fichas quando o Pix for pago
//   buyin   → tira até 1.000 fichas da banca para sentar (com menos, senta com o que tem)
//   cashout → devolve à banca as fichas que sobraram na mesa
//   check    → valida e-mail, data de nascimento (18+) e CPF antes de criar a conta
//   register → grava nascimento e CPF (hash) da conta recém-criada e liga a banca do aparelho a ela
//   login    → recebe o access_token do login com e-mail e senha; abre a banca da conta neste aparelho
//   logout   → desliga este aparelho da conta
//   withdraw → pede saque por Pix para o CPF da conta (mínimo 5.000 fichas = R$ 50; o moderador aprova)
//   wd_mine  → últimos pedidos de saque do jogador
//   wd_list / wd_decide → painel do moderador: lista os pedidos com o extrato da conta; marca pago ou recusa
//   profile  → guarda personagem, país e bio da banca (aparecem para os amigos)
//   fr_list / fr_add / fr_answer / fr_remove → amigos, como no Orkut: pedido pelo código, aceitar ou recusar
//   scrap_list / scrap_send → recados entre amigos
//   cm_list / cm_create / cm_join / cm_leave / cm_posts / cm_post / cm_del → comunidades com mensagens e fotos
//   tn_join / tn_start / tn_report / tn_status → torneio Sit & Go: inscrição 1.000 fichas, 50% fica com a casa,
//             50% vira prêmio (1º 70%, 2º 30%); o prêmio só vai para pessoas
//   feed     → rodapé dos campeonatos (campeões e torneios abertos) + ranking dos mais lucrativos e por país (semana / geral)
//   report   → denuncia um jogador (trapaça, conluio, chip dumping, multicontas, ofensa); 3 pessoas denunciando trapaça
//             em 24 h travam a conta por 24 h até a moderação analisar
//   mod_reports / mod_ban / mod_unban / mod_dismiss → painel da moderação: denúncias, sinais automáticos e bloqueios
//   send    → envia fichas para outra banca pelo código dela (qualquer conta;
//             das 1.000 fichas grátis de banca nova, só 250 podem ser enviadas; fichas grátis podem ser sacadas)
// Também recebe o webhook da Woovi (OPENPIX:CHARGE_COMPLETED) nesta mesma URL:
//   https://pwmnczoiybktyxavjbjl.supabase.co/functions/v1/poker-pix
// Nunca confia no corpo do webhook: reconsulta a cobrança na Woovi antes de creditar.
// Segredo usado: WOOVI_APP_ID (já existe no projeto).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const API = "https://api.woovi.com/api/v1";
const MIN_REAIS = 10, MAX_REAIS = 500; // valor da compra
const CHIPS_PER_REAL = 100;            // R$ 10 = 1.000 fichas
const TABLE_BUYIN = 1000;   // fichas para sentar na mesa
const MAX_CASHOUT = 6000;  // teto ao sair da mesa: 6 jogadores × 1.000 fichas
const MIN_WITHDRAW = 5000; // saque mínimo: 5.000 fichas = R$ 50 (100 fichas = R$ 1)

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function sha(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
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
const uuidRe = /^[0-9a-f-]{36}$/i;
const W_COLS = "id,name,chips,secret_hash,code,is_mod,locked,nowd,user_id,banned_until,ban_reason";
const isBanned = (w: any) => !!w?.banned_until && new Date(w.banned_until).getTime() > Date.now();
const banOut = (w: any) => (isBanned(w) ? { banned: { until: w.banned_until, reason: w.ban_reason ?? null, permanent: new Date(w.banned_until).getUTCFullYear() >= 9999 } } : {});
async function auth(wid: unknown, secret: unknown) {
  if (typeof wid !== "string" || !uuidRe.test(wid) || typeof secret !== "string" || secret.length < 20) return null;
  const { data } = await db.from("pk_wallets").select(W_COLS).eq("id", wid).maybeSingle();
  if (!data) return null;
  const h = await sha(secret);
  if (data.secret_hash === h) return data;
  const { data: k } = await db.from("pk_wallet_keys").select("id").eq("wallet_id", wid).eq("secret_hash", h).maybeSingle();
  return k ? data : null;
}
const sendable = (w: any) => Math.max(0, w.chips - Math.min(w.locked, w.chips));
// fichas grátis também podem ser sacadas (o banco decide em pk_withdraw_request)
const withdrawable = (w: any) => Math.max(0, w.chips);
async function emailOf(w: any) {
  if (!w.user_id) return null;
  const { data } = await db.from("pk_accounts").select("email").eq("user_id", w.user_id).maybeSingle();
  return data?.email ?? null;
}
const walletOut = async (w: any, extra: Record<string, unknown> = {}) =>
  ({ wid: w.id, name: w.name ?? null, chips: w.chips, code: w.code, mod: w.is_mod, sendable: sendable(w), withdrawable: withdrawable(w), email: await emailOf(w), minWithdraw: MIN_WITHDRAW, ...banOut(w), ...extra });

// ---------- cadastro ----------
const emailRe = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
function cpfOk(raw: unknown) {
  const c = String(raw ?? "").replace(/\D/g, "");
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i);
    const d = ((s * 10) % 11) % 10;
    if (d !== +c[n]) return false;
  }
  return true;
}
function ageOk(raw: unknown) { // "AAAA-MM-DD", 18 anos ou mais
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? ""));
  if (!m) return "data";
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || y < 1900) return "data";
  const now = new Date(Date.now() - 3 * 3600e3); // horário de Brasília
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) age--;
  if (age < 0) return "data";
  return age >= 18 ? "" : "menor";
}
async function cpfHash(cpf: unknown) {
  const { data } = await db.rpc("pk_cpf_hash", { p_cpf: String(cpf) });
  return data as string;
}
async function checkProfile(b: any) {
  const a = ageOk(b.birth);
  if (a) return a;
  if (!cpfOk(b.cpf)) return "cpf";
  const { data } = await db.from("pk_accounts").select("user_id").eq("cpf_hash", await cpfHash(b.cpf)).maybeSingle();
  return data ? "cpfExiste" : "";
}
async function newKey(walletId: string) {
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await db.from("pk_wallet_keys").insert({ wallet_id: walletId, secret_hash: await sha(secret) });
  return secret;
}
const pub = (c: any, chips?: number) => ({
  correlationID: c.correlation_id, status: c.status, amount: c.amount_cents, chips: c.chips,
  brCode: c.br_code, qrImage: c.qr_image, paymentLink: c.payment_link, expiresAt: c.expires_at, paidAt: c.paid_at,
  balance: chips,
});

async function sync(c: any) {
  if (c.status !== "pending") return { c, bal: null };
  const d = await woovi(`/charge/${encodeURIComponent(c.correlation_id)}`);
  const st = d?.charge?.status;
  if (st === "COMPLETED") {
    const { data: bal } = await db.rpc("pk_credit", { p_corr: c.correlation_id, p_paid: d.charge.paidAt || new Date().toISOString() });
    return { c: { ...c, status: "paid", paid_at: d.charge.paidAt }, bal };
  }
  if (st === "EXPIRED") {
    await db.from("pk_charges").update({ status: "expired" }).eq("correlation_id", c.correlation_id).eq("status", "pending");
    return { c: { ...c, status: "expired" }, bal: null };
  }
  return { c, bal: null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: any = {};
  try { body = JSON.parse(await req.text()); } catch { return json({ error: "JSON inválido" }, 400); }

  try {
    // Webhook da Woovi: sem "action", com a cobrança no corpo
    if (!body.action) {
      const corr: string | undefined = body?.charge?.correlationID || body?.pix?.charge?.correlationID;
      if (!corr || !corr.startsWith("pk-")) return json({ ignored: true });
      const { data: c } = await db.from("pk_charges").select("*").eq("correlation_id", corr).maybeSingle();
      if (!c || c.status !== "pending") return json({ ignored: "state" });
      const r = await sync(c);
      return json({ status: r.c.status });
    }

    const action = String(body.action);
    if (action === "wallet") {
      const w = await auth(body.wid, body.secret);
      if (w) return json(await walletOut(w));
      const secret = crypto.randomUUID() + crypto.randomUUID();
      const name = String(body.name ?? "").replace(/[<>]/g, "").slice(0, 14) || null;
      const { data, error } = await db.from("pk_wallets").insert({ secret_hash: await sha(secret), name }).select("id,chips,code,locked").single();
      if (error) return json({ error: "Não foi possível criar a banca" }, 500);
      return json({ wid: data.id, secret, chips: data.chips, code: data.code, mod: false, sendable: sendable(data), withdrawable: 0, email: null, minWithdraw: MIN_WITHDRAW, created: true });
    }

    // cadastro: o app cria o usuário (supabase.auth.signUp, no IP do jogador) e depois manda
    // { user_id, email, birth, cpf } aqui; "check" valida antes de criar
    if (action === "check") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!emailRe.test(email) || email.length > 254) return json({ ok: false, reason: "email" });
      const bad = await checkProfile(body);
      return json(bad ? { ok: false, reason: bad } : { ok: true });
    }

    if (action === "register") {
      const uid = String(body.user_id ?? "");
      if (!uuidRe.test(uid)) return json({ ok: false, reason: "erro" });
      const { data: ud } = await db.auth.admin.getUserById(uid);
      const u = ud?.user;
      const email = String(body.email ?? "").trim().toLowerCase();
      // só aceita usuário recém-criado, com o mesmo e-mail
      if (!u || (u.email || "").toLowerCase() !== email || Date.now() - new Date(u.created_at).getTime() > 15 * 60e3) return json({ ok: false, reason: "erro" });
      const { data: acc } = await db.from("pk_accounts").select("user_id").eq("user_id", uid).maybeSingle();
      if (acc) return json({ ok: false, reason: "emailExiste" });
      const bad = await checkProfile(body);
      if (bad) return json({ ok: false, reason: bad });
      const { error: e2 } = await db.from("pk_accounts").insert({ user_id: uid, email, cpf_hash: await cpfHash(body.cpf), birth: body.birth });
      if (e2) return json({ ok: false, reason: "cpfExiste" });
      const w = await auth(body.wid, body.secret); // a banca deste aparelho passa a ser da conta
      const nick = String(body.name ?? "").replace(/[<>]/g, "").trim().slice(0, 14) || null;
      if (w && !w.user_id) await db.from("pk_wallets").update(nick ? { user_id: uid, name: nick } : { user_id: uid }).eq("id", w.id).is("user_id", null);
      return json({ ok: true, email });
    }

    // entrar: o app faz supabase.auth.signInWithPassword e manda o access_token
    if (action === "login") {
      const { data, error } = await db.auth.getUser(String(body.token ?? ""));
      if (error || !data.user) return json({ ok: false, reason: "senha" });
      const email = (data.user.email || "").toLowerCase();
      const uid = data.user.id;
      const { data: acc } = await db.from("pk_accounts").select("user_id").eq("user_id", uid).maybeSingle();
      if (!acc) { // e-mail já existia (outro app Cadernex): completa o cadastro do poker
        if (body.birth == null && body.cpf == null) return json({ ok: false, reason: "perfil" });
        const bad = await checkProfile(body);
        if (bad) return json({ ok: false, reason: bad });
        const { error: e2 } = await db.from("pk_accounts").insert({ user_id: uid, email, cpf_hash: await cpfHash(body.cpf), birth: body.birth });
        if (e2) return json({ ok: false, reason: "cpfExiste" });
      }
      const dev = await auth(body.wid, body.secret);
      let { data: w } = await db.from("pk_wallets").select(W_COLS).eq("user_id", uid).maybeSingle();
      if (!w && dev && !dev.user_id) {
        await db.from("pk_wallets").update({ user_id: uid }).eq("id", dev.id).is("user_id", null);
        w = { ...dev, user_id: uid };
      } else if (!w) {
        const { data: nw } = await db.from("pk_wallets").insert({ secret_hash: await sha(crypto.randomUUID()), user_id: uid, name: email.split("@")[0].slice(0, 14) }).select(W_COLS).single();
        w = nw;
      } else if (dev && dev.id !== w.id && !dev.user_id) {
        const { data: bal } = await db.rpc("pk_merge", { p_from: dev.id, p_to: w.id });
        if (typeof bal === "number") w = { ...w, chips: bal };
      }
      if (!w) return json({ ok: false, reason: "erro" });
      const secret = dev && dev.id === w.id ? String(body.secret) : await newKey(w.id);
      return json({ ok: true, secret, ...(await walletOut(w)) });
    }

    const w = await auth(body.wid, body.secret);
    if (!w) return json({ error: "Banca não encontrada" }, 401);
    // conta bloqueada: só pode sair da mesa (recebe as próprias fichas), confirmar Pix já pago, ver saques e sair
    if (isBanned(w) && !["cashout", "status", "logout", "wd_mine", "feed"].includes(action)) return json({ ok: false, reason: "banido", ...banOut(w) });

    if (action === "logout") {
      await db.from("pk_wallet_keys").delete().eq("wallet_id", w.id).eq("secret_hash", await sha(String(body.secret)));
      return json({ ok: true });
    }

    if (action === "buy") {
      if (!Deno.env.get("WOOVI_APP_ID")) return json({ error: "Pagamento indisponível" }, 503);
      const reais = Math.floor(Number(body.reais ?? MIN_REAIS));
      if (!Number.isFinite(reais) || reais < MIN_REAIS) return json({ error: `Valor mínimo: R$ ${MIN_REAIS}` }, 400);
      if (reais > MAX_REAIS) return json({ error: `Valor máximo: R$ ${MAX_REAIS}` }, 400);
      const cents = reais * 100, chips = reais * CHIPS_PER_REAL;
      const { data: cur } = await db.from("pk_charges").select("*").eq("wallet_id", w.id).eq("status", "pending")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (cur) {
        const r = await sync(cur);
        if (r.c.status === "pending" && r.c.amount_cents === cents && new Date(r.c.expires_at) > new Date(Date.now() + 60000)) return json(pub(r.c, w.chips));
      }
      const corr = `pk-${crypto.randomUUID()}`, expiresIn = 30 * 60;
      const d = await woovi("/charge", {
        method: "POST",
        body: JSON.stringify({ correlationID: corr, value: cents, expiresIn, comment: `${chips.toLocaleString("pt-BR")} fichas Cadernex Poker` }),
      });
      const ch = d.charge || {};
      const row = {
        correlation_id: corr, wallet_id: w.id, amount_cents: cents, chips, status: "pending",
        br_code: d.brCode || ch.brCode, qr_image: ch.qrCodeImage, payment_link: ch.paymentLinkUrl,
        expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
      };
      const { data: c, error } = await db.from("pk_charges").insert(row).select().single();
      if (error) return json({ error: "Não foi possível registrar a cobrança" }, 500);
      return json(pub(c, w.chips));
    }

    if (action === "status") {
      const { data: c } = await db.from("pk_charges").select("*").eq("correlation_id", String(body.corr || "")).eq("wallet_id", w.id).maybeSingle();
      if (!c) return json({ error: "Cobrança não encontrada" }, 404);
      const r = await sync(c);
      return json(pub(r.c, r.bal ?? w.chips));
    }

    if (action === "buyin") {
      // senta com até 1.000 fichas; com menos, senta com tudo o que tem (joga até zerar)
      const { data } = await db.rpc("pk_buyin", { p_wallet: w.id, p_max: TABLE_BUYIN });
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) return json({ ok: false, chips: 0 });
      return json({ ok: true, chips: row.balance, seat: row.taken });
    }

    if (action === "cashout") {
      const amt = Math.floor(Number(body.amount));
      if (!Number.isFinite(amt) || amt < 0 || amt > MAX_CASHOUT) return json({ error: "Valor inválido" }, 400);
      // só credita se a banca entrou numa mesa (pk_buyin), uma vez, até MAX_CASHOUT
      const { data: bal } = await db.rpc("pk_cashout", { p_wallet: w.id, p_amount: amt, p_cap: MAX_CASHOUT });
      return json({ ok: true, chips: bal ?? w.chips });
    }

    if (action === "withdraw") {
      if (!w.user_id) return json({ ok: false, reason: "conta" });
      const { data: acc } = await db.from("pk_accounts").select("cpf_hash").eq("user_id", w.user_id).maybeSingle();
      const cpf = String(body.cpf ?? "").replace(/\D/g, "");
      if (!acc || !cpfOk(cpf) || acc.cpf_hash !== (await cpfHash(cpf))) return json({ ok: false, reason: "cpfConta" });
      const { data: ud } = await db.auth.admin.getUserById(w.user_id);
      if (!ud?.user?.email_confirmed_at) return json({ ok: false, reason: "confirmar" });
      const chips = Math.floor(Number(body.chips));
      const { data } = await db.rpc("pk_withdraw_request", { p_wallet: w.id, p_chips: chips, p_cpf: cpf, p_min: MIN_WITHDRAW });
      const r = Array.isArray(data) ? data[0] : data;
      if (!r || !r.ok) return json({ ok: false, reason: r?.msg || "erro", chips: r?.balance ?? null });
      return json({ ok: true, chips: r.balance, id: r.wd_id });
    }

    if (action === "wd_mine") {
      const { data } = await db.from("pk_withdrawals").select("id,chips,cents,status,note,created_at,decided_at")
        .eq("wallet_id", w.id).order("created_at", { ascending: false }).limit(5);
      return json({ ok: true, list: data ?? [] });
    }

    if (action === "wd_list" || action === "wd_decide") {
      if (!w.is_mod) return json({ error: "Só o moderador" }, 403);
      if (action === "wd_decide") {
        const { data } = await db.rpc("pk_withdraw_decide", { p_id: Math.floor(Number(body.id)), p_paid: body.paid === true, p_note: String(body.note ?? "").slice(0, 200) });
        return json({ ok: data === "ok", reason: data });
      }
      const cols = "id,wallet_id,chips,cents,cpf,status,note,created_at,decided_at";
      const [{ data: open }, { data: done }] = await Promise.all([
        db.from("pk_withdrawals").select(cols).eq("status", "pending").order("created_at", { ascending: true }).limit(50),
        db.from("pk_withdrawals").select(cols).neq("status", "pending").order("decided_at", { ascending: false }).limit(20),
      ]);
      const list = [...(open ?? []), ...(done ?? [])];
      const ids: string[] = [...new Set(list.map((x: any) => String(x.wallet_id)))];
      const info: Record<string, any> = {};
      for (const id of ids) {
        const { data: wl } = await db.from("pk_wallets").select("name,code,chips,created_at,user_id").eq("id", id).maybeSingle();
        const [{ data: acc }, { data: ch }, { data: tin }, { data: tout }, { data: led }] = await Promise.all([
          db.from("pk_accounts").select("email").eq("user_id", wl?.user_id ?? "00000000-0000-0000-0000-000000000000").maybeSingle(),
          db.from("pk_charges").select("amount_cents").eq("wallet_id", id).eq("status", "paid"),
          db.from("pk_transfers").select("amount").eq("to_wallet", id),
          db.from("pk_transfers").select("amount").eq("from_wallet", id),
          db.from("pk_ledger").select("kind,delta").eq("wallet_id", id),
        ]);
        const sum = (a: any[] | null, k: string) => (a ?? []).reduce((n, x) => n + Number(x[k] || 0), 0);
        const mesa = (led ?? []).filter((x: any) => x.kind.startsWith("mesa_"));
        info[id] = {
          name: wl?.name, code: wl?.code, chips: wl?.chips, since: wl?.created_at, email: acc?.email ?? null,
          boughtCents: sum(ch, "amount_cents"), received: sum(tin, "amount"), sent: sum(tout, "amount"),
          tableNet: sum(mesa, "delta"), tables: mesa.filter((x: any) => x.kind === "mesa_entrada").length,
        };
      }
      return json({ ok: true, list: list.map((x: any) => ({ ...x, acct: info[String(x.wallet_id)] })) });
    }

    // ---------- denúncias e bloqueios ----------
    if (action === "report") {
      const code = String(body.code ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
      const reason = String(body.reason ?? "");
      if (!["hack", "conluio", "dumping", "multicontas", "ofensa", "outro"].includes(reason)) return json({ ok: false, reason: "motivo" });
      const { data: tg } = await db.from("pk_wallets").select("id").eq("code", code).maybeSingle();
      if (!tg) return json({ ok: false, reason: "destino" });
      const note = String(body.note ?? "").replace(/[<>]/g, "").trim().slice(0, 300);
      const { data } = await db.rpc("pk_report", { p_reporter: w.id, p_target: tg.id, p_reason: reason, p_note: note });
      return json({ ok: data === "ok" || data === "auto", result: data, reason: data });
    }
    if (action.startsWith("mod_")) {
      if (!w.is_mod) return json({ error: "Só o moderador" }, 403);
      if (action === "mod_reports") { const { data } = await db.rpc("pk_mod_reports"); return json({ ok: true, ...(data ?? {}) }); }
      const code = String(body.code ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
      const { data: tg } = await db.from("pk_wallets").select("id,is_mod,kind").eq("code", code).maybeSingle();
      if (!tg || tg.is_mod || tg.kind) return json({ ok: false, reason: "destino" });
      if (action === "mod_ban") {
        const days = Math.floor(Number(body.days));
        if (![0, 1, 7, 30].includes(days)) return json({ ok: false, reason: "prazo" });
        const until = days === 0 ? "9999-12-31T00:00:00Z" : new Date(Date.now() + days * 864e5).toISOString();
        const why = String(body.reason ?? "").replace(/[<>]/g, "").trim().slice(0, 200) || "Violação das regras";
        const { data } = await db.rpc("pk_ban", { p_target: tg.id, p_mod: w.id, p_reason: why, p_until: until });
        return json({ ok: (data ?? 0) > 0, count: data });
      }
      if (action === "mod_unban") { const { data } = await db.rpc("pk_unban", { p_target: tg.id }); return json({ ok: true, count: data }); }
      if (action === "mod_dismiss") { await db.from("pk_reports").update({ status: "closed" }).eq("target", tg.id).eq("status", "open"); return json({ ok: true }); }
      return json({ error: "Ação inválida" }, 400);
    }

    if (action === "profile") {
      const av = Math.max(0, Math.min(11, Math.floor(Number(body.av) || 0)));
      const cc = /^[A-Z]{2}$/.test(String(body.cc ?? "")) ? String(body.cc) : null;
      const bio = String(body.bio ?? "").replace(/[<>]/g, "").slice(0, 80) || null;
      await db.from("pk_wallets").update({ av, cc, bio }).eq("id", w.id);
      return json({ ok: true });
    }

    // ---------- amigos e recados ----------
    if (action.startsWith("fr_") || action.startsWith("scrap_")) {
      if (!w.user_id) return json({ ok: false, reason: "conta" });
      const PUBC = "id,code,name,av,cc,bio";
      const byCode = async (c: unknown) => {
        const code = String(c ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
        if (code.length !== 8) return null;
        const { data } = await db.from("pk_wallets").select(PUBC + ",user_id").eq("code", code).maybeSingle();
        return data;
      };
      const pair = async (o: string) => {
        const { data } = await db.from("pk_friends").select("*").or(`and(requester.eq.${w.id},addressee.eq.${o}),and(requester.eq.${o},addressee.eq.${w.id})`).maybeSingle();
        return data;
      };
      const pubOf = (x: any) => ({ code: x.code, name: x.name, av: x.av, cc: x.cc, bio: x.bio });

      if (action === "fr_list") {
        const { data: rows } = await db.from("pk_friends").select("*").or(`requester.eq.${w.id},addressee.eq.${w.id}`).limit(500);
        const ids = [...new Set((rows ?? []).map((r: any) => (r.requester === w.id ? r.addressee : r.requester)))];
        const { data: ws } = ids.length ? await db.from("pk_wallets").select(PUBC).in("id", ids) : { data: [] as any[] };
        const m = new Map((ws ?? []).map((x: any) => [x.id, x]));
        const friends: any[] = [], incoming: any[] = [], outgoing: any[] = [];
        for (const r of rows ?? []) {
          const o = m.get(r.requester === w.id ? r.addressee : r.requester); if (!o) continue;
          if (r.status === "accepted") friends.push(pubOf(o));
          else if (r.addressee === w.id) incoming.push(pubOf(o)); else outgoing.push(pubOf(o));
        }
        friends.sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return json({ ok: true, friends, incoming, outgoing });
      }
      const wall = async (id: string) => {
        const { data: sc } = await db.from("pk_scraps").select("id,from_wallet,body,created_at").eq("to_wallet", id).order("created_at", { ascending: false }).limit(40);
        const fids = [...new Set((sc ?? []).map((x: any) => x.from_wallet))];
        const { data: fw } = fids.length ? await db.from("pk_wallets").select(PUBC).in("id", fids) : { data: [] as any[] };
        const fm = new Map((fw ?? []).map((x: any) => [x.id, x]));
        return (sc ?? []).map((x: any) => ({ id: x.id, text: x.body, at: x.created_at, from: fm.get(x.from_wallet) ? pubOf(fm.get(x.from_wallet)) : null, mine: x.from_wallet === w.id }));
      };
      if (action === "scrap_list" && (!body.code || String(body.code).toUpperCase() === w.code)) return json({ ok: true, list: await wall(w.id) });
      const o = await byCode(body.code);
      if (!o) return json({ ok: false, reason: "destino" });
      if (o.id === w.id) return json({ ok: false, reason: "mesma" });
      const pr = await pair(o.id);

      if (action === "fr_add") {
        if (!o.user_id) return json({ ok: false, reason: "semConta" });
        if (pr?.status === "accepted") return json({ ok: true, state: "amigos", friend: pubOf(o) });
        if (pr && pr.requester === o.id) { // ele já tinha pedido: vira amizade
          await db.from("pk_friends").update({ status: "accepted", accepted_at: new Date().toISOString() }).eq("requester", o.id).eq("addressee", w.id);
          return json({ ok: true, state: "amigos", friend: pubOf(o) });
        }
        if (pr) return json({ ok: true, state: "enviado", friend: pubOf(o) });
        const { count } = await db.from("pk_friends").select("requester", { count: "exact", head: true }).eq("requester", w.id).eq("status", "pending");
        if ((count ?? 0) >= 50) return json({ ok: false, reason: "limite" });
        await db.from("pk_friends").insert({ requester: w.id, addressee: o.id });
        return json({ ok: true, state: "enviado", friend: pubOf(o) });
      }
      if (action === "fr_answer") {
        if (!pr || pr.requester !== o.id || pr.status !== "pending") return json({ ok: false, reason: "pedido" });
        if (body.accept === true) await db.from("pk_friends").update({ status: "accepted", accepted_at: new Date().toISOString() }).eq("requester", o.id).eq("addressee", w.id);
        else await db.from("pk_friends").delete().eq("requester", o.id).eq("addressee", w.id);
        return json({ ok: true });
      }
      if (action === "fr_remove") {
        if (pr) await db.from("pk_friends").delete().eq("requester", pr.requester).eq("addressee", pr.addressee);
        return json({ ok: true });
      }
      const amigos = pr?.status === "accepted";
      if (action === "scrap_send") {
        const text = String(body.text ?? "").replace(/[<>]/g, "").trim().slice(0, 300);
        if (!text) return json({ ok: false, reason: "vazio" });
        if (!amigos) return json({ ok: false, reason: "naoAmigo" });
        const since = new Date(Date.now() - 60e3).toISOString();
        const { count } = await db.from("pk_scraps").select("id", { count: "exact", head: true }).eq("from_wallet", w.id).gt("created_at", since);
        if ((count ?? 0) >= 10) return json({ ok: false, reason: "muitas" });
        await db.from("pk_scraps").insert({ to_wallet: o.id, from_wallet: w.id, body: text });
        return json({ ok: true });
      }
      if (action === "scrap_list") { // mural de um amigo
        if (!amigos) return json({ ok: false, reason: "naoAmigo" });
        return json({ ok: true, list: await wall(o.id), friend: pubOf(o) });
      }
      return json({ error: "Ação inválida" }, 400);
    }

    // ---------- comunidades ----------
    if (action.startsWith("cm_")) {
      if (!w.user_id) return json({ ok: false, reason: "conta" });
      const PUBC = "id,code,name,av,cc,kind";
      const cid = Math.floor(Number(body.id) || 0);
      const isMember = async (c: number) => !!(await db.from("pk_comm_members").select("comm").eq("comm", c).eq("wallet", w.id).maybeSingle()).data;
      const cmOut = (c: any, mine: Set<number>) => ({ id: c.id, name: c.name, descr: c.descr, icon: c.icon, members: c.members, member: mine.has(c.id), owner: c.owner === w.id });

      if (action === "cm_list") {
        const { data: my } = await db.from("pk_comm_members").select("comm").eq("wallet", w.id).limit(200);
        const mine = new Set<number>((my ?? []).map((x: any) => x.comm));
        const q = String(body.q ?? "").replace(/[%_,()]/g, "").trim().slice(0, 40);
        let qb = db.from("pk_communities").select("id,name,descr,icon,members,owner").order("members", { ascending: false }).limit(40);
        if (q) qb = qb.ilike("name", `%${q}%`);
        const { data: all } = await qb;
        const { data: mineRows } = mine.size ? await db.from("pk_communities").select("id,name,descr,icon,members,owner").in("id", [...mine]) : { data: [] as any[] };
        return json({ ok: true, mine: (mineRows ?? []).map((c: any) => cmOut(c, mine)), all: (all ?? []).map((c: any) => cmOut(c, mine)) });
      }
      if (action === "cm_create") {
        const name = String(body.name ?? "").replace(/[<>]/g, "").trim().slice(0, 40);
        const descr = String(body.descr ?? "").replace(/[<>]/g, "").trim().slice(0, 300) || null;
        const icon = [...String(body.icon ?? "♠")].slice(0, 2).join("") || "♠";
        if (name.length < 3) return json({ ok: false, reason: "nome" });
        const { count } = await db.from("pk_communities").select("id", { count: "exact", head: true }).eq("owner", w.id);
        if ((count ?? 0) >= 10) return json({ ok: false, reason: "limite" });
        const { data: c, error } = await db.from("pk_communities").insert({ name, descr, icon, owner: w.id }).select("id,name,descr,icon,members,owner").single();
        if (error) return json({ ok: false, reason: "existe" });
        await db.from("pk_comm_members").insert({ comm: c.id, wallet: w.id });
        return json({ ok: true, comm: cmOut(c, new Set([c.id])) });
      }
      const { data: comm } = await db.from("pk_communities").select("id,name,descr,icon,members,owner").eq("id", cid).maybeSingle();
      if (!comm) return json({ ok: false, reason: "naoExiste" });
      const member = await isMember(cid);
      const recount = async () => { const { count } = await db.from("pk_comm_members").select("wallet", { count: "exact", head: true }).eq("comm", cid); await db.from("pk_communities").update({ members: count ?? 0 }).eq("id", cid); };

      if (action === "cm_join") { if (!member) { await db.from("pk_comm_members").insert({ comm: cid, wallet: w.id }); await recount(); } return json({ ok: true }); }
      if (action === "cm_leave") {
        if (comm.owner === w.id) return json({ ok: false, reason: "dono" });
        await db.from("pk_comm_members").delete().eq("comm", cid).eq("wallet", w.id); await recount(); return json({ ok: true });
      }
      if (action === "cm_posts") {
        let qb = db.from("pk_comm_posts").select("id,wallet,body,photo,created_at").eq("comm", cid).order("created_at", { ascending: false }).limit(25);
        if (body.before) qb = qb.lt("id", Math.floor(Number(body.before)));
        const { data: ps } = await qb;
        const ids = [...new Set((ps ?? []).map((x: any) => x.wallet))];
        const { data: ws } = ids.length ? await db.from("pk_wallets").select(PUBC).in("id", ids) : { data: [] as any[] };
        const m = new Map((ws ?? []).map((x: any) => [x.id, x]));
        const canMod = comm.owner === w.id || w.is_mod;
        return json({ ok: true, comm: cmOut(comm, new Set(member ? [cid] : [])), posts: (ps ?? []).map((x: any) => {
          const a = m.get(x.wallet) as any;
          return { id: x.id, text: x.body, photo: x.photo, at: x.created_at, by: a ? { code: a.code, name: a.name, av: a.av, cc: a.cc, kind: a.kind ?? null } : null, canDel: canMod || x.wallet === w.id };
        }) });
      }
      if (action === "cm_post") {
        if (!member) return json({ ok: false, reason: "membro" });
        const text = String(body.text ?? "").replace(/[<>]/g, "").trim().slice(0, 500) || null;
        let photo: string | null = null;
        if (body.photo) {
          const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.photo));
          if (!m) return json({ ok: false, reason: "foto" });
          const bin = Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0));
          if (bin.length > 400000 || bin[0] !== 0xff || bin[1] !== 0xd8 || bin[2] !== 0xff) return json({ ok: false, reason: "foto" });
          const path = `c${cid}/${crypto.randomUUID()}.jpg`;
          const { error } = await db.storage.from("poker-posts").upload(path, bin, { contentType: "image/jpeg", upsert: false });
          if (error) return json({ ok: false, reason: "foto" });
          photo = db.storage.from("poker-posts").getPublicUrl(path).data.publicUrl;
        }
        if (!text && !photo) return json({ ok: false, reason: "vazio" });
        const since = new Date(Date.now() - 60e3).toISOString();
        const { count } = await db.from("pk_comm_posts").select("id", { count: "exact", head: true }).eq("wallet", w.id).gt("created_at", since);
        if ((count ?? 0) >= 6) return json({ ok: false, reason: "muitas" });
        await db.from("pk_comm_posts").insert({ comm: cid, wallet: w.id, body: text, photo });
        return json({ ok: true });
      }
      if (action === "cm_del") {
        const { data: post } = await db.from("pk_comm_posts").select("id,wallet,photo").eq("id", Math.floor(Number(body.post))).eq("comm", cid).maybeSingle();
        if (!post) return json({ ok: false, reason: "naoExiste" });
        if (!(post.wallet === w.id || comm.owner === w.id || w.is_mod)) return json({ ok: false, reason: "perm" });
        if (post.photo) { const k = String(post.photo).split("/poker-posts/")[1]; if (k) await db.storage.from("poker-posts").remove([k]); }
        await db.from("pk_comm_posts").delete().eq("id", post.id);
        return json({ ok: true });
      }
      return json({ error: "Ação inválida" }, 400);
    }

    // ---------- torneio Sit & Go ----------
    if (action.startsWith("tn_")) {
      const ENTRY = 1000;
      if (action === "tn_join") {
        const { data } = await db.rpc("pk_tn_join", { p_wallet: w.id, p_entry: ENTRY });
        const r = Array.isArray(data) ? data[0] : data;
        if (!r || !r.ok) return json({ ok: false, reason: r?.msg || "erro", chips: r?.balance ?? null });
        return json({ ok: true, tid: r.tid, created: r.created, chips: r.balance, entry: ENTRY });
      }
      const tid = Math.floor(Number(body.tid) || 0);
      const { data: t } = await db.from("pk_tourneys").select("*").eq("id", tid).maybeSingle();
      const { data: ents } = await db.from("pk_tourney_entries").select("wallet,report,place,prize").eq("tid", tid);
      const mine = (ents ?? []).find((e: any) => e.wallet === w.id);
      if (!t || !mine) return json({ ok: false, reason: "naoInscrito" });
      const age = Date.now() - new Date(t.created_at).getTime();
      if (action === "tn_start") {
        if (t.status === "open") await db.from("pk_tourneys").update({ status: "running", started_at: new Date().toISOString() }).eq("id", tid).eq("status", "open");
        return json({ ok: true });
      }
      if (action === "tn_report") {
        if (t.status !== "running" && t.status !== "open") return json({ ok: true, status: t.status, place: mine.place, prize: mine.prize });
        const codes = (Array.isArray(body.order) ? body.order : []).map((c: unknown) => String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((c: string) => c.length === 8).slice(0, 2);
        if (!codes.length) return json({ ok: false, reason: "ordem" });
        const { data: ws } = await db.from("pk_wallets").select("id,code").in("code", codes);
        const ids = codes.map((c: string) => (ws ?? []).find((x: any) => x.code === c)?.id);
        const entSet = new Set((ents ?? []).map((e: any) => e.wallet));
        if (!ids[0] || !entSet.has(ids[0]) || (ids[1] && !entSet.has(ids[1]))) return json({ ok: false, reason: "ordem" });
        await db.from("pk_tourney_entries").update({ report: codes }).eq("tid", tid).eq("wallet", w.id);
        const n = (ents ?? []).length;
        const reps = (ents ?? []).map((e: any) => (e.wallet === w.id ? codes : e.report)).filter(Boolean).map((r: string[]) => r.join(","));
        const agree = reps.filter((r: string) => r === codes.join(",")).length;
        // paga quando há só 1 pessoa, ou quando 2 pessoas relatam o mesmo pódio
        if (n === 1 || agree >= 2) {
          await db.rpc("pk_tn_pay", { p_tid: tid, p_first: ids[0], p_second: ids[1] ?? null });
          const { data: me2 } = await db.from("pk_tourney_entries").select("place,prize").eq("tid", tid).eq("wallet", w.id).maybeSingle();
          const { data: wb } = await db.from("pk_wallets").select("chips").eq("id", w.id).maybeSingle();
          return json({ ok: true, status: "done", place: me2?.place ?? null, prize: me2?.prize ?? 0, chips: wb?.chips });
        }
        return json({ ok: true, status: "waiting" });
      }
      if (action === "tn_status") {
        // anfitrião sumiu: torneio que não começou em 5 min, ou não acabou em 2 h, devolve as inscrições
        if ((t.status === "open" && age > 5 * 60e3) || (t.status === "running" && age > 2 * 3600e3)) await db.rpc("pk_tn_refund", { p_tid: tid });
        const { data: t2 } = await db.from("pk_tourneys").select("status").eq("id", tid).maybeSingle();
        const { data: me2 } = await db.from("pk_tourney_entries").select("place,prize").eq("tid", tid).eq("wallet", w.id).maybeSingle();
        const { data: wb } = await db.from("pk_wallets").select("chips").eq("id", w.id).maybeSingle();
        return json({ ok: true, status: t2?.status, place: me2?.place ?? null, prize: me2?.prize ?? 0, chips: wb?.chips, players: (ents ?? []).length });
      }
      return json({ error: "Ação inválida" }, 400);
    }

    if (action === "feed") {
      const since = body.period === "all" ? "2020-01-01T00:00:00Z" : new Date(Date.now() - 7 * 864e5).toISOString();
      const [{ data: rank }, { data: news }, { data: countries }] = await Promise.all([
        db.rpc("pk_ranking", { p_since: since, p_limit: 20 }),
        db.rpc("pk_tn_feed"),
        db.rpc("pk_ranking_cc", { p_since: since }),
      ]);
      return json({ ok: true, ranking: rank ?? [], news: news ?? [], countries: countries ?? [] });
    }

    if (action === "send") {
      const amount = Math.floor(Number(body.amount));
      const to = String(body.to || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
      const { data } = await db.rpc("pk_transfer", { p_from: w.id, p_to_code: to, p_amount: amount });
      const r = Array.isArray(data) ? data[0] : data;
      if (!r || !r.ok) return json({ ok: false, reason: r?.msg || "erro", sendable: r?.balance ?? null });
      return json({ ok: true, chips: r.balance, toName: r.to_name });
    }

    return json({ error: "Ação inválida" }, 400);
  } catch (err) {
    return json({ error: (err as Error).message || "Erro" }, 502);
  }
});
