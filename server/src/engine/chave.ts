/* Funções puras da chave eliminatória (testáveis sem banco). */
import crypto from "node:crypto";

export const TAMANHOS_VALIDOS = [8, 16, 32] as const;

/** menor potência de 2 que comporta n inscritos, limitada ao tamanho da chave */
export function tamanhoDaChave(n: number, tamanhoMax: number): number {
  let p = 2;
  while (p < n) p *= 2;
  return Math.min(p, tamanhoMax);
}

export const totalRodadas = (tamanhoChave: number) => Math.round(Math.log2(tamanhoChave));

/** embaralhamento criptográfico (sorteio justo das posições) */
export function embaralhar<T>(lista: T[]): T[] {
  const a = lista.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** pares da 1ª rodada. Vagas vazias (bye) ficam espalhadas: cada bye enfrenta
 *  um jogador, nunca outro bye. Retorna [brancas, pretas] por posição. */
export function paresPrimeiraRodada<T>(jogadores: T[], tamanhoChave: number): Array<[T | null, T | null]> {
  const sorteados = embaralhar(jogadores);
  const metade = tamanhoChave / 2;
  const byes = tamanhoChave - sorteados.length;
  const pares: Array<[T | null, T | null]> = [];
  let k = 0;
  for (let pos = 0; pos < metade; pos++) {
    const a = sorteados[k++] ?? null;
    const temBye = pos < byes;
    const b = temBye ? null : sorteados[k++] ?? null;
    pares.push(crypto.randomInt(2) ? [a, b] : [b, a]);
  }
  return pares;
}

/** a partida da posição p alimenta a posição floor(p/2) da rodada seguinte;
 *  o vencedor da posição par joga de brancas */
export const proximaPosicao = (pos: number) => ({ posicao: Math.floor(pos / 2), cor: pos % 2 === 0 ? "w" : "b" } as const);
