/* Validação de CPF (dígitos verificadores) e maioridade. */
export const soDigitos = (s: string) => String(s ?? "").replace(/\D/g, "");

export function cpfValido(entrada: string): boolean {
  const c = soDigitos(entrada);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (base: string, pesoInicial: number) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (pesoInicial - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(c.slice(0, 9), 10) === Number(c[9]) && dv(c.slice(0, 10), 11) === Number(c[10]);
}

/** idade completa em anos na data `hoje` (fuso de Brasília não altera o resultado por dia inteiro) */
export function idade(nascimento: Date, hoje = new Date()): number {
  let anos = hoje.getUTCFullYear() - nascimento.getUTCFullYear();
  const m = hoje.getUTCMonth() - nascimento.getUTCMonth();
  if (m < 0 || (m === 0 && hoje.getUTCDate() < nascimento.getUTCDate())) anos--;
  return anos;
}

export const mascararCpf = (c: string) => {
  const d = soDigitos(c);
  return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : "***";
};
