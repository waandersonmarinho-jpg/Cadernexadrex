/* =====================================================================
   Xadrez de Guerra · Cadernex Labs — CAMPEONATOS (inscrição por Pix Woovi)
   ---------------------------------------------------------------------
   Menu ⋮ → "Campeonatos (Pix)": lista os campeonatos abertos, mostra o
   pote (soma das inscrições pagas) e quanto vai para o campeão (50%).
   Inscrição: nome + nação + chave Pix (para receber o prêmio) → QR Code
   Pix e "copia e cola" gerados pela Edge Function xg-campeonato.
   O pagamento é confirmado pela própria Woovi (webhook + consulta).
   ===================================================================== */
const cfg = window.XG_CONFIG || {};
const XG = window.XG;
const FN = (cfg.supabaseUrl || '') + '/functions/v1/xg-campeonato';
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let sb = null, poll = null;
const init = () => { if (sb || !window.XG_SB || !XG) return; sb = window.XG_SB; XG.enableTournaments(); XG.onTournamentRequest = open; };
window.addEventListener('xg-sb', init); init();

/* ---------- estilos e janela ---------- */
const css = document.createElement('style');
css.textContent = `
.tz{position:fixed;inset:0;z-index:90;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.62)}
.tz[hidden]{display:none}
.tzp{width:min(520px,100%);max-height:88dvh;overflow:auto;padding:14px 14px calc(14px + env(safe-area-inset-bottom));border-radius:18px 18px 0 0;border:1px solid var(--line);background:var(--card,#1a0e08);color:var(--ink);box-shadow:0 -18px 50px rgba(0,0,0,.6)}
@media(min-width:700px){.tz{align-items:center}.tzp{border-radius:18px}}
.tzh{display:flex;align-items:center;gap:8px;margin-bottom:10px}
.tzh h2{flex:1;margin:0;font:700 18px Cinzel,serif;color:var(--gold2)}
.tzx{width:36px;height:36px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font-size:20px}
.tc{padding:12px;margin:8px 0;border-radius:14px;border:1px solid var(--line);background:rgba(0,0,0,.25)}
.tc h3{margin:0 0 4px;font:700 15px Cinzel,serif;color:var(--gold2)}
.tc p{margin:4px 0;color:var(--mut);font-size:13px;line-height:1.4}
.tg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0}
.tg div{padding:8px 6px;border-radius:10px;background:rgba(212,168,69,.1);text-align:center}
.tg b{display:block;color:var(--gold2);font-size:15px}
.tg span{font-size:10.5px;color:var(--mut);letter-spacing:.04em;text-transform:uppercase}
.tb{width:100%;min-height:44px;margin-top:6px;border:0;border-radius:12px;background:linear-gradient(180deg,#f4dc8c,#c9962f);color:#2a1606;font:700 15px system-ui;cursor:pointer}
.tb.sec{background:transparent;border:1px solid var(--line);color:var(--ink)}
.tb:disabled{opacity:.5}
.tf label{display:block;margin:10px 0 4px;font-size:12.5px;color:var(--mut)}
.tf input,.tf select{width:100%;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:#0e0804;color:var(--ink);font-size:16px}
.tq{display:block;width:min(260px,80%);margin:10px auto;border-radius:12px;background:#fff;padding:8px}
.tcode{width:100%;min-height:64px;padding:8px;border-radius:10px;border:1px solid var(--line);background:#0e0804;color:var(--ink);font:12px ui-monospace,monospace;word-break:break-all;resize:none}
.tok{padding:10px;border-radius:12px;background:rgba(70,160,90,.18);border:1px solid rgba(90,190,110,.5);color:#bff0c8;text-align:center;font-weight:700}
.tl{margin:6px 0 0;padding:0;list-style:none;font-size:13px;color:var(--ink)}
.tl li{padding:4px 0;border-bottom:1px solid rgba(201,162,74,.15)}
.tsm{font-size:11.5px;color:var(--mut);text-align:center;margin-top:8px}`;
document.head.appendChild(css);

const box = document.createElement('div');
box.className = 'tz'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
box.innerHTML = `<div class="tzp"><div class="tzh"><h2 id="tzT">Campeonatos</h2><button class="tzx" aria-label="Fechar">×</button></div><div id="tzB"></div></div>`;
document.body.appendChild(box);
const body = box.querySelector('#tzB'), title = box.querySelector('#tzT');
const close = () => { box.hidden = true; clearInterval(poll); };
box.querySelector('.tzx').onclick = close;
box.onclick = e => { if (e.target === box) close(); };

