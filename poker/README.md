# Poker Cadernex 🃏

Poker instalável como app (PWA), com 6 modalidades. Jogue contra bots ou crie uma sala online e chame até 5 amigos pelo código.

Desenvolvido por **Cadernex Labs**.

**Jogar:** https://www.cadernexadrez.com.br/poker (e no endereço próprio na Vercel)

## Recursos

- 6 modalidades: Texas Hold'em, Omaha, Short Deck (6+), Pineapple, 7 Card Stud e 5 Card Draw
- Apostas No-Limit, Pot-Limit ou Fixed-Limit
- Blinds 10/20 (Stud: ante 5 e bring-in 10), 1000 fichas, side pots, all-in, showdown
- Mesa de clube (foto), baralho de magnatas e 6 personagens
- Bots com estilos diferentes (calculam a força da mão por simulação Monte Carlo)
- Salas online em tempo real via Supabase Realtime (até 6 jogadores, bots podem completar a mesa)
- Cada jogador escolhe o país; a bandeira aparece na mesa
- 6 idiomas: português, inglês, espanhol, francês, alemão e italiano
- Instalável no celular e no computador; o modo contra bots funciona offline

## Como jogar online

1. Toque em **Criar sala**: aparece um código de 5 letras.
2. Mande o código ou o link (`.../poker-cadernex/#CODIGO`) para os amigos.
3. Eles tocam em **Entrar**, e o anfitrião toca em **Começar partida**.

O anfitrião roda a lógica da mesa; se ele sair, a sala fecha. Cada jogador tem 30 s por jogada.

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html` | Interface, modo local e online |
| `engine.js` | Motor do jogo (regras, avaliador de mãos, bots) |
| `i18n.js` | Textos nos 6 idiomas |
| `sw.js` | Service worker (cache offline) |
| `manifest.webmanifest`, `icon*` | Dados de instalação do PWA |

## Publicação na Vercel

O poker roda em dois lugares a partir desta mesma pasta:

- **Endereço próprio:** projeto separado na Vercel, importando este repositório com **Root Directory = `poker`** (Framework: Other, sem build).
- **Dentro do xadrez:** `www.cadernexadrez.com.br/poker`.

---

© 2026 Cadernex Labs
