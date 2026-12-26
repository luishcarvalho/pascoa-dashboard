# Páscoa Dashboard

Gestão de encomendas de ovos de Páscoa: cadastro pelo celular, produção, entregas, finanças e uma predição bayesiana de quanto comprar de cada ingrediente. Feito para resolver um problema real de uma produção artesanal.

> **Situação:** versão de 2027 em desenvolvimento, ainda não publicada. Ela substitui a de 2026, que lia uma planilha e publicava páginas estáticas.

## O problema

Produzir ovos de Páscoa exige comprar ingredientes antes de saber a demanda. Comprar de menos é perder venda; comprar demais é desperdício. Também é difícil saber quanto trabalho cada dia vai exigir. E os pedidos chegam pelo WhatsApp, então o cadastro precisa ser rápido no celular e aguentar internet ruim.

## Telas

| Tela | O que faz |
|---|---|
| **Pedidos** | Lista com filtro por dia, busca e totais. O pedido abre num resumo só de leitura, com a edição à parte. Pedido novo em poucos toques, preço sugerido, pagamentos e confirmação pronta para o WhatsApp |
| **Produção** | Ovos do dia por cidade e turno, com status de cada um e impressão para a cozinha |
| **Entregas** | Entregas do dia por turno, com mapa sempre aberto (cor do turno e quantidade de ovos em cada pin), detalhes do pedido ao tocar no pin ou no cartão, local marcado uma vez por endereço (com sugestão pela lista de endereços do IBGE), contato e aviso de valor a receber |
| **Pronta entrega** | Fila por ordem de chegada para os ovos prontos sem dono: extras e de pedidos cancelados |
| **Métricas** | Recheios, chocolates, docinhos, receitas e ingredientes dos pedidos feitos |
| **Financeiro** | Receita, recebido, a receber, gastos, caixa e quem deve |
| **Gastos** | Lançamento e correção de compras |
| **Predição** | Quanto comprar para uma meta de ovos, com a margem de segurança escolhida |
| **Parâmetros** | Receitas e rendimento, quantidade por ovo, preços, taxa de entrega, sinal e cardápio |

## Arquitetura

```
Celular ──▶ Cloudflare Access (login) ──▶ Cloudflare Pages (HTML, CSS e JS)
                                                │
                                                ▼
                                    Pages Functions (/api/*)
                                                │
                                                ▼
                                          D1 (SQLite)
```

- **Sem framework e sem build.** As telas são HTML, CSS e JavaScript puros.
- **Regras em um lugar só.** Receitas e consumo ficam no banco; a API, as telas e a predição leem de lá.
- **Predição sempre em dia.** A simulação roda no próprio aparelho, em segundo plano, com os pedidos do momento. O servidor só entrega contagens.
- **Internet ruim não duplica pedido.** Cada envio leva uma chave única, e o rascunho fica guardado no aparelho.
- **Duas pessoas ao mesmo tempo.** Cada registro tem uma versão; quem salva por cima de uma mudança recebe um aviso.
- **Privacidade.** Nenhum dado de cliente fica no repositório; o histórico em `data/` é anônimo.

O contrato da API está em [`docs/api.md`](docs/api.md) e o banco em [`db/README.md`](db/README.md).

## Modelo de predição

A usuária informa quantos ovos espera vender. O modelo responde quanto comprar:

1. **Ovos já vendidos** entram com o consumo exato.
2. **Ovos que faltam** são simulados 4 mil vezes. Cada simulação sorteia as proporções (Dirichlet, com as contagens de cada ano) e depois as quantidades (multinomial). Assim entram a incerteza sobre o gosto dos clientes e o acaso de cada venda.
3. A tela mostra o percentil escolhido: P75, P90 ou P95.

Anos mais antigos pesam menos, e o peso é escolhido testando o modelo contra os anos já encerrados.

**Limites.** Com os dados deste repositório só há um teste possível: prever 2025 a partir de 2024. Nele, o P90 cobriu 87% dos 23 itens e o P95, 91%. É pouco para generalizar, e o peso foi escolhido no mesmo teste. O modelo não prevê o total de vendas e erra mais em produtos novos.

## Desenvolvimento

Requer Node (com `wrangler` instalado). Os testes do modelo e a importação usam Python com `numpy`.

```bash
npm run banco                  # banco local com dados de teste
npm run dev -- --port 8788     # site + API em http://localhost:8788
npm test                       # testes de JavaScript
python -m unittest discover -s tests
```

| Pasta | Conteúdo |
|---|---|
| `site/` | Telas |
| `functions/` | API |
| `db/` | Migrações, dados de teste e importação do histórico |
| `scripts/` | Modelo de predição em Python, usado para conferir o da tela, e gerador da lista de endereços (`site/enderecos.json`; fonte: IBGE, CNEFE, Censo 2022) |
| `data/historico/` | Vendas de 2024 e 2025, sem dados pessoais |
| `tests/` | Testes |

## Sobre o projeto

Projeto pessoal. O foco inicial foi a análise de dados e a modelagem probabilística; a interface e boa parte da implementação foram feitas com o Claude Code, também como experimento sobre a ferramenta.
