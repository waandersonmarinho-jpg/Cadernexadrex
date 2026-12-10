/* =====================================================================
   torneioEngine — motor de campeonato e partida (autoritativo no servidor)
   ---------------------------------------------------------------------
   Inscrições ......... cobrança Pix → webhook → confirmação (CPF do pagador
                        precisa ser o do inscrito) → chave inicia ao lotar
                        ou na data limite (com byes) → cancela e estorna
                        se não atingir o mínimo.
   Chave .............. eliminatória 8/16/32 (3, 4 ou 5 rodadas), sorteio
                        criptográfico, vencedor da posição par joga de brancas.
   Partida ............ regras validadas com chess.js; relógio de 3 min
                        controlado pelo servidor; empate → jogo 2 com cores
                        invertidas → Armageddon (brancas 3 min × pretas 2 min,
                        empate = pretas vencem).
   W.O. ............... fora da tela > 5 s, desconectado > 20 s, não
                        compareceu em 60 s, desistência.
   Chat ............... moderado (moderacao.ts), 1 msg / 2 s, silenciar,
                        denunciar (salva PGN + chat).
   Encerramento ....... final decidida → torneio FINALIZADO → prêmio de 50%
                        (wooviService.enviarPremio, idempotente). Até o teto
                        (R$ 200) sai na hora; acima → AGUARDANDO_APROVACAO_ADMIN.
   Estado ao vivo fica em memória (uma instância do servidor) e cada lance
   é gravado no banco; ao reiniciar, as partidas em andamento são retomadas.
   ===================================================================== */
import { Chess } from "chess.js";
import type { Server, Socket } from "socket.io";
import { Prisma, PrismaClient } from "@prisma/client";
import { config } from "../config.js";
import { cpfValido, idade, soDigitos } from "../services/cpf.js";
import { moderar, MOTIVOS_TEXTO } from "../services/moderacao.js";
import * as woovi from "../services/wooviService.js";
import { paresPrimeiraRodada, proximaPosicao, tamanhoDaChave, totalRodadas, TAMANHOS_VALIDOS } from "./chave.js";

type Cor = "w" | "b";
type Ack = (r: unknown) => void;

interface PartidaViva {
  id: string;
  torneioId: string;
  rodada: number;
  posicao: number;
  jogo: number;
  tipo: "NORMAL" | "DESEMPATE" | "ARMAGEDDON";
  brancasId: string;
  pretasId: string;
  chess: Chess;
  lances: Array<{ from: string; to: string; promotion?: string; san: string; ms: number; relogioW: number; relogioB: number; em: string }>;
  relogio: Record<Cor, number>;
  vezDesde: number | null;
  iniciada: boolean;
  encerrada: boolean;
  presentes: Set<string>;
  tRelogio?: NodeJS.Timeout;
  tComparecimento?: NodeJS.Timeout;
  tFoco: Map<string, NodeJS.Timeout>;
  tDesconexao: Map<string, NodeJS.Timeout>;
}

const TEXTO_MOTIVO: Record<string, string> = {
  XEQUE_MATE: "Xeque-mate",
  TEMPO: "Tempo esgotado",
  DESISTENCIA: "Desistência",
  WO_FOCO: "W.O. — saiu da tela do jogo por mais de 5 segundos",
  WO_DESCONEXAO: "W.O. — desconectado por tempo demais",
  WO_AUSENCIA: "W.O. — não compareceu à partida",
  AMBOS_AUSENTES: "Nenhum jogador compareceu",
  BYE: "Avança direto (sem adversário)",
  EMPATE_AFOGAMENTO: "Empate por afogamento",
  EMPATE_REPETICAO: "Empate por repetição",
  EMPATE_MATERIAL: "Empate por material insuficiente",
  EMPATE_50_LANCES: "Empate pela regra dos 50 lances",
  EMPATE_TEMPO_SEM_MATERIAL: "Tempo esgotado, mas o adversário não tem material para dar mate — empate",
  EMPATE_ARMAGEDDON: "Empate no Armageddon — pretas vencem",
  DESCLASSIFICACAO: "Desclassificação",
};

/* fila por chave: serializa mutações da mesma partida/torneio */
const filas = new Map<string, Promise<unknown>>();
function serial<T>(chave: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(chave) ?? Promise.resolve();
  const proxima = anterior.then(fn);
  const guarda = proxima.then(() => undefined, () => undefined);
  filas.set(chave, guarda);
  guarda.then(() => { if (filas.get(chave) === guarda) filas.delete(chave); });
  return proxima;
}

const ehUnico = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const outra = (c: Cor): Cor => (c === "w" ? "b" : "w");

export class TorneioEngine {
  private vivas = new Map<string, PartidaViva>();
  private sockets = new Map<string, Set<Socket>>();

  constructor(private io: Server, private db: PrismaClient) {}

  /* =============================================================== boot */
  async iniciar() {
    const ativas = await this.db.partida.findMany({ where: { status: { in: ["AGUARDANDO", "EM_ANDAMENTO"] } } });
    for (const p of ativas) await this.carregarPartida(p, true);
    const pendentes = await this.db.torneio.findMany({ where: { status: "FINALIZADO", premioStatus: "PROCESSANDO" } });
    for (const t of pendentes) this.pagarPremio(t.id).catch((e) => console.error("[premio]", t.id, e));
    setInterval(() => this.rotina().catch((e) => console.error("[rotina]", e)), 30_000);
    await this.rotina();
  }

  /** IMPORTANTE: iniciarTorneio/avancarInterno rodam DENTRO de serial(`t:<id>`);
   *  nunca chame avancar() (que entra na fila) de dentro dela — travaria. */
  /** a cada 30 s: expira Pix não pagos e decide torneios cuja inscrição terminou */
  private async rotina() {
    await this.db.inscricao.updateMany({
      where: { status: "AGUARDANDO_PAGAMENTO", expiraEm: { lt: new Date() } },
      data: { status: "EXPIRADA" },
    });
    const vencidos = await this.db.torneio.findMany({ where: { status: "ABERTO", inscricoesAte: { lte: new Date() } } });
    for (const t of vencidos) {
      await serial(`t:${t.id}`, async () => {
        const n = await this.db.inscricao.count({ where: { torneioId: t.id, status: "CONFIRMADA" } });
        if (n >= Math.max(2, t.minimoInscritos)) await this.iniciarTorneio(t.id);
        else await this.cancelarTorneio(t.id, `Mínimo de ${t.minimoInscritos} inscritos não atingido`);
      });
    }
  }

