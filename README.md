# Páscoa Dashboard

Sistema de gestão de encomendas de ovos de Páscoa: cadastro pelo celular, produção, entregas, finanças e uma predição bayesiana de quanto comprar de cada ingrediente. Foi feito para resolver o problema real de uma produção artesanal.

> **Situação:** no ar e em uso para a Páscoa de 2027. Substitui a versão de 2026, que lia uma planilha e publicava páginas estáticas. O site exige login e não é aberto ao público.

**Neste arquivo:** [O problema](#o-problema) · [Telas](#telas) · [Arquitetura](#arquitetura) · [Predição](#modelo-de-predição) · [Rodar no seu computador](#rodar-no-seu-computador) · [Publicar](#publicar) · [Organização do código](#organização-do-código) · [Privacidade e segurança](#privacidade-e-segurança)

**Outros documentos:** [contrato da API](docs/api.md) · [banco de dados](db/README.md)

## O problema

- **Comprar antes de saber a demanda.** Comprar de menos é perder venda; comprar demais é desperdício.
- **Prever o trabalho de cada dia.** Os ovos têm recheio, casca, chocolate e docinhos diferentes, e quase tudo sai na mesma semana.
- **Pedidos pelo WhatsApp.** O cadastro precisa ser rápido no celular, ao lado da conversa, e aguentar internet ruim.

## Telas

| Tela | Endereço | O que faz |
|---|---|---|
| **Pedidos** | `/cadastro` | Lista com filtro por dia, busca e totais. O pedido abre num resumo só de leitura, com a edição à parte. Preço sugerido, ovo meio a meio, docinhos por quantidade, pagamentos e mensagem de confirmação pronta para o WhatsApp |
| **Produção** | `/pedidos` | Ovos do dia por cidade e turno, com a situação de cada um (a fazer, feito, entregue) e folha impressa para a cozinha |
| **Entregas** | `/rotas` | Mapa e lista do dia, por turno. Cada pin mostra quantos ovos faltam entregar. O local é marcado uma vez por endereço, com sugestão pela lista pública do IBGE |
| **Pronta entrega** | `/fila` | Fila por ordem de chegada para os ovos prontos sem dono: extras e de pedidos cancelados |
| **Métricas** | `/metricas` | Recheios, chocolates, docinhos, receitas e ingredientes dos pedidos feitos |
| **Financeiro** | `/financeiro` | Receita, recebido, a receber, gastos, caixa e quem deve |
| **Gastos** | `/gastos` | Lançamento e correção de compras |
| **Predição** | `/predicao` | Quanto comprar para uma meta de ovos, com a margem de segurança escolhida |
| **Parâmetros** | `/parametros` | Receitas, quantidade por ovo, preços, taxa de entrega, sinal, chave Pix e cardápio. Avisa quais receitas, quantidades e preços ainda falta conferir |

O endereço de Pedidos é `/cadastro`, e o de Produção é `/pedidos`: os nomes das telas mudaram, e os endereços ficaram.

## Arquitetura

```
Celular ou PC ──▶ Cloudflare Access (login) ──▶ Cloudflare Pages (HTML, CSS e JS)
                                                      │
                                                      ▼
                                          Pages Functions (/api/*)
                                                      │
                                                      ▼
                                                D1 (SQLite)
```

- **Sem framework e sem build.** As telas são HTML, CSS e JavaScript puros; o que está em `site/` é o que vai para o ar.
- **Regras em um lugar só.** Receitas, consumo e preços ficam no banco; a API, as telas e a predição leem de lá.
- **Internet ruim não duplica registro.** Pedidos, pagamentos, gastos, pessoas da fila e ovos extras levam uma chave única por envio. O rascunho do pedido fica guardado no aparelho.
- **Duas pessoas ao mesmo tempo.** Os registros que se editam têm uma versão. Quem tenta salvar por cima de uma mudança recebe um aviso, e nada é gravado.
- **Exclusão reversível no banco.** Pedido, pagamento e gasto excluídos são marcados, não apagados.
- **Predição sempre em dia.** A simulação roda no próprio aparelho, em segundo plano, com os pedidos do momento. O servidor só entrega contagens.

Serviços externos usados pelas telas: OpenStreetMap (imagens do mapa), Leaflet pelo unpkg, Google Fonts e links para o WhatsApp e o Google Maps.

## Modelo de predição

A pessoa informa quantos ovos espera vender, e o modelo responde quanto comprar:

1. **Ovos já vendidos** entram com o consumo exato.
2. **Ovos que faltam** são simulados 4 mil vezes. Cada simulação sorteia as proporções (Dirichlet, com as contagens de cada ano) e depois as quantidades (multinomial). Assim entram a incerteza sobre o gosto dos clientes e o acaso de cada venda.
3. A tela mostra o percentil escolhido: P75, P90 ou P95. No P90, por exemplo, o gasto ficou até aquele valor em 90% das simulações.

Anos mais antigos pesam menos, e o peso é escolhido testando o modelo contra os anos já encerrados.

**Limites.** Com os dados deste repositório só há um teste possível: prever 2025 a partir de 2024. Nele, o P90 cobriu 87% dos 23 itens e o P95, 91%. É pouco para generalizar, e o peso foi escolhido no mesmo teste. O modelo não prevê o total de vendas e erra mais em produtos novos.

O cálculo existe em duas versões: `site/predicao_calculo.js`, que a tela usa, e `scripts/predicao.py`, a referência em numpy. Um teste compara as duas; mudou uma, mude a outra.

## Rodar no seu computador

**Você precisa de:**
- Node 24 ou mais novo (testado no 26) e o `wrangler`: `npm install -g wrangler`. O projeto não tem outras dependências de JavaScript.
- Python 3 (testado no 3.13), só para os testes do modelo e a importação do histórico: `pip install -r requirements.txt`.

```bash
npm run banco                  # cria o banco local, com dados inventados, em .wrangler/dev
npm run dev -- --port 8788     # site + API em http://localhost:8788
```

Não é preciso ter conta na Cloudflare nem fazer login: em `localhost`, a API aceita o usuário fictício de `DEV_EMAIL`. Uma faixa amarela no topo lembra que é o site de teste. Rodar `npm run banco` de novo apaga o que foi cadastrado ali e volta aos dados iniciais.

**Opcional:** para ver o ponto de partida no mapa de Entregas, crie um arquivo `.dev.vars` na raiz (ele fica fora do git):

```
ORIGEM_LAT=-19.0
ORIGEM_LON=-45.0
```

### Testes

```bash
npm test                                   # API, telas e cálculo, em JavaScript
python -m unittest discover -s tests       # modelo de predição, inclusive Python × JavaScript
```

Os testes da API rodam as migrações de verdade num SQLite em memória; os das telas usam um navegador simulado. Nenhum acessa a internet nem o banco publicado.

## Publicar

O merge na `main` **não** publica o site. A ordem é:

```bash
# 1. só se houver migração nova: nos dois bancos, e sempre antes do site
wrangler d1 migrations apply pascoa --remote
wrangler d1 migrations apply pascoa-ficticio --remote

# 2. o site e a API
wrangler pages deploy --branch main
```

Variáveis do projeto no Cloudflare Pages, configuradas como secrets e nunca no `wrangler.toml`:

| Variável | Para quê |
|---|---|
| `ACCESS_TEAM_DOMAIN` | Domínio da equipe no Cloudflare Access |
| `ACCESS_AUD` | Código do aplicativo no Access. Sem ele e o domínio, a API recusa todo acesso |
| `ORIGEM_LAT`, `ORIGEM_LON` | Ponto de partida das entregas. Opcionais |

Mudou um secret, é preciso publicar de novo. O Access deve cobrir o domínio inteiro, inclusive as prévias.

## Organização do código

| Pasta | Conteúdo |
|---|---|
| `site/` | Telas. Cada uma tem `.html`, `.js` e `.css` próprios; `comum.js` e `styles.css` valem para todas |
| `site/_headers` | Cabeçalhos de segurança das telas |
| `functions/api/` | Rotas da API: o caminho do arquivo é o endereço. `_middleware.js` confere o login e escolhe o banco |
| `functions/_lib/` | Regras de negócio, validação e contas usadas pelas rotas |
| `db/` | Migrações, dados de teste e importação do histórico ([detalhes](db/README.md)) |
| `docs/api.md` | Contrato da API: rotas, formatos, erros e regras |
| `scripts/predicao.py` | Modelo de predição de referência |
| `scripts/enderecos_ibge.py` | Gera `site/enderecos.json` a partir da lista de endereços do IBGE (CNEFE, Censo 2022) |
| `data/historico/` | Vendas de 2024 e 2025, sem dados pessoais |
| `tests/` | Testes; `tests/apoio/` tem o banco em memória e o navegador simulado |

Os arquivos das telas maiores seguem a mesma divisão: funções puras, estado sem DOM (que os testes usam), HTML e, por último, a ligação com a página.

**Convenções:** código, comentários e commits em português; dinheiro em centavos; datas em `AAAA-MM-DD`; mudanças só por PR. As regras completas estão em [`CLAUDE.md`](CLAUDE.md).

## Privacidade e segurança

- **Sem dados pessoais no repositório.** Clientes e pedidos ficam só no banco; o histórico em `data/` não tem nome, telefone nem endereço, e os testes usam dados inventados.
- **Login conferido duas vezes.** O Cloudflare Access barra quem não é autorizado, e a API confere a assinatura do token em toda rota.
- **Mapa.** O OpenStreetMap recebe a região mostrada na tela, nunca nome nem endereço. A sugestão de local é procurada no próprio aparelho.
- **Entradas.** Todo valor recebido chega ao SQL como parâmetro, os textos têm limite de tamanho, e o que vai para a tela é escapado. Uma política de conteúdo (CSP) limita de onde a página carrega scripts.
- **Dados de teste separados.** O botão de dados de teste, no menu, usa outro banco, com dados inventados. Se ele não existir, a API dá erro em vez de usar o de verdade.

## Sobre o projeto

Projeto pessoal. O foco inicial foi a análise de dados e a modelagem probabilística; a interface e boa parte da implementação foram feitas com o Claude Code, também como experimento sobre a ferramenta.
