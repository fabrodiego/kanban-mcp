export const STATUS = [
  'backlog',
  'em_andamento',
  'impedido_publicacao',
  'impedido_bloqueio',
  'concluido',
  'cancelado',
] as const;
export type Status = (typeof STATUS)[number];

export const ROTULO: Record<Status, string> = {
  backlog: 'Backlog',
  em_andamento: 'Em andamento',
  impedido_publicacao: 'Impedido (falta publicação)',
  impedido_bloqueio: 'Impedido (bloqueio)',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

/** Status em que o card "segura" os arquivos (conta para conflito). */
export const ATIVOS: readonly Status[] = ['em_andamento', 'impedido_publicacao', 'impedido_bloqueio'];
export const FECHADOS: readonly Status[] = ['concluido', 'cancelado'];

export class ErroRegra extends Error {}

export function validarMovimento(de: Status, para: Status, nota?: string | null): void {
  if (de === para) throw new ErroRegra(`O card já está em "${ROTULO[para]}".`);
  if (para === 'impedido_bloqueio' && !nota?.trim()) {
    throw new ErroRegra('Para mover para "Impedido (bloqueio)" é obrigatório explicar o motivo na nota.');
  }
}

/** "owner/Repo" e "https://github.com/owner/repo.git" viram "owner/repo". */
export function normalizarRepo(repo: string): string {
  return repo
    .trim()
    .replace(/^https?:\/\/[^/]+\//, '')
    .replace(/^git@[^:]+:/, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** Caminhos relativos à raiz do repo, com "/", sem "./", sem repetição e em ordem. */
export function normalizarArquivos(arquivos: readonly string[]): string[] {
  const limpos = arquivos
    .map((a) =>
      a
        .trim()
        .replace(/\\/g, '/')
        .replace(/^(\.\/)+/, '')
        .replace(/\/+$/, ''),
    )
    .filter((a) => a.length > 0);
  return [...new Set(limpos)].sort();
}

/** Mesmo arquivo, ou um é pasta do outro ("src/api" cobre "src/api/x.ts"). */
export function caminhosColidem(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export interface CardResumo {
  id: number;
  titulo: string;
  status: Status;
  repo: string | null;
  arquivos: string[];
  responsavel_id: number;
  responsavel: string;
}

export interface Conflito {
  card: CardResumo;
  arquivos: string[];
}

/** Cards ativos de OUTRAS pessoas no mesmo repo que mexem nos mesmos arquivos. */
export function acharConflitos(
  cards: readonly CardResumo[],
  usuarioId: number,
  repo: string,
  arquivos: readonly string[],
): Conflito[] {
  const alvo = normalizarRepo(repo);
  const meus = normalizarArquivos(arquivos);
  const conflitos: Conflito[] = [];
  for (const card of cards) {
    if (card.responsavel_id === usuarioId) continue;
    if (!ATIVOS.includes(card.status)) continue;
    if (!card.repo || normalizarRepo(card.repo) !== alvo) continue;
    const emComum = meus.filter((m) => card.arquivos.some((c) => caminhosColidem(m, c)));
    if (emComum.length > 0) conflitos.push({ card, arquivos: emComum });
  }
  return conflitos;
}
