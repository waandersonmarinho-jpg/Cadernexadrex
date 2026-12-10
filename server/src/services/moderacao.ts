/* =====================================================================
   Moderação do chat (conteúdo gerado por usuários)
   - normaliza o texto (acentos, maiúsculas, leetspeak, letras repetidas)
   - bloqueia: links/golpes, contato externo, ameaças, ofensas raciais,
     spam (repetição, flood de caracteres, caixa alta longa)
   - limite: 1 mensagem a cada CHAT_INTERVALO_MS (padrão 2 s) por usuário
   A lista é um ponto de partida: amplie TERMOS_EXTRA no .env (separados
   por vírgula) conforme as denúncias aparecerem.
   ===================================================================== */
import { config } from "../config.js";

export type ResultadoModeracao = { ok: true; texto: string } | { ok: false; motivo: string };

const LEET: Record<string, string> = { "4": "a", "@": "a", "3": "e", "1": "i", "!": "i", "0": "o", "5": "s", "$": "s", "7": "t" };

export function normalizar(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[4@31!05$7]/g, (c) => LEET[c] || c)
    .replace(/[^a-z\s]/g, " ")
    .replace(/(.)\1{2,}/g, "$1") // "maaaacaco" → "macaco"
    .replace(/\s+/g, " ")
    .trim();
}
// versão sem espaços para pegar "m a c a c o"
const colado = (n: string) => n.replace(/\s/g, "");

const RACISMO = ["macaco", "macaca", "crioulo", "criola", "tiziu", "neguinho imundo", "volta pra senzala", "senzala", "cabelo ruim", "raca inferior", "judeu safado", "nazista", "heil hitler", "sieg heil"];
const AMEACAS = ["vou te matar", "te matar", "vou te pegar", "sei onde voce mora", "vou te achar", "se mata", "vai se matar", "morre logo", "te dar um tiro", "vou te furar", "sua familia vai"];
const GOLPE = ["chave pix", "me manda pix", "manda pix", "deposita", "deposito", "whatsapp", "whats", "zap", "telegram", "instagram", "insta", "chama no", "me chama", "ganhe dinheiro", "renda extra", "aposta", "bet", "cassino", "tigrinho", "codigo de convite", "link na bio", "senha", "cartao"];
const EXTRA = (process.env.TERMOS_EXTRA || "").split(",").map((s) => normalizar(s)).filter(Boolean);

const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|br|io|gg|me|ly|xyz|app|site|online|bet)\b|bit\s*\.?\s*ly|t\.me|wa\.me)/i;
const TELEFONE = /(\+?55)?\s*\(?\d{2}\)?\s*9?\s*\d{4}[\s.-]?\d{4}/;
const CPF_OU_EMAIL = /(\d{3}\.?\d{3}\.?\d{3}-?\d{2})|([\w.+-]+@[\w-]+\.[\w.]+)/;

function contem(n: string, lista: string[]): boolean {
  const c = colado(n);
  return lista.some((termo) => {
    const t = normalizar(termo);
    if (t.includes(" ")) return n.includes(t) || c.includes(colado(t));
    return new RegExp(`(^|\\s)${t}(\\s|$)`).test(n) || (t.length >= 6 && c.includes(t));
  });
}

/* histórico recente para rate limit e repetição (memória do processo) */
const ultimoEnvio = new Map<string, number>();
const ultimasMsgs = new Map<string, string[]>();

export function moderar(usuarioId: string, bruto: string, agora = Date.now()): ResultadoModeracao {
  const texto = String(bruto ?? "").replace(/[\u0000-\u001f​-‏‪-‮]/g, "").trim().slice(0, config.chat.maxCaracteres);
  if (!texto) return { ok: false, motivo: "VAZIA" };

  const ultimo = ultimoEnvio.get(usuarioId) || 0;
  if (agora - ultimo < config.chat.intervaloMs) return { ok: false, motivo: "LIMITE_DE_ENVIO" };
  ultimoEnvio.set(usuarioId, agora);

  if (LINK.test(texto)) return { ok: false, motivo: "LINK_EXTERNO" };
  if (TELEFONE.test(texto) || CPF_OU_EMAIL.test(texto)) return { ok: false, motivo: "DADOS_DE_CONTATO" };

  const n = normalizar(texto);
  if (contem(n, RACISMO)) return { ok: false, motivo: "DISCRIMINACAO" };
  if (contem(n, AMEACAS)) return { ok: false, motivo: "AMEACA" };
  if (contem(n, GOLPE)) return { ok: false, motivo: "POSSIVEL_GOLPE" };
  if (EXTRA.length && contem(n, EXTRA)) return { ok: false, motivo: "TERMO_PROIBIDO" };

  // spam
  const letras = texto.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (letras.length >= 12 && letras === letras.toUpperCase() && letras !== letras.toLowerCase()) return { ok: false, motivo: "SPAM_CAIXA_ALTA" };
  if (/(.)\1{9,}/.test(texto)) return { ok: false, motivo: "SPAM_REPETICAO" };
  const hist = ultimasMsgs.get(usuarioId) || [];
  if (hist.filter((h) => h === n).length >= 2) return { ok: false, motivo: "SPAM_MENSAGEM_REPETIDA" };
  hist.push(n);
  ultimasMsgs.set(usuarioId, hist.slice(-5));

  return { ok: true, texto };
}

export const MOTIVOS_TEXTO: Record<string, string> = {
  VAZIA: "Mensagem vazia.",
  LIMITE_DE_ENVIO: "Aguarde 2 segundos entre mensagens.",
  LINK_EXTERNO: "Links não são permitidos no chat.",
  DADOS_DE_CONTATO: "Não compartilhe telefone, e-mail ou documentos.",
  DISCRIMINACAO: "Mensagem bloqueada: conteúdo discriminatório.",
  AMEACA: "Mensagem bloqueada: ameaça.",
  POSSIVEL_GOLPE: "Mensagem bloqueada: possível golpe ou contato externo.",
  TERMO_PROIBIDO: "Mensagem bloqueada pela moderação.",
  SPAM_CAIXA_ALTA: "Evite escrever tudo em maiúsculas.",
  SPAM_REPETICAO: "Mensagem bloqueada: repetição.",
  SPAM_MENSAGEM_REPETIDA: "Você já enviou essa mensagem.",
};
