# Banco de dados (Cloudflare D1)

O D1 é o SQLite da Cloudflare. O esquema é criado e alterado só por migrações, aplicadas em ordem. Voltar ao [README principal](../README.md).

> **Cuidado:** os comandos com `--remote` mexem no banco publicado. A carga do histórico (`_import/carga.sql`) e os arquivos `seed_*.sql` **apagam ou inventam registros**: nunca os rode no banco `pascoa` publicado.

## Bancos

| Banco | Ligação na API | Uso |
|---|---|---|
| `pascoa` | `DB` | Os dados de verdade |
| `pascoa-ficticio` | `DB_FICTICIO` | Dados inventados, para o botão de dados de teste do menu |

Os dois usam as mesmas migrações. No computador, o `wrangler` guarda uma cópia separada de cada banco na pasta indicada por `--persist-to`; `npm run banco` e `npm run dev` usam `.wrangler/dev`.

## Modelo

```
clientes ──▶ pedidos ──▶ itens (um por ovo) ──▶ consumo ──▶ receitas ──▶ ingredientes
                │
                └──────▶ pagamentos
```

| Grupo | Tabelas |
|---|---|
| **Vendas** | `clientes`, `pedidos` (dia, turno, entrega ou retirada, taxa), `itens` (um por ovo, com a situação), `pagamentos` |
| **Pronta entrega** | `ovos_prontos` (extras e de pedidos cancelados), `fila` |
| **Dinheiro** | `gastos`, `precos` (por temporada, tipo de ovo e faixa) |
| **Cardápio** | `recheios`, `chocolates`, `cascas`, `docinhos` (combinados), `docinho_unidades` (o que se conta dentro do ovo) |
| **Produção** | `ingredientes`, `receitas`, `receita_ingredientes`, `consumo` (quanto um ovo gasta) |
| **Configuração** | `temporadas` (data da Páscoa, taxa e sinal padrão), `parametros` (versão e chave Pix) |
| **Sem uso** | `predicoes`: a predição passou a ser calculada no aparelho |

| View | O que calcula |
|---|---|
| `v_pedidos_saldo` | Total, pago e faltante de cada pedido: `itens + taxa − pagamentos` |
| `v_item_componentes` | Receitas e ingredientes que cada ovo gasta |
| `v_item_ingredientes` | O mesmo, com as receitas abertas em ingredientes |
| `v_docinho_quantidades` | Quantos docinhos de cada tem um combinado |

Regras que valem para o banco todo:

- Dinheiro em centavos (inteiro) e datas em ISO (`AAAA-MM-DD`).
- *Recebido* e *faltante* não são digitados: saem de `v_pedidos_saldo`.
- `excluido_em` preenchido é registro excluído: some das telas, mas continua no banco.
- `versao` sobe a cada alteração e impede que uma pessoa grave por cima da outra.
- `chave_envio` é única: o mesmo envio repetido não grava duas vezes.
- `confirmado = 0` em `precos`, `receitas` e `consumo` é valor provisório, que a tela Parâmetros pede para conferir.
- `numero` é o número do pedido para as pessoas, a partir de 1 em cada temporada. O `id` é o código interno.

## Migrações

| Arquivo | O que faz |
|---|---|
| `0001_esquema.sql` | Tabelas, índices e views |
| `0002_catalogo.sql` | Catálogo inicial: recheios, docinhos, receitas, consumo por ovo e preços |
| `0003_chave_envio.sql` | Chave que impede gravar o mesmo pedido duas vezes |
| `0004_itens_autoincrement.sql` | Id de item apagado nunca volta a ser usado |
| `0005_precos_e_consumo_2027.sql` | Preços e consumo provisórios de 2027 |
| `0006_chave_envio_gastos.sql` | A mesma proteção da 0003, para gastos |
| `0007_chave_envio_pagamentos.sql` | A mesma proteção, para pagamentos, e registro de quem removeu um pagamento |
| `0008_numero_pedido.sql` | Número do pedido, a partir de 1 em cada temporada |
| `0009_parametros.sql` | Taxa de entrega e sinal padrão, e a versão dos parâmetros |
| `0010_pix_chave.sql` | Chave Pix, editada na tela Parâmetros |
| `0011_conferir_tudo.sql` | Receitas e quantidades por ovo voltam a "a conferir" |
| `0012_receitas_confirmado.sql` | Marca de conferido em cada receita |
| `0013_pronta_entrega.sql` | Ovos prontos sem dono e fila de espera |
| `0014_docinhos_quantidade.sql` | Docinhos por quantidade em cada ovo e sugestão por recheio |
| `0015_precos_confirmado.sql` | Marca de conferido em cada preço |
| `0016_consumo_leitura.sql` | As contas de ingredientes leem bem menos linhas, com o mesmo resultado |

**Para mudar o banco:**

1. Crie um arquivo novo em `migrations/`, com o número seguinte. Migração já aplicada não se edita.
2. Rode `npm run banco` e os testes: eles montam o banco com todas as migrações.
3. Aplique nos **dois** bancos publicados **antes** de publicar o site.

Preços, receitas e cardápio se mudam na tela Parâmetros, sem migração. Opção ou ingrediente novo ainda exige uma.

## Outros arquivos

| Arquivo | Conteúdo |
|---|---|
| `seed_dev.sql` | Dados inventados para desenvolvimento e testes (`npm run banco`). Apaga o que houver antes |
| `seed_ficticio.sql` | Dados inventados do banco `pascoa-ficticio`. Recusa um banco que já tenha clientes ou pedidos |
| `importar.py` | Converte o histórico (2024 a 2026) em `_import/carga.sql`. Apaga antes o que veio de importações anteriores |
| `validar.py` | Confere os totais, a paridade com o dashboard antigo e a integridade do catálogo |

## Comandos

```bash
# desenvolvimento: cria ou refaz o banco local, com dados inventados
npm run banco

# botão de dados de teste no site local (uma vez)
wrangler d1 migrations apply pascoa-ficticio --local --persist-to .wrangler/dev
wrangler d1 execute pascoa-ficticio --local --persist-to .wrangler/dev --file db/seed_ficticio.sql

# migração nova nos bancos publicados
wrangler d1 migrations apply pascoa --remote
wrangler d1 migrations apply pascoa-ficticio --remote
```

A importação do histórico já foi feita e só funciona com a pasta `_backup_2026/`, que não está no repositório. Fica aqui como registro, sempre no banco local:

```bash
python db/importar.py
wrangler d1 execute pascoa --local --file _import/carga.sql
python db/validar.py
```

> `_import/` e `_backup_2026/` contêm dados pessoais de clientes e estão no `.gitignore`.
