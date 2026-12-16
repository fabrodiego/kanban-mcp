function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function paginaLogin(opcoes: { pedido: string; cliente?: string; erro?: string; email?: string }): string {
  const erro = opcoes.erro ? `<p class="erro" role="alert">${escapar(opcoes.erro)}</p>` : '';
  const cliente = opcoes.cliente ? `<p class="sub">Acesso pedido por <strong>${escapar(opcoes.cliente)}</strong></p>` : '';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Entrar · Kanban MCP</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px;
         background: #07090d; color: #e8f1f5; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: 100%; max-width: 380px; background: #0e141b; border: 1px solid #1c2733; border-radius: 12px; padding: 28px; }
  h1 { margin: 0 0 4px; font-size: 1.35rem; }
  h1 span { color: #22d3ee; }
  .sub { margin: 0 0 20px; color: #8aa0ae; font-size: .9rem; }
  label { display: block; margin: 14px 0 6px; font-size: .9rem; color: #b8c7d0; }
  input { width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid #243240; background: #07090d; color: #e8f1f5; font-size: 1rem; }
  input:focus { outline: none; border-color: #22d3ee; box-shadow: 0 0 0 3px rgba(34, 211, 238, .2); }
  button { width: 100%; margin-top: 22px; padding: 11px; border: 0; border-radius: 8px; background: #06b6d4; color: #041016;
           font-weight: 600; font-size: 1rem; cursor: pointer; box-shadow: 0 0 18px rgba(34, 211, 238, .25); }
  button:hover { background: #22d3ee; }
  .erro { margin: 0 0 8px; padding: 10px 12px; border-radius: 8px; background: rgba(248, 113, 113, .1); color: #f87171; font-size: .9rem; }
</style>
</head>
<body>
<main>
  <h1>Kanban <span>MCP</span></h1>
  <p class="sub">Entre para liberar o acesso do seu agente ao quadro.</p>
  ${cliente}
  ${erro}
  <form method="post" action="/login" autocomplete="on">
    <input type="hidden" name="pedido" value="${escapar(opcoes.pedido)}">
    <label for="email">E-mail</label>
    <input id="email" name="email" type="email" required autocomplete="username" value="${escapar(opcoes.email ?? '')}">
    <label for="senha">Senha</label>
    <input id="senha" name="senha" type="password" required minlength="16" autocomplete="current-password">
    <button type="submit">Entrar</button>
  </form>
</main>
</body>
</html>`;
}

export function paginaMensagem(titulo: string, texto: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapar(titulo)} · Kanban MCP</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:#07090d;color:#e8f1f5;font:16px/1.5 system-ui,sans-serif}
main{max-width:380px;background:#0e141b;border:1px solid #1c2733;border-radius:12px;padding:28px}h1{margin:0 0 8px;font-size:1.2rem;color:#22d3ee}p{margin:0;color:#b8c7d0}</style>
</head><body><main><h1>${escapar(titulo)}</h1><p>${escapar(texto)}</p></main></body></html>`;
}
