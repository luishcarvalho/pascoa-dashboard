# Contrato da API

As telas e a API seguem este documento. Mudou aqui, muda nos dois lados.

## Convenções
- Tudo em JSON, com nomes em `snake_case`. Dinheiro em centavos (inteiro), datas `AAAA-MM-DD`, momentos em UTC.
- `temporada` é o ano. Se omitida, vale a mais recente da tabela `temporadas`.
- Campo opcional vazio é `null`, nunca `""`. Textos são gravados sem espaços nas pontas.
- Limites: 1.000 caracteres por texto, 50 itens e 50 pagamentos por envio. Acima disso, 400 no campo.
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
| 409 | `ovo_indisponivel` | Um ovo da pronta entrega já foi vendido ou retirado |
| 409 | `fila_atendida` | A pessoa da fila já comprou em outro pedido |
| 415 | `tipo_invalido` | Escrita sem `Content-Type: application/json` |
| 503 | `sem_dados_ficticios` | Pediu dados de teste e o banco deles não existe |
| 500 | `erro_interno` | Sem detalhes na resposta |

### Edição simultânea
Clientes, pedidos, gastos e parâmetros têm `versao`. Quem altera ou exclui manda a `versao` que leu. Se não for a atual, a resposta é 409 e **nada** é gravado.

## Sessão e catálogo (prontos)

`GET /api/sessao` → `{ "email": "...", "pix_chave": "..." | null }`. A chave é a da tela Parâmetros.

`GET /api/catalogo?temporada=2027`
```json
{
  "temporada": 2027, "data_pascoa": "2027-03-28",
  "chocolates": [{ "id": 1, "nome": "Blend" }],
  "cascas":     [{ "id": 1, "nome": "Lisa" }],
  "recheios":   [{ "id": 1, "nome": "Brigadeiro", "faixa": "normal", "infantil": 0, "docinho_id": 3 }],
  "docinhos":   [{ "id": 3, "nome": "Brigadeiro e morangos", "quantidades": { "1": 6, "3": 3 } }],
  "docinho_unidades": [{ "id": 1, "nome": "Brigadeiro" }, { "id": 3, "nome": "Morango" }],
  "precos":     [{ "tipo_ovo": "Colher", "faixa": "normal", "preco_centavos": 7000 }],
  "taxa_entrega_centavos": 800, "sinal_percentual": 50
}
```
`taxa_entrega_centavos` (ou `null`) e `sinal_percentual` são só sugestões para a tela preencher o pedido novo: a API não os aplica sozinha.

`docinho_unidades` é o que se conta dentro do ovo. `docinhos` são os combinados prontos, com a quantidade de cada unidade. O `docinho_id` do recheio aponta o combinado que a tela sugere no ovo de colher; `null` é sem sugestão. A API não aplica a sugestão sozinha.

Essas listas trazem só opções ativas, em ordem de exibição. `inativos` traz, por lista, o `id` e o `nome` das que saíram do catálogo, para mostrar pedidos antigos: `{ "chocolates": [{ "id": 3, "nome": "Preto" }], "cascas": [], "recheios": [...], "docinhos": [...] }`. `precos` pode vir vazio, se a temporada ainda não tem preço.

## Parâmetros

