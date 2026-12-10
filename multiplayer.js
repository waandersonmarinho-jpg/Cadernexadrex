/* =====================================================================
   Xadrez de Guerra · Cadernex Labs — MULTIPLAYER ONLINE (Supabase)
   ---------------------------------------------------------------------
   Liga o jogo (index.html, objeto window.XG) às tabelas xg_games,
   xg_moves e xg_chat. Só é carregado quando config.js tem a URL e a
   chave pública do Supabase.

   Fluxo:
   1. Login anônimo (Supabase Auth → "Anonymous sign-ins" precisa estar ligado).
   2. Menu ⋮ → "Jogar online (convidar)": cria a partida (você = brancas)
      e mostra o link  <endereço do site>/?partida=CODIGO
   3. Quem abre o link entra como pretas (função xg_join) e a partida começa.
   4. Cada lance local vai para xg_moves; o do adversário chega por tempo real.
      O chat funciona igual, pela tabela xg_chat.
   ===================================================================== */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const cfg = window.XG_CONFIG || {};
const XG = window.XG;
const SITE = cfg.siteUrl || location.origin + location.pathname;

if (XG && cfg.supabaseUrl && cfg.supabaseKey) start().catch(err => console.error('[multiplayer]', err));

async function start() {
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseKey);

  /* --- 1. login anônimo --- */
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const r = await sb.auth.signInAnonymously();
    if (r.error) { console.warn('[multiplayer] login anônimo indisponível:', r.error.message); return; }
    session = r.data.session;
  }
  const me = session.user.id;
  window.XG_SB = sb; window.dispatchEvent(new Event('xg-sb')); // compartilha o cliente com campeonato.js
  XG.enableOnline();

  let game = null, channel = null, ply = 0;
  /* lances do adversário entram numa fila: se uma animação de captura estiver rodando, espera e tenta de novo */
  const fila = [];
  const drenar = () => {
    while (fila.length) {
      const m = fila[0];
      if (!XG.applyRemoteMove(m.from_sq, m.to_sq, m.promotion)) { setTimeout(drenar, 150); return; }
      fila.shift();
    }
  };
  /* Nova partida offline: desliga a partida online (para de enviar lances e de ouvir o canal) */
  XG.onLeaveOnline = () => { game = null; fila.length = 0; if (channel) { sb.removeChannel(channel); channel = null; } };

  /* --- 2. criar partida e convidar --- */
  XG.onOnlineRequest = async () => {
    const st = XG.getState();
    const { data, error } = await sb.from('xg_games')
      .insert({ white_player: me, white_nation: st.nations.w, black_nation: st.nations.b, time_control: +(document.getElementById('tc')?.value || 10) })
      .select().single();
    if (error) return XG.toast('Não foi possível criar a partida');
    await enter(data);
    const link = `${SITE}?partida=${data.code}`;
    const copy = await XG.ask('Partida online criada', `Envie este link para o adversário: ${link}`, [['Fechar', false, 1], ['Copiar link', true]]);
    if (copy) try { await navigator.clipboard.writeText(link); XG.toast('LINK COPIADO'); } catch (e) {}
    XG.sys(`Aguardando adversário · código ${data.code}`);
  };

  /* --- 3. entrar por link ?partida=CODIGO --- */
  const code = new URLSearchParams(location.search).get('partida');
  if (code) {
    const { data, error } = await sb.rpc('xg_join', { p_code: code });
    if (error) { XG.toast(error.message.toUpperCase()); history.replaceState(null, '', location.pathname); return; }
    await enter(data);
    history.replaceState(null, '', location.pathname); // recarregar a página volta ao jogo offline
  }

  /* entra na partida: configura lado, carrega lances já feitos e assina o tempo real */
  async function enter(g) {
    game = g;
    const side = g.white_player === me ? 'w' : 'b';
    XG.setup({ side, white: g.white_nation, black: g.black_nation, tc: g.time_control });
    const { data: moves } = await sb.from('xg_moves').select('*').eq('game_id', g.id).order('ply');
    ply = (moves || []).length;
    XG.loadMoves((moves || []).map(m => ({ from: m.from_sq, to: m.to_sq })));
    const { data: chat } = await sb.from('xg_chat').select('*').eq('game_id', g.id).order('created_at');
    for (const c of chat || []) if (c.side !== 'sys') XG.receiveChat(c.side, c.body);

    if (channel) sb.removeChannel(channel);
    channel = sb.channel('xg-' + g.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'xg_moves', filter: `game_id=eq.${g.id}` }, ({ new: m }) => {
        if (m.ply <= ply) return;            // já aplicado (inclusive o meu próprio lance)
        ply = m.ply;
        fila.push(m); drenar();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'xg_chat', filter: `game_id=eq.${g.id}` }, ({ new: c }) => {
        if (c.author !== me && c.side !== 'sys') XG.receiveChat(c.side, c.body);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'xg_games', filter: `id=eq.${g.id}` }, ({ new: ng }) => {
        if (game.status === 'waiting' && ng.status === 'active') XG.sys('Adversário conectado. Que comece a batalha!');
        if (ng.status === 'finished' && game.status !== 'finished') { const fim = () => fila.length ? setTimeout(fim, 200) : XG.forceEnd(ng.winner || null, ng.result || 'Partida encerrada'); fim(); }
        game = ng;
      })
      .subscribe();
  }

  /* --- 4. enviar lances, chat e resultado --- */
  XG.onLocalMove = async (mv) => {
    if (!game || mv.side !== (game.white_player === me ? 'w' : 'b')) return;
    ply += 1;
    const { error } = await sb.from('xg_moves').insert({
      game_id: game.id, ply, side: mv.side, from_sq: mv.from, to_sq: mv.to,
      promotion: mv.promotion, san: mv.san, clock_w_ms: Math.round(mv.clock.w), clock_b_ms: Math.round(mv.clock.b)
    });
    if (error) XG.toast('LANCE NÃO ENVIADO');
  };
  XG.onChatSend = async ({ side, text }) => {
    if (!game) return;
    await sb.from('xg_chat').insert({ game_id: game.id, author: me, side, nation: XG.getState().nations[side], body: text });
  };
  XG.onGameEnd = async ({ winner, text }) => {
    if (!game || game.status === 'finished') return;
    game = { ...game, status: 'finished' };
    await sb.from('xg_games').update({ status: 'finished', winner, result: text }).eq('id', game.id);
  };
}
