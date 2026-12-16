import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { Config } from './config.js';

export type Banco = pg.Pool;

const SCHEMA_VALIDO = /^[a-z_][a-z0-9_]*$/;

export function criarBanco(cfg: Config['db']): Banco {
  if (!SCHEMA_VALIDO.test(cfg.schema)) throw new Error(`Schema inválido: ${cfg.schema}`);
  return new pg.Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    max: 5,
    // Todas as conexões trabalham dentro do schema do app.
    options: `-c search_path=${cfg.schema}`,
  });
}

const PASTA_MIGRACOES = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Aplica, em ordem, os arquivos .sql de migrations/ que ainda não rodaram. */
export async function migrar(banco: Banco, pasta = PASTA_MIGRACOES): Promise<string[]> {
  const cliente = await banco.connect();
  try {
    // Trava para duas réplicas não migrarem ao mesmo tempo.
    await cliente.query('SELECT pg_advisory_lock(7171)');
    await cliente.query(`CREATE TABLE IF NOT EXISTS migracao (
      nome TEXT PRIMARY KEY, aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const { rows } = await cliente.query<{ nome: string }>('SELECT nome FROM migracao');
    const feitas = new Set(rows.map((r) => r.nome));
    const arquivos = (await readdir(pasta)).filter((a) => a.endsWith('.sql')).sort();
    const aplicadas: string[] = [];
    for (const arquivo of arquivos) {
      if (feitas.has(arquivo)) continue;
      const sql = await readFile(join(pasta, arquivo), 'utf8');
      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query('INSERT INTO migracao (nome) VALUES ($1)', [arquivo]);
        await cliente.query('COMMIT');
        aplicadas.push(arquivo);
      } catch (erro) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falha na migração ${arquivo}: ${(erro as Error).message}`);
      }
    }
    return aplicadas;
  } finally {
    await cliente.query('SELECT pg_advisory_unlock(7171)').catch(() => undefined);
    cliente.release();
  }
}
