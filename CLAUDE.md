# Páscoa Dashboard

Gestão de encomendas de ovos de Páscoa. Está migrando de planilha + GitHub Pages para **Cloudflare Pages + Functions + D1**, com cadastro pelo celular. A usuária principal recebe os pedidos no WhatsApp e cadastra pelo telefone.

## Onde fica cada coisa
| Pasta | Conteúdo |
|---|---|
| `docs/api.md` | **Contrato da API.** Leia antes de mexer em `functions/` ou nas telas |
| `functions/api/` | API (`/api/*`). `catalogo.js` é o exemplo a seguir |
| `functions/_lib/` | Código comum da API |
| `site/` | Telas em HTML, CSS e JS sem framework nem build. `comum.js` tem `api()`, `escapeHtml()`, `reais()` e `dataBr()` |
| `db/` | Migrações, importação e dados fictícios (`seed_dev.sql`) |
| `scripts/` | Modelo da predição em Python, para conferir o da tela (`site/predicao_calculo.js`) |
| `tests/` | `*.test.js` (Node) e `test_*.py` (unittest) |

## Comandos
```bash
npm run banco                 # cria o banco local fictício em .wrangler/dev
npm run dev -- --port 8788    # site + API; use uma porta diferente em cada worktree
npm test                      # testes de JS
python -m unittest discover -s tests
```

## Regras
- **Nunca** leia `_backup*/` ou `_import/`, nem o banco local em `.wrangler/state`: têm dados reais de clientes. Use só dados fictícios.
- O repositório é público. Nada de nome, telefone, endereço, e-mail ou chave no código, nos testes ou nos commits.
- Não use `wrangler ... --remote`, não faça deploy e não faça force push.
- Não instale dependências. O Node já traz `node:test` e `node:sqlite`.
- Dinheiro em centavos (inteiro); datas em ISO (`AAAA-MM-DD`).
- SQL sempre com `prepare(...).bind(...)`. Nunca monte SQL com texto recebido.
- Na tela, todo dado passa por `escapeHtml()` ou `textContent`.
- Migração aplicada não se edita. Migração nova só com o coordenador.
- Edite só os arquivos da sua tarefa. Se precisar mudar o contrato, `_lib/`, `comum.js` ou `styles.css`, pare e pergunte.
- Código, comentários e commits em português. Commits no formato `feat:`, `fix:`, `chore:`.
- A `main` só recebe mudanças por PR. Entregue com os testes rodados e o resultado no relatório.
