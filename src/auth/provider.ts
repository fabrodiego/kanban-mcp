import { createHmac, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { InvalidGrantError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Banco } from '../db.js';
import { paginaLogin } from './pagina.js';

export const VALIDADE_ACESSO_S = 60 * 60; // 1 hora
export const VALIDADE_RENOVACAO_S = 30 * 24 * 60 * 60; // 30 dias
const VALIDADE_PEDIDO_S = 10 * 60;
const VALIDADE_CODIGO_S = 5 * 60;

export interface UsuarioAutenticado {
  usuarioId: number;
  nome: string;
  email: string;
}

function aleatorio(): string {
  return randomBytes(32).toString('base64url');
}

export class ProvedorOAuth implements OAuthServerProvider {
  constructor(
    private readonly banco: Banco,
    private readonly tokenSecret: string,
  ) {}

  /** Só o hash (HMAC) de códigos e tokens vai para o banco. */
  hashToken(valor: string): string {
    return createHmac('sha256', this.tokenSecret).update(valor).digest('hex');
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: async (clientId: string) => {
        const { rows } = await this.banco.query<{ dados: OAuthClientInformationFull }>(
          'SELECT dados FROM oauth_cliente WHERE client_id = $1',
          [clientId],
        );
        return rows[0]?.dados;
      },
      registerClient: async (cliente) => {
        const completo = {
          ...cliente,
          client_id: aleatorio(),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        } as OAuthClientInformationFull;
        await this.banco.query('INSERT INTO oauth_cliente (client_id, dados) VALUES ($1, $2)', [
          completo.client_id,
          completo,
        ]);
        return completo;
      },
    };
  }

  /** Abre o pedido e mostra a tela de login; o POST /login conclui. */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const id = aleatorio();
    await this.banco.query(
      `INSERT INTO oauth_pedido (id, client_id, redirect_uri, code_challenge, state, scopes, resource, expira_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))`,
      [
        id,
        client.client_id,
        params.redirectUri,
        params.codeChallenge,
        params.state ?? null,
        params.scopes ?? [],
        params.resource?.href ?? null,
        VALIDADE_PEDIDO_S,
      ],
    );
    res.status(200).type('html').send(paginaLogin({ pedido: id, cliente: client.client_name }));
  }

  /**
   * Conclui o pedido depois do login: gera o código de uso único e devolve
   * a URL de retorno do cliente. Devolve undefined se o pedido não vale mais.
   */
  async concluirPedido(pedidoId: string, usuarioId: number): Promise<string | undefined> {
    const { rows } = await this.banco.query<{
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      state: string | null;
      scopes: string[];
      resource: string | null;
    }>('DELETE FROM oauth_pedido WHERE id = $1 AND expira_em > now() RETURNING *', [pedidoId]);
    const pedido = rows[0];
    if (!pedido) return undefined;
    const codigo = aleatorio();
    await this.banco.query(
      `INSERT INTO oauth_codigo (hash, client_id, usuario_id, redirect_uri, code_challenge, scopes, resource, expira_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))`,
      [
        this.hashToken(codigo),
        pedido.client_id,
        usuarioId,
        pedido.redirect_uri,
        pedido.code_challenge,
        pedido.scopes,
        pedido.resource,
        VALIDADE_CODIGO_S,
      ],
    );
    const destino = new URL(pedido.redirect_uri);
    destino.searchParams.set('code', codigo);
    if (pedido.state) destino.searchParams.set('state', pedido.state);
    return destino.href;
  }

  async pedidoValido(pedidoId: string): Promise<boolean> {
    const { rowCount } = await this.banco.query('SELECT 1 FROM oauth_pedido WHERE id = $1 AND expira_em > now()', [
      pedidoId,
    ]);
    return (rowCount ?? 0) > 0;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, codigo: string): Promise<string> {
    const { rows } = await this.banco.query<{ code_challenge: string }>(
      'SELECT code_challenge FROM oauth_codigo WHERE hash = $1 AND client_id = $2 AND expira_em > now()',
      [this.hashToken(codigo), client.client_id],
    );
    if (!rows[0]) throw new InvalidGrantError('Código de autorização inválido ou expirado');
    return rows[0].code_challenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    codigo: string,
    _codeVerifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    // DELETE ... RETURNING garante uso único mesmo com duas chamadas ao mesmo tempo.
    const { rows } = await this.banco.query<{
      usuario_id: number;
      redirect_uri: string;
      scopes: string[];
      resource: string | null;
    }>(
      'DELETE FROM oauth_codigo WHERE hash = $1 AND client_id = $2 AND expira_em > now() RETURNING *',
      [this.hashToken(codigo), client.client_id],
    );
    const dados = rows[0];
    if (!dados) throw new InvalidGrantError('Código de autorização inválido ou expirado');
    if (redirectUri !== undefined && redirectUri !== dados.redirect_uri) {
      throw new InvalidGrantError('redirect_uri diferente do usado na autorização');
    }
    return this.emitirTokens(client.client_id, dados.usuario_id, dados.scopes, dados.resource);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string): Promise<OAuthTokens> {
    // Rotação: o token de renovação usado é revogado e um novo par é emitido.
    const { rows } = await this.banco.query<{ usuario_id: number; scopes: string[]; resource: string | null }>(
      `UPDATE oauth_token t SET revogado = TRUE
        FROM usuario u
       WHERE t.hash = $1 AND t.tipo = 'renovacao' AND t.client_id = $2
         AND NOT t.revogado AND t.expira_em > now()
         AND u.id = t.usuario_id AND u.ativo
       RETURNING t.usuario_id, t.scopes, t.resource`,
      [this.hashToken(refreshToken), client.client_id],
    );
    const dados = rows[0];
    if (!dados) throw new InvalidGrantError('Token de renovação inválido ou expirado');
    return this.emitirTokens(client.client_id, dados.usuario_id, dados.scopes, dados.resource);
  }

  private async emitirTokens(
    clientId: string,
    usuarioId: number,
    scopes: string[],
    resource: string | null,
  ): Promise<OAuthTokens> {
    const acesso = aleatorio();
    const renovacao = aleatorio();
    await this.banco.query(
      `INSERT INTO oauth_token (hash, tipo, client_id, usuario_id, scopes, resource, expira_em) VALUES
         ($1, 'acesso',    $3, $4, $5, $6, now() + make_interval(secs => $7)),
         ($2, 'renovacao', $3, $4, $5, $6, now() + make_interval(secs => $8))`,
      [
        this.hashToken(acesso),
        this.hashToken(renovacao),
        clientId,
        usuarioId,
        scopes,
        resource,
        VALIDADE_ACESSO_S,
        VALIDADE_RENOVACAO_S,
      ],
    );
    return {
      access_token: acesso,
      token_type: 'bearer',
      expires_in: VALIDADE_ACESSO_S,
      refresh_token: renovacao,
      scope: scopes.join(' ') || undefined,
    };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const { rows } = await this.banco.query<{
      client_id: string;
      scopes: string[];
      resource: string | null;
      expira: string;
      usuario_id: number;
      nome: string;
      email: string;
    }>(
      `SELECT t.client_id, t.scopes, t.resource, extract(epoch FROM t.expira_em)::bigint AS expira,
              u.id AS usuario_id, u.nome, u.email
         FROM oauth_token t JOIN usuario u ON u.id = t.usuario_id
        WHERE t.hash = $1 AND t.tipo = 'acesso' AND NOT t.revogado AND t.expira_em > now() AND u.ativo`,
      [this.hashToken(token)],
    );
    const dados = rows[0];
    if (!dados) throw new InvalidTokenError('Token inválido ou expirado');
    const usuario: UsuarioAutenticado = { usuarioId: dados.usuario_id, nome: dados.nome, email: dados.email };
    return {
      token,
      clientId: dados.client_id,
      scopes: dados.scopes,
      expiresAt: Number(dados.expira),
      resource: dados.resource ? new URL(dados.resource) : undefined,
      extra: { ...usuario },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, pedido: OAuthTokenRevocationRequest): Promise<void> {
    await this.banco.query('UPDATE oauth_token SET revogado = TRUE WHERE hash = $1 AND client_id = $2', [
      this.hashToken(pedido.token),
      client.client_id,
    ]);
  }

  /** Apaga pedidos, códigos e tokens vencidos. */
  async limparVencidos(): Promise<void> {
    await this.banco.query('DELETE FROM oauth_pedido WHERE expira_em < now()');
    await this.banco.query('DELETE FROM oauth_codigo WHERE expira_em < now()');
    await this.banco.query("DELETE FROM oauth_token WHERE expira_em < now() - interval '1 day'");
  }
}
