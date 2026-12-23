# Contrato da API

As telas e a API seguem este documento. Mudou aqui, muda nos dois lados.

## Convenções
- Tudo em JSON, com nomes em `snake_case`. Dinheiro em centavos (inteiro), datas `AAAA-MM-DD`, momentos em UTC.
- `temporada` é o ano. Se omitida, vale a mais recente da tabela `temporadas`.
- Campo opcional vazio é `null`, nunca `""`. Textos são gravados sem espaços nas pontas.
- Escritas exigem `Content-Type: application/json`, inclusive como proteção contra CSRF. `DELETE` não tem corpo.
- `criado_por` e `alterado_por` vêm do login; se o corpo trouxer esses campos, são ignorados.

### Erros
```json
{ "erro": { "codigo": "dados_invalidos", "mensagem": "Confira os campos.", "campos": { "itens.0.recheio_id": "Escolha o recheio." } } }
```
| Status | `codigo` | Quando |
|---|---|---|
| 400 | `dados_invalidos` | Validação; `campos` indica onde |
| 401 | `nao_autenticado` | Sem login válido |
| 404 | `nao_encontrado` | Não existe ou foi excluído |
| 409 | `versao_desatualizada` | Outra pessoa alterou antes; a tela recarrega |
| 409 | `telefone_em_uso` | Outro cliente já tem o telefone; `cliente_id` vem dentro de `erro` |
| 415 | `tipo_invalido` | Escrita sem `Content-Type: application/json` |
| 500 | `erro_interno` | Sem detalhes na resposta |

### Edição simultânea
Clientes, pedidos e gastos têm `versao`. Quem altera ou exclui manda a `versao` que leu. Se não for a atual, a resposta é 409 e **nada** é gravado.

## Sessão e catálogo (prontos)

`GET /api/sessao` → `{ "email": "...", "pix_chave": "..." | null }`

`GET /api/catalogo?temporada=2027`
```json
{
  "temporada": 2027, "data_pascoa": "2027-03-28",
  "chocolates": [{ "id": 1, "nome": "Blend" }],
  "cascas":     [{ "id": 1, "nome": "Lisa" }],
  "recheios":   [{ "id": 1, "nome": "Brigadeiro", "faixa": "normal", "infantil": 0 }],
  "docinhos":   [{ "id": 1, "nome": "Ninho" }],
  "precos":     [{ "tipo_ovo": "Colher", "faixa": "normal", "preco_centavos": 7000 }]
}
```
Só vêm opções ativas, em ordem de exibição. `precos` pode vir vazio, se a temporada ainda não tem preço.

## Clientes

Objeto **cliente**: `id, nome, telefone, endereco, cidade, observacao, versao`.

| Rota | Comportamento |
|---|---|
| `GET /api/clientes?busca=` | Mínimo de 2 caracteres; com menos, 400. Procura no nome (sem diferenciar acento ou maiúscula) e nos dígitos do telefone. Até 20, por nome → `{ "clientes": [...] }` |
| `GET /api/clientes/:id` | `{ "cliente": {...} }` |
| `POST /api/clientes` | Só `nome` é obrigatório → 201 `{ "cliente": {...} }` |
| `PATCH /api/clientes/:id` | `versao` + campos a mudar → `{ "cliente": {...} }` |

**Telefone:** aceita formatação e grava só os dígitos. Remove o `55` inicial quando há 12 ou 13 dígitos. Depois disso, precisa ter 10 ou 11. Letras dão 400, pois podem ser um dígito trocado. Vale também para o cliente criado junto com o pedido.

Mudar `endereco` ou `cidade` apaga as coordenadas do cliente.

## Pedidos

Objeto **pedido**:
```json
{
  "id": 1, "temporada": 2027, "versao": 1,
  "cliente": { "id": 1, "nome": "...", "telefone": "..." },
  "data_pedido": "2027-02-15", "dia_entrega": "2027-03-26", "turno": "Tarde",
  "modalidade": "entrega", "endereco_entrega": "...", "cidade": "...",
  "taxa_entrega_centavos": 0, "observacao": null,
  "itens": [{
    "id": 1, "tipo_ovo": "Colher", "chocolate_id": 1, "casca_id": null,
    "recheio_id": 3, "recheio2_id": null, "docinho_id": 2, "infantil": 0,
    "preco_centavos": 7500, "status": "a_fazer", "observacao": null
  }],
  "pagamentos": [{ "id": 1, "valor_centavos": 3000, "data": "2027-02-15", "metodo": "Pix", "observacao": null }],
  "total_centavos": 7500, "pago_centavos": 3000, "faltante_centavos": 4500,
  "pendencias": []
}
```
`cliente` é `null` no histórico anônimo. Os totais vêm da view `v_pedidos_saldo`.

### Pedido incompleto
O pedido pode ser salvo antes de tudo estar combinado, e completado ou alterado depois. `dia_entrega`, `turno` e `endereco_entrega` aceitam `null`, que a tela mostra como **"a combinar"**.

`pendencias` é calculado pela API e lista, nesta ordem, o que falta: `"dia_entrega"`, `"turno"` e `"endereco_entrega"` (este só quando a modalidade é `entrega`). Pendência é aviso, nunca impede salvar.