`GET /api/parametros?temporada=` traz tudo o que a tela Parâmetros edita. `PATCH /api/parametros` responde no mesmo formato, já atualizado.
```json
{
  "temporada": 2027, "versao": 1, "alterado_em": null,
  "taxa_entrega_centavos": null, "sinal_percentual": 50, "pix_chave": null,
  "precos": [{ "tipo_ovo": "Colher", "faixa": "normal", "preco_centavos": 7500, "confirmado": 0 }],
  "ingredientes": [{ "id": 1, "nome": "Leite Condensado", "unidade": "lata" }],
  "receitas": [{
    "id": 1, "nome": "Recheio de Brigadeiro", "categoria": "recheio", "rendimento_unidades": null,
    "ingredientes": [{ "ingrediente_id": 1, "quantidade": 1 }],
    "rende": { "Colher": 3, "Trufado": 4 }, "recheios": [1, 2, 7], "confirmado": 0
  }],
  "consumo": [{ "id": 21, "alvo": "docinho", "alvo_id": 1, "tipo_ovo": null, "receita_id": 6, "ingrediente_id": null, "quantidade": 7, "confirmado": 1 }],
  "recheios": [{ "id": 1, "nome": "Brigadeiro", "ativo": 1, "faixa": "normal" }],
  "chocolates": [{ "id": 1, "nome": "Blend", "ativo": 1 }], "cascas": [], "docinhos": []
}
```
- `rende` é quantos ovos uma receita faz. Docinho tem `rendimento_unidades` no lugar. `consumo` é a quantidade em **um** ovo; se vier de receita de docinho, em unidades.
- **PATCH:** `versao` obrigatória e só o que muda: `taxa_entrega_centavos`, `sinal_percentual` (1 a 100), `pix_chave` (até 77 caracteres; vazia vira `null`), `precos`, `recheios` (`ativo`, `faixa`), `chocolates`, `cascas` e `docinhos` (`ativo`), `receitas` (`rende`, `rendimento_unidades` e `ingredientes`, este sempre a lista completa) e `consumo` (`quantidade`). `temporada` vale para preços, taxa e sinal; o resto é comum a todos os anos.
- `confirmado: 0` é valor provisório. Preço, receita ou consumo enviado, mesmo igual, passa a confirmado.
- Precisa sobrar ao menos um recheio, um chocolate e uma casca com `ativo: 1`.
- A `versao` é uma só para tudo. Os erros usam caminhos com o id: `receitas.1.rende.Colher`, `precos.Colher.normal`, `consumo.21`.
- Pedidos já salvos mantêm o preço. As contas de ingredientes usam os valores atuais, inclusive nas temporadas antigas.

## Clientes

Objeto **cliente**: `id, nome, telefone, endereco, cidade, observacao, versao`.

| Rota | Comportamento |
|---|---|
| `GET /api/clientes?busca=` | Mínimo de 2 caracteres; com menos, 400. Procura no nome (sem diferenciar acento ou maiúscula) e nos dígitos do telefone. Até 20, por nome → `{ "clientes": [...] }` |
| `GET /api/clientes/:id` | `{ "cliente": {...} }` |
| `POST /api/clientes` | Só `nome` é obrigatório → 201 `{ "cliente": {...} }` |
| `PATCH /api/clientes/:id` | `versao` + campos a mudar → `{ "cliente": {...} }` |

**Telefone:** aceita formatação e grava só os dígitos. Remove o `55` inicial quando há 12 ou 13 dígitos. Depois disso, precisa ter 10 ou 11. Letras dão 400, pois podem ser um dígito trocado. Vale também para o cliente criado junto com o pedido.

**Cidade:** só `Dores` ou `Divinópolis`, no cliente e no pedido, ou `null`. Registro antigo com outra continua como está enquanto o campo não for enviado.

Mudar `endereco` ou `cidade` apaga as coordenadas do cliente.

## Pedidos

Objeto **pedido**:
```json
{
  "id": 1, "numero": 1, "temporada": 2027, "versao": 1,
  "cliente": { "id": 1, "nome": "...", "telefone": "..." },
  "data_pedido": "2027-02-15", "dia_entrega": "2027-03-26", "turno": "Tarde",
  "modalidade": "entrega", "endereco_entrega": "...", "cidade": "...",
  "taxa_entrega_centavos": 0, "observacao": null,
  "itens": [{
    "id": 1, "tipo_ovo": "Colher", "chocolate_id": 1, "casca_id": null,
    "recheio_id": 3, "recheio2_id": null, "docinho_id": null, "docinhos": { "2": 7 }, "infantil": 0,
    "preco_centavos": 7500, "status": "a_fazer", "observacao": null
  }],
  "pagamentos": [{ "id": 1, "valor_centavos": 3000, "data": "2027-02-15", "metodo": "Pix", "observacao": null, "chave_envio": null }],
  "total_centavos": 7500, "pago_centavos": 3000, "faltante_centavos": 4500,
  "pendencias": []
}
```
`numero` é o que as telas mostram: o banco numera os pedidos a partir de 1 em cada temporada, não muda depois e não reaproveita o de um pedido excluído. O `id` só serve para os endereços da API. `cliente` é `null` no histórico anônimo. Os totais vêm da view `v_pedidos_saldo`. A `chave_envio` do pagamento é `null` nos importados e nos criados junto com o pedido.

