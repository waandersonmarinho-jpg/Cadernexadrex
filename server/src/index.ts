/* =====================================================================
   Xadrez de Guerra · Servidor de campeonatos (Node + TypeScript + Socket.io)
   Rotas HTTP:
     GET  /saude                              → verificação de vida
     GET  /torneios                           → lista pública
     POST /webhooks/woovi                     → evento OPENPIX:CHARGE_COMPLETED (assinatura validada)
     POST /admin/torneios                     → criar torneio            (header x-admin-token)
     POST /admin/torneios/:id/aprovar-premio  → aprovar/reenviar prêmio  (header x-admin-token)
     GET  /admin/denuncias                    → denúncias abertas        (header x-admin-token)
   Socket.io: autenticação pelo token do Supabase Auth (o mesmo do site).
   ===================================================================== */
import http from "node:http";
import crypto from "node:crypto";
import express from "express";
import { Server } from "socket.io";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { config } from "./config.js";
import { TorneioEngine } from "./engine/torneioEngine.js";
import { validarAssinatura } from "./services/wooviService.js";

const db = new PrismaClient();
const supabase = createClient(config.supabaseUrl, config.supabaseServiceKey, { auth: { persistSession: false } });

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && config.origensPermitidas.includes(o)) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: config.origensPermitidas, credentials: false },
  pingInterval: 10_000,
  pingTimeout: 8_000,
});
const engine = new TorneioEngine(io, db);

/* ----------------------------------------------------------------- público */
app.get("/saude", (_req, res) => res.json({ ok: true }));
app.get("/torneios", async (_req, res, next) => {
  try { res.json(await engine.listarTorneios()); } catch (e) { next(e); }
});

/* ----------------------------------------------------------------- webhook */
// corpo BRUTO: a assinatura é calculada sobre os bytes exatos enviados pela Woovi
app.post("/webhooks/woovi", express.raw({ type: "*/*", limit: "256kb" }), async (req, res) => {
  const corpo = req.body as Buffer;
  // camada extra opcional: o mesmo segredo cadastrado no campo "Authorization" do webhook na Woovi
  const segredo = process.env.WOOVI_WEBHOOK_AUTH || "";
  if (segredo) {
    const x = Buffer.from(req.header("authorization") || ""), y = Buffer.from(segredo);
    if (x.length !== y.length || !crypto.timingSafeEqual(x, y)) return res.status(401).json({ erro: "não autorizado" });
  }
  const ok = await validarAssinatura(corpo, req.header("x-webhook-signature") ?? undefined);
  if (!ok) return res.status(401).json({ erro: "assinatura inválida" });
  let evento: any;
  try { evento = JSON.parse(corpo.toString("utf8")); } catch { return res.status(400).json({ erro: "json" }); }
  // a Woovi faz um POST de teste ao cadastrar o webhook
  if (evento?.evento === "teste_webhook" || evento?.event === "teste_webhook") return res.json({ ok: true });
  const tipo = evento?.event || evento?.evento;
  const correlationID: string | undefined = evento?.charge?.correlationID;
  res.json({ ok: true }); // responde rápido; processa em seguida
  if (correlationID && (!tipo || tipo === "OPENPIX:CHARGE_COMPLETED")) {
    engine.confirmarPagamento(correlationID, evento).catch((e) => console.error("[webhook]", correlationID, e));
  }
});

/* ------------------------------------------------------------------- admin */
const admin: express.RequestHandler = (req, res, next) => {
  const t = req.header("x-admin-token") || "";
  const a = Buffer.from(t), b = Buffer.from(config.adminToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ erro: "não autorizado" });
  next();
};
app.use("/admin", express.json({ limit: "32kb" }), admin);

const NovoTorneio = z.object({
  nome: z.string().min(3).max(80),
  tamanho: z.union([z.literal(8), z.literal(16), z.literal(32)]),
  inscricoesAte: z.string(),
  minimoInscritos: z.number().int().min(2).max(32).optional(),
});
app.post("/admin/torneios", async (req, res) => {
  const d = NovoTorneio.safeParse(req.body);
  if (!d.success) return res.status(400).json({ erro: d.error.flatten() });
  try { res.json(await engine.criarTorneio(d.data)); } catch (e) { res.status(400).json({ erro: (e as Error).message }); }
});
app.post("/admin/torneios/:id/aprovar-premio", async (req, res) => {
  try { res.json(await engine.aprovarPremioAdmin(req.params.id)); } catch (e) { res.status(400).json({ erro: (e as Error).message }); }
});
app.get("/admin/denuncias", async (_req, res) => {
  res.json(await db.denuncia.findMany({ where: { status: "ABERTA" }, orderBy: { criadoEm: "desc" }, take: 100 }));
});

app.use(((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ erro: "erro interno" });
}) as express.ErrorRequestHandler);

/* ------------------------------------------------------------------ socket */
io.use(async (socket, next) => {
  const token = String(socket.handshake.auth?.token || "");
  if (!token) return next(new Error("sem token"));
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return next(new Error("token inválido"));
  socket.data.userId = data.user.id;
  next();
});
io.on("connection", (s) => engine.conectar(s));

await engine.iniciar();
server.listen(config.porta, () => console.log(`[xadrez-de-guerra] servidor de campeonatos na porta ${config.porta}`));

const sair = async () => { io.close(); await db.$disconnect(); process.exit(0); };
process.on("SIGTERM", sair);
process.on("SIGINT", sair);
