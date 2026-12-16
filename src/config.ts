function obrigatoria(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Variável de ambiente ${nome} não definida`);
  return valor;
}

export interface Config {
  porta: number;
  publicUrl: URL;
  tokenSecret: string;
  db: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    schema: string;
  };
}

export function lerConfig(): Config {
  const tokenSecret = obrigatoria('TOKEN_SECRET');
  if (tokenSecret.length < 32) throw new Error('TOKEN_SECRET precisa de pelo menos 32 caracteres');
  return {
    porta: Number(process.env.PORT ?? 8080),
    publicUrl: new URL(obrigatoria('PUBLIC_URL')),
    tokenSecret,
    db: lerConfigBanco(),
  };
}

export function lerConfigBanco(): Config['db'] {
  return {
    host: obrigatoria('DB_HOST'),
    port: Number(process.env.DB_PORT ?? 5432),
    database: obrigatoria('DB_NAME'),
    user: obrigatoria('DB_USER'),
    password: obrigatoria('DB_PASSWORD'),
    schema: process.env.DB_SCHEMA ?? 'kanban_mcp',
  };
}
