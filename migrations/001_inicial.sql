-- Usuários que podem entrar pelo login OAuth (criados só pela CLI).
CREATE TABLE usuario (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  nome          TEXT NOT NULL,
  senha_hash    TEXT NOT NULL,
  falhas        INT  NOT NULL DEFAULT 0,
  bloqueado_ate TIMESTAMPTZ,
  ativo         BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE card (
  id             SERIAL PRIMARY KEY,
  projeto        TEXT NOT NULL,
  titulo         TEXT NOT NULL,
  objetivo       TEXT NOT NULL,
  contexto       TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL CHECK (status IN ('backlog','em_andamento','impedido_publicacao','impedido_bloqueio','concluido','cancelado')),
  responsavel_id INT  NOT NULL REFERENCES usuario(id),
  repo           TEXT,
  branch         TEXT,
  pr_url         TEXT,
  arquivos       TEXT[] NOT NULL DEFAULT '{}',
  nota           TEXT,
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX card_projeto_status ON card (projeto, status);
CREATE INDEX card_arquivos ON card USING GIN (arquivos);

-- Histórico: quem fez o quê em cada card.
CREATE TABLE evento (
  id          BIGSERIAL PRIMARY KEY,
  card_id     INT  NOT NULL REFERENCES card(id) ON DELETE CASCADE,
  usuario_id  INT  NOT NULL REFERENCES usuario(id),
  tipo        TEXT NOT NULL,
  de_status   TEXT,
  para_status TEXT,
  nota        TEXT,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX evento_card ON evento (card_id, criado_em);

-- OAuth: clientes registrados dinamicamente (cada instalação do cliente MCP).
CREATE TABLE oauth_cliente (
  client_id TEXT PRIMARY KEY,
  dados     JSONB NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pedido de autorização aberto (tela de login exibida, ainda sem login).
CREATE TABLE oauth_pedido (
  id             TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL REFERENCES oauth_cliente(client_id) ON DELETE CASCADE,
  redirect_uri   TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  state          TEXT,
  scopes         TEXT[] NOT NULL DEFAULT '{}',
  resource       TEXT,
  expira_em      TIMESTAMPTZ NOT NULL
);

-- Código de autorização (uso único, guarda só o hash).
CREATE TABLE oauth_codigo (
  hash           TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL REFERENCES oauth_cliente(client_id) ON DELETE CASCADE,
  usuario_id     INT  NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  redirect_uri   TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scopes         TEXT[] NOT NULL DEFAULT '{}',
  resource       TEXT,
  expira_em      TIMESTAMPTZ NOT NULL
);

-- Tokens de acesso e de renovação (guarda só o hash).
CREATE TABLE oauth_token (
  hash       TEXT PRIMARY KEY,
  tipo       TEXT NOT NULL CHECK (tipo IN ('acesso','renovacao')),
  client_id  TEXT NOT NULL REFERENCES oauth_cliente(client_id) ON DELETE CASCADE,
  usuario_id INT  NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
  scopes     TEXT[] NOT NULL DEFAULT '{}',
  resource   TEXT,
  expira_em  TIMESTAMPTZ NOT NULL,
  revogado   BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX oauth_token_usuario ON oauth_token (usuario_id);