  /* ========================================================== conexões */
  conectar(socket: Socket) {
    const uid: string = socket.data.userId;
    if (!this.sockets.has(uid)) this.sockets.set(uid, new Set());
    this.sockets.get(uid)!.add(socket);

    // reconexão: cancela W.O. por desconexão e avisa da partida pendente
    for (const p of this.vivas.values()) {
      if (p.encerrada || (p.brancasId !== uid && p.pretasId !== uid)) continue;
      const t = p.tDesconexao.get(uid);
      if (t) { clearTimeout(t); p.tDesconexao.delete(uid); }
      socket.emit("partida:convocada", { partidaId: p.id, rodada: p.rodada, jogo: p.jogo, tipo: p.tipo });
    }

    const on = (ev: string, fn: (d: any, ack: Ack) => Promise<unknown>) =>
      socket.on(ev, async (d: any, ack?: Ack) => {
        const responder: Ack = typeof ack === "function" ? ack : () => {};
        try { responder(await fn(d ?? {}, responder)); }
        catch (e) { console.error(`[${ev}]`, e); responder({ erro: (e as Error).message || "Erro" }); }
      });

    on("perfil:obter", async () => this.perfil(uid));
    on("perfil:salvar", async (d) => this.salvarPerfil(uid, d));
    on("torneios:listar", async () => this.listarTorneios());
    on("torneio:inscrever", async (d) => this.inscrever(uid, String(d.torneioId), String(d.nacao || "br")));
    on("torneio:status", async (d) => this.statusInscricao(uid, String(d.torneioId)));
    on("torneio:chave", async (d) => this.chaveDoTorneio(String(d.torneioId)));
    on("partida:entrar", async (d) => this.entrar(uid, socket, String(d.partidaId)));
    on("partida:lance", async (d) => this.lance(uid, String(d.partidaId), String(d.from), String(d.to), d.promotion ? String(d.promotion) : undefined));
    on("partida:foco", async (d) => this.foco(uid, String(d.partidaId), !!d.visivel));
    on("partida:desistir", async (d) => this.desistir(uid, String(d.partidaId)));
    on("chat:enviar", async (d) => this.chat(uid, String(d.partidaId), String(d.texto ?? "")));
    on("chat:silenciar", async (d) => this.silenciar(uid, String(d.partidaId)));
    on("partida:denunciar", async (d) => this.denunciar(uid, String(d.partidaId), String(d.motivo || "OUTRO"), d.detalhe ? String(d.detalhe) : undefined));

    socket.on("disconnect", () => {
      const set = this.sockets.get(uid);
      set?.delete(socket);
      if (set && set.size) return;
      this.sockets.delete(uid);
      for (const p of this.vivas.values()) {
        if (p.encerrada || (p.brancasId !== uid && p.pretasId !== uid)) continue;
        if (!p.iniciada) { p.presentes.delete(uid); continue; }
        if (p.tDesconexao.has(uid)) continue;
        this.avisar(p, `${this.corDe(p, uid) === "w" ? "Brancas" : "Pretas"} desconectou. W.O. em ${config.antiAbandono.desconexaoMs / 1000} s se não voltar.`);
        p.tDesconexao.set(uid, setTimeout(() => {
          serial(`p:${p.id}`, () => this.encerrar(p, outra(this.corDe(p, uid)), "WO_DESCONEXAO")).catch(console.error);
        }, config.antiAbandono.desconexaoMs));
      }
    });
  }

  private emitirUsuario(uid: string, ev: string, dados: unknown) {
    for (const s of this.sockets.get(uid) || []) s.emit(ev, dados);
  }

  /* ============================================================ perfil */
  private async perfil(uid: string) {
    const u = await this.db.usuario.findUnique({ where: { id: uid } });
    return {
      termosVersao: config.termosVersao,
      perfil: u ? { nome: u.nome, apelido: u.apelido, cpfFinal: u.cpf.slice(-2), termosAtualizados: u.termosVersao === config.termosVersao } : null,
    };
  }

  private async salvarPerfil(uid: string, d: any) {
    const nome = String(d.nome || "").replace(/[<>]/g, "").trim().slice(0, 80);
    const apelido = String(d.apelido || "").replace(/[<>]/g, "").trim().slice(0, 30);
    const cpf = soDigitos(d.cpf);
    const nasc = new Date(`${String(d.nascimento || "")}T12:00:00Z`);
    if (nome.split(/\s+/).length < 2) return { erro: "Informe seu nome completo" };
    if (apelido.length < 2) return { erro: "Informe um apelido de jogador" };
    if (!cpfValido(cpf)) return { erro: "CPF inválido" };
    if (isNaN(nasc.getTime())) return { erro: "Data de nascimento inválida" };
    if (idade(nasc) < 18) return { erro: "Campeonatos pagos são só para maiores de 18 anos" };
    if (d.aceiteTermos !== true || d.termosVersao !== config.termosVersao) return { erro: "Aceite os Termos de Uso e o Regulamento" };

    const atual = await this.db.usuario.findUnique({ where: { id: uid } });
    if (atual && atual.cpf !== cpf) return { erro: "O CPF da conta não pode ser alterado. Fale com o suporte." };
    try {
      await this.db.usuario.upsert({
        where: { id: uid },
        create: { id: uid, nome, apelido, cpf, nascimento: nasc, termosVersao: config.termosVersao, termosAceitosEm: new Date() },
        update: { nome, apelido, termosVersao: config.termosVersao, termosAceitosEm: new Date() },
      });
    } catch (e) {
      if (ehUnico(e)) return { erro: "Este CPF já tem uma conta. Cada CPF pode ter só uma conta." };
      throw e;
    }
    return { ok: true };
  }

  /* ========================================================= torneios */
  async criarTorneio(d: { nome: string; tamanho: number; inscricoesAte: string; minimoInscritos?: number }) {
    if (!TAMANHOS_VALIDOS.includes(d.tamanho as 8)) throw new Error("tamanho deve ser 8, 16 ou 32");
    const ate = new Date(d.inscricoesAte);
    if (isNaN(ate.getTime()) || ate <= new Date()) throw new Error("inscricoesAte deve ser uma data futura");
    const minimo = Math.min(d.tamanho, Math.max(2, d.minimoInscritos ?? d.tamanho));
    const t = await this.db.torneio.create({
      data: {
        nome: d.nome.slice(0, 80), tamanho: d.tamanho, minimoInscritos: minimo, inscricoesAte: ate,
        taxaCentavos: config.torneio.taxaCentavos, tempoMs: config.torneio.tempoMs, percentualPremio: config.torneio.percentualPremio,
      },
    });
    this.io.emit("torneios:atualizado");
    return t;
  }

  private premioEstimado(t: { bancaCentavos: number; taxasCentavos: number; percentualPremio: number }) {
    const base = config.torneio.premioSobre === "LIQUIDA" ? t.bancaCentavos - t.taxasCentavos : t.bancaCentavos;
    return Math.floor((Math.max(0, base) * t.percentualPremio) / 100);
  }

