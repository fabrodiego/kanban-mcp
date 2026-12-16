import { describe, expect, it } from 'vitest';
import { acharConflitos, caminhosColidem, normalizarArquivos, normalizarRepo, validarMovimento, type CardResumo } from './regras.js';

describe('normalização', () => {
  it('repo vira owner/nome em minúsculas', () => {
    expect(normalizarRepo('https://github.com/Fulano/Projeto-X.git')).toBe('fulano/projeto-x');
    expect(normalizarRepo('git@github.com:fulano/projeto-x.git')).toBe('fulano/projeto-x');
    expect(normalizarRepo(' Fulano/Projeto-X/ ')).toBe('fulano/projeto-x');
  });

  it('arquivos sem ./, com / e sem repetição', () => {
    expect(normalizarArquivos(['./src/a.ts', 'src\\b.ts', 'src/a.ts', 'docs/', ' '])).toEqual(['docs', 'src/a.ts', 'src/b.ts']);
  });

  it('pasta colide com arquivo dentro dela, mas não com prefixo parecido', () => {
    expect(caminhosColidem('src/api', 'src/api/x.ts')).toBe(true);
    expect(caminhosColidem('src/api/x.ts', 'src/api/x.ts')).toBe(true);
    expect(caminhosColidem('src/api', 'src/api-v2/x.ts')).toBe(false);
  });
});

describe('validarMovimento', () => {
  it('bloqueio exige nota', () => {
    expect(() => validarMovimento('em_andamento', 'impedido_bloqueio')).toThrow(/motivo/);
    expect(() => validarMovimento('em_andamento', 'impedido_bloqueio', '  ')).toThrow(/motivo/);
    expect(() => validarMovimento('em_andamento', 'impedido_bloqueio', 'API fora do ar')).not.toThrow();
  });

  it('não move para o mesmo status', () => {
    expect(() => validarMovimento('backlog', 'backlog')).toThrow(/já está/);
  });
});

describe('acharConflitos', () => {
  const card = (parcial: Partial<CardResumo>): CardResumo => ({
    id: 1,
    titulo: 'Swagger',
    status: 'em_andamento',
    repo: 'fulano/api',
    arquivos: ['src/docs'],
    responsavel_id: 2,
    responsavel: 'Beltrano',
    ...parcial,
  });

  it('acha card ativo de outra pessoa no mesmo arquivo', () => {
    const r = acharConflitos([card({})], 1, 'Fulano/API', ['./src/docs/Config.java', 'README.md']);
    expect(r).toHaveLength(1);
    expect(r[0]!.arquivos).toEqual(['src/docs/Config.java']);
  });

  it('ignora o próprio card, outro repo, card fechado e backlog', () => {
    const cards = [
      card({ responsavel_id: 1 }),
      card({ repo: 'fulano/front' }),
      card({ status: 'concluido' }),
      card({ status: 'backlog' }),
    ];
    expect(acharConflitos(cards, 1, 'fulano/api', ['src/docs/x.ts'])).toEqual([]);
  });

  it('impedido também segura o arquivo', () => {
    expect(acharConflitos([card({ status: 'impedido_publicacao' })], 1, 'fulano/api', ['src/docs'])).toHaveLength(1);
  });
});
