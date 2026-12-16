import express, { type Express } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import type { Banco } from './db.js';
import { ProvedorOAuth } from './auth/provider.js';
import { rotaLogin } from './auth/login.js';
import { Repositorio } from './kanban/repositorio.js';
import { criarServidorMcp } from './mcp.js';

export function criarApp(banco: Banco, publicUrl: URL, provedor: ProvedorOAuth): Express {
  const app = express();
  // Atrás do túnel e do Ingress: confia só nos proxies da rede interna.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.disable('x-powered-by');

  const urlMcp = new URL('/mcp', publicUrl);
  const repo = new Repositorio(banco);

  app.get('/healthz', async (_req, res) => {
    try {
      await banco.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'sem banco' });
    }
  });

  app.use(
    mcpAuthRouter({
      provider: provedor,
      issuerUrl: publicUrl,
      resourceServerUrl: urlMcp,
      resourceName: 'Kanban MCP',
      scopesSupported: ['kanban-mcp'],
    }),
  );
  app.use(rotaLogin(banco, provedor));

  const autenticado = requireBearerAuth({
    verifier: provedor,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(urlMcp),
  });

  // Modo sem sessão: cada requisição cria servidor e transporte novos (o estado fica no banco).
  app.post('/mcp', autenticado, express.json({ limit: '1mb' }), async (req, res, next) => {
    try {
      const servidor = criarServidorMcp(repo);
      const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transporte.close();
        void servidor.close();
      });
      await servidor.connect(transporte);
      await transporte.handleRequest(req, res, req.body);
    } catch (erro) {
      next(erro);
    }
  });
  const naoPermitido: express.RequestHandler = (_req, res) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST' }, id: null });
  };
  app.get('/mcp', autenticado, naoPermitido);
  app.delete('/mcp', autenticado, naoPermitido);

  app.use((erro: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(erro);
    if (!res.headersSent) res.status(500).json({ erro: 'erro interno' });
  });
  return app;
}
