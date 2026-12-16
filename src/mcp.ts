import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { z } from 'zod';
import type { UsuarioAutenticado } from './auth/provider.js';
import * as fmt from './kanban/formato.js';
import { ErroRegra, STATUS, acharConflitos } from './kanban/regras.js';
import type { Repositorio } from './kanban/repositorio.js';

type Resultado = { content: { type: 'text'; text: string }[]; isError?: boolean };

function usuarioDe(auth?: AuthInfo): UsuarioAutenticado {
  const extra = auth?.extra as Partial<UsuarioAutenticado> | undefined;
  if (!extra?.usuarioId) throw new ErroRegra('Sessão sem usuário. Conecte de novo.');
  return extra as UsuarioAutenticado;
}

/** Erro de regra vira resposta legível para o agente; erro inesperado sobe. */
async function executar(fn: () => Promise<string>): Promise<Resultado> {
  try {
    return { content: [{ type: 'text', text: await fn() }] };
  } catch (erro) {
    if (erro instanceof ErroRegra) return { content: [{ type: 'text', text: erro.message }], isError: true };
    throw erro;
  }
}

const statusSchema = z.enum(STATUS);
const arquivosSchema = z.array(z.string().min(1).max(300)).max(200);

export const INSTRUCOES = `Quadro de tarefas compartilhado entre pessoas que trabalham nos mesmos repositórios por meio de agentes.
Antes de editar arquivos: chame verificar_conflito com o repo e os arquivos; se houver conflito, pare e avise o usuário.
Ao começar uma tarefa: crie (ou mova) o card para em_andamento com repo, branch e arquivos.
Ao abrir PR sem merge: impedido_publicacao com o link do PR. Se travar: impedido_bloqueio com o motivo na nota.
Só mova para concluido depois do merge e do deploy. Cancelado só a pedido do usuário.`;

