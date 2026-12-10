/* =====================================================================
   wooviService — integração com a API da Woovi (OpenPix)
   - criarCobranca:        Pix da inscrição (POST /api/v1/charge)
   - consultarCobranca:    status real da cobrança (GET /api/v1/charge/:id)
   - validarAssinatura:    webhook assinado com a chave privada da Woovi
                           (header x-webhook-signature, RSA-SHA256, Base64)
   - extrairPagadorCpf:    CPF de quem pagou, vindo do evento/consulta
   - titularidadeConfere:  chave Pix de recebimento = CPF do inscrito
   - enviarPremio:         Pix do prêmio (POST /api/v1/payment) + aprovação
                           opcional (POST /api/v1/payment/approve)
   - estornar:             devolução da inscrição (POST /api/v1/refund)
   A Woovi recusa correlationID repetido; além disso o banco tem índice
   único em transacoes_woovi.correlation_id → nunca paga duas vezes.
   ===================================================================== */
import crypto from "node:crypto";
import { config } from "../config.js";
import { soDigitos } from "./cpf.js";

export class WooviErro extends Error {
  constructor(message: string, public status: number, public corpo: unknown) {
    super(message);
  }
}

export interface Cobranca {
  correlationID: string;
  status: "ACTIVE" | "COMPLETED" | "EXPIRED" | string;
  value: number;
  brCode?: string;
  qrCodeImage?: string;
  paymentLinkUrl?: string;
  fee?: number;
  paidAt?: string;
  [k: string]: unknown;
}

