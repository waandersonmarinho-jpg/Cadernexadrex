/* Configuração pública do multiplayer (pode ficar no Git: é a chave publicável/anon, protegida pelas regras RLS do banco).
   Deixe supabaseUrl vazio para jogar só offline. */
window.XG_CONFIG = {
  supabaseUrl: 'https://pwmnczoiybktyxavjbjl.supabase.co',
  supabaseKey: 'sb_publishable_YNGRxEAeYsb7qXtIrJOKKg_XROigJmy',
  // endereço usado nos links de convite: o próprio site em que o jogo está aberto (Vercel agora, domínio depois)
  siteUrl: location.origin + '/',
  // endereço do servidor de campeonatos (pasta server/). Vazio = campeonatos desligados.
  torneioServer: '',
  // true no build da Google Play (APK/AAB): esconde campeonatos pagos, sem links para eles
  lojaApp: false
};
