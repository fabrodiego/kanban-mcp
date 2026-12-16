import { ROTULO, STATUS, type Conflito } from './regras.js';
import type { Card, Evento } from './repositorio.js';

const data = (d: Date) =>
  new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

export function linhaCard(c: Card): string {
  const partes = [`#${c.id} ${c.titulo} — ${c.responsavel}`];
  if (c.repo) partes.push(`repo ${c.repo}${c.branch ? ` (${c.branch})` : ''}`);
  if (c.pr_url) partes.push(`PR ${c.pr_url}`);
  if (c.nota) partes.push(`nota: ${c.nota}`);
  return `- ${partes.join(' · ')}`;
}

export function detalheCard(c: Card): string {
  return [
    `#${c.id} ${c.titulo}`,
    `Projeto: ${c.projeto} · Status: ${ROTULO[c.status]} · Responsável: ${c.responsavel}`,
    `Objetivo: ${c.objetivo}`,
    c.contexto ? `Contexto: ${c.contexto}` : null,
    c.repo ? `Repo: ${c.repo}${c.branch ? ` · Branch: ${c.branch}` : ''}` : null,
    c.pr_url ? `PR: ${c.pr_url}` : null,
    c.arquivos.length ? `Arquivos: ${c.arquivos.join(', ')}` : null,
    c.nota ? `Nota: ${c.nota}` : null,
    `Atualizado em ${data(c.atualizado_em)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function quadro(cards: Card[], titulo: string): string {
  if (cards.length === 0) return `${titulo}\n(nenhum card)`;
  const blocos = STATUS.map((s) => {
    const doStatus = cards.filter((c) => c.status === s);
    if (doStatus.length === 0) return null;
    const projetos = new Set(cards.map((c) => c.projeto));
    const linhas = doStatus.map((c) => (projetos.size > 1 ? linhaCard(c).replace('- ', `- [${c.projeto}] `) : linhaCard(c)));
    return `## ${ROTULO[s]} (${doStatus.length})\n${linhas.join('\n')}`;
  }).filter(Boolean);
  return `${titulo}\n\n${blocos.join('\n\n')}`;
}

export function conflitos(lista: Conflito[]): string {
  if (lista.length === 0) return 'Sem conflito: nenhum card ativo de outra pessoa nesses arquivos.';
  return [
    'CONFLITO: outra pessoa tem card ativo nesses arquivos. Combine antes de editar.',
    ...lista.map(
      (c) => `- #${c.card.id} ${c.card.titulo} — ${c.card.responsavel} (${ROTULO[c.card.status]}): ${c.arquivos.join(', ')}`,
    ),
  ].join('\n');
}

export function historico(eventos: Evento[]): string {
  return eventos
    .map((e) => {
      const acao =
        e.tipo === 'movido'
          ? `${ROTULO[e.de_status!]} → ${ROTULO[e.para_status!]}`
          : e.tipo === 'criado'
            ? `criou em ${ROTULO[e.para_status!]}`
            : 'atualizou';
      return `- ${data(e.criado_em)} · ${e.usuario}: ${acao}${e.nota ? ` (${e.nota})` : ''}`;
    })
    .join('\n');
}