async function call(action, payload) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(FN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey, Authorization: 'Bearer ' + session?.access_token },
    body: JSON.stringify({ action, ...payload }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Erro no pagamento');
  return d;
}

/* ---------- lista ---------- */
async function open() {
  box.hidden = false; title.textContent = 'Campeonatos'; clearInterval(poll);
  body.innerHTML = '<p class="tsm">Carregando…</p>';
  const { data: list, error } = await sb.from('xg_tournaments').select('*')
    .in('status', ['open', 'running', 'finished']).order('starts_at', { ascending: true }).limit(20);
  if (error) { body.innerHTML = '<p class="tsm">Não foi possível carregar os campeonatos.</p>'; return; }
  if (!list.length) { body.innerHTML = '<p class="tsm">Nenhum campeonato aberto no momento. Volte em breve!</p>'; return; }
  const pools = await Promise.all(list.map(t => sb.rpc('xg_tournament_pool', { p_tournament: t.id }).then(r => r.data?.[0] || {})));
  const spots = await Promise.all(list.map(t => sb.rpc('xg_tournament_spots', { p_tournament: t.id }).then(r => r.data ?? 0)));
  body.innerHTML = list.map((t, i) => {
    const p = pools[i], when = t.starts_at ? new Date(t.starts_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'a definir';
    const full = spots[i] >= t.max_players, isOpen = t.status === 'open';
    const maxPrize = Math.floor(t.entry_fee_cents * t.max_players * t.prize_pct / 100);
    return `<div class="tc"><h3>${esc(t.name)}</h3>
      ${t.description ? `<p>${esc(t.description)}</p>` : ''}
      <p>Início: <b>${when}</b> · Partidas de ${t.time_control} min · ${spots[i]}/${t.max_players} vagas</p>
      <div class="tg"><div><b>${brl(t.entry_fee_cents)}</b><span>Inscrição</span></div>
      <div><b>${brl(p.pot_cents || 0)}</b><span>Pote atual</span></div>
      <div><b>${brl(p.prize_cents || 0)}</b><span>Campeão (${t.prize_pct}%)</span></div></div>
      <p>O campeão leva ${t.prize_pct}% de tudo que for arrecadado. Com as ${t.max_players} vagas preenchidas, o prêmio chega a <b>${brl(maxPrize)}</b>.</p>
      ${t.prize ? `<p>${esc(t.prize)}</p>` : ''}
      ${t.status === 'finished' ? `<p><b>Encerrado.</b> Prêmio pago: ${brl(t.prize_cents || 0)}</p>` :
        `<button class="tb" data-t="${t.id}" ${!isOpen || full ? 'disabled' : ''}>${!isOpen ? 'Em andamento' : full ? 'Lotado' : 'Inscrever-se'}</button>
         <button class="tb sec" data-p="${t.id}">Ver inscritos</button>`}
    </div>`;
  }).join('');
  body.querySelectorAll('[data-t]').forEach(b => b.onclick = () => enroll(list.find(t => t.id === b.dataset.t)));
  body.querySelectorAll('[data-p]').forEach(b => b.onclick = () => players(list.find(t => t.id === b.dataset.p)));
}

async function players(t) {
  title.textContent = t.name; clearInterval(poll);
  const { data } = await sb.rpc('xg_tournament_players', { p_tournament: t.id });
  const N = XG.nations();
  body.innerHTML = `<p class="tsm">${data?.length || 0} inscrito(s) confirmado(s)</p>
    <ul class="tl">${(data || []).map((p, i) => `<li>${i + 1}. ${esc(p.player_name)} ${N[p.nation] ? '· ' + esc(N[p.nation].n) : ''}</li>`).join('') || '<li>Ninguém ainda — seja o primeiro!</li>'}</ul>
    <button class="tb sec" id="tzBack">Voltar</button>`;
  body.querySelector('#tzBack').onclick = open;
}

/* ---------- inscrição e Pix ---------- */
async function enroll(t) {
  title.textContent = t.name; clearInterval(poll);
  body.innerHTML = '<p class="tsm">Verificando inscrição…</p>';
  try {
    const st = await call('status', { tournamentId: t.id });
    if (st.status === 'paid') return paid(t);
    if (st.status === 'pending' && new Date(st.expiresAt) > new Date()) return showPix(t, st);
  } catch (e) { /* segue para o formulário */ }
  const N = XG.nations(), cur = XG.getState().nations.w;
  const saved = JSON.parse(localStorage.getItem('xg-tour') || '{}');
  body.innerHTML = `<div class="tf">
    <p class="tsm">Inscrição ${brl(t.entry_fee_cents)} · o campeão recebe ${t.prize_pct}% do pote por Pix</p>
    <label for="tzN">Nome de jogador</label><input id="tzN" maxlength="30" autocomplete="nickname" value="${esc(saved.name || '')}">
    <label for="tzA">Nação do seu exército</label><select id="tzA">${Object.entries(N).sort((a, b) => a[1].n.localeCompare(b[1].n, 'pt')).map(([k, v]) => `<option value="${k}" ${k === (saved.nation || cur) ? 'selected' : ''}>${esc(v.n)}</option>`).join('')}</select>
    <label for="tzK">Sua chave Pix (para receber o prêmio)</label><input id="tzK" maxlength="77" placeholder="CPF, e-mail, +55 celular ou aleatória" value="${esc(saved.pix || '')}">
    <button class="tb" id="tzGo">Gerar Pix de ${brl(t.entry_fee_cents)}</button>
    <button class="tb sec" id="tzBack">Voltar</button>
    <p class="tsm">A chave Pix fica privada: só é usada para pagar o prêmio se você for campeão.</p></div>`;
  body.querySelector('#tzBack').onclick = open;
  body.querySelector('#tzGo').onclick = async ev => {
    const name = body.querySelector('#tzN').value.trim(), nation = body.querySelector('#tzA').value, pixKey = body.querySelector('#tzK').value.trim();
    if (name.length < 2) return XG.toast('INFORME SEU NOME');
    if (pixKey.length < 5) return XG.toast('INFORME SUA CHAVE PIX');
    localStorage.setItem('xg-tour', JSON.stringify({ name, nation, pix: pixKey }));
    ev.target.disabled = true; ev.target.textContent = 'Gerando Pix…';
    try { const d = await call('checkout', { tournamentId: t.id, playerName: name, nation, pixKey }); d.status === 'paid' ? paid(t) : showPix(t, d); }
    catch (e) { XG.toast(e.message.toUpperCase()); ev.target.disabled = false; ev.target.textContent = `Gerar Pix de ${brl(t.entry_fee_cents)}`; }
  };
}

function showPix(t, d) {
  body.innerHTML = `<p class="tsm">Pague ${brl(d.amount)} no app do seu banco. Válido até ${new Date(d.expiresAt).toLocaleTimeString('pt-BR', { timeStyle: 'short' })}.</p>
    ${d.qrImage ? `<img class="tq" src="${esc(d.qrImage)}" alt="QR Code Pix da inscrição">` : ''}
    <textarea class="tcode" readonly aria-label="Pix copia e cola">${esc(d.brCode || '')}</textarea>
    <button class="tb" id="tzCp">Copiar Pix copia e cola</button>
    ${d.paymentLink ? `<a class="tb sec" style="display:grid;place-items:center;text-decoration:none" href="${esc(d.paymentLink)}" target="_blank" rel="noopener">Abrir página de pagamento</a>` : ''}
    <button class="tb sec" id="tzChk">Já paguei</button>
    <p class="tsm" id="tzS">Aguardando confirmação do pagamento…</p>`;
  body.querySelector('#tzCp').onclick = async () => { try { await navigator.clipboard.writeText(d.brCode); XG.toast('PIX COPIADO'); } catch (e) { body.querySelector('.tcode').select(); } };
  const check = async () => {
    try { const s = await call('status', { tournamentId: t.id });
      if (s.status === 'paid') return paid(t);
      if (s.status === 'expired') { clearInterval(poll); body.querySelector('#tzS').textContent = 'Pix expirou. Volte e gere outro.'; }
    } catch (e) {}
  };
  body.querySelector('#tzChk').onclick = check;
  clearInterval(poll); poll = setInterval(() => { if (!box.hidden && !document.hidden) check(); }, 5000);
}

function paid(t) {
  clearInterval(poll);
  try { navigator.vibrate?.(80); } catch (e) {}
  body.innerHTML = `<div class="tok">Inscrição confirmada! ✔</div>
    <p class="tsm">Você está no ${esc(t.name)}. Se for campeão, recebe ${t.prize_pct}% do pote na sua chave Pix.</p>
    <button class="tb sec" id="tzBack">Ver campeonatos</button>`;
  body.querySelector('#tzBack').onclick = open;
  XG.sys(`Inscrição confirmada em ${t.name}`);
}
