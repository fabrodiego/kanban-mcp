import { describe, expect, it } from 'vitest';
import { conferirSenha, gerarHash, problemasDaSenha } from './senha.js';

describe('regra da senha', () => {
  it('aceita 16+ com maiúscula, minúscula e especial', () => {
    expect(problemasDaSenha('Abcdefghijklmn!o')).toEqual([]);
  });

  it('aponta cada regra que falta', () => {
    expect(problemasDaSenha('Abc!')).toEqual(['ter pelo menos 16 caracteres']);
    expect(problemasDaSenha('abcdefghijklmnop!')).toEqual(['ter uma letra maiúscula']);
    expect(problemasDaSenha('ABCDEFGHIJKLMNOP!')).toEqual(['ter uma letra minúscula']);
    expect(problemasDaSenha('Abcdefghijklmnop1')).toEqual(['ter um caractere especial']);
  });

  it('hash argon2id confere só a senha certa', async () => {
    const hash = await gerarHash('Abcdefghijklmn!o');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await conferirSenha(hash, 'Abcdefghijklmn!o')).toBe(true);
    expect(await conferirSenha(hash, 'Abcdefghijklmn!x')).toBe(false);
    expect(await conferirSenha('lixo', 'qualquer')).toBe(false);
  });
});