  async listarTorneios() {
    const lista = await this.db.torneio.findMany({
      where: { OR: [{ status: { in: ["ABERTO", "EM_ANDAMENTO"] } }, { finalizadoEm: { gte: new Date(Date.now() - 7 * 864e5) } }] },
      orderBy: { inscricoesAte: "asc" },
      take: 30,
    });
    const contagens = await this.db.inscricao.groupBy({
      by: ["torneioId"], where: { torneioId: { in: lista.map((t) => t.id) }, status: "CONFIRMADA" }, _count: true,
    });
    const n = new Map(contagens.map((c: any) => [c.torneioId, c._count as number]));
    const campeoes = await this.db.usuario.findMany({ where: { id: { in: lista.map((t) => t.campeaoId).filter(Boolean) as string[] } }, select: { id: true, apelido: true } });
    return lista.map((t) => ({
      id: t.id, nome: t.nome, status: t.status, tamanho: t.tamanho, rodadas: Math.log2(t.tamanho),
      minimo: t.minimoInscritos, inscritos: n.get(t.id) || 0, taxaCentavos: t.taxaCentavos, tempoMs: t.tempoMs,
      inscricoesAte: t.inscricoesAte, percentualPremio: t.percentualPremio, bancaCentavos: t.bancaCentavos,
      premioAtualCentavos: t.premioCentavos ?? this.premioEstimado(t),
      premioMaximoCentavos: Math.floor((t.taxaCentavos * t.tamanho * t.percentualPremio) / 100),
      rodadaAtual: t.rodadaAtual, campeao: campeoes.find((c) => c.id === t.campeaoId)?.apelido ?? null,
    }));
  }

  /* ========================================================= inscrição */
  private async inscrever(uid: string, torneioId: string, nacao: string) {
    const u = await this.db.usuario.findUnique({ where: { id: uid } });
    if (!u) return { erro: "PERFIL", mensagem: "Complete seu cadastro (nome, CPF e data de nascimento)." };
    if (u.termosVersao !== config.termosVersao) return { erro: "PERFIL", mensagem: "Aceite a versão atual dos Termos." };
    if (u.banidoAte && u.banidoAte > new Date()) return { erro: "Conta suspensa de campeonatos." };
    if (idade(u.nascimento) < 18) return { erro: "Só maiores de 18 anos." };

    return serial(`t:${torneioId}`, async () => {
      const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
      if (!t || t.status !== "ABERTO" || t.inscricoesAte <= new Date()) return { erro: "Inscrições encerradas." };

      const atual = await this.db.inscricao.findUnique({ where: { torneioId_usuarioId: { torneioId, usuarioId: uid } }, include: { transacoes: { where: { tipo: "COBRANCA" }, orderBy: { criadoEm: "desc" } } } });
      if (atual?.status === "CONFIRMADA") return { status: "CONFIRMADA" };
      if (atual?.status === "AGUARDANDO_PAGAMENTO" && atual.expiraEm > new Date() && atual.transacoes[0]?.brCode) {
        const tx = atual.transacoes[0];
        return { status: atual.status, brCode: tx.brCode, qrCodeImage: tx.qrCodeImage, link: tx.linkPagamento, valorCentavos: tx.valorCentavos, expiraEm: atual.expiraEm };
      }

      const ocupadas = await this.db.inscricao.count({
        where: { torneioId, OR: [{ status: "CONFIRMADA" }, { status: "AGUARDANDO_PAGAMENTO", expiraEm: { gt: new Date() } }] },
      });
      if (ocupadas >= t.tamanho) return { erro: "Chave lotada." };

      const expiraEm = new Date(Date.now() + config.woovi.cobrancaExpiraSeg * 1000);
      const nac = nacao.replace(/[^a-z]/gi, "").slice(0, 4).toLowerCase() || "br";
      const insc = atual
        ? await this.db.inscricao.update({ where: { id: atual.id }, data: { status: "AGUARDANDO_PAGAMENTO", expiraEm, nacao: nac, chavePix: u.cpf } })
        : await this.db.inscricao.create({ data: { torneioId, usuarioId: uid, nacao: nac, chavePix: u.cpf, expiraEm } });

      const tentativa = (atual?.transacoes.length ?? 0) + 1;
      const correlationID = tentativa === 1 ? `${torneioId}_${uid}` : `${torneioId}_${uid}_${tentativa}`;
      const tx = await this.db.transacaoWoovi.create({
        data: { tipo: "COBRANCA", correlationId: correlationID, torneioId, inscricaoId: insc.id, usuarioId: uid, valorCentavos: t.taxaCentavos, status: "CRIANDO" },
      });
      const c = await woovi.criarCobranca({ correlationID, valorCentavos: t.taxaCentavos, comentario: `Inscrição ${t.nome}`, cpf: u.cpf, nome: u.nome });
      await this.db.transacaoWoovi.update({
        where: { id: tx.id },
        data: { status: String(c.status || "ACTIVE"), brCode: c.brCode, qrCodeImage: c.qrCodeImage ?? null, linkPagamento: c.paymentLinkUrl ?? null, respostaWoovi: c as any },
      });
      return { status: "AGUARDANDO_PAGAMENTO", brCode: c.brCode, qrCodeImage: c.qrCodeImage, link: c.paymentLinkUrl, valorCentavos: t.taxaCentavos, expiraEm };
    });
  }

  private async statusInscricao(uid: string, torneioId: string) {
    const i = await this.db.inscricao.findUnique({ where: { torneioId_usuarioId: { torneioId, usuarioId: uid } }, include: { transacoes: { where: { tipo: "COBRANCA" }, orderBy: { criadoEm: "desc" }, take: 1 } } });
    if (!i) return { status: "NENHUMA" };
    // autocorreção: se o webhook atrasou, consulta a Woovi
    if (i.status === "AGUARDANDO_PAGAMENTO" && i.transacoes[0]) {
      await this.confirmarPagamento(i.transacoes[0].correlationId, null).catch(() => {});
      const j = await this.db.inscricao.findUnique({ where: { id: i.id } });
      return { status: j?.status };
    }
    return { status: i.status };
  }

