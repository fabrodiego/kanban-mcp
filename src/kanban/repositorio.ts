import type { Banco } from '../db.js';
import { ErroRegra, FECHADOS, normalizarArquivos, normalizarRepo, validarMovimento, type CardResumo, type Status } from './regras.js';

export interface Card extends CardResumo {
  projeto: string;
  objetivo: string;
  contexto: string;
  branch: string | null;
  pr_url: string | null;
  nota: string | null;
  criado_em: Date;
  atualizado_em: Date;
}

export interface Evento {
  id: number;
  tipo: string;
  de_status: Status | null;
  para_status: Status | null;
  nota: string | null;
  usuario: string;
  criado_em: Date;
}

const SELECT_CARD = `SELECT c.*, u.nome AS responsavel FROM card c JOIN usuario u ON u.id = c.responsavel_id`;

export interface NovoCard {
  projeto: string;
  titulo: string;
  objetivo: string;
  contexto?: string;
  status?: Extract<Status, 'backlog' | 'em_andamento'>;
  repo?: string;
  branch?: string;
  arquivos?: string[];
}

export interface CamposCard {
  titulo?: string;
  objetivo?: string;
  contexto?: string;
  repo?: string;
  branch?: string;
  pr_url?: string;
  arquivos?: string[];
  arquivos_adicionar?: string[];
  /** E-mail de um usuário ativo que passa a ser o responsável. */
  responsavel?: string;
}

export class Repositorio {
  constructor(private readonly banco: Banco) {}

  async buscar(id: number): Promise<Card> {
    const { rows } = await this.banco.query<Card>(`${SELECT_CARD} WHERE c.id = $1`, [id]);
    if (!rows[0]) throw new ErroRegra(`Card #${id} não existe.`);
    return rows[0];
  }

