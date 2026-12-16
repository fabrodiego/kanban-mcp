import express, { type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Banco } from '../db.js';
import { conferirSenha, hashDeMentira } from './senha.js';
import { paginaLogin, paginaMensagem } from './pagina.js';
import type { ProvedorOAuth } from './provider.js';

export const MAX_FALHAS = 5;
export const BLOQUEIO_MIN = 15;
const MENSAGEM_ERRO = `E-mail ou senha inválidos. Depois de ${MAX_FALHAS} erros seguidos, o acesso fica bloqueado por ${BLOQUEIO_MIN} minutos.`;

export type ResultadoLogin = { ok: true; usuarioId: number } | { ok: false };

/** Confere e-mail e senha aplicando o bloqueio por tentativas. */
export async function autenticar(banco: Banco, email: string, senha: string): Promise<ResultadoLogin> {
  const { rows } = await banco.query<{ id: number; senha_hash: string; bloqueado: boolean }>(
    `SELECT id, senha_hash, coalesce(bloqueado_ate > now(), FALSE) AS bloqueado
       FROM usuario WHERE email = lower($1) AND ativo`,
    [email.trim()],
  );
  const usuario = rows[0];
  if (!usuario) {
    await conferirSenha(await hashDeMentira(), senha);
    return { ok: false };
  }
  if (usuario.bloqueado) return { ok: false };
  if (await conferirSenha(usuario.senha_hash, senha)) {
    await banco.query('UPDATE usuario SET falhas = 0, bloqueado_ate = NULL WHERE id = $1', [usuario.id]);
    return { ok: true, usuarioId: usuario.id };
  }
  await banco.query(
    `UPDATE usuario
        SET falhas = CASE WHEN falhas + 1 >= $2 THEN 0 ELSE falhas + 1 END,
            bloqueado_ate = CASE WHEN falhas + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE bloqueado_ate END
      WHERE id = $1`,
    [usuario.id, MAX_FALHAS, BLOQUEIO_MIN],
  );
  return { ok: false };
}

export function rotaLogin(banco: Banco, provedor: ProvedorOAuth): Router {
  const rota = express.Router();
  rota.post(
    '/login',
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }),
    express.urlencoded({ extended: false, limit: '4kb' }),
    async (req, res, next) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const pedido = String(req.body?.pedido ?? '');
        const email = String(req.body?.email ?? '').slice(0, 254);
        const senha = String(req.body?.senha ?? '').slice(0, 256);
        if (!pedido || !(await provedor.pedidoValido(pedido))) {
          res
            .status(400)
            .type('html')
            .send(paginaMensagem('Pedido expirado', 'Volte ao seu agente e peça para conectar de novo.'));
          return;
        }
        const resultado = await autenticar(banco, email, senha);
        if (!resultado.ok) {
          res.status(401).type('html').send(paginaLogin({ pedido, email, erro: MENSAGEM_ERRO }));
          return;
        }
        const destino = await provedor.concluirPedido(pedido, resultado.usuarioId);
        if (!destino) {
          res
            .status(400)
            .type('html')
            .send(paginaMensagem('Pedido expirado', 'Volte ao seu agente e peça para conectar de novo.'));
          return;
        }
        res.redirect(302, destino);
      } catch (erro) {
        next(erro);
      }
    },
  );
  return rota;
}
