# kanban-mcp

Quadro de tarefas sem interface visual, feito para ser lido e atualizado por clientes [MCP](https://modelcontextprotocol.io).
Cada card diz **quem** está mexendo, em **qual repositório e arquivos**, com qual **objetivo e contexto**.
Assim, duas pessoas trabalhando nos mesmos repositórios não pisam no trabalho uma da outra.

## Colunas

| Status | Quando usar |
|---|---|
| `backlog` | Tarefa registrada, ainda não começou |
| `em_andamento` | Alguém está editando. Quem move para cá vira o responsável |
| `impedido_publicacao` | Trabalho pronto, mas falta publicar (PR aberto ou deploy pendente) |
| `impedido_bloqueio` | Travado por um problema. **Exige nota com o motivo** |
| `concluido` | Publicado em produção |
| `cancelado` | Desistência registrada |

Cards em andamento ou impedidos "seguram" seus arquivos: `verificar_conflito` avisa quando outra pessoa tem card ativo
no mesmo arquivo (ou numa pasta que o contém).

## Ferramentas MCP

| Ferramenta | O que faz |
|---|---|
| `quadro` | Cards agrupados por status (filtros: projeto, responsável) |
| `ver_card` | Todos os dados de um card |
| `criar_card` | Cria um card (responsável = quem está conectado) |
| `atualizar_card` | Muda dados do card (título, objetivo, contexto, repo, branch, PR, arquivos) ou passa para outro responsável pelo e-mail, sem mudar o status |
| `mover_card` | Muda o status |
| `verificar_conflito` | Antes de editar: há outra pessoa nesses arquivos? |
| `historico` | Quem criou, moveu ou atualizou o card, e quando |

## Login

OAuth 2.1 com registro dinâmico de cliente e PKCE, como pede a especificação do MCP.
O cliente abre o navegador numa tela de e-mail e senha; depois disso renova o acesso sozinho.

- Senha com no mínimo 16 caracteres, maiúscula, minúscula e caractere especial, guardada com argon2id.
- 5 erros seguidos bloqueiam o login por 15 minutos. A mensagem de erro não revela se o e-mail existe.
- Token de acesso vale 1 hora; o de renovação, 30 dias, e é trocado a cada uso.
- Códigos e tokens são guardados só como HMAC-SHA256; dá para revogar.
- Não há cadastro aberto: usuários são criados pela linha de comando.

## Configuração

| Variável | Descrição |
|---|---|
| `PUBLIC_URL` | URL pública do servidor (ex.: `https://kanban.example.com`) |
| `TOKEN_SECRET` | Segredo para o HMAC dos tokens (mín. 32 caracteres) |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Conexão com o PostgreSQL |
| `DB_SCHEMA` | Schema das tabelas (padrão `kanban_mcp`). Precisa existir e ser do usuário do banco |
| `PORT` | Porta HTTP (padrão 8080) |

As migrações (`migrations/*.sql`) rodam sozinhas quando o servidor sobe.

## Usuários

```bash
node dist/cli/usuario.js criar pessoa@example.com "Nome"   # pede a senha sem mostrar
node dist/cli/usuario.js senha pessoa@example.com          # troca a senha e desconecta
node dist/cli/usuario.js desbloquear pessoa@example.com
node dist/cli/usuario.js desativar pessoa@example.com      # bloqueia e revoga os tokens
node dist/cli/usuario.js listar
```

## Conectar um cliente

Adicione um servidor MCP do tipo HTTP apontando para `https://<seu-host>/mcp`.
Na primeira chamada o cliente recebe `401`, descobre o OAuth pelos metadados e abre a tela de login.

## Desenvolvimento

```bash
npm ci
npm run build
npm test   # testes de unidade
```

O teste de ponta a ponta (`src/app.test.ts`) roda o fluxo OAuth completo e as ferramentas contra um PostgreSQL real.
Ele só roda com `TEST_DB_HOST` definido (e opcionalmente `TEST_DB_PORT`, `TEST_DB_USER`, `TEST_DB_PASSWORD`,
`TEST_DB_NAME`, padrão `kanban_mcp_teste`). O teste **apaga e recria** o schema `kanban_mcp` desse banco.