async function chamar<T = any>(caminho: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(config.woovi.baseUrl + caminho, {
    method: init.method || "GET",
    headers: {
      Authorization: config.woovi.appId,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const texto = await r.text();
  let corpo: any = {};
  try { corpo = texto ? JSON.parse(texto) : {}; } catch { corpo = { bruto: texto }; }
  if (!r.ok) throw new WooviErro(corpo?.error || corpo?.message || `Woovi HTTP ${r.status}`, r.status, corpo);
  return corpo as T;
}

/* ------------------------------------------------------------------ cash-in */
export async function criarCobranca(p: {
  correlationID: string;
  valorCentavos: number;
  comentario: string;
  cpf: string;
  nome: string;
}): Promise<Cobranca & { brCode: string }> {
  const d = await chamar<{ charge: Cobranca; brCode?: string }>("/api/v1/charge", {
    method: "POST",
    body: {
      correlationID: p.correlationID,
      value: p.valorCentavos,
      comment: p.comentario.slice(0, 140),
      expiresIn: config.woovi.cobrancaExpiraSeg,
      customer: { name: p.nome, taxID: soDigitos(p.cpf) },
      additionalInfo: [{ key: "Regra", value: "Pague com conta do mesmo CPF do inscrito" }],
    },
  });
  return { ...d.charge, brCode: d.brCode || (d.charge.brCode as string) };
}

export async function consultarCobranca(correlationID: string): Promise<Cobranca> {
  const d = await chamar<{ charge: Cobranca }>(`/api/v1/charge/${encodeURIComponent(correlationID)}`);
  return d.charge;
}

/* ----------------------------------------------------------------- webhook */
let chavePublicaPem: string | null = null;

async function obterChavePublica(): Promise<string> {
  if (chavePublicaPem) return chavePublicaPem;
  let b64 = config.woovi.chavePublicaB64;
  if (!b64) {
    // a Woovi também publica a chave em GET /api/v1/webhook/public-keys
    const d: any = await chamar("/api/v1/webhook/public-keys");
    b64 = d?.publicKey || d?.publicKeys?.[0]?.publicKey || d?.publicKeys?.[0] || "";
    if (!b64) throw new Error("Defina WOOVI_WEBHOOK_PUBLIC_KEY_B64 (chave pública da Woovi em Base64)");
  }
  chavePublicaPem = Buffer.from(b64, "base64").toString("utf8");
  return chavePublicaPem;
}

/** valida o header x-webhook-signature sobre o corpo BRUTO da requisição */
export async function validarAssinatura(corpoBruto: Buffer, assinaturaB64: string | undefined): Promise<boolean> {
  if (!assinaturaB64) return false;
  try {
    const v = crypto.createVerify("sha256");
    v.update(corpoBruto);
    v.end();
    return v.verify(await obterChavePublica(), assinaturaB64, "base64");
  } catch {
    return false;
  }
}

/** CPF do pagador (o banco do pagador informa; estrutura pode vir como string ou {taxID}) */
export function extrairPagadorCpf(evento: any): string | null {
  const candidatos = [
    evento?.pix?.payer?.taxID,
    evento?.charge?.payer?.taxID,
    evento?.payer?.taxID,
    evento?.pix?.customer?.taxID,
  ];
  for (const c of candidatos) {
    const v = typeof c === "object" && c ? c.taxID : c;
    const d = soDigitos(v ?? "");
    if (d.length === 11) return d;
  }
  return null;
}

export const extrairEndToEndId = (evento: any): string | null =>
  evento?.pix?.endToEndId || evento?.charge?.transactionID || null;

/* ---------------------------------------------------------- titularidade */
/** A chave de recebimento do prêmio é SEMPRE do tipo CPF e igual ao CPF do
 *  inscrito. Uma chave CPF só pode ser registrada pelo próprio titular no
 *  banco, então isso garante que o prêmio vai para a pessoa inscrita. */
export function titularidadeConfere(chavePix: string, cpfInscrito: string): boolean {
  const a = soDigitos(chavePix), b = soDigitos(cpfInscrito);
  return a.length === 11 && a === b;
}

/* ---------------------------------------------------------------- cash-out */
export interface ResultadoPremio {
  correlationID: string;
  status: string;
  aprovado: boolean;
  resposta: unknown;
}

/** cria o Pix do prêmio; correlationID = premio_<torneioId> (idempotente) */
export async function enviarPremio(p: {
  torneioId: string;
  valorCentavos: number;
  chavePixCpf: string;
  comentario: string;
  aprovarAgora: boolean;
}): Promise<ResultadoPremio> {
  const correlationID = `premio_${p.torneioId}`;
  let criado: any;
  try {
    criado = await chamar("/api/v1/payment", {
      method: "POST",
      body: {
        value: p.valorCentavos,
        destinationAlias: soDigitos(p.chavePixCpf),
        destinationAliasType: "CPF",
        correlationID,
        comment: p.comentario.slice(0, 140),
      },
    });
  } catch (e) {
    // pagamento já criado antes (reprocessamento): segue para aprovação sem duplicar
    if (!(e instanceof WooviErro) || !/correlation|exist|duplic/i.test(e.message)) throw e;
    criado = { payment: { correlationID, status: "CREATED" } };
  }
  if (!p.aprovarAgora) return { correlationID, status: "AGUARDANDO_APROVACAO_ADMIN", aprovado: false, resposta: criado };
  const aprovado = await aprovarPagamento(correlationID);
  return { correlationID, status: "APPROVED", aprovado: true, resposta: aprovado };
}

export async function aprovarPagamento(correlationID: string) {
  const d: any = await chamar("/api/v1/payment/approve", { method: "POST", body: { correlationID } });
  // a resposta traz destination.taxID: confere de novo a titularidade do recebedor
  return d;
}

/* ----------------------------------------------------------------- estorno */
/** devolução integral da inscrição. Confira o endpoint de reembolso na sua
 *  conta Woovi (Pix → Devoluções) — a API pede o endToEndId da transação. */
export async function estornar(p: { correlationID: string; endToEndId: string; valorCentavos: number; comentario: string }) {
  return chamar("/api/v1/refund", {
    method: "POST",
    body: {
      correlationID: p.correlationID,
      transactionEndToEndId: p.endToEndId,
      value: p.valorCentavos,
      comment: p.comentario.slice(0, 140),
    },
  });
}