export function criarServidorMcp(repo: Repositorio): McpServer {
  const servidor = new McpServer({ name: 'kanban-mcp', version: '0.1.0' }, { instructions: INSTRUCOES });

  servidor.registerTool(
    'quadro',
    {
      title: 'Ver o quadro',
      description:
        'Mostra os cards agrupados por status. Fechados (concluído/cancelado) só dos últimos 7 dias, a menos que incluir_fechados seja true.',
      inputSchema: {
        projeto: z.string().max(80).optional().describe('Filtra por projeto (ex.: gap-radar)'),
        responsavel: z.string().max(120).optional().describe('Nome ou e-mail do responsável'),
        incluir_fechados: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projeto, responsavel, incluir_fechados }) =>
      executar(async () => {
        const cards = await repo.listar({ projeto, responsavel, incluirFechados: incluir_fechados });
        return fmt.quadro(cards, projeto ? `Quadro do projeto ${projeto}` : 'Quadro (todos os projetos)');
      }),
  );

  servidor.registerTool(
    'ver_card',
    {
      title: 'Ver um card',
      description: 'Mostra todos os dados de um card: objetivo, contexto, repo, branch, PR e arquivos.',
      inputSchema: { id: z.number().int().positive() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => executar(async () => fmt.detalheCard(await repo.buscar(id))),
  );

  servidor.registerTool(
    'criar_card',
    {
      title: 'Criar card',
      description:
        'Cria um card. O responsável é quem está conectado. Use status em_andamento quando já for começar a editar.',
      inputSchema: {
        projeto: z.string().min(1).max(80),
        titulo: z.string().min(3).max(200),
        objetivo: z.string().min(3).max(2000),
        contexto: z.string().max(8000).optional(),
        status: z.enum(['backlog', 'em_andamento']).optional(),
        repo: z.string().max(200).optional().describe('owner/repo'),
        branch: z.string().max(200).optional(),
        arquivos: arquivosSchema.optional().describe('Caminhos relativos à raiz do repo; pasta cobre o que está dentro'),
      },
    },
    async (dados, extra) =>
      executar(async () => {
        const usuario = usuarioDe(extra.authInfo);
        const card = await repo.criar(dados, usuario.usuarioId);
        let texto = `Card criado.\n${fmt.detalheCard(card)}`;
        if (card.repo && card.arquivos.length) {
          const lista = acharConflitos(await repo.ativosNoRepo(card.repo), usuario.usuarioId, card.repo, card.arquivos);
          if (lista.length) texto += `\n\n${fmt.conflitos(lista)}`;
        }
        return texto;
      }),
  );

  servidor.registerTool(
    'atualizar_card',
    {
      title: 'Atualizar card',
      description:
        'Muda dados do card (não o status). "arquivos" substitui a lista; "arquivos_adicionar" soma à lista atual. ' +
        '"responsavel" (e-mail de um usuário ativo) passa o card para outra pessoa sem mudar o status.',
      inputSchema: {
        id: z.number().int().positive(),
        titulo: z.string().min(3).max(200).optional(),
        objetivo: z.string().min(3).max(2000).optional(),
        contexto: z.string().max(8000).optional(),
        repo: z.string().max(200).optional(),
        branch: z.string().max(200).optional(),
        pr_url: z.string().max(300).optional(),
        arquivos: arquivosSchema.optional(),
        arquivos_adicionar: arquivosSchema.optional(),
        responsavel: z.string().email().max(200).optional().describe('E-mail do novo responsável'),
      },
    },
    async ({ id, ...campos }, extra) =>
      executar(async () => {
        const usuario = usuarioDe(extra.authInfo);
        const card = await repo.atualizar(id, campos, usuario.usuarioId);
        let texto = `Card atualizado.\n${fmt.detalheCard(card)}`;
        if (card.repo && card.arquivos.length) {
          const lista = acharConflitos(await repo.ativosNoRepo(card.repo), usuario.usuarioId, card.repo, card.arquivos);
          if (lista.length) texto += `\n\n${fmt.conflitos(lista)}`;
        }
        return texto;
      }),
  );

  servidor.registerTool(
    'mover_card',
    {
      title: 'Mover card',
      description:
        'Muda o status. impedido_bloqueio exige nota com o motivo. Quem move para em_andamento vira o responsável.',
      inputSchema: {
        id: z.number().int().positive(),
        status: statusSchema,
        nota: z.string().max(2000).optional(),
        pr_url: z.string().max(300).optional(),
      },
    },
    async ({ id, status, nota, pr_url }, extra) =>
      executar(async () => {
        const usuario = usuarioDe(extra.authInfo);
        const card = await repo.mover(id, status, usuario.usuarioId, nota, pr_url);
        return `Card movido.\n${fmt.detalheCard(card)}`;
      }),
  );

  servidor.registerTool(
    'verificar_conflito',
    {
      title: 'Verificar conflito',
      description:
        'Antes de editar: diz se outra pessoa tem card ativo (em andamento ou impedido) nos mesmos arquivos do repo. Também lista seus cards ativos no repo.',
      inputSchema: { repo: z.string().min(1).max(200), arquivos: arquivosSchema.min(1) },
      annotations: { readOnlyHint: true },
    },
    async ({ repo: nomeRepo, arquivos }, extra) =>
      executar(async () => {
        const usuario = usuarioDe(extra.authInfo);
        const ativos = await repo.ativosNoRepo(nomeRepo);
        const meus = ativos.filter((c) => c.responsavel_id === usuario.usuarioId);
        const texto = fmt.conflitos(acharConflitos(ativos, usuario.usuarioId, nomeRepo, arquivos));
        const meusTexto = meus.length
          ? `Seus cards ativos neste repo:\n${meus.map(fmt.linhaCard).join('\n')}`
          : 'Você não tem card ativo neste repo: crie um (criar_card com status em_andamento) antes de editar.';
        return `${texto}\n\n${meusTexto}`;
      }),
  );

  servidor.registerTool(
    'historico',
    {
      title: 'Histórico do card',
      description: 'Lista quem criou, moveu ou atualizou o card, e quando.',
      inputSchema: { id: z.number().int().positive() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => executar(async () => fmt.historico(await repo.historico(id))),
  );

  return servidor;
}
