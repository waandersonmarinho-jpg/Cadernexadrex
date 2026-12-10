/* =====================================================================
   Xadrez de Guerra · Cadernex Labs — CAMPEONATOS (cliente)
   ---------------------------------------------------------------------
   Conecta ao servidor de campeonatos (pasta server/, Socket.io) com o
   login do Supabase e liga o jogo (window.XG) às regras do servidor:
   relógio autoritativo, lances validados, W.O. por sair da tela,
   chat moderado, silenciar e denunciar.
   Só existe na versão Web/PWA: no build da loja (XG_CONFIG.lojaApp ou
   app Android/TWA) nada disto é carregado e não há link para campeonatos.
   ===================================================================== */
const cfg = window.XG_CONFIG || {};
const XG = window.XG;

const naLoja = (() => {
  try {
    if (cfg.lojaApp) return true;
    if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('xg-loja', '1');
    return sessionStorage.getItem('xg-loja') === '1' || matchMedia('(display-mode: standalone)').matches && /; wv\)/.test(navigator.userAgent);
  } catch (e) { return false; }
})();

if (XG && cfg.torneioServer && !naLoja) {
  const pronto = () => window.XG_SB && iniciar(window.XG_SB).catch(e => console.error('[campeonato]', e));
  if (window.XG_SB) pronto(); else window.addEventListener('xg-sb', pronto, { once: true });
}

const brl = c => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataHora = d => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

