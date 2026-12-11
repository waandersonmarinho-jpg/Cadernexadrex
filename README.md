# Xadrez de Guerra · Cadernex Labs

Xadrez 3D em modo agressivo: exércitos de 33 nações com bandeiras reais, peças-guerreiros de ferro e mármore, duelo antes de cada captura, a peça derrotada estoura em estilhaços e a atacante lança o poder da sua nação. Tabuleiro de granito sobre um pedestal de pedra, dentro do Coliseu.

**Site:** https://www.cadernexadrez.com.br

## O que tem

- Regras completas de xadrez (roque, en passant, promoção, xeque-mate, afogamento)
- Contra o computador (3 níveis, roda num Web Worker para não travar a tela) ou dois jogadores
- **Online**: convite por link (`?partida=CODIGO`), lances e chat em tempo real via Supabase
- Relógio de xadrez (3, 5 ou 10 min), histórico em notação algébrica, desistência e proposta de empate
- Câmera 3D com giro, zoom por pinça e altura ajustável; modo de gráficos leve automático
- Sons (Web Audio) e vibração em capturas e xeques

## Estrutura

```
index.html        jogo completo (HTML/CSS/JS puro, organizado em módulos comentados)
multiplayer.js    conexão com o Supabase (partidas, lances, chat em tempo real)
config.js         URL e chave pública do Supabase + endereço do site
supabase/schema.sql   tabelas xg_games, xg_moves, xg_chat, regras RLS e tempo real
pieces/           sprites das peças (w = mármore, b = ferro)
arena.jpg, pedestal.webp, g-*.jpg   cenário, base e texturas de granito
CNAME             domínio do GitHub Pages
```

## Publicar no domínio www.cadernexadrez.com.br (GitHub Pages)

1. No GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / root**.
2. Em **Custom domain** coloque `www.cadernexadrez.com.br` (o arquivo `CNAME` já está no repositório) e marque **Enforce HTTPS** quando liberar.
3. No painel DNS do domínio (Registro.br ou onde estiver):

| Tipo  | Nome  | Valor |
|-------|-------|-------|
| CNAME | www   | `waandersonmarinho-jpg.github.io` |
| A     | @     | `185.199.108.153` |
| A     | @     | `185.199.109.153` |
| A     | @     | `185.199.110.153` |
| A     | @     | `185.199.111.153` |

A propagação do DNS pode levar algumas horas.

## Banco de dados (Supabase)

1. No projeto Supabase, abra **SQL Editor** e rode `supabase/schema.sql` (cria só tabelas com prefixo `xg_`, sem mexer nas outras).
2. Em **Authentication → Sign In / Providers**, ligue **Allow anonymous sign-ins** (os jogadores entram sem cadastro).
3. Em **Authentication → URL Configuration**, adicione `https://www.cadernexadrez.com.br` aos endereços permitidos.
4. `config.js` já aponta para o projeto; a chave usada é a **publicável** (pública por natureza — a proteção vem das regras RLS).

### Tabelas

- `xg_games` — partida: jogadores (auth.uid), nações, relógio, status (`waiting`/`active`/`finished`), vencedor, resultado, código de convite
- `xg_moves` — lances: número do lance (`ply`), lado, origem/destino, promoção, notação, relógios
- `xg_chat` — mensagens do chat da partida
- `xg_join(código)` — função para entrar na vaga livre de uma partida

Regras de segurança: só participantes veem os lances e o chat de uma partida; cada jogador só grava lances e mensagens do próprio lado.

## Pontos de integração (`window.XG`)

| Função | Uso |
|---|---|
| `XG.onLocalMove = (lance) => {}` | chamado a cada lance feito neste aparelho |
| `XG.applyRemoteMove('e7','e5')` | aplica o lance do adversário |
| `XG.onChatSend` / `XG.receiveChat(lado, texto)` | chat |
| `XG.setup({side, white, black, tc})` | inicia partida online no lado indicado |
| `XG.loadMoves([{from,to}])` | reconstrói uma partida salva |
| `XG.onGameEnd`, `XG.getState()` | fim de jogo e estado atual |

© Cadernex Labs

## Campeonatos com premiação via Pix (pasta `server/`)

Servidor Node.js + TypeScript + Socket.io que controla inscrições, chaves, relógio, W.O., chat moderado e prêmios.
**Não roda na Vercel** (precisa de conexão contínua): publique em Render, Railway ou Fly.io com o `server/Dockerfile`.

| Regra | Valor |
|---|---|
| Inscrição | R$ 10,00 por Pix (Woovi), pago de conta no CPF do jogador |
| Chave | eliminatória de 8, 16 ou 32 (3, 4 ou 5 rodadas) |
| Partida | blitz 3 min, relógio do servidor; empate → jogo 2 → Armageddon |
| Banca | 50% campeão · 50% Cadernex Labs |
| Prêmio | Pix na chave CPF do campeão; até R$ 200 automático, acima aguarda aprovação |
| W.O. | fora da tela > 5 s · desconectado > 20 s · não entrou em 60 s |
| Chat | filtro de ofensas, ameaças, links e golpes; 1 msg / 2 s; silenciar e denunciar |

### Publicar
1. `cd server && cp .env.example .env` e preencha (banco do Chx com `?schema=xadrez`, service role, AppID Woovi, chave pública do webhook, `ADMIN_TOKEN`).
2. `npm install && npm run db:push && npm run build && npm start` (ou o Dockerfile).
3. Na Woovi, cadastre o webhook `OPENPIX:CHARGE_COMPLETED` → `https://SEU-SERVIDOR/webhooks/woovi`.
4. No `config.js` do site, preencha `torneioServer: 'https://SEU-SERVIDOR'`.
5. Criar campeonato:
   ```bash
   curl -X POST https://SEU-SERVIDOR/admin/torneios -H "x-admin-token: $ADMIN_TOKEN" -H "content-type: application/json" \
     -d '{"nome":"Copa Cadernex Blitz","tamanho":16,"minimoInscritos":8,"inscricoesAte":"2026-12-20T20:00:00-03:00"}'
   ```
6. Prêmio acima de R$ 200 (ou reenvio após falha): `POST /admin/torneios/ID/aprovar-premio` com o mesmo header.
7. Denúncias abertas: `GET /admin/denuncias`.

Versão Google Play: no build da loja use `lojaApp: true` no `config.js`. Os campeonatos pagos, e qualquer link para eles, somem do app.
Termos de Uso e Regulamento: `termos.html` (minuta, revisar com advogado).

## Poker Cadernex

A pasta [`poker/`](poker/) tem o Poker Cadernex (6 modalidades, bots e salas online), publicado em `/poker`. Desenvolvido por Cadernex Labs.
