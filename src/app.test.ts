// Teste de ponta a ponta: OAuth completo + ferramentas MCP contra um Postgres real.
// Roda só se TEST_DB_HOST estiver definido (ex.: um Postgres local descartável).
import { createHash, randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { criarBanco, migrar, type Banco } from './db.js';
import { ProvedorOAuth } from './auth/provider.js';
import { gerarHash } from './auth/senha.js';
import { criarApp } from './app.js';

const ATIVO = Boolean(process.env.TEST_DB_HOST);
const SENHA_A = 'Senha-Muito-Forte-123';
const SENHA_B = 'Outra#Senha-Bem-Longa';
const RETORNO = 'http://localhost:9999/callback';

describe.skipIf(!ATIVO)('kanban-mcp de ponta a ponta', () => {
  let banco: Banco;
  let servidor: Server;
  let base: string;
  let clientId: string;

  beforeAll(async () => {
    banco = criarBanco({
      host: process.env.TEST_DB_HOST!,
      port: Number(process.env.TEST_DB_PORT ?? 5432),
      database: process.env.TEST_DB_NAME ?? 'kanban_mcp_teste',
      user: process.env.TEST_DB_USER ?? 'postgres',
      password: process.env.TEST_DB_PASSWORD ?? '',
      schema: 'kanban_mcp',
    });
    await banco.query('DROP SCHEMA IF EXISTS kanban_mcp CASCADE; CREATE SCHEMA kanban_mcp');
    await migrar(banco);
    await banco.query('INSERT INTO usuario (email, nome, senha_hash) VALUES ($1, $2, $3), ($4, $5, $6)', [
      'ana@exemplo.com', 'Ana', await gerarHash(SENHA_A),
      'beto@exemplo.com', 'Beto', await gerarHash(SENHA_B),
    ]);
    servidor = await new Promise<Server>((ok) => {
      const s = criarApp(banco, new URL('http://localhost'), new ProvedorOAuth(banco, 'x'.repeat(40))).listen(0, () => ok(s));
    });
    base = `http://localhost:${(servidor.address() as AddressInfo).port}`;
    // A URL pública não importa para o fluxo; o app só usa para os metadados.
    const reg = await fetch(`${base}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Cliente de teste',
        redirect_uris: [RETORNO],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    expect(reg.status).toBe(201);
    clientId = (await reg.json()).client_id;
  });

  afterAll(async () => {
    await new Promise((ok) => servidor?.close(ok));
    await banco?.end();
  });

  async function abrirPedido(verificador: string): Promise<string> {
    const desafio = createHash('sha256').update(verificador).digest('base64url');
    const url = new URL(`${base}/authorize`);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: RETORNO,
      response_type: 'code',
      code_challenge: desafio,
      code_challenge_method: 'S256',
      state: 'estado-123',
    }).toString();
    const res = await fetch(url, { redirect: 'manual' });
    expect(res.status).toBe(200);
    const html = await res.text();
    return /name="pedido" value="([^"]+)"/.exec(html)![1]!;
  }

  function logar(pedido: string, email: string, senha: string) {
    return fetch(`${base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ pedido, email, senha }),
    });
  }

  async function token(params: Record<string, string>) {
    return fetch(`${base}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, ...params }),
    });
  }

  async function entrar(email: string, senha: string) {
    const verificador = randomBytes(32).toString('base64url');
    const pedido = await abrirPedido(verificador);
    const res = await logar(pedido, email, senha);
    expect(res.status).toBe(302);
    const destino = new URL(res.headers.get('location')!);
    expect(destino.searchParams.get('state')).toBe('estado-123');
    const r = await token({
      grant_type: 'authorization_code',
      code: destino.searchParams.get('code')!,
      code_verifier: verificador,
      redirect_uri: RETORNO,
    });
    expect(r.status).toBe(200);
    return (await r.json()) as { access_token: string; refresh_token: string; expires_in: number };
  }

  async function clienteMcp(acesso: string) {
    const cliente = new Client({ name: 'teste', version: '1.0.0' });
    await cliente.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${acesso}` } },
      }),
    );
    return {
      chamar: async (name: string, args: Record<string, unknown>) => {
        const r = (await cliente.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
        return { texto: r.content.map((c) => c.text).join('\n'), erro: Boolean(r.isError) };
      },
      fechar: () => cliente.close(),
    };
  }

  it('recusa /mcp sem token e aponta os metadados do OAuth', async () => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata=');
    const meta = await fetch(`${base}/.well-known/oauth-authorization-server`);
    expect(meta.status).toBe(200);
  });

  it('senha errada não passa e mensagem não revela se o e-mail existe', async () => {
    const pedido = await abrirPedido(randomBytes(32).toString('base64url'));
    const r1 = await logar(pedido, 'ana@exemplo.com', 'Senha-Errada-1234567');
    const r2 = await logar(pedido, 'ninguem@exemplo.com', 'Senha-Errada-1234567');
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    const msg = (t: string) => /class="erro"[^>]*>([^<]+)/.exec(t)![1];
    expect(msg(await r1.text())).toBe(msg(await r2.text()));
  });

  it('código de autorização é de uso único', async () => {
    const verificador = randomBytes(32).toString('base64url');
    const pedido = await abrirPedido(verificador);
    const res = await logar(pedido, 'ana@exemplo.com', SENHA_A);
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    const params = { grant_type: 'authorization_code', code, code_verifier: verificador, redirect_uri: RETORNO };
    expect((await token(params)).status).toBe(200);
    expect((await token(params)).status).toBe(400);
  });

  it('renovação gira o token: o antigo para de valer', async () => {
    const t = await entrar('ana@exemplo.com', SENHA_A);
    expect(t.expires_in).toBe(3600);
    const r1 = await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    expect(r1.status).toBe(200);
    const r2 = await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    expect(r2.status).toBe(400);
  });

  it('fluxo do quadro: criar, conflito entre pessoas, mover e histórico', async () => {
    const ana = await clienteMcp((await entrar('ana@exemplo.com', SENHA_A)).access_token);
    const beto = await clienteMcp((await entrar('beto@exemplo.com', SENHA_B)).access_token);

    const criado = await ana.chamar('criar_card', {
      projeto: 'Demo',
      titulo: 'Documentar a API no Swagger',
      objetivo: 'Expor a documentação em /docs',
      status: 'em_andamento',
      repo: 'https://github.com/fulano/demo-api.git',
      branch: 'feat/swagger',
      arquivos: ['src/main/java/demo/config', './pom.xml'],
    });
    expect(criado.erro).toBe(false);
    expect(criado.texto).toContain('Responsável: Ana');
    const id = Number(/#(\d+)/.exec(criado.texto)![1]);

    const conflito = await beto.chamar('verificar_conflito', {
      repo: 'fulano/demo-api',
      arquivos: ['src/main/java/demo/config/SwaggerConfig.java'],
    });
    expect(conflito.texto).toContain('CONFLITO');
    expect(conflito.texto).toContain(`#${id}`);
    expect(conflito.texto).toContain('Você não tem card ativo');

    const semConflito = await ana.chamar('verificar_conflito', { repo: 'fulano/demo-api', arquivos: ['pom.xml'] });
    expect(semConflito.texto).toContain('Sem conflito');
    expect(semConflito.texto).toContain('Seus cards ativos');

    const semNota = await ana.chamar('mover_card', { id, status: 'impedido_bloqueio' });
    expect(semNota.erro).toBe(true);

    const pr = await ana.chamar('mover_card', {
      id,
      status: 'impedido_publicacao',
      pr_url: 'https://github.com/fulano/demo-api/pull/1',
    });
    expect(pr.texto).toContain('Impedido (falta publicação)');

    const quadro = await beto.chamar('quadro', { projeto: 'demo' });
    expect(quadro.texto).toContain('## Impedido (falta publicação) (1)');
    expect(quadro.texto).toContain('pull/1');

    // Beto assume o card: vira o responsável.
    const assumido = await beto.chamar('mover_card', { id, status: 'em_andamento' });
    expect(assumido.texto).toContain('Responsável: Beto');

    // Beto passa o card de volta para a Ana sem mudar o status.
    const semUsuario = await beto.chamar('atualizar_card', { id, responsavel: 'ninguem@exemplo.com' });
    expect(semUsuario.erro).toBe(true);
    expect(semUsuario.texto).toContain('Não há usuário ativo');
    const passado = await beto.chamar('atualizar_card', { id, responsavel: 'ANA@exemplo.com' });
    expect(passado.erro).toBe(false);
    expect(passado.texto).toContain('Responsável: Ana');
    expect(passado.texto).toContain('Em andamento');
    // Agora o card é da Ana: para o Beto, os arquivos dele voltam a dar conflito.
    const deNovo = await beto.chamar('verificar_conflito', { repo: 'fulano/demo-api', arquivos: ['pom.xml'] });
    expect(deNovo.texto).toContain('CONFLITO');

    const hist = await ana.chamar('historico', { id });
    expect(hist.texto).toMatch(/Ana: criou em Em andamento[\s\S]*Ana: Em andamento → Impedido \(falta publicação\)[\s\S]*Beto:/);
    expect(hist.texto).toContain('Beto: atualizou (Responsável: Beto → Ana)');

    await ana.fechar();
    await beto.fechar();
  });

  it('5 erros seguidos bloqueiam o login, mesmo com a senha certa depois', async () => {
    for (let i = 0; i < 5; i++) {
      const pedido = await abrirPedido(randomBytes(32).toString('base64url'));
      expect((await logar(pedido, 'beto@exemplo.com', 'Senha-Errada-1234567')).status).toBe(401);
    }
    const pedido = await abrirPedido(randomBytes(32).toString('base64url'));
    expect((await logar(pedido, 'beto@exemplo.com', SENHA_B)).status).toBe(401);
    await banco.query("UPDATE usuario SET bloqueado_ate = NULL WHERE email = 'beto@exemplo.com'");
    const pedido2 = await abrirPedido(randomBytes(32).toString('base64url'));
    expect((await logar(pedido2, 'beto@exemplo.com', SENHA_B)).status).toBe(302);
  });
});