async function iniciar(sb) {
  const { io } = await import('https://cdn.jsdelivr.net/npm/socket.io-client@4.8.1/+esm');
  const socket = io(cfg.torneioServer, {
    transports: ['websocket'],
    auth: cb => sb.auth.getSession().then(({ data }) => cb({ token: data.session?.access_token || '' })),
  });
  const pedir = (ev, dados = {}) => new Promise(res => socket.timeout(12000).emit(ev, dados, (err, r) => res(err ? { erro: 'Sem resposta do servidor' } : r)));

  XG.enableTournaments();
  XG.onTournamentRequest = () => abrir();

  /* ================================================== janela (modal) */
  const css = document.createElement('style');
  css.textContent = `
  .tz{position:fixed;inset:0;z-index:90;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.62)}.tz[hidden]{display:none}
  .tzp{width:min(540px,100%);max-height:90dvh;overflow:auto;padding:14px 14px calc(14px + env(safe-area-inset-bottom));border-radius:18px 18px 0 0;border:1px solid var(--line);background:var(--card,#1a0e08);color:var(--ink);box-shadow:0 -18px 50px rgba(0,0,0,.6)}
  @media(min-width:700px){.tz{align-items:center}.tzp{border-radius:18px}}
  .tzh{display:flex;align-items:center;gap:8px;margin-bottom:8px}.tzh h2{flex:1;margin:0;font:700 18px Cinzel,serif;color:var(--gold2)}
  .tzx{width:40px;height:40px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font-size:22px}
  .tc{padding:12px;margin:8px 0;border-radius:14px;border:1px solid var(--line);background:rgba(0,0,0,.25)}
  .tc h3{margin:0 0 4px;font:700 15px Cinzel,serif;color:var(--gold2)}.tc p{margin:4px 0;color:var(--mut);font-size:13px;line-height:1.45}
  .tg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0}.tg div{padding:8px 4px;border-radius:10px;background:rgba(212,168,69,.1);text-align:center}
  .tg b{display:block;color:var(--gold2);font-size:15px}.tg span{font-size:10.5px;color:var(--mut);letter-spacing:.04em;text-transform:uppercase}
  .tb{display:grid;place-items:center;width:100%;min-height:46px;margin-top:6px;border:0;border-radius:12px;background:linear-gradient(180deg,#f4dc8c,#c9962f);color:#2a1606;font:700 15px system-ui;cursor:pointer;text-decoration:none}
  .tb.sec{background:transparent;border:1px solid var(--line);color:var(--ink)}.tb:disabled{opacity:.5}
  .tf label{display:block;margin:10px 0 4px;font-size:12.5px;color:var(--mut)}
  .tf input:not([type=checkbox]),.tf select{width:100%;min-height:46px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:#0e0804;color:var(--ink);font-size:16px}
  .tf .ck{display:flex;gap:10px;align-items:flex-start;margin:12px 0;font-size:13.5px;color:var(--ink)}.tf .ck input{width:22px;height:22px;flex:none;margin:0}
  .tf a{color:var(--gold2)}
  .tq{display:block;width:min(250px,78%);margin:10px auto;border-radius:12px;background:#fff;padding:8px}
  .tcode{width:100%;min-height:66px;padding:8px;border-radius:10px;border:1px solid var(--line);background:#0e0804;color:var(--ink);font:12px ui-monospace,monospace;word-break:break-all;resize:none}
  .tok{padding:10px;border-radius:12px;background:rgba(70,160,90,.18);border:1px solid rgba(90,190,110,.5);color:#bff0c8;text-align:center;font-weight:700}
  .tsm{font-size:12px;color:var(--mut);text-align:center;margin:8px 0}
  .tr h4{margin:12px 0 4px;color:var(--gold2);font:700 13px system-ui;text-transform:uppercase;letter-spacing:.06em}
  .tr div{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid rgba(201,162,74,.15);font-size:13px}
  .tbar{position:fixed;left:50%;top:calc(58px + env(safe-area-inset-top));transform:translateX(-50%);z-index:40;display:flex;align-items:center;gap:6px;padding:4px 6px 4px 12px;border-radius:999px;border:1px solid var(--line);background:rgba(20,10,5,.92);color:var(--gold2);font:700 12px system-ui;box-shadow:0 6px 18px rgba(0,0,0,.5)}
  .tbar[hidden]{display:none}.tbar button{min-height:34px;padding:0 10px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--ink);font:600 12px system-ui}`;
  document.head.appendChild(css);

  const box = document.createElement('div');
  box.className = 'tz'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = '<div class="tzp"><div class="tzh"><h2 id="tzT">Campeonatos</h2><button class="tzx" aria-label="Fechar">×</button></div><div id="tzB"></div></div>';
  document.body.appendChild(box);
  const corpo = box.querySelector('#tzB'), titulo = box.querySelector('#tzT');
  let poll = null;
  const fechar = () => { box.hidden = true; clearInterval(poll); };
  box.querySelector('.tzx').onclick = fechar;
  box.onclick = e => { if (e.target === box) fechar(); };
  const tela = (t, html) => { box.hidden = false; clearInterval(poll); titulo.textContent = t; corpo.innerHTML = html; };

  /* barra durante a partida */
  const barra = document.createElement('div');
  barra.className = 'tbar'; barra.hidden = true;
  barra.innerHTML = '<span id="tbI">Campeonato</span><button id="tbM" aria-label="Silenciar adversário">Silenciar</button><button id="tbD" aria-label="Denunciar adversário">Denunciar</button>';
  document.body.appendChild(barra);

  /* ================================================== lista */
  async function abrir() {
    tela('Campeonatos', '<p class="tsm">Carregando…</p>');
    const lista = await pedir('torneios:listar');
    if (lista?.erro) return tela('Campeonatos', `<p class="tsm">${esc(lista.erro)}</p>`);
    if (!lista.length) return tela('Campeonatos', '<p class="tsm">Nenhum campeonato aberto agora. Volte em breve!</p><a class="tb sec" href="termos.html" target="_blank" rel="noopener">Regulamento</a>');
    tela('Campeonatos', lista.map(t => {
      const aberto = t.status === 'ABERTO', lotado = t.inscritos >= t.tamanho;
      return `<div class="tc"><h3>${esc(t.nome)}</h3>
        <p>Chave de ${t.tamanho} · ${t.rodadas} rodadas · Blitz ${Math.round(t.tempoMs / 60000)} min · ${t.inscritos}/${t.tamanho} inscritos</p>
        <div class="tg"><div><b>${brl(t.taxaCentavos)}</b><span>Inscrição</span></div>
        <div><b>${brl(t.bancaCentavos)}</b><span>Banca</span></div>
        <div><b>${brl(t.premioAtualCentavos)}</b><span>Campeão ${t.percentualPremio}%</span></div></div>
        ${aberto ? `<p>Inscrições até <b>${dataHora(t.inscricoesAte)}</b>. Com a chave cheia o prêmio chega a <b>${brl(t.premioMaximoCentavos)}</b>. Mínimo de ${t.minimo} inscritos, senão o campeonato é cancelado e todos recebem o valor de volta.</p>` : ''}
        ${t.status === 'EM_ANDAMENTO' ? `<p>Em andamento · rodada ${t.rodadaAtual}</p>` : ''}
        ${t.status === 'FINALIZADO' ? `<p>Campeão: <b>${esc(t.campeao || '—')}</b> · prêmio ${brl(t.premioAtualCentavos)}</p>` : ''}
        ${aberto ? `<button class="tb" data-i="${t.id}" ${lotado ? 'disabled' : ''}>${lotado ? 'Lotado' : 'Inscrever-se'}</button>` : ''}
        ${t.status !== 'ABERTO' ? `<button class="tb sec" data-c="${t.id}" data-n="${esc(t.nome)}">Ver chave</button>` : ''}
      </div>`;
    }).join('') + '<a class="tb sec" href="termos.html" target="_blank" rel="noopener">Termos de Uso e Regulamento</a>');
    corpo.querySelectorAll('[data-i]').forEach(b => b.onclick = () => inscrever(lista.find(t => t.id === b.dataset.i)));
    corpo.querySelectorAll('[data-c]').forEach(b => b.onclick = () => chave(b.dataset.c, b.dataset.n));
  }

  async function chave(id, nome) {
    tela(nome, '<p class="tsm">Carregando…</p>');
    const ps = await pedir('torneio:chave', { torneioId: id });
    const porRodada = {};
    for (const p of ps || []) (porRodada[p.rodada] ||= []).push(p);
    corpo.innerHTML = '<div class="tr">' + Object.entries(porRodada).map(([r, l]) => `<h4>Rodada ${r}</h4>` + l.map(p =>
      `<div><span>${esc(p.brancas || '—')} × ${esc(p.pretas || '—')}${p.jogo > 1 ? ` <small>(${p.tipo === 'ARMAGEDDON' ? 'Armageddon' : 'desempate'})</small>` : ''}</span><b>${p.status === 'FINALIZADA' ? esc(p.vencedor || p.resultado) : p.status === 'EM_ANDAMENTO' ? 'jogando' : '…'}</b></div>`).join('')).join('') + '</div><button class="tb sec" id="tzV">Voltar</button>';
    corpo.querySelector('#tzV').onclick = abrir;
  }

  /* ================================================== cadastro + inscrição */
  async function inscrever(t) {
    tela(t.nome, '<p class="tsm">Verificando…</p>');
    const p = await pedir('perfil:obter');
    if (p?.erro) return tela(t.nome, `<p class="tsm">${esc(p.erro)}</p>`);
    if (!p.perfil || !p.perfil.termosAtualizados) return cadastro(t, p);
    const st = await pedir('torneio:status', { torneioId: t.id });
    if (st.status === 'CONFIRMADA') return confirmada(t);
    const nacs = Object.entries(XG.nations()).sort((a, b) => a[1].n.localeCompare(b[1].n, 'pt'));
    const minha = localStorage.getItem('xg-nacao') || XG.getState().nations.w;
    tela(t.nome, `<div class="tf">
      <p class="tsm">Jogador: <b>${esc(p.perfil.apelido)}</b> · CPF final ${esc(p.perfil.cpfFinal)}</p>
      <label for="tzA">Nação do seu exército</label><select id="tzA">${nacs.map(([k, v]) => `<option value="${k}" ${k === minha ? 'selected' : ''}>${esc(v.n)}</option>`).join('')}</select>
      <p class="tsm">Pague com uma conta no <b>seu CPF</b>. Pix de outro CPF é devolvido e a vaga não é garantida. O prêmio é pago na sua chave Pix CPF.</p>
      <button class="tb" id="tzG">Gerar Pix de ${brl(t.taxaCentavos)}</button><button class="tb sec" id="tzV">Voltar</button></div>`);
    corpo.querySelector('#tzV').onclick = abrir;
    corpo.querySelector('#tzG').onclick = async ev => {
      const nacao = corpo.querySelector('#tzA').value;
      localStorage.setItem('xg-nacao', nacao);
      ev.target.disabled = true; ev.target.textContent = 'Gerando Pix…';
      const r = await pedir('torneio:inscrever', { torneioId: t.id, nacao });
      if (r.erro === 'PERFIL') return cadastro(t, p);
      if (r.erro) { XG.toast(String(r.erro).toUpperCase()); ev.target.disabled = false; ev.target.textContent = `Gerar Pix de ${brl(t.taxaCentavos)}`; return; }
      r.status === 'CONFIRMADA' ? confirmada(t) : pix(t, r);
    };
  }

  function cadastro(t, p) {
    tela('Cadastro para campeonatos', `<form class="tf" id="tzF">
      <p class="tsm">Campeonatos com inscrição e prêmio em dinheiro são só para <b>maiores de 18 anos</b>, com CPF próprio. Uma conta por CPF.</p>
      <label for="tzN">Nome completo</label><input id="tzN" required maxlength="80" autocomplete="name">
      <label for="tzP">Apelido no jogo</label><input id="tzP" required maxlength="30" autocomplete="nickname">
      <label for="tzC">CPF</label><input id="tzC" required inputmode="numeric" maxlength="14" placeholder="000.000.000-00">
      <label for="tzD">Data de nascimento</label><input id="tzD" type="date" required>
      <label class="ck"><input type="checkbox" id="tz18" required><span>Declaro ter 18 anos ou mais.</span></label>
      <label class="ck"><input type="checkbox" id="tzTU" required><span>Li e aceito os <a href="termos.html" target="_blank" rel="noopener">Termos de Uso e o Regulamento dos Campeonatos</a> (versão ${esc(p.termosVersao)}).</span></label>
      <button class="tb" type="submit">Salvar cadastro</button><button class="tb sec" type="button" id="tzV">Voltar</button>
      <p class="tsm">Seu CPF é usado para conferir quem pagou a inscrição e para pagar o prêmio. Ele não aparece para outros jogadores.</p></form>`);
    const cpf = corpo.querySelector('#tzC');
    cpf.oninput = () => { const d = cpf.value.replace(/\D/g, '').slice(0, 11); cpf.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); };
    corpo.querySelector('#tzV').onclick = abrir;
    corpo.querySelector('#tzF').onsubmit = async e => {
      e.preventDefault();
      const r = await pedir('perfil:salvar', {
        nome: corpo.querySelector('#tzN').value, apelido: corpo.querySelector('#tzP').value, cpf: cpf.value,
        nascimento: corpo.querySelector('#tzD').value, maior18: corpo.querySelector('#tz18').checked,
        aceiteTermos: corpo.querySelector('#tzTU').checked, termosVersao: p.termosVersao,
      });
      if (r.erro) return XG.toast(String(r.erro).toUpperCase());
      XG.toast('CADASTRO SALVO'); inscrever(t);
    };
  }

  function pix(t, d) {
    tela(t.nome, `<p class="tsm">Pague ${brl(d.valorCentavos)} pelo app do seu banco, numa conta no seu CPF. Válido até ${new Date(d.expiraEm).toLocaleTimeString('pt-BR', { timeStyle: 'short' })}.</p>
      ${d.qrCodeImage ? `<img class="tq" src="${esc(d.qrCodeImage)}" alt="QR Code Pix da inscrição">` : ''}
      <textarea class="tcode" readonly aria-label="Pix copia e cola">${esc(d.brCode || '')}</textarea>
      <button class="tb" id="tzCp">Copiar Pix copia e cola</button>
      ${d.link ? `<a class="tb sec" href="${esc(d.link)}" target="_blank" rel="noopener">Abrir página de pagamento</a>` : ''}
      <button class="tb sec" id="tzJ">Já paguei</button><p class="tsm" id="tzS">Aguardando confirmação do pagamento…</p>`);
    corpo.querySelector('#tzCp').onclick = async () => { try { await navigator.clipboard.writeText(d.brCode); XG.toast('PIX COPIADO'); } catch (e) { corpo.querySelector('.tcode').select(); } };
    const checar = async () => {
      const s = await pedir('torneio:status', { torneioId: t.id });
      if (s.status === 'CONFIRMADA') confirmada(t);
      else if (s.status === 'EXPIRADA') { clearInterval(poll); corpo.querySelector('#tzS').textContent = 'O Pix expirou. Volte e gere outro.'; }
      else if (s.status === 'PAGADOR_DIVERGENTE' || s.status === 'ESTORNADA') { clearInterval(poll); corpo.querySelector('#tzS').textContent = 'Pagamento devolvido (CPF diferente ou vagas encerradas).'; }
    };
    corpo.querySelector('#tzJ').onclick = checar;
    poll = setInterval(() => { if (!box.hidden && !document.hidden) checar(); }, 6000);
  }

  function confirmada(t) {
    tela(t.nome, `<div class="tok">Inscrição confirmada ✔</div>
      <p class="tsm">Mantenha o site aberto perto do início. Quando sua partida for chamada, o tabuleiro abre sozinho. Se sair da tela por mais de 5 segundos durante a partida, você perde por W.O.</p>
      <button class="tb sec" id="tzV">Ver campeonatos</button>`);
    corpo.querySelector('#tzV').onclick = abrir;
    try { navigator.vibrate?.(80); } catch (e) {}
  }

  socket.on('inscricao:confirmada', () => { XG.toast('INSCRIÇÃO CONFIRMADA'); if (!box.hidden) abrir(); });
  socket.on('inscricao:recusada', d => XG.ask('Pagamento devolvido', d.motivo, [['Ok', true]]));
  socket.on('torneio:cancelado', d => XG.ask('Campeonato cancelado', d.motivo, [['Ok', true]]));
  socket.on('premio:status', d => XG.ask('Prêmio', d.status === 'ENVIADO' ? `Seu prêmio de ${brl(d.valorCentavos)} foi enviado para sua chave Pix CPF.` : `Seu prêmio de ${brl(d.valorCentavos)} está em conferência e será enviado em breve.`, [['Ok', true]]));
  socket.on('torneio:resultado', d => XG.sys(`🏆 ${d.nome}: campeão ${d.campeao || '—'} (${brl(d.premioCentavos)})`));
  socket.on('torneios:atualizado', () => { if (!box.hidden && titulo.textContent === 'Campeonatos') abrir(); });

  /* ================================================== partida */
  let atual = null; // { partidaId, cor }
  const fila = [];

  function montar(e) {
    if (!e || e.erro) return;
    fechar();
    const novo = !atual || atual.partidaId !== e.partidaId;
    atual = { partidaId: e.partidaId, cor: e.cor, encerrada: e.encerrada };
    XG.serverRules = true; XG.serverChat = true;
    // (re)monta o tabuleiro a partir dos lances do servidor
    XG.setup({ side: e.cor, white: e.brancas.nacao, black: e.pretas.nacao, tc: 3 });
    XG.loadMoves(e.lances);
    XG.syncClock({ w: e.relogio.w, b: e.relogio.b, running: e.iniciada && !e.encerrada });
    const tipo = e.tipo === 'ARMAGEDDON' ? ' · Armageddon (empate = pretas vencem)' : e.tipo === 'DESEMPATE' ? ' · Desempate' : '';
    barra.querySelector('#tbI').textContent = `${e.torneio || 'Campeonato'} · Rodada ${e.rodada}/${e.totalRodadas}${tipo}`;
    barra.hidden = false;
    if (novo) XG.sys(`${e.brancas.apelido} (brancas) × ${e.pretas.apelido} (pretas)${tipo}. Você joga de ${e.cor === 'w' ? 'brancas' : 'pretas'}.`);
    if (!e.iniciada) XG.sys('Aguardando o adversário entrar… (W.O. em 60 s se não comparecer)');
    focoAgora();
  }

  socket.on('partida:convocada', async d => {
    XG.toast('SUA PARTIDA VAI COMEÇAR');
    try { navigator.vibrate?.([80, 60, 80]); } catch (e) {}
    const r = await pedir('partida:entrar', { partidaId: d.partidaId });
    if (r && r.partidaId) montar(r);
  });
  socket.on('partida:estado', montar);
  socket.on('connect', () => { if (atual && !atual.encerrada) pedir('partida:entrar', { partidaId: atual.partidaId }).then(r => r && r.partidaId && montar(r)); });

  /* lances do adversário (espera animações de captura terminarem) */
  socket.on('partida:lance', d => {
    if (!atual || d.partidaId !== atual.partidaId) return;
    if (d.por !== atual.cor) fila.push(d);
    else XG.syncClock({ w: d.relogio.w, b: d.relogio.b });
    drenar();
  });
  function drenar() {
    while (fila.length) {
      const d = fila[0];
      if (!XG.applyRemoteMove(d.from, d.to, d.promotion)) return setTimeout(drenar, 150);
      fila.shift();
      XG.syncClock({ w: d.relogio.w, b: d.relogio.b });
    }
  }

  /* o index.html chama XG.tourney.* (em vez de onLocalMove/onChatSend) enquanto XG.serverRules estiver ligado */
  XG.tourney = {
    async move(mv) {
      if (!atual || atual.encerrada || mv.side !== atual.cor) return;
      const r = await pedir('partida:lance', { partidaId: atual.partidaId, from: mv.from, to: mv.to, promotion: mv.promotion });
      if (r?.erro) { XG.toast(String(r.erro).toUpperCase()); if (r.ressincronizar) montar(r.ressincronizar); }
    },
    async chat(texto) {
      if (!atual) return;
      const r = await pedir('chat:enviar', { partidaId: atual.partidaId, texto });
      if (r?.recusada || r?.erro) XG.toast(String(r.motivo || r.erro).toUpperCase());
    },
  };
  XG.onResignRequest = () => atual && pedir('partida:desistir', { partidaId: atual.partidaId });

  socket.on('chat:mensagem', d => { if (atual && d.partidaId === atual.partidaId) XG.receiveChat(d.autor, d.texto); });
  socket.on('partida:aviso', d => { if (atual && d.partidaId === atual.partidaId) { XG.sys(d.texto); XG.toast(d.texto.toUpperCase().slice(0, 60)); } });
  socket.on('partida:fim', d => {
    if (!atual || d.partidaId !== atual.partidaId || atual.encerrada) return;
    atual.encerrada = true;
    const tick = () => { if (fila.length) return setTimeout(tick, 200);
      XG.forceEnd(d.vencedor, `${d.texto}. ${d.vencedor ? (d.vencedor === atual.cor ? 'Você venceu!' : 'Você perdeu.') : ''}`);
      XG.serverRules = false; XG.serverChat = false;
      setTimeout(() => { if (atual?.encerrada) barra.hidden = true; }, 8000);
    };
    tick();
  });

  /* anti-abandono: avisa o servidor quando a tela do jogo some */
  const focoAgora = () => { if (atual && !atual.encerrada) socket.emit('partida:foco', { partidaId: atual.partidaId, visivel: !document.hidden && document.hasFocus() }); };
  document.addEventListener('visibilitychange', focoAgora);
  addEventListener('blur', focoAgora);
  addEventListener('focus', focoAgora);
  addEventListener('pagehide', focoAgora);

  /* moderação */
  barra.querySelector('#tbM').onclick = async () => {
    if (!atual) return;
    const ok = await XG.ask('Silenciar adversário?', 'Você não verá mais as mensagens deste jogador, nesta e nas próximas partidas.', [['Cancelar', false, 1], ['Silenciar', true]]);
    if (ok) { const r = await pedir('chat:silenciar', { partidaId: atual.partidaId }); XG.toast(r?.ok ? 'ADVERSÁRIO SILENCIADO' : 'NÃO FOI POSSÍVEL'); }
  };
  barra.querySelector('#tbD').onclick = async () => {
    if (!atual) return;
    const motivo = await XG.ask('Denunciar adversário', 'A partida (lances e chat) fica salva para análise da equipe.', [['Cancelar', null, 1], ['Ofensa', 'OFENSA'], ['Golpe/spam', 'GOLPE'], ['Uso de motor', 'MOTOR_EXTERNO']]);
    if (!motivo) return;
    const r = await pedir('partida:denunciar', { partidaId: atual.partidaId, motivo });
    XG.toast(r?.ok ? 'DENÚNCIA ENVIADA' : 'NÃO FOI POSSÍVEL');
  };
}