**Docinhos do ovo:** `docinhos` é a quantidade de cada unidade do catálogo, por id, de 0 a 99; o zero não é gravado e `{}` é sem docinho. Em ovo antigo vem `null`, e vale o combinado de `docinho_id`. Enviar `docinhos` apaga o `docinho_id`. Vale igual em `ovos_prontos`.

### Pedido incompleto
O pedido pode ser salvo antes de tudo estar combinado, e completado ou alterado depois. `dia_entrega`, `turno` e `endereco_entrega` aceitam `null`, que a tela mostra como **"a combinar"**.

`pendencias` é calculado pela API e lista, nesta ordem, o que falta: `"dia_entrega"`, `"turno"` e `"endereco_entrega"` (este só quando a modalidade é `entrega`). Pendência é aviso, nunca impede salvar.

| Rota | Comportamento |
|---|---|
| `GET /api/pedidos?temporada=&dia=&cliente_id=&pendente=1` | Filtros opcionais; `pendente=1` traz só os que têm pendência. Ordem: dia, turno (Manhã, Tarde, Noite), id; sem dia ou sem turno vão para o fim do grupo → `{ "pedidos": [...] }`, com itens e pagamentos |
| `GET /api/pedidos/:id` | `{ "pedido": {...} }` |
| `POST /api/pedidos` | Cria tudo de uma vez → 201 `{ "pedido": {...} }` |
| `PATCH /api/pedidos/:id` | `versao` + campos a mudar → `{ "pedido": {...} }` |
| `DELETE /api/pedidos/:id?versao=` | Exclusão lógica → 204. Os ovos com status `feito` vão para a [pronta entrega](#pronta-entrega) |
| `POST /api/pedidos/:id/pagamentos` | `chave_envio` e `valor_centavos` (> 0) obrigatórios; `data`, `metodo`, `observacao` → 201 `{ "pedido": {...} }` |
| `DELETE /api/pagamentos/:id` | Exclusão lógica, com registro de quem removeu → `{ "pedido": {...} }` |
| `PATCH /api/itens/:id` | Só `{ "status": "a_fazer" \| "feito" \| "entregue" }`, com `status_anterior` opcional → `{ "pedido": {...} }` |

### Criar (`POST /api/pedidos`)
Mesmos campos do objeto, sem `id`, `versao`, totais e `status`, mais:
- **`chave_envio`** (obrigatória): UUID gerado pela tela ao abrir o formulário. Se a conexão cair e a tela reenviar a mesma chave, a API devolve o pedido já criado com **200**, sem duplicar. Se ele já foi excluído, 404. O 200 pode trazer conteúdo diferente do enviado: a tela confere antes de dizer que salvou.
- **Cliente:** `cliente_id` de um existente **ou** `cliente: { nome, telefone, ... }` para criar junto. Exatamente um dos dois.
- **`itens`:** ao menos um. **`pagamentos`:** opcional.

Obrigatórios: `modalidade`, `cidade` quando for entrega e, em cada item, `tipo_ovo`, `chocolate_id`, `casca_id` e `recheio_id`. Ovo antigo gravado sem um deles pode ser alterado e continuar sem; o mesmo vale para entrega antiga sem cidade. O resto pode ser combinado depois. Quando omitidos ou `null`:
- `data_pedido` vale hoje em `America/Sao_Paulo`;
- `taxa_entrega_centavos` vale 0;
- `infantil` segue o recheio: 1 se alguma das metades for infantil;
- a `data` do pagamento fica `null`.

Tudo é gravado em um único `DB.batch()`: ou entra inteiro, ou não entra.

### Dia de entrega
O ano de `dia_entrega` precisa ser o da `temporada` do pedido; senão, 400 no campo. No `PATCH`, a regra vale só quando o dia muda.

### Pagamento em pedido salvo (`POST /api/pedidos/:id/pagamentos`)
`chave_envio` é um UUID gerado pela tela ao começar o pagamento. A mesma chave de novo devolve **200** com o pedido atual, sem duplicar nem alterar, mesmo em envios simultâneos. Para saber o que foi gravado, a tela procura a chave em `pagamentos`. Se o pagamento dessa chave foi removido, 404; se a chave é de outro pedido, 400 em `chave_envio`.

### Preço do item
- Se `preco_centavos` vier, vale o que veio (permite desconto).
- Se não vier ou for `null`, a API usa a tabela `precos` da temporada. Sem preço cadastrado, 400.
- Meio a meio: a faixa é `premium` se qualquer uma das metades for.

### Alterar (`PATCH /api/pedidos/:id`)
Muda qualquer campo do pedido a qualquer momento, inclusive de volta para `null` nos que aceitam "a combinar". `data_pedido` só aceita `null` se já estava assim. Campo omitido fica como está. Mudar `endereco_entrega` ou `cidade` apaga as coordenadas do pedido.

Se `itens` vier, é a **lista completa**: com `id` altera, sem `id` cria, e o que faltar é removido. Em item com `id`, campo omitido também fica como está, **inclusive o preço**: se o recheio mudar, a tela sugere o preço novo e envia `preco_centavos`. O `status` dos itens mantidos não muda. Omitir `itens` não mexe neles. Cliente, `temporada`, pagamentos e `status` dos itens não mudam por aqui: se vierem, são ignorados, sem erro.

Pagamento e status não alteram a `versao` do pedido.

Um `PATCH` só com `versao` é aceito e apenas a incrementa. A tela usa isso, em pedidos e gastos, para saber se um envio sem resposta foi gravado.

### Status do ovo (`PATCH /api/itens/:id`)
`status_anterior` é o status que a tela mostrava. Se o gravado não for ele, 409 `versao_desatualizada` e nada muda; a tela relê o pedido. Se o ovo já está no `status` pedido, 200. Sem `status_anterior`, vale o último envio.

## Pronta entrega

Ovos prontos sem dono e a fila de quem quer comprá-los, por ordem de chegada.

`GET /api/fila?temporada=`
```json
{
  "temporada": 2027,
  "pessoas": [{ "id": 1, "nome": "Ana Exemplo", "telefone": "37900000001", "quantidade": 2, "observacao": "prefere Ninho",
                "versao": 1, "criado_em": "2027-03-28T13:00:00.000Z", "passou": 0 }],
  "sairam":  [{ "id": 2, "nome": "José Teste", "...": "...", "motivo": "comprou", "pedido": { "id": 9, "numero": 8 } }],
  "ovos":    [{ "id": 1, "tipo_ovo": "Colher", "chocolate_id": 1, "casca_id": 1, "recheio_id": 1, "recheio2_id": null, "docinho_id": null, "docinhos": { "1": 6, "3": 3 },
                "infantil": 0, "preco_centavos": 7500, "observacao": null, "pedido_origem_numero": null }]
}
```
- `pessoas` vem na ordem da fila. `passou: 1` é quem passou a vez: continua no mesmo lugar, e a marca cai sozinha quando entra um ovo ou sai uma venda.
- `motivo`: `comprou`, `desistiu` ou `pedido_cancelado` (comprou e o pedido foi excluído; `pedido` vem `null`).
- `ovos` traz só os que ainda estão à venda. `pedido_origem_numero` é o do pedido cancelado, ou `null` no ovo extra.
- A API não reparte os ovos entre as pessoas: a tela faz isso, só pela quantidade.

| Rota | Comportamento |
|---|---|
| `POST /api/fila` | `chave_envio`, `nome` e `quantidade` (1 a 50) obrigatórios; `telefone`, `observacao` → 201 `{ "id": 1 }` |
| `PATCH /api/fila/:id` | `versao` + campos a mudar. `passou` (0 ou 1) passa ou devolve a vez; `na_fila: 0` é desistência e `na_fila: 1` volta ao mesmo lugar → 204 |
| `POST /api/ovos_prontos` | Ovo extra: `chave_envio`, `quantidade` (1 a 50) e `ovo`, com os campos e as regras de um item novo. Erros em `itens.0.*` → 201 `{ "ovos": 2 }` |
| `DELETE /api/ovos_prontos/:id` | Retira da lista sem vender → 204; já vendido ou retirado, 404 |

A mesma `chave_envio` de novo responde **200**, sem duplicar nem alterar.

**Venda:** é um `POST /api/pedidos` com `fila_id` (opcional) e `ovo_pronto_id` nos itens. O ovo já existe: do corpo só valem `preco_centavos` e `observacao`, e o item nasce `feito`. Pode misturar com itens comuns. Nada é reservado antes de salvar. O índice único `ux_itens_ovo_pronto` impede vender o mesmo ovo duas vezes. Se o item sair do pedido depois, o ovo volta à lista. No `PATCH` do pedido, `fila_id` e `ovo_pronto_id` são ignorados.

O ovo extra só entra em métricas, consumo e financeiro depois de vendido.

## Gastos

Objeto **gasto**: `id, temporada, data, categoria, produto, volume, loja, quantidade, valor_unitario_centavos, valor_total_centavos, metodo, parcelas, banco, desconto, observacao, versao`.

| Rota | Comportamento |
|---|---|
| `GET /api/gastos?temporada=` | Mais recentes primeiro; sem data no fim → `{ "gastos": [...], "total_centavos": 0 }` |
| `POST /api/gastos` | `chave_envio`, `categoria` e `valor_total_centavos` obrigatórios → 201 `{ "gasto": {...} }` |
| `PATCH /api/gastos/:id` | `versao` + campos → `{ "gasto": {...} }` |
| `DELETE /api/gastos/:id?versao=` | Exclusão lógica → 204 |

**`chave_envio`:** UUID gerado pela tela ao abrir o formulário, como nos pedidos. A mesma chave de novo devolve o gasto já criado com **200**, sem duplicar nem alterar; se ele já foi excluído, 404. Não aparece no objeto e, se vier no `PATCH`, é ignorada.

`quantidade` não pode ser negativa e `parcelas` é um inteiro a partir de 1. A `temporada` do gasto pode ser alterada.

Valores aceitos em `categoria`, `metodo`, `turno`, `modalidade` e `status`: os dos `CHECK` em `db/migrations/0001_esquema.sql`.

## Produção, métricas, financeiro e rotas

Só leitura, sem gravar nada. Pedidos excluídos nunca entram. Listas em ordem decrescente de quantidade ou valor e, no empate, por nome, salvo indicação. `temporada` segue a regra geral.

**Meio a meio:** cada metade conta 0,5 no recheio. As contas de consumo saem das views `v_item_componentes` e `v_item_ingredientes`; não repita regra de receita em JavaScript.

### `GET /api/metricas?temporada=&dia=&status=`
`dia` e `status` (`a_fazer`, `feito`, `entregue`) são opcionais e filtram tudo, menos `dias`. `dia=sem` traz os ovos sem dia combinado.
```json
{
  "temporada": 2027,
  "dias": [{ "dia": "2027-03-26", "ovos": 3 }],
  "total_ovos": 5, "total_pedidos": 4,
  "status":     [{ "status": "a_fazer", "quantidade": 3 }],
  "tipos":      [{ "nome": "Colher", "quantidade": 3 }],
  "recheios":   [{ "tipo_ovo": "Colher", "nome": "Brigadeiro", "quantidade": 0.5 }],
  "chocolates": [{ "tipo_ovo": "Colher", "nome": "Blend", "quantidade": 3 }],
  "cascas":     [{ "nome": "Oreo", "quantidade": 1 }],
  "docinhos":   [{ "nome": "Brigadeiro", "quantidade": 48 }],
  "receitas":   [{ "nome": "Recheio de Brigadeiro", "categoria": "recheio", "quantidade": 0.58 }],
  "ingredientes": [{ "nome": "Leite Condensado", "unidade": "lata", "quantidade": 1.9 }],
  "regras_assumidas": 2
}
```
`dias` em ordem de data, com `null` no fim. `status` sempre traz os três, nesta ordem: `a_fazer`, `feito`, `entregue`. `regras_assumidas` conta as linhas de `consumo` usadas pelos ovos do filtro em que a quantidade ou a receita ainda está com `confirmado = 0`. `docinhos` é em unidades, e não em ovos; o combinado antigo conta pelas quantidades atuais dele. As outras quantidades não são arredondadas pela API.

### `GET /api/financeiro?temporada=`
```json
{
  "temporada": 2027,
  "receita_centavos": 0, "recebido_centavos": 0, "a_receber_centavos": 0,
  "gastos_centavos": 0, "caixa_centavos": 0, "lucro_previsto_centavos": 0,
  "por_dia":     [{ "dia": "2027-03-26", "pedidos": 2, "ovos": 3, "total_centavos": 0, "recebido_centavos": 0, "faltante_centavos": 0 }],
  "por_cidade":  [{ "cidade": "Dores", "pedidos": 3, "total_centavos": 0 }],
  "por_recheio": [{ "nome": "Brigadeiro", "ovos": 1.5, "total_centavos": 0 }],
  "por_metodo":  [{ "metodo": "Pix", "total_centavos": 0 }],
  "gastos_por_categoria": [{ "categoria": "Embalagem", "total_centavos": 0 }],
  "devedores":   [{ "pedido_id": 1, "numero": 1, "cliente": "Ana Exemplo", "dia_entrega": "2027-03-26", "faltante_centavos": 0 }]
}
```
- `receita` é o total dos pedidos, com a taxa de entrega. `caixa` = recebido − gastos. `lucro_previsto` = receita − gastos.
- `a_receber` soma só os faltantes positivos. Quem pagou a mais não reduz a dívida dos outros.
- `por_recheio` usa o preço do ovo, sem a taxa; no meio a meio, metade para cada. O centavo que sobrar fica na primeira metade.
- `por_cidade` junta grafias que só diferem em acento, maiúscula ou espaço nas pontas; o nome é o que aparece em mais pedidos.
- `por_dia` em ordem de data, com `null` no fim. Cidade e método não informados vêm como `null`.

### `GET /api/rotas?temporada=&dia=`
```json
{
  "temporada": 2027, "dia": "2027-03-26",
  "dias": [{ "dia": "2027-03-26", "entregas": 1 }],
  "origem": { "lat": -19.0, "lon": -45.0 },
  "entregas": [{
    "pedido_id": 1, "numero": 1, "cliente": "Ana Exemplo", "telefone": "37900000001", "turno": "Tarde",
    "endereco_entrega": "Rua Fictícia 10", "cidade": "Dores", "lat": null, "lon": null,
    "ovos": 2, "prontos": 1, "entregues": 0, "faltante_centavos": 10500, "observacao": null
  }]
}
```
Só pedidos com `modalidade = 'entrega'`. Sem `dia`, vale o primeiro dia com entrega a partir de hoje (`America/Sao_Paulo`); se não houver, o último. `dia=sem` traz as entregas sem dia. `origem` vem das variáveis `ORIGEM_LAT` e `ORIGEM_LON` do ambiente, ou `null`; nunca fica no código. `prontos` conta ovos `feito` ou `entregue`. Ordem: turno (Manhã, Tarde, Noite, sem turno), cidade, id.

`lat` e `lon` são do pedido; sem elas, valem as já marcadas para o mesmo cliente no mesmo endereço (ignorando acento, maiúscula e pontuação), em outro pedido ou no cadastro. Se nunca foram marcadas, `null`.

### `PUT /api/pedidos/:id/local`
```json
{ "endereco_entrega": "Rua Fictícia 10", "cidade": "Dores", "lat": -19.123456, "lon": -45.123456 }
```
Marca a posição no mapa; `lat` e `lon` `null` apagam. `endereco_entrega` e `cidade` são os que estavam na tela: se o pedido já tem outro endereço, 409 `versao_desatualizada`. Vale para todos os pedidos do mesmo cliente no mesmo endereço e para o cadastro dele, se for o mesmo. Não muda a `versao`. Resposta: `{ "lat": ..., "lon": ..., "pedidos": [1, 8] }`, com os pedidos daquele lugar.

### `POST /api/rotas/link`
`{ "link": "https://maps.app.goo.gl/..." }` → `{ "url": "https://www.google.com/maps/..." }`. Abre o link curto do Google Maps, porque o navegador não consegue. Só aceita endereços do Google; outro ou sem resposta dá 400 em `campos.link`.

### `GET /api/predicao`
Tudo o que o cálculo da predição precisa → `{ "entrada": { "temporada", "ovos", "escolhas", "opcoes", "consumo", "usado", "ingredientes", "receitas" } }`. São só contagens por ano e as regras do catálogo: nenhum nome de cliente, telefone, endereço, observação, data ou id de pedido. `temporada` é a mais recente. `ovos` vazio quer dizer que não há base para calcular.

A conta é feita no aparelho, em segundo plano, por `site/predicao_calculo.js`, sempre com os pedidos do momento. Nada é gravado; a tabela `predicoes` não é mais usada. O resultado:
```json
{
  "vendidos": 6,
  "metas": [0, 10, 20],
  "ingredientes": [{ "nome": "Leite Condensado", "unidade": "lata", "vendido": 2.8,
                     "p50": [2.8, 4.9, 10.2], "p75": [2.8, 5.1, 10.8], "p90": [2.8, 5.3, 11.4], "p95": [2.8, 5.4, 11.7] }],
  "receitas": [{ "nome": "Recheio de Brigadeiro", "categoria": "recheio", "vendido": 1.1,
                 "p50": [1.1, 1.5, 3.2], "p75": [1.1, 1.8, 4.1], "p90": [1.1, 2.1, 4.9], "p95": [1.1, 2.3, 5.4] }],
  "historico": [{ "temporada": 2026, "ovos": 100 }],
  "peso_ano": 0.1,
  "backtest": [{ "peso_ano": 0.1, "temporada": 2026, "ovos": 100, "itens": 23, "erro": 0.25,
                 "cobertura": { "p50": 0.57, "p75": 0.7, "p90": 0.87, "p95": 0.91 } }]
}
```
- `metas` vai de 0 a 300, de 10 em 10. Cada lista `p50`…`p95` tem um valor por meta, na mesma ordem, para o **total** (vendidos + ovos que faltam). Meta menor que `vendidos` vale `vendidos`.
- `p90` = em 90% das simulações o gasto ficou até esse valor. Vale para cada item sozinho, não para todos juntos.
- `vendido` é o consumo exato dos ovos já vendidos. Quantidades não são arredondadas para compra. Itens que nunca aparecem ficam fora.
- `historico` traz os anos anteriores usados. `peso_ano` é quanto cada ano para trás multiplica o peso das contagens.
- `backtest` tem uma linha por peso e ano testado: cada ano previsto só com os anteriores. `cobertura` é a parte dos `itens` cujo gasto real ficou até o percentil; `erro` é a média usada para escolher o peso (menor é melhor). Vazio se não houver dois anos encerrados com 30 ovos ou mais.

## Login
O `functions/api/_middleware.js` cobre todas as rotas. Em produção, valida o token do Cloudflare Access (`ACCESS_TEAM_DOMAIN` e `ACCESS_AUD`). Em `localhost`, usa `DEV_EMAIL`. Sem configuração, recusa. O e-mail chega em `context.data.email`.

**Dados de teste (provisório).** Com o cabeçalho `X-Dados: ficticios`, o pedido usa só o banco `DB_FICTICIO`; sem ele configurado, 503 `sem_dados_ficticios`. O login continua obrigatório. As rotas usam sempre `context.data.db`, nunca `env.DB`.

As chaves do Access ficam em cache por 1 hora. Se a busca falhar, as já conhecidas valem por até 24 horas desde a última busca que deu certo; sem chave conhecida, a resposta é 500. Token sem chave válida nunca é aceito.

Toda resposta da API leva `Cache-Control: no-store` e `X-Content-Type-Options: nosniff`. Os cabeçalhos das telas ficam em `site/_headers`.