| Rota | Comportamento |
|---|---|
| `GET /api/pedidos?temporada=&dia=&cliente_id=&pendente=1` | Filtros opcionais; `pendente=1` traz só os que têm pendência. Ordem: dia, turno (Manhã, Tarde, Noite), id; sem dia ou sem turno vão para o fim do grupo → `{ "pedidos": [...] }`, com itens e pagamentos |
| `GET /api/pedidos/:id` | `{ "pedido": {...} }` |
| `POST /api/pedidos` | Cria tudo de uma vez → 201 `{ "pedido": {...} }` |
| `PATCH /api/pedidos/:id` | `versao` + campos a mudar → `{ "pedido": {...} }` |
| `DELETE /api/pedidos/:id?versao=` | Exclusão lógica → 204 |
| `POST /api/pedidos/:id/pagamentos` | `valor_centavos` (> 0), `data`, `metodo`, `observacao` → 201 `{ "pedido": {...} }` |
| `DELETE /api/pagamentos/:id` | Exclusão lógica → `{ "pedido": {...} }` |
| `PATCH /api/itens/:id` | Só `{ "status": "a_fazer" \| "feito" \| "entregue" }`; sem `versao`, vale o último → `{ "pedido": {...} }` |

### Criar (`POST /api/pedidos`)
Mesmos campos do objeto, sem `id`, `versao`, totais e `status`, mais:
- **`chave_envio`** (obrigatória): UUID gerado pela tela ao abrir o formulário. Se a conexão cair e a tela reenviar a mesma chave, a API devolve o pedido já criado com **200**, sem duplicar. Se ele já foi excluído, 404.
- **Cliente:** `cliente_id` de um existente **ou** `cliente: { nome, telefone, ... }` para criar junto. Exatamente um dos dois.
- **`itens`:** ao menos um. **`pagamentos`:** opcional.

Obrigatórios: `modalidade` e, em cada item, `tipo_ovo`, `chocolate_id` e `recheio_id`. O resto pode ser combinado depois. Quando omitidos ou `null`:
- `data_pedido` vale hoje em `America/Sao_Paulo`;
- `taxa_entrega_centavos` vale 0;
- `infantil` segue o recheio: 1 se alguma das metades for infantil;
- a `data` do pagamento fica `null`.

Tudo é gravado em um único `DB.batch()`: ou entra inteiro, ou não entra.

### Preço do item
- Se `preco_centavos` vier, vale o que veio (permite desconto).
- Se não vier ou for `null`, a API usa a tabela `precos` da temporada. Sem preço cadastrado, 400.
- Meio a meio: a faixa é `premium` se qualquer uma das metades for.

### Alterar (`PATCH /api/pedidos/:id`)
Muda qualquer campo do pedido a qualquer momento, inclusive de volta para `null` nos que aceitam "a combinar". `data_pedido` só aceita `null` se já estava assim. Campo omitido fica como está. Mudar `endereco_entrega` ou `cidade` apaga as coordenadas do pedido.

Se `itens` vier, é a **lista completa**: com `id` altera, sem `id` cria, e o que faltar é removido. Em item com `id`, campo omitido também fica como está, **inclusive o preço**: se o recheio mudar, a tela sugere o preço novo e envia `preco_centavos`. O `status` dos itens mantidos não muda. Omitir `itens` não mexe neles. Cliente, `temporada`, pagamentos e `status` dos itens não mudam por aqui: se vierem, são ignorados, sem erro.

Pagamento e status não alteram a `versao` do pedido.

## Gastos

Objeto **gasto**: `id, temporada, data, categoria, produto, volume, loja, quantidade, valor_unitario_centavos, valor_total_centavos, metodo, parcelas, banco, desconto, observacao, versao`.

| Rota | Comportamento |
|---|---|
| `GET /api/gastos?temporada=` | Mais recentes primeiro; sem data no fim → `{ "gastos": [...], "total_centavos": 0 }` |
| `POST /api/gastos` | `categoria` e `valor_total_centavos` obrigatórios → 201 `{ "gasto": {...} }` |
| `PATCH /api/gastos/:id` | `versao` + campos → `{ "gasto": {...} }` |
| `DELETE /api/gastos/:id?versao=` | Exclusão lógica → 204 |

`quantidade` não pode ser negativa e `parcelas` é um inteiro a partir de 1. A `temporada` do gasto pode ser alterada.

Valores aceitos em `categoria`, `metodo`, `turno`, `modalidade` e `status`: os dos `CHECK` em `db/migrations/0001_esquema.sql`.

## Onda 2 (a definir)
`GET /api/metricas`, `GET /api/financeiro`, `GET /api/rotas`, `GET /api/predicao`.

## Login
O `functions/api/_middleware.js` cobre todas as rotas. Em produção, valida o token do Cloudflare Access (`ACCESS_TEAM_DOMAIN` e `ACCESS_AUD`). Em `localhost`, usa `DEV_EMAIL`. Sem configuração, recusa. O e-mail chega em `context.data.email`.
