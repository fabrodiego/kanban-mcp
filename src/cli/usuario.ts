// Gestão de usuários (não há cadastro aberto). Uso:
//   node dist/cli/usuario.js criar <email> <nome>
//   node dist/cli/usuario.js senha <email>
//   node dist/cli/usuario.js desbloquear <email>
//   node dist/cli/usuario.js desativar <email>    (também revoga os tokens)
//   node dist/cli/usuario.js listar
import { createInterface } from 'node:readline';
import { lerConfigBanco } from '../config.js';
import { criarBanco, migrar, type Banco } from '../db.js';
import { gerarHash, problemasDaSenha } from '../auth/senha.js';

/** Lê a senha sem mostrar no terminal. */
function perguntarSenha(texto: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const saida = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let mostrando = true;
    saida._writeToOutput = (s: string) => {
      if (mostrando) saida.output.write(s);
    };
    rl.question(texto, (resposta) => {
      rl.close();
      process.stdout.write('\n');
      resolve(resposta);
    });
    mostrando = false;
  });
}

async function lerNovaSenha(): Promise<string> {
  const senha = await perguntarSenha('Senha: ');
  const problemas = problemasDaSenha(senha);
  if (problemas.length) throw new Error(`A senha precisa ${problemas.join(', ')}.`);
  if ((await perguntarSenha('Repita a senha: ')) !== senha) throw new Error('As senhas não conferem.');
  return senha;
}

function emailValido(email: string): string {
  const limpo = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpo)) throw new Error(`E-mail inválido: ${email}`);
  return limpo;
}

async function exigirAlterado(banco: Banco, sql: string, valores: unknown[], email: string) {
  const { rowCount } = await banco.query(sql, valores);
  if (!rowCount) throw new Error(`Usuário ${email} não encontrado.`);
}

async function main() {
  const [comando, arg1, ...resto] = process.argv.slice(2);
  const banco = criarBanco(lerConfigBanco());
  try {
    await migrar(banco);
    switch (comando) {
      case 'criar': {
        const email = emailValido(arg1 ?? '');
        const nome = resto.join(' ').trim();
        if (!nome) throw new Error('Informe o nome: criar <email> <nome>');
        const hash = await gerarHash(await lerNovaSenha());
        await banco.query('INSERT INTO usuario (email, nome, senha_hash) VALUES ($1, $2, $3)', [email, nome, hash]);
        console.log(`Usuário ${email} criado.`);
        break;
      }
      case 'senha': {
        const email = emailValido(arg1 ?? '');
        const hash = await gerarHash(await lerNovaSenha());
        await exigirAlterado(
          banco,
          'UPDATE usuario SET senha_hash = $2, falhas = 0, bloqueado_ate = NULL WHERE email = $1',
          [email, hash],
          email,
        );
        await banco.query(
          'UPDATE oauth_token SET revogado = TRUE WHERE usuario_id = (SELECT id FROM usuario WHERE email = $1)',
          [email],
        );
        console.log(`Senha de ${email} trocada. As conexões antigas foram desfeitas.`);
        break;
      }
      case 'desbloquear': {
        const email = emailValido(arg1 ?? '');
        await exigirAlterado(banco, 'UPDATE usuario SET falhas = 0, bloqueado_ate = NULL WHERE email = $1', [email], email);
        console.log(`${email} desbloqueado.`);
        break;
      }
      case 'desativar': {
        const email = emailValido(arg1 ?? '');
        await exigirAlterado(banco, 'UPDATE usuario SET ativo = FALSE WHERE email = $1', [email], email);
        await banco.query(
          'UPDATE oauth_token SET revogado = TRUE WHERE usuario_id = (SELECT id FROM usuario WHERE email = $1)',
          [email],
        );
        console.log(`${email} desativado e desconectado.`);
        break;
      }
      case 'listar': {
        const { rows } = await banco.query(
          `SELECT id, email, nome, ativo, coalesce(bloqueado_ate > now(), FALSE) AS bloqueado, criado_em::date AS criado
             FROM usuario ORDER BY id`,
        );
        console.table(rows);
        break;
      }
      default:
        console.log('Comandos: criar <email> <nome> | senha <email> | desbloquear <email> | desativar <email> | listar');
        process.exitCode = 1;
    }
  } finally {
    await banco.end();
  }
}

main().catch((erro: Error) => {
  console.error(`Erro: ${erro.message}`);
  process.exit(1);
});
