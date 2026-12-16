import { lerConfig } from './config.js';
import { criarBanco, migrar } from './db.js';
import { ProvedorOAuth } from './auth/provider.js';
import { criarApp } from './app.js';

const cfg = lerConfig();
const banco = criarBanco(cfg.db);
const aplicadas = await migrar(banco);
if (aplicadas.length) console.log(`Migrações aplicadas: ${aplicadas.join(', ')}`);

const provedor = new ProvedorOAuth(banco, cfg.tokenSecret);
const app = criarApp(banco, cfg.publicUrl, provedor);

const limpeza = setInterval(() => {
  provedor.limparVencidos().catch((erro) => console.error('Falha na limpeza:', erro));
}, 60 * 60 * 1000);

const servidor = app.listen(cfg.porta, () => console.log(`kanban-mcp ouvindo na porta ${cfg.porta}`));

function encerrar() {
  clearInterval(limpeza);
  servidor.close(() => void banco.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);
