import { hash, verify } from '@node-rs/argon2';

export const SENHA_MIN = 16;
const SENHA_MAX = 128;

/** Devolve a lista de regras que a senha não cumpre (vazia = senha aceita). */
export function problemasDaSenha(senha: string): string[] {
  const problemas: string[] = [];
  if (senha.length < SENHA_MIN) problemas.push(`ter pelo menos ${SENHA_MIN} caracteres`);
  if (senha.length > SENHA_MAX) problemas.push(`ter no máximo ${SENHA_MAX} caracteres`);
  if (!/[a-z]/.test(senha)) problemas.push('ter uma letra minúscula');
  if (!/[A-Z]/.test(senha)) problemas.push('ter uma letra maiúscula');
  if (!/[^A-Za-z0-9]/.test(senha)) problemas.push('ter um caractere especial');
  return problemas;
}

// argon2id com os parâmetros recomendados pela OWASP (19 MiB, 2 iterações).
const OPCOES = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export function gerarHash(senha: string): Promise<string> {
  return hash(senha, OPCOES);
}

export async function conferirSenha(hashGuardado: string, senha: string): Promise<boolean> {
  try {
    return await verify(hashGuardado, senha);
  } catch {
    return false;
  }
}

// Hash de uma senha qualquer, usado quando o e-mail não existe:
// assim a resposta leva o mesmo tempo e não revela quais e-mails estão cadastrados.
let hashFalso: Promise<string> | undefined;
export function hashDeMentira(): Promise<string> {
  hashFalso ??= gerarHash('senha-que-nao-existe-Aa1!');
  return hashFalso;
}
