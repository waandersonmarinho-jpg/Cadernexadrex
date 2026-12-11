/* Trilha original "Ilha das Cartas" — psytrance de floresta, 140 BPM, gerada no navegador (Web Audio).
   Composição própria da Cadernex Labs: nenhum trecho de música de terceiros. */
(function () {
  const BPM = 140, SIX = 60 / BPM / 4;            // duração de uma semicolcheia
  const E1 = 41.2;                                   // tônica (Mi)
  const PHRYG = [0, 1, 3, 5, 7, 8, 10];              // escala frígia: clima místico
  const ROOTS = [0, 0, 3, -2];                       // troca de base a cada 8 compassos
  // motivo do arpejo (graus da escala, -1 = pausa), 16 passos
  const ARP = [[0, -1, 4, -1, 2, 4, -1, 6, 0, -1, 4, 2, -1, 5, 4, -1], [7, -1, 4, 2, -1, 4, 0, -1, 2, -1, 4, 6, 4, -1, 2, -1]];
  const M = { ctx: null, on: false, timer: 0, next: 0, step: 0, master: null, noise: null, delay: null, pad: null };
  const hz = (base, semi) => base * Math.pow(2, semi / 12);
  const deg = d => PHRYG[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);

  function setup() {
    const ctx = M.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3; comp.knee.value = 10; comp.connect(ctx.destination);
    M.master = ctx.createGain(); M.master.gain.value = 0; M.master.connect(comp);
    const len = ctx.sampleRate; const buf = ctx.createBuffer(1, len, ctx.sampleRate); const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; M.noise = buf;
    // eco do arpejo (3 semicolcheias)
    const dl = ctx.createDelay(1); dl.delayTime.value = SIX * 3; const fb = ctx.createGain(); fb.gain.value = .38; const lp = ctx.createBiquadFilter(); lp.frequency.value = 2600;
    dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(M.master); M.delay = dl;
  }
  function startPad(t) {
    const ctx = M.ctx, g = ctx.createGain(); g.gain.value = 0; g.gain.linearRampToValueAtTime(.05, t + 4);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 3;
    const lfo = ctx.createOscillator(), la = ctx.createGain(); lfo.frequency.value = .07; la.gain.value = 260; lfo.connect(la); la.connect(f.frequency); lfo.start(t);
    const oscs = [hz(E1, 24), hz(E1, 24.08), hz(E1, 31), hz(E1, 36.05)].map(fr => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.connect(f); o.start(t); return o; });
    // vento da floresta
    const n = ctx.createBufferSource(); n.buffer = M.noise; n.loop = true; const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 900; nf.Q.value = .6; const ng = ctx.createGain(); ng.gain.value = .018; n.connect(nf); nf.connect(ng); ng.connect(M.master); n.start(t);
    f.connect(g); g.connect(M.master);
    M.pad = { stop: () => { oscs.forEach(o => o.stop()); lfo.stop(); n.stop(); } };
  }
  function kick(t) {
    const ctx = M.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(42, t + .11);
    g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(.001, t + .32);
    o.connect(g); g.connect(M.master); o.start(t); o.stop(t + .34);
  }
  function bass(t, fr, open) {
    const ctx = M.ctx, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = fr; f.type = 'lowpass'; f.Q.value = 7;
    f.frequency.setValueAtTime(260 + open * 900, t); f.frequency.exponentialRampToValueAtTime(120, t + SIX * .9);
    g.gain.setValueAtTime(.42, t); g.gain.exponentialRampToValueAtTime(.001, t + SIX * .95);
    o.connect(f); f.connect(g); g.connect(M.master); o.start(t); o.stop(t + SIX);
  }
  function hat(t, open) {
    const ctx = M.ctx, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = M.noise; f.type = 'highpass'; f.frequency.value = open ? 6500 : 9000;
    g.gain.setValueAtTime(open ? .09 : .04, t); g.gain.exponentialRampToValueAtTime(.001, t + (open ? .09 : .03));
    s.connect(f); f.connect(g); g.connect(M.master); s.start(t, Math.random()); s.stop(t + .1);
  }
  function pluck(t, fr) {
    const ctx = M.ctx, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = fr; f.type = 'lowpass'; f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(500, t + .2);
    g.gain.setValueAtTime(.06, t); g.gain.exponentialRampToValueAtTime(.001, t + .24);
    o.connect(f); f.connect(g); g.connect(M.master); g.connect(M.delay); o.start(t); o.stop(t + .26);
  }
  function bird(t) {
    const ctx = M.ctx, o = ctx.createOscillator(), g = ctx.createGain(), base = 2400 + Math.random() * 1600, n = 2 + (Math.random() * 3 | 0);
    g.gain.value = 0;
    for (let i = 0; i < n; i++) { const s = t + i * .09; o.frequency.setValueAtTime(base, s); o.frequency.exponentialRampToValueAtTime(base * 1.45, s + .05); g.gain.setValueAtTime(.025, s); g.gain.exponentialRampToValueAtTime(.001, s + .07); }
    o.connect(g); g.connect(M.master); g.connect(M.delay); o.start(t); o.stop(t + n * .09 + .1);
  }
  function play(step, t) {
    const s = step % 16, bar = Math.floor(step / 16) % 64, sect = Math.floor(bar / 8);   // 64 compassos: introdução, groove, pausa, clímax
    const root = hz(E1, ROOTS[sect % 4]);
    const breakdown = bar >= 40 && bar < 48, intro = bar < 4;
    if (!breakdown && s % 4 === 0) kick(t);
    if (!breakdown && !intro && s % 4 !== 0) bass(t, s % 4 === 3 && s > 11 ? hz(root, 12) : root, ((bar % 8) / 8) * .8 + (s % 4 === 2 ? .25 : 0));
    if (!intro && s % 4 === 2) hat(t, true);
    if (!breakdown && bar >= 8 && s % 2 === 1) hat(t, false);
    const arpOn = (bar >= 16 && bar < 40 && bar % 4 >= 2) || breakdown || bar >= 48;
    if (arpOn) { const pat = ARP[(bar >> 2) % 2], d = pat[s]; if (d >= 0) pluck(t, hz(E1, 36 + ROOTS[sect % 4] + deg(d))); }
    if (Math.random() < (breakdown ? .05 : .012)) bird(t + Math.random() * SIX);
  }
  function sched() {
    const ctx = M.ctx;
    while (M.next < ctx.currentTime + .15) { play(M.step, M.next); M.next += SIX; M.step++; }
  }
  function start() {
    try {
      if (M.on) return; if (!M.ctx) setup();
      const ctx = M.ctx; ctx.resume();
      M.on = true; M.step = 0; M.next = ctx.currentTime + .08;
      M.master.gain.cancelScheduledValues(ctx.currentTime); M.master.gain.setValueAtTime(M.master.gain.value, ctx.currentTime); M.master.gain.linearRampToValueAtTime(.5, ctx.currentTime + 2);
      startPad(ctx.currentTime); M.timer = setInterval(sched, 25);
    } catch (e) { M.on = false; }
  }
  function stop() {
    if (!M.on) return; M.on = false; clearInterval(M.timer);
    const ctx = M.ctx, t = ctx.currentTime; M.master.gain.cancelScheduledValues(t); M.master.gain.setValueAtTime(M.master.gain.value, t); M.master.gain.linearRampToValueAtTime(0, t + .6);
    const p = M.pad; setTimeout(() => { try { p && p.stop(); } catch (e) {} }, 700);
  }
  document.addEventListener('visibilitychange', () => { if (!M.ctx) return; if (document.hidden) M.ctx.suspend(); else if (M.on) M.ctx.resume(); });
  window.MUSIC = { start, stop, get on() { return M.on; } };
})();