  /** chamado pelo webhook (evento já com assinatura válida) ou pela consulta de status.
   *  Nunca confia no payload para decidir: reconsulta a cobrança na Woovi. */
  async confirmarPagamento(correlationId: string, evento: unknown | null) {
    const tx = await this.db.transacaoWoovi.findUnique({ where: { correlationId } });
    if (!tx || tx.tipo !== "COBRANCA" || tx.status === "COMPLETED" || !tx.inscricaoId) return;
    const c = await woovi.consultarCobranca(correlationId);
    if (c.status !== "COMPLETED") {
      if (c.status === "EXPIRED") await this.db.transacaoWoovi.update({ where: { id: tx.id }, data: { status: "EXPIRED" } });
      return;
    }

    await serial(`t:${tx.torneioId}`, async () => {
      const atual = await this.db.transacaoWoovi.findUnique({ where: { id: tx.id } });
      if (atual?.status === "COMPLETED") return;
      const insc = await this.db.inscricao.findUnique({ where: { id: tx.inscricaoId! }, include: { usuario: true } });
      const t = await this.db.torneio.findUnique({ where: { id: tx.torneioId } });
      if (!insc || !t) return;

      const pagador = woovi.extrairPagadorCpf(evento) ?? woovi.extrairPagadorCpf(c);
      const e2e = woovi.extrairEndToEndId(evento) ?? woovi.extrairEndToEndId(c);
      await this.db.transacaoWoovi.update({
        where: { id: tx.id },
        data: { status: "COMPLETED", pagadorCpf: pagador, endToEndId: e2e, taxaCentavos: typeof c.fee === "number" ? c.fee : null, respostaWoovi: (evento ?? c) as any },
      });

      if (pagador && pagador !== insc.usuario.cpf) {
        await this.db.inscricao.update({ where: { id: insc.id }, data: { status: "PAGADOR_DIVERGENTE" } });
        await this.estornarTransacao(tx.id, "Pix pago por CPF diferente do inscrito");
        this.emitirUsuario(insc.usuarioId, "inscricao:recusada", { torneioId: t.id, motivo: "O Pix precisa sair de uma conta no seu CPF. Valor devolvido." });
        return;
      }
      if (insc.status === "CONFIRMADA") { // pagou duas cobranças da mesma inscrição
        await this.estornarTransacao(tx.id, "Pagamento em duplicidade");
        this.emitirUsuario(insc.usuarioId, "inscricao:recusada", { torneioId: t.id, motivo: "Pagamento em duplicidade devolvido. Sua inscrição segue confirmada." });
        return;
      }
      if (!pagador) console.warn(`[pix] CPF do pagador não informado pela Woovi em ${correlationId} — confira no painel`);

      const confirmados = await this.db.inscricao.count({ where: { torneioId: t.id, status: "CONFIRMADA" } });
      if (t.status !== "ABERTO" || confirmados >= t.tamanho) {
        await this.db.inscricao.update({ where: { id: insc.id }, data: { status: "ESTORNADA" } });
        await this.estornarTransacao(tx.id, "Pagamento após encerramento das inscrições");
        this.emitirUsuario(insc.usuarioId, "inscricao:recusada", { torneioId: t.id, motivo: "As vagas acabaram antes do pagamento. Valor devolvido." });
        return;
      }

      await this.db.inscricao.update({ where: { id: insc.id }, data: { status: "CONFIRMADA", pagoEm: new Date() } });
      await this.db.torneio.update({
        where: { id: t.id },
        data: { bancaCentavos: { increment: tx.valorCentavos }, taxasCentavos: { increment: typeof c.fee === "number" ? c.fee : 0 } },
      });
      this.emitirUsuario(insc.usuarioId, "inscricao:confirmada", { torneioId: t.id });
      this.io.emit("torneios:atualizado");
      if (confirmados + 1 >= t.tamanho) await this.iniciarTorneio(t.id);
    });
  }

  private async estornarTransacao(cobrancaTxId: string, motivo: string) {
    const tx = await this.db.transacaoWoovi.findUnique({ where: { id: cobrancaTxId } });
    if (!tx || tx.status !== "COMPLETED") return;
    const correlationID = `estorno_${tx.inscricaoId ?? tx.id}`;
    try {
      await this.db.transacaoWoovi.create({
        data: { tipo: "ESTORNO", correlationId: correlationID, torneioId: tx.torneioId, inscricaoId: tx.inscricaoId, usuarioId: tx.usuarioId, valorCentavos: tx.valorCentavos, status: "CRIANDO" },
      });
    } catch (e) {
      if (ehUnico(e)) return; // já estornado
      throw e;
    }
    try {
      if (!tx.endToEndId) throw new Error("endToEndId ausente");
      const r = await woovi.estornar({ correlationID, endToEndId: tx.endToEndId, valorCentavos: tx.valorCentavos, comentario: `Estorno: ${motivo}` });
      await this.db.transacaoWoovi.update({ where: { correlationId: correlationID }, data: { status: "SOLICITADO", respostaWoovi: r as any } });
    } catch (e) {
      console.error("[estorno] falhou — fazer manualmente no painel da Woovi", correlationID, e);
      await this.db.transacaoWoovi.update({ where: { correlationId: correlationID }, data: { status: "FALHOU_MANUAL", respostaWoovi: { erro: String(e) } as any } });
    }
  }

  private async cancelarTorneio(torneioId: string, motivo: string) {
    const t = await this.db.torneio.update({ where: { id: torneioId }, data: { status: "CANCELADO", canceladoMotivo: motivo } });
    const pagas = await this.db.inscricao.findMany({ where: { torneioId, status: "CONFIRMADA" }, include: { transacoes: { where: { tipo: "COBRANCA", status: "COMPLETED" } } } });
    for (const i of pagas) {
      await this.db.inscricao.update({ where: { id: i.id }, data: { status: "ESTORNADA" } });
      for (const tx of i.transacoes) await this.estornarTransacao(tx.id, motivo);
      this.emitirUsuario(i.usuarioId, "torneio:cancelado", { torneioId, motivo: `${t.nome} cancelado: ${motivo}. Sua inscrição foi estornada.` });
    }
    await this.db.torneio.update({ where: { id: torneioId }, data: { bancaCentavos: 0 } });
    this.io.emit("torneios:atualizado");
  }

