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

  let game = null, channel = null, ply = 0, desafio = null, lobby = null, rtT = 0;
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
  XG.onLeaveOnline = () => { game = null; desafio = null; fila.length = 0; if (channel) { sb.removeChannel(channel); channel = null; } retrack(); };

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
      .on('broadcast', { event: 'voz' }, ({ payload: p }) => { if (p && p.de !== me) XG.receiveVoice(p.side, p.au); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'xg_games', filter: `id=eq.${g.id}` }, ({ new: ng }) => {
        if (!game) return;
        if (game.status === 'waiting' && ng.status === 'active') { desafio = null; XG.sys('Adversário conectado. Que comece a batalha!'); }
        if (ng.status === 'finished') setTimeout(retrack, 300);
        if (ng.status === 'finished' && game.status !== 'finished') { const fim = () => fila.length ? setTimeout(fim, 200) : XG.forceEnd(ng.winner || null, ng.result || 'Partida encerrada'); fim(); }
        game = ng;
      })
      .subscribe();
    retrack();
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
    retrack();
  };
  /* mensagem de voz: vai pelo canal da partida (broadcast), não fica salva no banco */
  XG.onVoiceSend = async ({ side, au }) => {
    if (!game || !channel) return false;
    const r = await channel.send({ type: 'broadcast', event: 'voz', payload: { de: me, side, au } });
    return r === 'ok';
  };
  XG.refreshChat();

  /* =================================================================
     5. LOBBY — "Ficar online": quem está online aparece para os outros
        (Realtime Presence) e pode ser desafiado (Realtime Broadcast).
     ================================================================= */
  const $ = id => document.getElementById(id);
  const NOME = 'xg-nome', ONK = 'xg-online';
  const inpNome = $('lobNome'), btnTog = $('lobTog'), lista = $('lobList'), btn = $('lobBtn');
  inpNome.value = localStorage.getItem(NOME) || '';
  let outros = [];
  const nome = () => (inpNome.value.trim() || 'Comandante').slice(0, 18);
  const ocupado = () => !!(game && game.status !== 'finished');
  const nac = XG.nations();
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bandeira = k => `<svg class="flag" viewBox="0 0 30 20" aria-hidden="true">${(nac[k] || nac.br || { f: '' }).f}</svg>`;

  /* atualiza o meu status (livre / jogando) — Presence aceita poucas atualizações, então agrupa */
  function retrack() {
    if (!lobby) return;
    clearTimeout(rtT);
    rtT = setTimeout(() => lobby && lobby.track({ nome: nome(), nacao: XG.getState().nations.w, livre: !ocupado(), at: Date.now() }).catch(() => {}), 600);
  }
  inpNome.addEventListener('change', () => { localStorage.setItem(NOME, nome()); retrack(); });

  function ui() {
    btn.classList.toggle('on', !!lobby);
    $('lobTxt').textContent = lobby ? `Online · ${outros.length}` : 'Ficar online';
    btnTog.textContent = lobby ? 'Sair do online' : 'Ficar online';
    btnTog.classList.toggle('sair', !!lobby);
    $('lobSub').textContent = lobby ? `Você aparece como "${nome()}"` : 'Fique online para ver e desafiar outros jogadores';
    if (!lobby) { lista.innerHTML = '<p class="lobvazio">Você está offline.</p>'; return; }
    if (!outros.length) { lista.innerHTML = '<p class="lobvazio">Ninguém online agora. Deixe ligado: quando alguém entrar, aparece aqui.</p>'; return; }
    lista.innerHTML = outros.map(p => `<div class="lobp">${bandeira(p.nacao)}<div><b>${esc(p.nome)}</b>
      <span class="${p.livre ? 'liv' : ''}">${esc((nac[p.nacao] || { n: '' }).n)} · ${p.livre ? 'livre' : 'jogando'}</span></div>
      <button class="btn" data-id="${esc(p.id)}" ${p.livre ? '' : 'disabled'}>Desafiar</button></div>`).join('');
  }
  function sync() {
    const st = lobby ? lobby.presenceState() : {};
    outros = Object.entries(st).filter(([k]) => k !== me).map(([id, arr]) => ({ id, ...(arr[arr.length - 1] || {}) }))
      .sort((a, b) => (b.livre - a.livre) || String(a.nome).localeCompare(b.nome));
    ui();
  }

  async function ficarOnline() {
    if (lobby) return;
    localStorage.setItem(NOME, nome()); localStorage.setItem(ONK, '1');
    lobby = sb.channel('xg-lobby', { config: { presence: { key: me } } });
    lobby.on('presence', { event: 'sync' }, sync)
      .on('broadcast', { event: 'desafio' }, ({ payload: p }) => { if (p.para === me) recebeu(p); })
      .on('broadcast', { event: 'resposta' }, ({ payload: p }) => { if (p.para === me) resposta(p); })
      .subscribe(st => { if (st === 'SUBSCRIBED') retrack(); });
    ui();
  }
  async function sairOnline() {
    localStorage.removeItem(ONK);
    if (lobby) { const l = lobby; lobby = null; try { await l.untrack(); } catch (e) {} sb.removeChannel(l); }
    outros = []; ui();
  }
  btnTog.onclick = () => (lobby ? sairOnline() : ficarOnline());
  const enviar = (event, payload) => lobby && lobby.send({ type: 'broadcast', event, payload });

  /* desafiar: cria a partida (eu = brancas), entra nela e avisa o outro jogador */
  lista.onclick = async e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    const alvo = outros.find(p => p.id === b.dataset.id); if (!alvo) return;
    if (ocupado() && game.status === 'active') return XG.toast('TERMINE A PARTIDA ATUAL');
    b.disabled = true;
    const st = XG.getState(), tc = +(document.getElementById('tc')?.value || 10);
    const { data, error } = await sb.from('xg_games')
      .insert({ white_player: me, white_nation: st.nations.w, black_nation: alvo.nacao && alvo.nacao !== st.nations.w ? alvo.nacao : st.nations.b, time_control: tc })
      .select().single();
    if (error) { b.disabled = false; return XG.toast('NÃO FOI POSSÍVEL DESAFIAR'); }
    XG.closeSheets();
    await enter(data);
    desafio = { para: alvo.id, nome: alvo.nome, code: data.code, id: data.id };
    enviar('desafio', { para: alvo.id, de: me, nome: nome(), nacao: st.nations.w, code: data.code, tc });
    XG.sys(`Desafio enviado para ${alvo.nome}. Aguardando resposta…`);
    const d = desafio;
    setTimeout(() => { if (desafio === d && game && game.status === 'waiting') cancelar(d, `${d.nome} não respondeu`); }, 60000);
  };
  async function cancelar(d, motivo) {
    desafio = null;
    await sb.from('xg_games').update({ status: 'finished', result: 'Desafio cancelado' }).eq('id', d.id);
    XG.toast(motivo.toUpperCase());
    if (game && game.id === d.id) XG.leaveToOffline();
  }
  function resposta(p) {
    if (!desafio || p.code !== desafio.code) return;
    if (!p.ok) cancelar(desafio, p.ocupado ? `${desafio.nome} está em outra partida` : `${desafio.nome} recusou o desafio`);
  }

  /* recebeu desafio: pergunta, e se aceitar entra na partida como pretas */
  async function recebeu(p) {
    if (ocupado()) return enviar('resposta', { para: p.de, code: p.code, ok: false, ocupado: true });
    try { navigator.vibrate && navigator.vibrate([120, 80, 120]); } catch (e) {}
    const ok = await XG.ask('⚔ Desafio!', `${String(p.nome).slice(0, 18)} (${(nac[p.nacao] || { n: '?' }).n}) chamou você para uma partida de ${+p.tc || 10} min.`, [['Recusar', false, 1], ['Aceitar', true]]);
    if (!ok) return enviar('resposta', { para: p.de, code: p.code, ok: false });
    const { data, error } = await sb.rpc('xg_join', { p_code: String(p.code) });
    if (error) return XG.toast('O DESAFIO EXPIROU');
    XG.closeSheets();
    await enter(data);
    enviar('resposta', { para: p.de, code: p.code, ok: true });
    XG.sys(`Você aceitou o desafio de ${String(p.nome).slice(0, 18)}. Boa batalha!`);
  }

  ui();
  if (localStorage.getItem(ONK)) ficarOnline();
}
