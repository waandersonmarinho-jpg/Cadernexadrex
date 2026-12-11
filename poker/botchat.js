/* Falas dos bots no chat: cada bot fala no idioma do seu país. {a} e {b} viram nomes de jogadores. */
(function () {
  const LANG = { BR: 'pt', PT: 'pt', AO: 'pt', MZ: 'pt', CV: 'pt', MX: 'es', AR: 'es', ES: 'es', CL: 'es', CO: 'es', FR: 'fr', MA: 'fr', BE: 'fr', DE: 'de', AT: 'de', CH: 'de', IT: 'it', JP: 'ja' };
  const L = {
    pt: {
      bio: ["Jogo desde os 15 anos. Nunca blefo… ou blefo?", "Pescador de dia, jogador de poker à noite.", "Meu sonho é ganhar a mesa da Ilha das Cartas."],
      hi: ['Boa noite, mesa!', 'Hoje eu levo tudo.', 'Cheguei pra jogar sério.', 'Quem embaralhou essas cartas?'],
      win: ['Obrigado pelas fichas, {b}!', 'Essa foi fácil.', 'Pode chorar, {b}.', 'Pote meu!'],
      tease: ['Sorte de principiante, {a}.', 'Aproveita enquanto dura, {a}.', 'Na próxima é minha, {a}.', 'Que mão, hein, {a}...'],
      allin: ['Vou com tudo!', 'All-in. Quem paga?', 'Tudo ou nada!'],
      bust: ['Fui roubado!', 'Volto na próxima.', 'Acabou pra mim...'],
      humanWin: ['Boa, {a}!', 'Mandou bem, {a}.', 'Tá com sorte hoje, {a}.'],
      reply: ['Haha, {a}!', 'Foco no jogo, {a}.', 'Vamos ver, {a}...', 'Concordo!', 'Kkkk'],
      banter: ['Alguém aí tá blefando...', 'Essa mesa tá quente!', 'Garçom, mais um café!', 'Tô sentindo um flush.'],
      answer: ['Não sou eu, {a}.', 'Quentíssima, {a}!', 'Sonha, {a}.', 'Eu também, {a}!']
    },
    es: {
      bio: ["Juego desde niño. Nunca farolleo… ¿o sí?", "De día marinero, de noche jugador.", "Vine a la isla por el oro."],
      hi: ['¡Buenas noches, mesa!', 'Hoy me lo llevo todo.', '¿Quién barajó estas cartas?'],
      win: ['¡Gracias por las fichas, {b}!', 'Fue fácil.', '¡El bote es mío!'],
      tease: ['Suerte de principiante, {a}.', 'La próxima es mía, {a}.', '¡Qué mano, {a}!'],
      allin: ['¡Voy con todo!', 'All-in. ¿Quién paga?', '¡Todo o nada!'],
      bust: ['¡Me robaron!', 'Vuelvo en la próxima.'],
      humanWin: ['¡Bien jugado, {a}!', 'Tienes suerte hoy, {a}.'],
      reply: ['Jaja, {a}!', 'Concéntrate, {a}.', '¡Ya veremos, {a}!', 'Jajaja'],
      banter: ['Alguien está faroleando...', '¡Esta mesa está que arde!', 'Presiento un color.'],
      answer: ['Yo no, {a}.', '¡Sueña, {a}!', '¡Yo también, {a}!']
    },
    fr: {
      bio: ["Je joue depuis toujours. Le bluff, c'est mon art.", "Marin le jour, joueur la nuit.", "Je suis venu pour l'or de l'île."],
      hi: ['Bonsoir la table !', 'Ce soir, je rafle tout.', 'Qui a mélangé ces cartes ?'],
      win: ['Merci pour les jetons, {b} !', 'Trop facile.', 'Le pot est à moi !'],
      tease: ['La chance du débutant, {a}.', 'La prochaine est pour moi, {a}.', 'Quelle main, {a} !'],
      allin: ['Je fais tapis !', 'Tapis. Qui suit ?', 'Tout ou rien !'],
      bust: ["On m'a volé !", 'Je reviens la prochaine fois.'],
      humanWin: ['Bien joué, {a} !', 'Tu as de la chance ce soir, {a}.'],
      reply: ['Haha, {a} !', 'Concentre-toi, {a}.', 'On verra, {a}...', 'Mdr'],
      banter: ["Quelqu'un bluffe ici...", 'Cette table est brûlante !', 'Je sens une couleur.'],
      answer: ['Pas moi, {a}.', 'Tu rêves, {a} !', 'Moi aussi, {a} !']
    },
    de: {
      bio: ["Ich spiele seit Jahren. Bluffen ist meine Kunst.", "Tagsüber Seemann, nachts Spieler.", "Ich bin wegen des Goldes hier."],
      hi: ['Guten Abend, Tisch!', 'Heute räume ich ab.', 'Wer hat diese Karten gemischt?'],
      win: ['Danke für die Chips, {b}!', 'Das war leicht.', 'Der Pot gehört mir!'],
      tease: ['Anfängerglück, {a}.', 'Die nächste gehört mir, {a}.', 'Was für eine Hand, {a}!'],
      allin: ['Ich gehe all-in!', 'All-in. Wer geht mit?', 'Alles oder nichts!'],
      bust: ['Ich wurde ausgeraubt!', 'Ich komme wieder.'],
      humanWin: ['Gut gespielt, {a}!', 'Heute hast du Glück, {a}.'],
      reply: ['Haha, {a}!', 'Konzentrier dich, {a}.', 'Mal sehen, {a}...', 'Genau!'],
      banter: ['Hier blufft doch jemand...', 'Dieser Tisch ist heiß!', 'Ich spüre einen Flush.'],
      answer: ['Ich nicht, {a}.', 'Träum weiter, {a}!', 'Ich auch, {a}!']
    },
    it: {
      bio: ["Gioco da sempre. Il bluff è la mia arte.", "Marinaio di giorno, giocatore di notte.", "Sono venuto per l'oro dell'isola."],
      hi: ['Buonasera, tavolo!', 'Stasera vinco tutto.', 'Chi ha mescolato queste carte?'],
      win: ['Grazie per le fiches, {b}!', 'Troppo facile.', 'Il piatto è mio!'],
      tease: ['Fortuna del principiante, {a}.', 'La prossima è mia, {a}.', 'Che mano, {a}!'],
      allin: ['Vado all-in!', 'All-in. Chi vede?', 'Tutto o niente!'],
      bust: ['Mi hanno derubato!', 'Torno la prossima volta.'],
      humanWin: ['Ben giocato, {a}!', 'Sei fortunato stasera, {a}.'],
      reply: ['Ahah, {a}!', 'Concentrati, {a}.', 'Vedremo, {a}...', 'Esatto!'],
      banter: ['Qualcuno sta bluffando...', 'Questo tavolo è caldo!', 'Sento un colore.'],
      answer: ['Non io, {a}.', 'Sogna, {a}!', 'Anch’io, {a}!']
    },
    ja: {
      bio: ["ポーカー歴10年。ブラフは得意です。", "昼は船乗り、夜はポーカー。", "島の金貨を狙っています。"],
      hi: ['こんばんは、みなさん！', '今夜は全部いただくよ。', 'よろしくお願いします！'],
      win: ['チップありがとう、{b}！', '楽勝だね。', 'このポットはもらった！'],
      tease: ['ビギナーズラックだね、{a}。', '次は僕の番だ、{a}。', 'すごい手だね、{a}！'],
      allin: ['オールイン！', '全部いくよ！', '勝負だ！'],
      bust: ['やられた…', 'また次回！'],
      humanWin: ['ナイス、{a}！', '今日はついてるね、{a}。'],
      reply: ['ははは、{a}！', '集中しよう、{a}。', 'どうかな、{a}…', 'なるほど！'],
      banter: ['誰かブラフしてるな…', 'このテーブル熱いね！', 'フラッシュの予感…'],
      answer: ['僕じゃないよ、{a}。', '夢見すぎだよ、{a}！', '僕もだ、{a}！']
    },
    en: {
      bio: ["Been playing since I was a kid. I never bluff… or do I?", "Sailor by day, poker player by night.", "Came to the Isle of Cards for the gold."],
      hi: ['Evening, table!', "Tonight I'm taking it all.", 'Who shuffled these cards?', "Let's play some poker!"],
      win: ['Thanks for the chips, {b}!', 'Too easy.', 'Pot is mine!', 'Read you like a book, {b}.'],
      tease: ["Beginner's luck, {a}.", 'Next one is mine, {a}.', 'What a hand, {a}...', 'Enjoy it while it lasts, {a}.'],
      allin: ["I'm all-in!", 'All-in. Who calls?', 'All or nothing!'],
      bust: ['I got robbed!', "I'll be back.", "That's it for me..."],
      humanWin: ['Nice one, {a}!', "You're on fire, {a}.", 'Well played, {a}!'],
      reply: ['Haha, {a}!', 'Focus, {a}.', "We'll see, {a}...", 'True!', 'lol'],
      banter: ["Someone's bluffing here...", 'This table is hot!', 'I can feel a flush coming.', 'Anyone want a drink?'],
      answer: ['Not me, {a}.', 'Keep dreaming, {a}!', 'Same here, {a}!', 'Make it two, {a}!']
    }
  };
  const pick = a => a[Math.random() * a.length | 0];
  function line(cc, cat, a, b) {
    const lang = LANG[cc] || 'en', set = L[lang][cat] || L.en[cat];
    return pick(set).replace(/\{a\}/g, a || '').replace(/\{b\}/g, b || '');
  }
  window.BOTCHAT = { line };
})();