  /* ============================================================ chave */
  private async iniciarTorneio(torneioId: string) {
    const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
    if (!t || t.status !== "ABERTO") return;
    const inscritos = await this.db.inscricao.findMany({ where: { torneioId, status: "CONFIRMADA" } });
    const tam = tamanhoDaChave(inscritos.length, t.tamanho);
    const rodadas = totalRodadas(tam);
    await this.db.torneio.update({ where: { id: torneioId }, data: { status: "EM_ANDAMENTO", iniciadoEm: new Date(), totalRodadas: rodadas, rodadaAtual: 1 } });
    // pendentes viram expiradas: as vagas fecharam
    await this.db.inscricao.updateMany({ where: { torneioId, status: "AGUARDANDO_PAGAMENTO" }, data: { status: "EXPIRADA" } });

    const pares = paresPrimeiraRodada(inscritos.map((i) => i.usuarioId), tam);
    for (let pos = 0; pos < pares.length; pos++) {
      const [w, b] = pares[pos];
      if (!w || !b) {
        await this.db.partida.create({
          data: { torneioId, rodada: 1, posicao: pos, brancasId: w, pretasId: b, status: "FINALIZADA", motivo: "BYE", vencedorId: w ?? b, resultado: w ? "1-0" : "0-1", relogioBrancasMs: 0, relogioPretasMs: 0, finalizadaEm: new Date() },
        });
      } else {
        const p = await this.db.partida.create({ data: { torneioId, rodada: 1, posicao: pos, brancasId: w, pretasId: b, relogioBrancasMs: t.tempoMs, relogioPretasMs: t.tempoMs } });
        await this.carregarPartida(p, false);
      }
    }
    this.io.emit("torneios:atualizado");
    // byes avançam (já estamos dentro da fila do torneio: chama a versão interna)
    for (let pos = 0; pos < pares.length; pos++) if (!pares[pos][0] || !pares[pos][1]) await this.avancarInterno(torneioId, 1, pos);
  }

  /** a posição foi decidida? (empate não decide; existe próximo jogo) */
  private async decisao(torneioId: string, rodada: number, posicao: number) {
    const ps = await this.db.partida.findMany({ where: { torneioId, rodada, posicao }, orderBy: { jogo: "desc" } });
    const ultima = ps[0];
    if (!ultima || ultima.status !== "FINALIZADA" || ultima.resultado === "1/2-1/2") return { decidida: false as const };
    return { decidida: true as const, vencedorId: ultima.vencedorId };
  }

  /** depois que (rodada, posicao) é decidida, monta a partida seguinte ou encerra o torneio */
  private avancar(torneioId: string, rodada: number, posicao: number): Promise<void> {
    return serial(`t:${torneioId}`, () => this.avancarInterno(torneioId, rodada, posicao));
  }

  private async avancarInterno(torneioId: string, rodada: number, posicao: number): Promise<void> {
    const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
    if (!t || t.status !== "EM_ANDAMENTO") return;
    const d = await this.decisao(torneioId, rodada, posicao);
    if (!d.decidida) return;

    // perdedor eliminado
    const ps = await this.db.partida.findFirst({ where: { torneioId, rodada, posicao }, orderBy: { jogo: "desc" } });
    for (const jog of [ps?.brancasId, ps?.pretasId]) {
      if (jog && jog !== d.vencedorId) await this.db.inscricao.updateMany({ where: { torneioId, usuarioId: jog }, data: { eliminadoRodada: rodada } });
    }

    if (rodada >= t.totalRodadas) return this.finalizarTorneio(torneioId, d.vencedorId ?? null);

    const irma = posicao % 2 === 0 ? posicao + 1 : posicao - 1;
    const dIrma = await this.decisao(torneioId, rodada, irma);
    if (!dIrma.decidida) return;
    const { posicao: prox } = proximaPosicao(posicao);
    const ja = await this.db.partida.findFirst({ where: { torneioId, rodada: rodada + 1, posicao: prox } });
    if (ja) return;

    const par = posicao % 2 === 0 ? d.vencedorId : dIrma.vencedorId;
    const impar = posicao % 2 === 0 ? dIrma.vencedorId : d.vencedorId;
    const r = rodada + 1;
    await this.db.torneio.update({ where: { id: torneioId }, data: { rodadaAtual: r } });

    if (!par || !impar) {
      const v = par ?? impar ?? null;
      await this.db.partida.create({
        data: { torneioId, rodada: r, posicao: prox, brancasId: par, pretasId: impar, status: "FINALIZADA", motivo: v ? "BYE" : "AMBOS_AUSENTES", vencedorId: v, resultado: v ? (v === par ? "1-0" : "0-1") : "0-0", relogioBrancasMs: 0, relogioPretasMs: 0, finalizadaEm: new Date() },
      });
      return this.avancarInterno(torneioId, r, prox);
    }
    const p = await this.db.partida.create({ data: { torneioId, rodada: r, posicao: prox, brancasId: par, pretasId: impar, relogioBrancasMs: t.tempoMs, relogioPretasMs: t.tempoMs } });
    await this.carregarPartida(p, false);
    this.io.emit("torneios:atualizado");
  }

