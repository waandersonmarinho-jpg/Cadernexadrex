/* Configuração lida do .env (veja .env.example). */
import "dotenv/config";

const req = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`Variável de ambiente obrigatória ausente: ${k}`);
  return v;
};
const num = (k: string, d: number): number => {
  const v = process.env[k];
  if (v === undefined || v === "") return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${k} precisa ser número`);
  return n;
};

export const config = {
  porta: num("PORT", 8080),
  origensPermitidas: (process.env.CORS_ORIGINS || "https://www.cadernexadrez.com.br,https://cadernexadrez.com.br")
    .split(",").map((s) => s.trim()).filter(Boolean),

  supabaseUrl: req("SUPABASE_URL"),
  supabaseServiceKey: req("SUPABASE_SERVICE_ROLE_KEY"),

  woovi: {
    appId: req("WOOVI_APP_ID"),
    baseUrl: process.env.WOOVI_BASE_URL || "https://api.woovi.com",
    chavePublicaB64: process.env.WOOVI_WEBHOOK_PUBLIC_KEY_B64 || "",
    cobrancaExpiraSeg: num("WOOVI_COBRANCA_EXPIRA_SEG", 900),
  },

  adminToken: req("ADMIN_TOKEN"),
  termosVersao: process.env.TERMOS_VERSAO || "2026-12-09",

  torneio: {
    taxaCentavos: num("TORNEIO_TAXA_CENTAVOS", 1000),
    percentualPremio: num("TORNEIO_PERCENTUAL_PREMIO", 50),
    // "BRUTA" = 50% do total arrecadado; "LIQUIDA" = 50% depois das tarifas Woovi das cobranças
    premioSobre: (process.env.TORNEIO_PREMIO_SOBRE || "BRUTA").toUpperCase() as "BRUTA" | "LIQUIDA",
    premioAutoMaxCentavos: num("TORNEIO_PREMIO_AUTO_MAX_CENTAVOS", 20000),
    tempoMs: num("TORNEIO_TEMPO_MS", 180000),
    armageddonPretasMs: num("TORNEIO_ARMAGEDDON_PRETAS_MS", 120000),
  },

  antiAbandono: {
    focoMs: num("WO_FORA_DA_TELA_MS", 5000),
    desconexaoMs: num("WO_DESCONEXAO_MS", 20000),
    comparecimentoMs: num("WO_NAO_COMPARECEU_MS", 60000),
  },

  chat: {
    intervaloMs: num("CHAT_INTERVALO_MS", 2000),
    maxCaracteres: 200,
  },
} as const;
