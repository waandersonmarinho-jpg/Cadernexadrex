/* Motor de poker multi-modalidade — sem DOM, usado pelo app e pelos testes */
(function (root) {
  const RANKS = '23456789TJQKA', START = 1000, SBL = 10, BBL = 20, ANTE = 5, BRING = 10, TURN_MS = 30000, CAP = 4;
  const VARIANTS = {
    holdem: { name: "Texas Hold'em", hole: 2, board: true },
    omaha: { name: 'Omaha', hole: 4, board: true, omaha: true },
    short: { name: 'Short Deck', hole: 2, board: true, short: true },
    pine: { name: 'Pineapple', hole: 3, board: true, discard: 1 },
    stud: { name: '7 Card Stud', stud: true },
    draw: { name: '5 Card Draw', hole: 5, draw: true }
  };
  const LIMITS = { nl: 'No-Limit', pl: 'Pot-Limit', fl: 'Fixed-Limit' };
  const STREETS = { board: ['preflop', 'flop', 'turn', 'river'], stud: ['third', 'fourth', 'fifth', 'sixth', 'seventh'], draw: ['predraw', 'postdraw'] };
  const ACTIVE = [...STREETS.board, ...STREETS.stud, ...STREETS.draw];
  const PHASES = ['discard', 'draw'];
  const V = st => VARIANTS[st.variant] || VARIANTS.holdem;
  const streetsOf = v => v.stud ? STREETS.stud : v.draw ? STREETS.draw : STREETS.board;

  const FULL = []; for (const s of 'shdc') for (const r of RANKS) FULL.push(r + s);
  const SHORT = FULL.filter(c => RANKS.indexOf(c[0]) >= 4);
  const deckOf = v => (v.short ? SHORT : FULL).slice();
  // embaralha com o gerador criptográfico (sem viés de módulo); sem ele, cai no Math.random
  const rnd = n => { const c = globalThis.crypto; if (!c || !c.getRandomValues) return Math.random() * n | 0; const lim = 4294967296 - (4294967296 % n), b = new Uint32Array(1); do c.getRandomValues(b); while (b[0] >= lim); return b[0] % n; };
  const shuffle = d => { for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; };
  const rv = c => RANKS.indexOf(c[0]) + 2;

  function eval5(cs, short) {
    const v = cs.map(rv).sort((a, b) => b - a);
    const fl = cs.every(c => c[1] === cs[0][1]);
    const u = [...new Set(v)];
    let st = 0;
    if (u.length === 5) {
      if (v[0] - v[4] === 4) st = v[0];
      else if (v[0] === 14 && !short && v[1] === 5) st = 5;
      else if (v[0] === 14 && short && v[1] === 9 && v[4] === 6) st = 9;
    }
    const cnt = {}; v.forEach(x => cnt[x] = (cnt[x] || 0) + 1);
    const g = Object.entries(cnt).map(([k, n]) => [n, +k]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    const ks = g.map(x => x[1]);
    if (st && fl) return [8, st];
    if (g[0][0] === 4) return [7, ...ks];
    if (g[0][0] === 3 && g[1][0] === 2) return [6, ...ks];
    if (fl) return [short ? 6.5 : 5, ...v];
    if (st) return [4, st];
    if (g[0][0] === 3) return [3, ...ks];
    if (g[0][0] === 2 && g[1][0] === 2) return [2, ...ks];
    if (g[0][0] === 2) return [1, ...ks];
    return [0, ...v];
  }
  const cmp = (a, b) => { if (!a || !b) return a ? 1 : b ? -1 : 0; for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
  function combos(arr, k) { const out = []; const rec = (s, acc) => { if (acc.length === k) { out.push(acc.slice()); return; } for (let i = s; i < arr.length; i++) { acc.push(arr[i]); rec(i + 1, acc); acc.pop(); } }; rec(0, []); return out; }
  const C = {}; const combIdx = (n, k) => C[n + ',' + k] || (C[n + ',' + k] = combos([...Array(n).keys()], k));
  function best(cs, short) {
    if (cs.length < 5) return null; if (cs.length === 5) return eval5(cs, short);
    let b = null; for (const ix of combIdx(cs.length, 5)) { const h = eval5(ix.map(i => cs[i]), short); if (!b || cmp(h, b) > 0) b = h; } return b;
  }
  function scoreHand(v, hole, board) {
    if (v.omaha) {
      if (board.length < 3 || hole.length < 2) return null;
      let b = null; for (const hi of combIdx(hole.length, 2)) for (const bi of combIdx(board.length, 3)) { const h = eval5([hole[hi[0]], hole[hi[1]], board[bi[0]], board[bi[1]], board[bi[2]]]); if (!b || cmp(h, b) > 0) b = h; }
      return b;
    }
    if (v.board) return best(hole.concat(board), v.short);
    return best(hole, false);
  }
  const handIdx = h => !h ? -1 : h[0] === 8 && h[1] === 14 ? 9 : h[0] === 6.5 ? 5 : h[0];
  // força das cartas abertas (Stud): decide quem fala primeiro e quem paga o bring-in
  function upScore(cards) { const v = cards.map(rv).sort((a, b) => b - a); const cnt = {}; v.forEach(x => cnt[x] = (cnt[x] || 0) + 1); const g = Object.entries(cnt).map(([k, n]) => [n, +k]).sort((a, b) => b[0] - a[0] || b[1] - a[1]); const cat = g[0][0] === 4 ? 7 : g[0][0] === 3 ? 3 : g[0][0] === 2 && g[1] && g[1][0] === 2 ? 2 : g[0][0] === 2 ? 1 : 0; return [cat, ...g.map(x => x[1])]; }
  const upCards = p => p.cards.filter((_, k) => p.up && p.up[k]);
  const suitRank = c => 'cdhs'.indexOf(c[1]);

  /* ---------- Equidade por Monte Carlo (bots) ---------- */
  function equity(st, i, it, ranged, cap) {
    const v = V(st), me = st.players[i];
    const opps = st.players.filter((q, k) => k !== i && !q.folded && q.cards.length);
    const oppUp = opps.map(q => v.stud ? upCards(q) : []);
    const known = new Set([...me.cards, ...st.board, ...oppUp.flat()]);
    const rest = deckOf(v).filter(c => !known.has(c));
    const finalN = v.stud ? 7 : (v.hole - (v.discard || 0));
    const myNeed = Math.max(0, (v.stud ? 7 : me.cards.length) - me.cards.length);
    const bNeed = v.board ? 5 - st.board.length : 0;
    const oNeed = oppUp.map(u => finalN - u.length);
    const take = bNeed + myNeed + oNeed.reduce((a, b) => a + b, 0);
    if (!opps.length || take > rest.length) return .5;
    let w = 0;
    // limite de tempo: o cálculo nunca trava a tela por mais de ~16 ms
    const now = () => (typeof performance !== 'undefined' ? performance : Date).now(), t0 = now(); let done = 0;
    for (let k = 0; k < it; k++) {
      if (k >= 12 && now() - t0 > (cap || 16)) break;
      done++;
      for (let j = 0; j < take; j++) { const r = j + Math.floor(Math.random() * (rest.length - j)); [rest[j], rest[r]] = [rest[r], rest[j]]; }
      // bot esperto: rival que aumentou recebe mãos iniciais mais fortes (descarta mão fraca e sorteia de novo)
      if (ranged && v.hole === 2 && !v.stud) {
        let oo = bNeed + myNeed;
        for (let q = 0; q < opps.length; q++) {
          const need = ranged[q] || 0;
          if (need > 0) for (let tries = 0; tries < 5 && preScore(rest[oo], rest[oo + 1]) < need; tries++) {
            const r1 = take + Math.floor(Math.random() * (rest.length - take)), r2 = take + Math.floor(Math.random() * (rest.length - take));
            if (r1 === r2) continue; [rest[oo], rest[r1]] = [rest[r1], rest[oo]]; [rest[oo + 1], rest[r2]] = [rest[r2], rest[oo + 1]];
          }
          oo += oNeed[q];
        }
      }
      let o = 0; const b = st.board.concat(rest.slice(o, o += bNeed)); const mine = scoreHand(v, me.cards.concat(rest.slice(o, o += myNeed)), b);
      let res = 1;
      for (let q = 0; q < opps.length; q++) { const h = scoreHand(v, oppUp[q].concat(rest.slice(o, o += oNeed[q])), b); const c = cmp(h, mine); if (c > 0) { res = 0; break; } if (c === 0) res = .5; }
      w += res;
    }
    return done ? w / done : .5;
  }

  const mkPlayer = (id, name, cc, bot) => ({ id, name, cc, bot: !!bot, agg: bot ? .7 + Math.random() * .7 : 1, chips: START, bet: 0, total: 0, folded: true, allin: false, acted: false, cards: [], up: [], drawn: true, lastAct: '', left: false });
  const potOf = st => st.players.reduce((s, p) => s + p.total, 0);
  const nextIdx = (st, from, pred) => { const n = st.players.length; for (let i = 1; i <= n; i++) { const k = ((from + i) % n + n) % n; if (pred(st.players[k])) return k; } return -1; };
  const needs = st => p => !p.folded && !p.allin && (!p.acted || p.bet < st.currentBet);
  const canAct = p => !p.folded && !p.allin;
  function post(p, a, ante) { a = Math.max(0, Math.min(a, p.chips)); p.chips -= a; if (!ante) p.bet += a; p.total += a; if (p.chips <= 0) { p.chips = 0; p.allin = true; } }
  function setTurn(st, i) { st.turn = i; const p = st.players[i]; st.deadline = st.timed && p && !p.bot ? Date.now() + TURN_MS : 0; }
  // rake: taxa da casa sobre o dinheiro de PESSOAS no pote (bots não contam), só com 2+ pessoas na mão
  // e só depois do flop (sem flop, sem taxa). Teto por mão: 3 big blinds.
  function takeRake(st, winners) {
    const R = st.rake; if (!R || !winners.length) return 0;
    const humans = st.players.filter(p => !p.bot && p.total > 0);
    if (humans.length < 2) return 0;
    const v = V(st); if (v.board ? st.board.length < 3 : potOf(st) < BB(st) * 4) return 0;
    const base = humans.reduce((a, p) => a + p.total, 0);
    let rk = Math.min(Math.floor(base * R.pct), Math.round(BB(st) * (R.capBB || 3)));
    if (rk <= 0) return 0;
    const ws = winners.filter(w => w.amt > 0).sort((a, b) => b.amt - a.amt), tot = ws.reduce((a, w) => a + w.amt, 0);
    let left = rk;
    ws.forEach((w, k) => { const cut = k === ws.length - 1 ? left : Math.min(left, Math.floor(rk * w.amt / tot)); const pl = st.players.find(p => p.id === w.id); if (pl) { pl.chips -= cut; w.amt -= cut; } left -= cut; });
    st.rakeTotal = (st.rakeTotal || 0) + rk;
    return rk;
  }
  function finish(st, winners, shown) { const rake = takeRake(st, winners); st.stage = 'done'; st.turn = -1; st.deadline = 0; st.players.forEach(p => p.bet = 0); st.result = { winners, shown, rake }; }
  const isBig = st => { const v = V(st), i = streetsOf(v).indexOf(st.stage); return v.draw ? i >= 1 : i >= 2; };
  // tamanho das apostas por mesa: st.bbl (padrão 20). Mesas com bots usam valores menores (5/10)
  const BB = st => st.bbl || BBL, SB = st => Math.round(BB(st) / 2), ANT = st => Math.max(1, Math.round(BB(st) / 4)), BRG = st => SB(st);
  const betUnit = st => isBig(st) ? BB(st) * 2 : BB(st);

  function newHand(st) {
    const v = V(st);
    st.players = st.players.filter(p => !p.left);
    // torneio: quem zera está eliminado (guarda a ordem) e os blinds sobem a cada 6 mãos
    if (st.tour) {
      st.out = st.out || [];
      st.players.forEach(p => { if (p.chips <= 0 && !st.out.includes(p.id)) st.out.push(p.id); });
      const LV = [20, 30, 50, 80, 120, 200, 300, 500, 800, 1200, 2000];
      st.tour.lvl = Math.min(LV.length - 1, Math.floor((st.hand || 0) / 6)); st.bbl = LV[st.tour.lvl];
    }
    const live = st.players.filter(p => p.chips > 0 && (!p.away || st.tour)); // ausente fica sentado sem entrar na mão (no torneio ele é dealt e desiste sozinho)
    st.result = null; st.board = []; st.raises = 0;
    if (!st.tour && live.length < 2 && st.players.some(p => p.away && p.chips > 0)) { st.stage = 'pause'; st.turn = -1; st.deadline = 0; st.players.forEach(p => { p.cards = []; p.up = []; p.bet = 0; p.folded = true; }); return; }
    if (live.length < 2) { st.stage = 'over'; st.turn = -1; st.deadline = 0; st.players.forEach(p => { p.cards = []; p.up = []; p.bet = 0; }); return; }
    st.hand = (st.hand || 0) + 1; st.deck = shuffle(deckOf(v));
    for (const p of st.players) Object.assign(p, { bet: 0, total: 0, acted: false, allin: false, cards: [], up: [], drawn: true, folded: p.chips <= 0 || (!!p.away && !st.tour), lastAct: '', aggHand: 0 });
    st.dealer = nextIdx(st, st.dealer == null ? -1 : st.dealer, p => p.chips > 0 && (!p.away || st.tour));
    if (v.stud) {
      st.stage = 'third';
      live.forEach(p => post(p, ANT(st), true));
      live.forEach(p => { p.cards = [st.deck.pop(), st.deck.pop(), st.deck.pop()]; p.up = [false, false, true]; });
      let bi = -1, low = null;
      st.players.forEach((p, k) => { if (p.folded) return; const c = p.cards[2], s = [rv(c), suitRank(c)]; if (!low || s[0] < low[0] || (s[0] === low[0] && s[1] < low[1])) { low = s; bi = k; } });
      const bp = st.players[bi]; post(bp, BRG(st)); bp.lastAct = 'bring';
      st.currentBet = Math.max(...st.players.map(p => p.bet)); st.minRaise = BB(st) - st.currentBet > 0 ? BB(st) - st.currentBet : BB(st); st.bb = bi;
      const nx = nextIdx(st, bi, needs(st)); if (nx < 0) progress(st, bi); else setTurn(st, nx);
      return;
    }
    for (const p of live) for (let k = 0; k < v.hole; k++) p.cards.push(st.deck.pop());
    const sb = live.length === 2 ? st.dealer : nextIdx(st, st.dealer, p => !p.folded);
    const bb = nextIdx(st, sb, p => !p.folded);
    post(st.players[sb], SB(st)); post(st.players[bb], BB(st));
    st.currentBet = BB(st); st.minRaise = BB(st); st.bb = bb;
    if (v.discard) { st.stage = 'discard'; st.turn = -1; live.forEach(p => p.drawn = false); st.deadline = st.timed ? Date.now() + TURN_MS : 0; return; }
    st.stage = streetsOf(v)[0];
    const nx = nextIdx(st, bb, needs(st));
    if (nx < 0) progress(st, bb); else setTurn(st, nx);
  }

  function resetStreet(st) {
    st.players.forEach(p => { p.bet = 0; p.acted = false; if (p.lastAct !== 'fold' && p.lastAct !== 'allin') p.lastAct = ''; });
    st.currentBet = 0; st.minRaise = BB(st); st.raises = 0;
  }
  function nextStreet(st) {
    const v = V(st), ss = streetsOf(v);
    resetStreet(st);
    st.stage = ss[ss.indexOf(st.stage) + 1];
    if (v.board) { const n = st.stage === 'flop' ? 3 : 1; st.deck.pop(); for (let k = 0; k < n; k++) st.board.push(st.deck.pop()); }
    else if (v.stud) dealStud(st);
    if (isBig(st)) st.minRaise = BB(st) * 2;
  }
  function dealStud(st) {
    const live = st.players.filter(p => !p.folded && p.cards.length);
    if (st.deck.length < live.length) { st.board.push(st.deck.pop()); return; } // regra: carta comunitária se o baralho acabar
    live.forEach(p => { p.cards.push(st.deck.pop()); p.up.push(st.stage !== 'seventh'); });
  }
  function runOut(st) {
    const v = V(st), ss = streetsOf(v);
    if (v.board) { if (st.board.length < 5) st.deck.pop(); while (st.board.length < 5) st.board.push(st.deck.pop()); }
    if (v.stud) while (ss.indexOf(st.stage) < ss.length - 1) { st.stage = ss[ss.indexOf(st.stage) + 1]; dealStud(st); }
    st.stage = ss[ss.length - 1];
  }
  function firstActor(st) {
    const v = V(st);
    if (!v.stud) return nextIdx(st, st.dealer, canAct);
    let bi = -1, bs = null;
    for (let i = 1; i <= st.players.length; i++) { const k = (st.dealer + i) % st.players.length, p = st.players[k]; if (!canAct(p)) continue; const s = upScore(upCards(p)); if (!bs || cmp(s, bs) > 0) { bs = s; bi = k; } }
    return bi;
  }

  function showdown(st) {
    const v = V(st), live = st.players.filter(p => !p.folded);
    const sc = {}; live.forEach(p => sc[p.id] = scoreHand(v, p.cards, st.board));
    const levels = [...new Set(st.players.map(p => p.total).filter(x => x > 0))].sort((a, b) => a - b);
    let prev = 0, carry = 0, lastTop = null; const won = {};
    for (const lv of levels) {
      let amt = carry; carry = 0;
      st.players.forEach(p => amt += Math.max(0, Math.min(p.total, lv) - prev));
      prev = lv;
      const el = live.filter(p => p.total >= lv);
      if (!el.length) { carry = amt; continue; }
      let top = [];
      for (const p of el) { const c = top.length ? cmp(sc[p.id], sc[top[0].id]) : 1; if (c > 0) top = [p]; else if (c === 0) top.push(p); }
      top.forEach((p, k) => { const a = Math.floor(amt / top.length) + (k === 0 ? amt % top.length : 0); p.chips += a; won[p.id] = (won[p.id] || 0) + a; });
      lastTop = top[0];
    }
    if (carry && lastTop) { lastTop.chips += carry; won[lastTop.id] = (won[lastTop.id] || 0) + carry; }
    const shown = {}; live.forEach(p => shown[p.id] = { c: p.cards, h: handIdx(sc[p.id]) });
    finish(st, Object.entries(won).map(([id, amt]) => ({ id, amt, h: handIdx(sc[id]) })), shown);
  }
  function awardIfOne(st) {
    const live = st.players.filter(p => !p.folded);
    if (live.length !== 1) return false;
    const w = live[0], amt = potOf(st); w.chips += amt; finish(st, [{ id: w.id, amt, h: -1 }], {}); return true;
  }

  function progress(st, from) {
    if (awardIfOne(st)) return;
    const v = V(st), ss = streetsOf(v);
    const nx = nextIdx(st, from, needs(st));
    if (nx >= 0) return setTurn(st, nx);
    if (ss.indexOf(st.stage) === ss.length - 1) return showdown(st);
    if (v.draw && st.stage === 'predraw') {
      resetStreet(st); st.stage = 'draw'; st.turn = -1;
      st.players.forEach(p => p.drawn = p.folded || !p.cards.length);
      st.deadline = st.timed ? Date.now() + TURN_MS : 0;
      return;
    }
    nextStreet(st);
    if (st.players.filter(canAct).length <= 1) { runOut(st); return showdown(st); }
    setTurn(st, firstActor(st));
  }

  function endPhase(st) {
    const v = V(st);
    if (st.stage === 'discard') {
      st.stage = 'preflop';
      const nx = nextIdx(st, st.bb, needs(st));
      if (nx < 0) progress(st, st.bb); else setTurn(st, nx);
    } else if (st.stage === 'draw') {
      st.stage = 'postdraw'; resetStreet(st); st.minRaise = BB(st) * 2;
      if (st.players.filter(canAct).length <= 1) return showdown(st);
      setTurn(st, firstActor(st));
    }
  }
  const phaseDone = st => st.players.every(p => p.folded || !p.cards.length || p.drawn);

  function discard(st, i, idx) {
    if (!PHASES.includes(st.stage)) return false;
    const p = st.players[i]; if (!p || p.folded || p.drawn || !p.cards.length) return false;
    idx = [...new Set((Array.isArray(idx) ? idx : []).map(Number))].filter(k => k >= 0 && k < p.cards.length);
    if (st.stage === 'discard' && idx.length !== 1) return false;
    if (st.stage === 'draw' && idx.length > 5) return false;
    p.cards = p.cards.filter((_, k) => !idx.includes(k));
    if (st.stage === 'draw') { while (p.cards.length < 5) p.cards.push(st.deck.pop()); p.lastAct = 'drew:' + idx.length; }
    p.drawn = true;
    if (phaseDone(st)) endPhase(st);
    return true;
  }

  function raiseRange(st, i) {
    const p = st.players[i], lim = st.limit || 'nl', toCall = Math.min(st.currentBet - p.bet, p.chips), maxT = p.bet + p.chips;
    if (p.chips <= toCall) return null;
    if (lim === 'fl') {
      if (st.raises >= CAP) return null;
      let tg = st.currentBet + betUnit(st);
      if (V(st).stud && st.stage === 'third' && st.currentBet < BB(st)) tg = BB(st); // completar o bring-in
      tg = Math.min(tg, maxT); return { min: tg, max: tg, fixed: true };
    }
    let mx = maxT; if (lim === 'pl') mx = Math.min(maxT, st.currentBet + potOf(st) + toCall);
    const mn = Math.min(st.currentBet + st.minRaise, mx);
    return { min: mn, max: mx, fixed: false };
  }

  function act(st, i, type, amt) {
    if (PHASES.includes(st.stage)) return type === 'discard' ? discard(st, i, amt) : false;
    if (st.turn !== i || !ACTIVE.includes(st.stage)) return false;
    const p = st.players[i], toCall = st.currentBet - p.bet;
    if (type === 'fold') p.folded = true;
    else if (type === 'check') { if (toCall > 0) return false; }
    else if (type === 'call') { if (toCall <= 0) type = 'check'; else post(p, toCall); }
    else if (type === 'raise' || type === 'allin') {
      const rr = raiseRange(st, i);
      if (!rr) { if (toCall > 0) post(p, toCall); type = toCall > 0 ? 'call' : 'check'; }
      else {
        const tg = rr.fixed ? rr.min : type === 'allin' ? rr.max : Math.min(Math.max(+amt || 0, rr.min), rr.max);
        const inc = tg - st.currentBet; if (inc >= st.minRaise) st.minRaise = inc;
        st.currentBet = tg; post(p, tg - p.bet); st.raises++;
        st.players.forEach(q => { if (q !== p) q.acted = false; });
        type = p.allin ? 'allin' : 'raise';
      }
    } else return false;
    p.acted = true; p.lastAct = p.folded ? 'fold' : p.allin ? 'allin' : type;
    if (!st.stats) st.stats = {}; const sx = st.stats[p.id] || (st.stats[p.id] = { n: 0, r: 0, c: 0 }); sx.n++; if (type === 'raise' || type === 'allin') sx.r++; else if (type === 'call') sx.c++;
    if (type === 'raise' || type === 'allin') p.aggHand = (p.aggHand || 0) + 1;
    progress(st, i); return true;
  }

  function forceFold(st, i) {
    const p = st.players[i]; if (!p || p.folded) return;
    if (PHASES.includes(st.stage)) { p.folded = true; p.drawn = true; p.lastAct = 'fold'; if (!awardIfOne(st) && phaseDone(st)) endPhase(st); return; }
    if (!ACTIVE.includes(st.stage)) { p.folded = true; return; }
    if (st.turn === i) return act(st, i, 'fold');
    p.folded = true; p.lastAct = 'fold';
    if (st.players.filter(q => !q.folded).length === 1) progress(st, i);
    else if (st.turn >= 0 && !needs(st)(st.players[st.turn])) progress(st, st.turn);
  }

  /* ---------- Bots ---------- */
  function preScore(a, b) { const x = rv(a), y = rv(b), hi = Math.max(x, y), lo = Math.min(x, y), gap = hi - lo; return (x === y ? 30 + x * 2 : hi * 1.5 + lo) + (a[1] === b[1] ? 4 : 0) + (gap === 1 ? 3 : gap === 2 ? 1 : 0); }
  function botDiscard(st, i) {
    const p = st.players[i], cs = p.cards;
    if (st.stage === 'discard') { let bk = 0, bs = -1; for (let k = 0; k < cs.length; k++) { const r = cs.filter((_, j) => j !== k), s = preScore(r[0], r[1]); if (s > bs) { bs = s; bk = k; } } return [bk]; }
    const h = eval5(cs); if (h[0] >= 4) return [];
    const cnt = {}; cs.forEach(c => cnt[c[0]] = (cnt[c[0]] || 0) + 1);
    if (h[0] >= 1) return cs.map((c, k) => cnt[c[0]] >= 2 ? -1 : k).filter(k => k >= 0);
    const su = {}; cs.forEach(c => su[c[1]] = (su[c[1]] || 0) + 1);
    const fs = Object.keys(su).find(s => su[s] === 4); if (fs) return cs.map((c, k) => c[1] === fs ? -1 : k).filter(k => k >= 0);
    const order = cs.map((c, k) => [rv(c), k]).sort((a, b) => b[0] - a[0]);
    return order.slice(2).map(x => x[1]);
  }
  // ---------- Bot super inteligente ----------
  // lê a força real da mão contra a faixa provável de cada rival, a posição, as odds do pote,
  // o tamanho das pilhas e o estilo de cada adversário; varia blefes e armadilhas para não ser previsível
  function smartDecide(st, i) {
    const v = V(st), p = st.players[i], toCall = Math.min(st.currentBet - p.bet, p.chips), pot = potOf(st);
    const opps = st.players.filter(q => !q.folded && q !== p && q.cards.length), nOpp = opps.length;
    const rr = raiseRange(st, i), r = Math.random(), street = st.board.length, pre = v.board && street === 0;
    // estilo do rival: quem aumenta muito blefa mais (faixa mais larga); quem só paga tem mão quando aumenta
    const style = q => { const sx = st.stats && st.stats[q.id]; return sx && sx.n >= 6 ? sx.r / sx.n : .2; };
    const ranged = opps.map(q => { const a = q.aggHand || 0; if (!a) return 0; const loose = style(q); return Math.max(0, (a >= 2 ? 36 : 30) - loose * 25); });
    const eq = equity(st, i, v.omaha ? 70 : v.stud ? 120 : 260, ranged, 24);
    const odds = toCall / (pot + toCall || 1), spr = p.chips / Math.max(1, pot);
    const active = st.players.filter(q => !q.folded);
    const seatsAfter = (() => { let n = 0, k = i; for (let s2 = 1; s2 < st.players.length; s2++) { k = (i + s2) % st.players.length; if (k === st.dealer) { n = s2; break; } } return n; })();
    const late = seatsAfter <= 1 || i === st.dealer; // fala por último: pode jogar mais solto
    const fair = 1 / (nOpp + 1);
    const strong = eq > Math.max(.6, fair * 1.8), monster = eq > .82, decent = eq > fair * 1.15;
    const draw = !pre && street < 5 && eq > .28 && eq < .5; // projeto (sequência/flush): semi-blefe
    const size = f => { let tg = st.currentBet + Math.max(st.minRaise, Math.round(pot * f / SB(st)) * SB(st)); if (!rr) return 0; if (rr.fixed) return rr.min; tg = Math.max(rr.min, Math.min(rr.max, tg)); if (tg >= (p.bet + p.chips) * .7) tg = rr.max; return tg; };
    const go = tg => ({ type: tg >= p.bet + p.chips ? 'allin' : 'raise', amt: tg });
    if (pre && v.hole === 2) { // pré-flop pela força das cartas (fórmula de força + posição)
      const ps = preScore(p.cards[0], p.cards[1]), pair = p.cards[0][0] === p.cards[1][0], need = late ? 24 : 28;
      if (rr && pair && ps >= 46) return go(size(r < .3 ? 1.2 : .9));               // pares altos (88+)
      if (rr && ps >= 37 && st.raises < 3) return go(size(.8 + r * .4));             // mãos premium (AK, AQ…)
      if (rr && toCall <= BB(st) && ps >= need && st.raises === 0 && r < .7) return go(size(.6 + r * .3)); // abre o pote
      if (rr && toCall <= BB(st) && late && st.raises === 0 && r < .14) return go(size(.6));  // roubo de blinds
      if (toCall === 0) return { type: 'check' };
      if (ps >= need && odds < .34) return { type: 'call' };
      if ((ps >= 32 || pair) && odds < .45) return { type: 'call' };
      return { type: 'fold' };
    }
    if (pre) { // pré-flop de Omaha / outras: pela equidade contra a mesa
      if (rr && eq > fair * 1.7 && st.raises < 2) return go(size(.7));
      if (toCall === 0) return { type: 'check' };
      if (eq > fair * .95 && odds < eq + .06) return { type: 'call' };
      return { type: 'fold' };
    }
    if (monster && rr) {
      if (toCall === 0 && street < 5 && nOpp <= 2 && r < .22) return { type: 'check' };   // armadilha: deixa o rival apostar
      return go(size(spr < 1.5 ? 9 : .65 + r * .45));
    }
    if (strong && rr && st.raises < 3) return go(size(.55 + r * .3));
    if (toCall === 0) {
      if (draw && rr && nOpp <= 2 && r < .45) return go(size(.5 + r * .25));                // semi-blefe
      if (rr && street === 5 && nOpp === 1 && eq < .25 && r < .22) return go(size(.7));      // blefe no river (frequência equilibrada)
      if (rr && nOpp === 1 && late && st.raises === 0 && r < .3) return go(size(.4));        // aposta de continuação
      return { type: 'check' };
    }
    const implied = draw && spr > 3 ? .06 : 0;
    if (eq + implied > odds + .02) return { type: 'call' };
    if (decent && toCall <= pot * .25) return { type: 'call' };
    if (draw && rr && nOpp === 1 && st.raises === 1 && r < .12) return go(size(1));           // semi-blefe de check-raise
    return { type: 'fold' };
  }
  function botDecide(st, i) {
    if (st.players[i] && st.players[i].smart) return smartDecide(st, i);
    const v = V(st), p = st.players[i], toCall = Math.min(st.currentBet - p.bet, p.chips), pot = potOf(st);
    const opp = st.players.filter(q => !q.folded && q !== p && q.cards.length).length;
    const eq = equity(st, i, v.omaha ? 45 : v.stud ? 90 : st.board.length ? 140 : 100);
    const base = 1 / (opp + 1), r = Math.random(), agg = p.agg || 1, odds = toCall / (pot + toCall || 1);
    const rr = raiseRange(st, i);
    let raise = !!rr && (eq > Math.max(.62, base * 1.9) || (eq > base * 1.35 && r < .28 * agg) || (r < .05 * agg && toCall === 0));
    if (raise && st.currentBet >= BB(st) * 12 && eq < .72) raise = false;
    if (raise) {
      let tg = st.currentBet + Math.max(st.minRaise, Math.round(pot * (.45 + r * .6) / SB(st)) * SB(st));
      if (eq > .85 && r < .25) tg = rr.max;
      tg = Math.max(rr.min, Math.min(rr.max, tg)); if (rr.fixed) tg = rr.min;
      if (tg >= (p.bet + p.chips) * .8) tg = rr.max;
      return { type: tg >= p.bet + p.chips ? 'allin' : 'raise', amt: tg };
    }
    if (toCall === 0) return { type: 'check' };
    if (eq > odds + .04 || (toCall <= BB(st) && eq > base * .7)) return { type: 'call' };
    return { type: 'fold' };
  }

  const E = { RANKS, START, SBL, BBL, BB, SB, ANTE, TURN_MS, VARIANTS, LIMITS, ACTIVE, PHASES, V, eval5, best, cmp, scoreHand, handIdx, equity, mkPlayer, potOf, newHand, act, discard, forceFold, raiseRange, botDecide, botDiscard };
  if (typeof module !== 'undefined') module.exports = E; else root.PK = E;
})(this);