  private async chaveDoTorneio(torneioId: string) {
    const ps = await this.db.partida.findMany({ where: { torneioId }, orderBy: [{ rodada: "asc" }, { posicao: "asc" }, { jogo: "asc" }] });
    const ids = [...new Set(ps.flatMap((p) => [p.brancasId, p.pretasId]).filter(Boolean) as string[])];
    const us = await this.db.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, apelido: true } });
    const nome = (id: string | null) => (id ? us.find((u) => u.id === id)?.apelido ?? "?" : null);
    return ps.map((p) => ({ rodada: p.rodada, posicao: p.posicao, jogo: p.jogo, tipo: p.tipo, brancas: nome(p.brancasId), pretas: nome(p.pretasId), status: p.status, resultado: p.resultado, motivo: p.motivo, vencedor: nome(p.vencedorId) }));
  }

  /* ========================================================== partida */
  private async carregarPartida(p: any, retomando: boolean) {
    const chess = new Chess();
    const lances = (p.lances as PartidaViva["lances"]) || [];
    for (const l of lances) chess.move({ from: l.from, to: l.to, promotion: l.promotion });
    const viva: PartidaViva = {
      id: p.id, torneioId: p.torneioId, rodada: p.rodada, posicao: p.posicao, jogo: p.jogo, tipo: p.tipo,
      brancasId: p.brancasId, pretasId: p.pretasId, chess, lances,
      relogio: { w: p.relogioBrancasMs, b: p.relogioPretasMs },
      vezDesde: null, iniciada: p.status === "EM_ANDAMENTO", encerrada: false, presentes: new Set(),
      tFoco: new Map(), tDesconexao: new Map(),
    };
    this.vivas.set(p.id, viva);
    for (const uid of [viva.brancasId, viva.pretasId]) this.emitirUsuario(uid, "partida:convocada", { partidaId: p.id, rodada: p.rodada, jogo: p.jogo, tipo: p.tipo });

    if (viva.iniciada) {
      // servidor reiniciou no meio da partida: o tempo parado não é descontado
      viva.vezDesde = Date.now();
      this.agendarRelogio(viva);
      if (retomando) for (const uid of [viva.brancasId, viva.pretasId]) {
        if (this.sockets.has(uid)) continue;
        viva.tDesconexao.set(uid, setTimeout(() => {
          serial(`p:${viva.id}`, () => this.encerrar(viva, outra(this.corDe(viva, uid)), "WO_DESCONEXAO")).catch(console.error);
        }, config.antiAbandono.comparecimentoMs));
      }
      return;
    }
    viva.tComparecimento = setTimeout(() => serial(`p:${viva.id}`, () => this.naoCompareceu(viva)).catch(console.error), config.antiAbandono.comparecimentoMs);
  }

  private corDe(p: PartidaViva, uid: string): Cor { return p.brancasId === uid ? "w" : "b"; }
  private sala(p: PartidaViva) { return `partida:${p.id}`; }
  private avisar(p: PartidaViva, texto: string) { this.io.to(this.sala(p)).emit("partida:aviso", { partidaId: p.id, texto }); }

  private relogioAgora(p: PartidaViva): Record<Cor, number> {
    const r = { ...p.relogio };
    if (p.iniciada && !p.encerrada && p.vezDesde) {
      const vez = p.chess.turn() as Cor;
      r[vez] = Math.max(0, r[vez] - (Date.now() - p.vezDesde));
    }
    return r;
  }

  private async estado(p: PartidaViva, uid: string) {
    const ins = await this.db.inscricao.findMany({ where: { torneioId: p.torneioId, usuarioId: { in: [p.brancasId, p.pretasId] } }, include: { usuario: { select: { apelido: true } } } });
    const t = await this.db.torneio.findUnique({ where: { id: p.torneioId }, select: { nome: true, totalRodadas: true } });
    const info = (id: string) => { const i = ins.find((x) => x.usuarioId === id); return { apelido: i?.usuario.apelido ?? "?", nacao: i?.nacao ?? "br" }; };
    return {
      partidaId: p.id, torneio: t?.nome, rodada: p.rodada, totalRodadas: t?.totalRodadas, jogo: p.jogo, tipo: p.tipo,
      cor: this.corDe(p, uid), brancas: info(p.brancasId), pretas: info(p.pretasId),
      lances: p.lances.map((l) => ({ from: l.from, to: l.to, promotion: l.promotion })),
      relogio: this.relogioAgora(p), vez: p.chess.turn(), iniciada: p.iniciada, encerrada: p.encerrada,
    };
  }

  private async entrar(uid: string, socket: Socket, partidaId: string) {
    const p = this.vivas.get(partidaId);
    if (!p || (p.brancasId !== uid && p.pretasId !== uid)) return { erro: "Partida não encontrada" };
    socket.join(this.sala(p));
    const t = p.tDesconexao.get(uid);
    if (t) { clearTimeout(t); p.tDesconexao.delete(uid); }
    return serial(`p:${p.id}`, async () => {
      p.presentes.add(uid);
      if (!p.iniciada && p.presentes.has(p.brancasId) && p.presentes.has(p.pretasId)) {
        clearTimeout(p.tComparecimento);
        p.iniciada = true;
        p.vezDesde = Date.now();
        await this.db.partida.update({ where: { id: p.id }, data: { status: "EM_ANDAMENTO", iniciadaEm: new Date() } });
        this.agendarRelogio(p);
        for (const id of [p.brancasId, p.pretasId]) this.emitirUsuario(id, "partida:estado", await this.estado(p, id));
        return { ok: true };
      }
      return this.estado(p, uid);
    });
  }

  private async naoCompareceu(p: PartidaViva) {
    if (p.iniciada || p.encerrada) return;
    const w = p.presentes.has(p.brancasId), b = p.presentes.has(p.pretasId);
    if (w && !b) return this.encerrar(p, "w", "WO_AUSENCIA");
    if (b && !w) return this.encerrar(p, "b", "WO_AUSENCIA");
    return this.encerrar(p, null, "AMBOS_AUSENTES");
  }

  private agendarRelogio(p: PartidaViva) {
    clearTimeout(p.tRelogio);
    if (!p.iniciada || p.encerrada) return;
    const vez = p.chess.turn() as Cor;
    const resta = this.relogioAgora(p)[vez];
    p.tRelogio = setTimeout(() => serial(`p:${p.id}`, async () => {
      if (p.encerrada || p.chess.turn() !== vez) return;
      if (this.relogioAgora(p)[vez] > 0) return this.agendarRelogio(p);
      p.relogio[vez] = 0;
      return this.tempoEsgotado(p, vez);
    }).catch(console.error), resta + 25);
  }

  /** quem tem só rei (ou rei + 1 cavalo/bispo) não consegue dar mate */
  private semMaterialDeMate(p: PartidaViva, cor: Cor) {
    const pecas = p.chess.board().flat().filter((q) => q && q.color === cor).map((q) => q!.type);
    return pecas.length === 1 || (pecas.length === 2 && pecas.some((t) => t === "n" || t === "b"));
  }

  private tempoEsgotado(p: PartidaViva, cor: Cor) {
    return this.semMaterialDeMate(p, outra(cor)) ? this.encerrar(p, null, "EMPATE_TEMPO_SEM_MATERIAL") : this.encerrar(p, outra(cor), "TEMPO");
  }

  private lance(uid: string, partidaId: string, from: string, to: string, promotion?: string) {
    const p = this.vivas.get(partidaId);
    if (!p) return Promise.resolve({ erro: "Partida não encontrada" });
    return serial(`p:${p.id}`, async () => {
      if (p.encerrada || !p.iniciada) return { erro: "Partida não está em andamento" };
      const vez = p.chess.turn() as Cor;
      if ((vez === "w" ? p.brancasId : p.pretasId) !== uid) return { erro: "Não é sua vez" };

      const agora = Date.now();
      const gasto = agora - (p.vezDesde ?? agora);
      const resta = p.relogio[vez] - gasto;
      if (resta <= 0) { p.relogio[vez] = 0; await this.tempoEsgotado(p, vez); return { erro: "Tempo esgotado" }; }

      let mv;
      try { mv = p.chess.move({ from, to, promotion: promotion || "q" }); } catch { mv = null; }
      if (!mv) return { erro: "Lance ilegal", ressincronizar: await this.estado(p, uid) };

      p.relogio[vez] = resta;
      p.vezDesde = agora;
      p.lances.push({ from: mv.from, to: mv.to, promotion: mv.promotion, san: mv.san, ms: gasto, relogioW: p.relogio.w, relogioB: p.relogio.b, em: new Date(agora).toISOString() });
      await this.db.partida.update({
        where: { id: p.id },
        data: { lances: p.lances as any, pgn: p.chess.pgn(), relogioBrancasMs: Math.round(p.relogio.w), relogioPretasMs: Math.round(p.relogio.b), ultimoLanceEm: new Date(agora) },
      });
      this.io.to(this.sala(p)).emit("partida:lance", { partidaId: p.id, from: mv.from, to: mv.to, promotion: mv.promotion ?? null, san: mv.san, relogio: { ...p.relogio }, vez: p.chess.turn(), por: vez });

      if (p.chess.isCheckmate()) await this.encerrar(p, vez, "XEQUE_MATE");
      else if (p.chess.isStalemate()) await this.encerrar(p, null, "EMPATE_AFOGAMENTO");
      else if (p.chess.isInsufficientMaterial()) await this.encerrar(p, null, "EMPATE_MATERIAL");
      else if (p.chess.isThreefoldRepetition()) await this.encerrar(p, null, "EMPATE_REPETICAO");
      else if (p.chess.isDraw()) await this.encerrar(p, null, "EMPATE_50_LANCES");
      else this.agendarRelogio(p);
      return { ok: true };
    });
  }

  /** anti-abandono: o cliente avisa visibilitychange/blur; > 5 s fora = W.O. */
  private async foco(uid: string, partidaId: string, visivel: boolean) {
    const p = this.vivas.get(partidaId);
    if (!p || p.encerrada || (p.brancasId !== uid && p.pretasId !== uid)) return { ok: false };
    const t = p.tFoco.get(uid);
    if (visivel) { if (t) { clearTimeout(t); p.tFoco.delete(uid); } return { ok: true }; }
    if (!p.iniciada || t) return { ok: true };
    this.avisar(p, `${this.corDe(p, uid) === "w" ? "Brancas" : "Pretas"} saiu da tela. W.O. em ${config.antiAbandono.focoMs / 1000} s.`);
    p.tFoco.set(uid, setTimeout(() => {
      serial(`p:${p.id}`, () => this.encerrar(p, outra(this.corDe(p, uid)), "WO_FOCO")).catch(console.error);
    }, config.antiAbandono.focoMs));
    return { ok: true };
  }

  private desistir(uid: string, partidaId: string) {
    const p = this.vivas.get(partidaId);
    if (!p || (p.brancasId !== uid && p.pretasId !== uid)) return Promise.resolve({ erro: "Partida não encontrada" });
    return serial(`p:${p.id}`, async () => { await this.encerrar(p, outra(this.corDe(p, uid)), "DESISTENCIA"); return { ok: true }; });
  }

  /** fim de partida. vencedor null = empate (ou ninguém compareceu) */
  private async encerrar(p: PartidaViva, vencedor: Cor | null, motivo: string) {
    if (p.encerrada) return;
    if (vencedor === null && p.tipo === "ARMAGEDDON" && motivo !== "AMBOS_AUSENTES") { vencedor = "b"; motivo = "EMPATE_ARMAGEDDON"; }
    p.encerrada = true;
    clearTimeout(p.tRelogio); clearTimeout(p.tComparecimento);
    for (const t of [...p.tFoco.values(), ...p.tDesconexao.values()]) clearTimeout(t);
    const r = this.relogioAgora(p);
    const vencedorId = vencedor ? (vencedor === "w" ? p.brancasId : p.pretasId) : null;
    const resultado = motivo === "AMBOS_AUSENTES" ? "0-0" : vencedor === "w" ? "1-0" : vencedor === "b" ? "0-1" : "1/2-1/2";
    p.chess.header("Event", `Xadrez de Guerra · rodada ${p.rodada} jogo ${p.jogo}`, "Result", resultado === "0-0" ? "*" : resultado);
    await this.db.partida.update({
      where: { id: p.id },
      data: { status: "FINALIZADA", resultado, motivo, vencedorId, finalizadaEm: new Date(), pgn: p.chess.pgn(), relogioBrancasMs: Math.round(r.w), relogioPretasMs: Math.round(r.b) },
    });
    const texto = TEXTO_MOTIVO[motivo] || motivo;
    this.io.to(this.sala(p)).emit("partida:fim", { partidaId: p.id, vencedor, motivo, texto, resultado });
    for (const id of [p.brancasId, p.pretasId]) this.emitirUsuario(id, "partida:fim", { partidaId: p.id, vencedor, motivo, texto, resultado });
    this.vivas.delete(p.id);

    if (resultado === "1/2-1/2") return this.criarDesempate(p);
    await this.avancar(p.torneioId, p.rodada, p.posicao);
  }

  /** empate no mata-mata: jogo 2 com cores invertidas; depois Armageddon */
  private async criarDesempate(p: PartidaViva) {
    const t = await this.db.torneio.findUnique({ where: { id: p.torneioId } });
    if (!t) return;
    const armageddon = p.jogo >= 2;
    const [w, b] = armageddon && Math.random() < 0.5 ? [p.brancasId, p.pretasId] : [p.pretasId, p.brancasId];
    const nova = await this.db.partida.create({
      data: {
        torneioId: p.torneioId, rodada: p.rodada, posicao: p.posicao, jogo: p.jogo + 1, tipo: armageddon ? "ARMAGEDDON" : "DESEMPATE",
        brancasId: w, pretasId: b, relogioBrancasMs: t.tempoMs, relogioPretasMs: armageddon ? config.torneio.armageddonPretasMs : t.tempoMs,
      },
    });
    await this.carregarPartida(nova, false);
  }

  /* ======================================================== resultado */
  private async finalizarTorneio(torneioId: string, campeaoId: string | null) {
    const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
    if (!t || t.status !== "EM_ANDAMENTO") return;
    const premio = campeaoId ? this.premioEstimado(t) : 0;
    await this.db.torneio.update({
      where: { id: torneioId },
      data: { status: "FINALIZADO", finalizadoEm: new Date(), campeaoId, premioCentavos: premio, premioStatus: campeaoId ? "PROCESSANDO" : null },
    });
    const campeao = campeaoId ? await this.db.usuario.findUnique({ where: { id: campeaoId }, select: { apelido: true } }) : null;
    this.io.emit("torneio:resultado", { torneioId, nome: t.nome, campeao: campeao?.apelido ?? null, premioCentavos: premio });
    this.io.emit("torneios:atualizado");
    if (campeaoId) this.pagarPremio(torneioId).catch((e) => console.error("[premio]", torneioId, e));
    else console.warn(`[torneio] ${torneioId} terminou sem campeão (ninguém compareceu à final) — decida manualmente`);
  }

  /** prêmio de 50% para o campeão. Idempotente: correlationID premio_<torneioId> */
  async pagarPremio(torneioId: string) {
    return serial(`premio:${torneioId}`, async () => {
      const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
      if (!t || t.status !== "FINALIZADO" || !t.campeaoId || !t.premioCentavos) return;
      if (t.premioStatus === "ENVIADO" || t.premioStatus === "AGUARDANDO_APROVACAO_ADMIN") return;
      const insc = await this.db.inscricao.findUnique({ where: { torneioId_usuarioId: { torneioId, usuarioId: t.campeaoId } }, include: { usuario: true } });
      if (!insc) return;

      if (!woovi.titularidadeConfere(insc.chavePix, insc.usuario.cpf)) {
        await this.db.torneio.update({ where: { id: torneioId }, data: { premioStatus: "FALHOU" } });
        console.error(`[premio] titularidade não confere em ${torneioId}`);
        return;
      }
      const correlationId = `premio_${torneioId}`;
      try {
        await this.db.transacaoWoovi.create({
          data: { tipo: "PREMIO", correlationId, torneioId, inscricaoId: insc.id, usuarioId: t.campeaoId, valorCentavos: t.premioCentavos, status: "CRIANDO", destinoChave: insc.chavePix },
        });
      } catch (e) {
        if (!ehUnico(e)) throw e;
        const tx = await this.db.transacaoWoovi.findUnique({ where: { correlationId } });
        if (tx && ["APPROVED", "AGUARDANDO_APROVACAO_ADMIN"].includes(tx.status)) return;
      }
      const aprovarAgora = t.premioCentavos <= config.torneio.premioAutoMaxCentavos;
      try {
        const r = await woovi.enviarPremio({ torneioId, valorCentavos: t.premioCentavos, chavePixCpf: insc.chavePix, comentario: `Prêmio campeão ${t.nome}`, aprovarAgora });
        await this.db.transacaoWoovi.update({ where: { correlationId }, data: { status: r.status, respostaWoovi: r.resposta as any } });
        await this.db.torneio.update({ where: { id: torneioId }, data: { premioStatus: aprovarAgora ? "ENVIADO" : "AGUARDANDO_APROVACAO_ADMIN" } });
        this.emitirUsuario(t.campeaoId, "premio:status", { torneioId, status: aprovarAgora ? "ENVIADO" : "EM_ANALISE", valorCentavos: t.premioCentavos });
      } catch (e) {
        await this.db.transacaoWoovi.update({ where: { correlationId }, data: { status: "FALHOU", respostaWoovi: { erro: String(e) } as any } });
        await this.db.torneio.update({ where: { id: torneioId }, data: { premioStatus: "FALHOU" } });
        throw e;
      }
    });
  }

  /** admin aprova prêmio acima do teto (ou reenvia um que falhou) */
  async aprovarPremioAdmin(torneioId: string) {
    const t = await this.db.torneio.findUnique({ where: { id: torneioId } });
    if (!t) throw new Error("Torneio não encontrado");
    if (t.premioStatus === "FALHOU") {
      await this.db.torneio.update({ where: { id: torneioId }, data: { premioStatus: "PROCESSANDO" } });
      await this.db.transacaoWoovi.updateMany({ where: { correlationId: `premio_${torneioId}`, status: "FALHOU" }, data: { status: "CRIANDO" } });
      await this.pagarPremio(torneioId);
      return this.db.torneio.findUnique({ where: { id: torneioId } });
    }
    if (t.premioStatus !== "AGUARDANDO_APROVACAO_ADMIN") throw new Error(`Prêmio está ${t.premioStatus}`);
    const r = await woovi.aprovarPagamento(`premio_${torneioId}`);
    await this.db.transacaoWoovi.update({ where: { correlationId: `premio_${torneioId}` }, data: { status: "APPROVED", respostaWoovi: r } });
    await this.db.torneio.update({ where: { id: torneioId }, data: { premioStatus: "ENVIADO" } });
    if (t.campeaoId) this.emitirUsuario(t.campeaoId, "premio:status", { torneioId, status: "ENVIADO", valorCentavos: t.premioCentavos });
    return { ok: true };
  }

  /* ============================================================== chat */
  private async chat(uid: string, partidaId: string, bruto: string) {
    const p = this.vivas.get(partidaId);
    if (!p || (p.brancasId !== uid && p.pretasId !== uid)) return { erro: "Fora da partida" };
    const m = moderar(uid, bruto);
    if (!m.ok) {
      if (m.motivo !== "LIMITE_DE_ENVIO" && m.motivo !== "VAZIA")
        await this.db.mensagemChat.create({ data: { partidaId, autorId: uid, texto: String(bruto).slice(0, 200), bloqueada: true, motivoBloqueio: m.motivo } });
      return { recusada: true, motivo: MOTIVOS_TEXTO[m.motivo] || "Mensagem bloqueada." };
    }
    await this.db.mensagemChat.create({ data: { partidaId, autorId: uid, texto: m.texto } });
    const cor = this.corDe(p, uid);
    const adversario = cor === "w" ? p.pretasId : p.brancasId;
    const silenciado = await this.db.bloqueio.findUnique({ where: { bloqueadorId_bloqueadoId: { bloqueadorId: adversario, bloqueadoId: uid } } });
    const msg = { partidaId, autor: cor, texto: m.texto, em: Date.now() };
    this.emitirUsuario(uid, "chat:mensagem", msg);
    if (!silenciado) this.emitirUsuario(adversario, "chat:mensagem", msg);
    return { ok: true };
  }

  private async silenciar(uid: string, partidaId: string) {
    const p = this.vivas.get(partidaId) ?? (await this.db.partida.findUnique({ where: { id: partidaId } }));
    if (!p || (p.brancasId !== uid && p.pretasId !== uid)) return { erro: "Fora da partida" };
    const alvo = p.brancasId === uid ? p.pretasId : p.brancasId;
    if (!alvo) return { erro: "Sem adversário" };
    await this.db.bloqueio.upsert({ where: { bloqueadorId_bloqueadoId: { bloqueadorId: uid, bloqueadoId: alvo } }, create: { bloqueadorId: uid, bloqueadoId: alvo }, update: {} });
    return { ok: true };
  }

  private async denunciar(uid: string, partidaId: string, motivo: string, detalhe?: string) {
    const p = await this.db.partida.findUnique({ where: { id: partidaId } });
    if (!p || (p.brancasId !== uid && p.pretasId !== uid)) return { erro: "Fora da partida" };
    const alvo = p.brancasId === uid ? p.pretasId : p.brancasId;
    if (!alvo) return { erro: "Sem adversário" };
    const viva = this.vivas.get(partidaId);
    const chat = await this.db.mensagemChat.findMany({ where: { partidaId }, orderBy: { criadoEm: "asc" }, select: { autorId: true, texto: true, bloqueada: true, motivoBloqueio: true, criadoEm: true } });
    const MOTIVOS = ["MOTOR_EXTERNO", "OFENSA", "GOLPE", "SPAM", "OUTRO"];
    await this.db.denuncia.create({
      data: {
        partidaId, denuncianteId: uid, denunciadoId: alvo, motivo: MOTIVOS.includes(motivo) ? motivo : "OUTRO",
        detalhe: detalhe?.slice(0, 500), pgn: viva ? viva.chess.pgn() : p.pgn, chat: chat as any,
      },
    });
    return { ok: true };
  }
}
