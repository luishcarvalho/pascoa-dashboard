# Banco de dados (Cloudflare D1)

| Arquivo | Conteúdo |
|---|---|
| `migrations/0001_esquema.sql` | Tabelas, índices e views |
| `migrations/0002_catalogo.sql` | Catálogo: recheios, docinhos, receitas, consumo por ovo, preços |
| `migrations/0003_chave_envio.sql` | Chave que impede gravar o mesmo pedido duas vezes |
| `migrations/0004_itens_autoincrement.sql` | Id de item apagado nunca volta a ser usado |
| `migrations/0005_precos_e_consumo_2027.sql` | Preços e consumo provisórios de 2027, a revisar |
| `migrations/0006_chave_envio_gastos.sql` | A mesma proteção da 0003, para gastos |
| `migrations/0007_chave_envio_pagamentos.sql` | A mesma proteção, para pagamentos, e registro de quem removeu um pagamento |
| `migrations/0008_numero_pedido.sql` | Número do pedido, a partir de 1 em cada temporada |
| `migrations/0009_parametros.sql` | Taxa de entrega e sinal padrão, e a versão dos parâmetros |
| `seed_dev.sql` | Dados de teste (`npm run banco`), em `.wrangler/dev`, separados do banco local com dados reais |
| `seed_ficticio.sql` | Dados inventados do botão de dados de teste, no banco `pascoa-ficticio`. Recusa banco que já tenha pedidos |
| `importar.py` | Converte o histórico (2024–2026) em `_import/carga.sql` |
| `validar.py` | Confere totais, paridade com o dashboard antigo e integridade do catálogo |

## Modelo

- **cliente** → **pedido** (dia, turno, entrega/retirada, taxa) → **itens** (um por ovo) → **pagamentos**.
- *Recebido* e *faltante* não são digitados: a view `v_pedidos_saldo` calcula `itens + taxa − pagamentos`.
- Os ingredientes saem do catálogo. A tabela `consumo` diz quanto um ovo gasta de cada receita ou ingrediente, conforme o recheio, o docinho e o chocolate escolhidos. As views `v_item_componentes` e `v_item_ingredientes` fazem as contas.
- Dinheiro é guardado em centavos e as datas em ISO (`AAAA-MM-DD`).

## Comandos

```bash
# criar/atualizar o esquema
wrangler d1 migrations apply pascoa --local     # banco local (.wrangler/)
wrangler d1 migrations apply pascoa --remote    # banco na Cloudflare

# banco do botão de dados de teste (uma vez; troque --local por --remote para o site publicado)
wrangler d1 migrations apply pascoa-ficticio --local
wrangler d1 execute pascoa-ficticio --local --file db/seed_ficticio.sql

# importar o histórico (precisa de _backup_2026/, que fica fora do git)
python db/importar.py
wrangler d1 execute pascoa --local --file _import/carga.sql

# validar
python db/validar.py            # ou --remote
```

Preços, receitas e cardápio se mudam na tela Parâmetros. Opção ou ingrediente novo ainda exige uma migração nova; as já aplicadas não devem ser editadas.

> `_import/` e `_backup_2026/` contêm dados pessoais de clientes e estão no `.gitignore`.