  async criar(dados: NovoCard, usuarioId: number): Promise<Card> {
    const status = dados.status ?? 'backlog';
    const { rows } = await this.banco.query<{ id: number }>(
      `INSERT INTO card (projeto, titulo, objetivo, contexto, status, responsavel_id, repo, branch, arquivos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        dados.projeto.trim().toLowerCase(),
        dados.titulo.trim(),
        dados.objetivo.trim(),
        dados.contexto?.trim() ?? '',
        status,
        usuarioId,
        dados.repo ? normalizarRepo(dados.repo) : null,
        dados.branch?.trim() || null,
        normalizarArquivos(dados.arquivos ?? []),
      ],
    );
    const id = rows[0]!.id;
    await this.registrar(id, usuarioId, 'criado', null, status, null);
    return this.buscar(id);
  }

  async atualizar(id: number, campos: CamposCard, usuarioId: number): Promise<Card> {
    const atual = await this.buscar(id);
    const novo = {
      titulo: campos.titulo?.trim() ?? atual.titulo,
      objetivo: campos.objetivo?.trim() ?? atual.objetivo,
      contexto: campos.contexto?.trim() ?? atual.contexto,
      repo: campos.repo !== undefined ? normalizarRepo(campos.repo) || null : atual.repo,
      branch: campos.branch !== undefined ? campos.branch.trim() || null : atual.branch,
      pr_url: campos.pr_url !== undefined ? campos.pr_url.trim() || null : atual.pr_url,
      arquivos: normalizarArquivos([...(campos.arquivos ?? atual.arquivos), ...(campos.arquivos_adicionar ?? [])]),
    };
    const mudou = (Object.keys(novo) as (keyof typeof novo)[]).filter(
      (k) => JSON.stringify(novo[k]) !== JSON.stringify(atual[k]),
    );
    const novoResp = campos.responsavel !== undefined ? await this.usuarioAtivo(campos.responsavel) : null;
    const trocaResp = novoResp !== null && novoResp.id !== atual.responsavel_id;
    if (mudou.length === 0 && !trocaResp) return atual;
    await this.banco.query(
      `UPDATE card SET titulo = $2, objetivo = $3, contexto = $4, repo = $5, branch = $6, pr_url = $7,
              arquivos = $8, responsavel_id = $9, atualizado_em = now() WHERE id = $1`,
      [
        id, novo.titulo, novo.objetivo, novo.contexto, novo.repo, novo.branch, novo.pr_url, novo.arquivos,
        trocaResp ? novoResp.id : atual.responsavel_id,
      ],
    );
    const nota = [
      mudou.length ? `Campos: ${mudou.join(', ')}` : '',
      trocaResp ? `Responsável: ${atual.responsavel} → ${novoResp.nome}` : '',
    ].filter(Boolean).join('; ');
    await this.registrar(id, usuarioId, 'atualizado', null, null, nota);
    return this.buscar(id);
  }

  /** Usuário ativo pelo e-mail; erro se não existir ou estiver desativado. */
  private async usuarioAtivo(email: string): Promise<{ id: number; nome: string }> {
    const { rows } = await this.banco.query<{ id: number; nome: string }>(
      'SELECT id, nome FROM usuario WHERE lower(email) = $1 AND ativo',
      [email.trim().toLowerCase()],
    );
    if (!rows[0]) throw new ErroRegra(`Não há usuário ativo com o e-mail ${email.trim()}.`);
    return rows[0];
  }

  /** Muda o status. Quem põe o card "Em andamento" vira o responsável. */
  async mover(id: number, para: Status, usuarioId: number, nota?: string, prUrl?: string): Promise<Card> {
    const atual = await this.buscar(id);
    validarMovimento(atual.status, para, nota);
    const responsavel = para === 'em_andamento' ? usuarioId : atual.responsavel_id;
    await this.banco.query(
      `UPDATE card SET status = $2, responsavel_id = $3, nota = $4,
              pr_url = coalesce($5, pr_url), atualizado_em = now() WHERE id = $1`,
      [id, para, responsavel, nota?.trim() || null, prUrl?.trim() || null],
    );
    await this.registrar(id, usuarioId, 'movido', atual.status, para, nota?.trim() || null);
    return this.buscar(id);
  }

  async listar(filtro: { projeto?: string; responsavel?: string; incluirFechados?: boolean }): Promise<Card[]> {
    const condicoes: string[] = [];
    const valores: unknown[] = [];
    if (filtro.projeto) {
      valores.push(filtro.projeto.trim().toLowerCase());
      condicoes.push(`c.projeto = $${valores.length}`);
    }
    if (filtro.responsavel) {
      valores.push(filtro.responsavel.trim().toLowerCase());
      condicoes.push(`(lower(u.nome) = $${valores.length} OR u.email = $${valores.length})`);
    }
    if (!filtro.incluirFechados) {
      // Fechados só aparecem se mudaram nos últimos 7 dias.
      valores.push(FECHADOS);
      condicoes.push(`(c.status <> ALL($${valores.length}) OR c.atualizado_em > now() - interval '7 days')`);
    }
    const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';
    const { rows } = await this.banco.query<Card>(`${SELECT_CARD} ${where} ORDER BY c.atualizado_em DESC LIMIT 300`, valores);
    return rows;
  }

  async ativosNoRepo(repo: string): Promise<Card[]> {
    const { rows } = await this.banco.query<Card>(
      `${SELECT_CARD} WHERE c.repo = $1 AND c.status IN ('em_andamento', 'impedido_publicacao', 'impedido_bloqueio')`,
      [normalizarRepo(repo)],
    );
    return rows;
  }

  async historico(id: number): Promise<Evento[]> {
    await this.buscar(id);
    const { rows } = await this.banco.query<Evento>(
      `SELECT e.id, e.tipo, e.de_status, e.para_status, e.nota, u.nome AS usuario, e.criado_em
         FROM evento e JOIN usuario u ON u.id = e.usuario_id WHERE e.card_id = $1 ORDER BY e.criado_em, e.id`,
      [id],
    );
    return rows;
  }

  private async registrar(
    cardId: number,
    usuarioId: number,
    tipo: string,
    de: Status | null,
    para: Status | null,
    nota: string | null,
  ): Promise<void> {
    await this.banco.query(
      'INSERT INTO evento (card_id, usuario_id, tipo, de_status, para_status, nota) VALUES ($1, $2, $3, $4, $5, $6)',
      [cardId, usuarioId, tipo, de, para, nota],
    );
  }
}
