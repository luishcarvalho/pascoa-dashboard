<p align="center">
  <img src="docs/img/logo.svg" width="128" alt="Logo: um coelho em forma de ovo, com um histograma na barriga">
</p>

<h1 align="center">Páscoa Dashboard</h1>

<p align="center">
  Gestão de encomendas de ovos de Páscoa, do pedido no WhatsApp à entrega,<br>
  com previsão bayesiana de quanto comprar de cada ingrediente.
</p>

<p align="center">
  <img src="docs/img/tecnologias.svg" height="34" alt="JavaScript puro, Cloudflare Pages e D1, Python e NumPy">
</p>

<p align="center">
  <img src="docs/img/painel.gif" width="100%" alt="Telas de métricas, financeiro, gastos, predição e entregas, com dados inventados">
</p>

Uma produção artesanal vende quase tudo em uma semana, com combinações diferentes de recheio, casca, chocolate e docinho. Este sistema organiza essa semana e responde à pergunta mais difícil: **quanto comprar antes de saber o que os clientes vão pedir?**

Está no ar e em uso para a Páscoa de 2027. O site exige login; as imagens daqui usam dados inventados, e dá para [rodar tudo no seu computador](#rodar-no-seu-computador).

## O que ele resolve

| Problema | Solução |
|---|---|
| Comprar de menos perde venda; comprar demais é desperdício | Simulação com as vendas de anos anteriores e a margem de segurança escolhida por quem compra |
| Os pedidos chegam pelo WhatsApp | Cadastro feito para o celular, com preço sugerido e mensagem de confirmação pronta |
| A internet falha no meio do cadastro | O rascunho fica no aparelho, e reenviar não duplica o registro |
| Duas pessoas editam o mesmo pedido | Quem salvaria por cima da mudança do outro recebe um aviso, e nada é gravado |

## Telas

<p align="center">
  <img src="docs/img/celular.png" width="100%" alt="Pedidos, Produção e Entregas no celular, com dados inventados">
</p>

- **Pedidos:** cadastro, busca, pagamentos e quanto falta receber.
- **Produção:** ovos do dia por cidade e turno, com folha impressa para a cozinha.
- **Entregas:** mapa e lista do dia, com o que falta entregar em cada ponto.
- **Pronta entrega:** fila por ordem de chegada para os ovos extras ou de pedidos cancelados.
- **Métricas, Financeiro e Gastos:** o que vende mais, receita, caixa e quem deve.
- **Predição:** lista de compras para uma meta de ovos.
- **Parâmetros:** receitas, quantidades, preços e cardápio, sem mexer no código.

## Como a predição funciona

Quem usa informa quantos ovos espera vender. O modelo responde quanto comprar:

1. **O que já foi vendido** entra com o consumo exato das receitas.
2. **O que falta vender** é simulado 4 mil vezes. Cada simulação sorteia as preferências dos clientes (Dirichlet, a partir das vendas de cada ano) e depois os pedidos (multinomial).
3. **A compra sugerida** é um percentil dessas simulações. No P90, a quantidade bastou em 90% delas.

Anos mais antigos pesam menos. O peso é escolhido testando o modelo contra os anos já encerrados.

### Teste com dados reais

Prevendo 2025 (127 ovos) só com as vendas de 2024 (81 ovos), a compra no P90 teria bastado para **20 dos 23 itens**, entre ingredientes e receitas. O gráfico mostra os ingredientes que já eram usados em 2024:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/teste-2025-dark.svg">
  <img src="docs/img/teste-2025-light.svg" width="100%" alt="Gasto real de 2025 comparado com a compra sugerida no P90, por ingrediente. Nenhum dos 12 passou da sugestão.">
</picture>

**Onde ele erra.** Os três itens que faltariam foram Chocolate Blend, Ferrero Rocher e recheio de Brigadeiro. Os dois primeiros não foram usados em 2024, e o histórico não tinha como antecipá-los. O Chocolate Preto mostra o erro oposto: seria comprado e não foi usado.

**Limites.** Esse é o único teste possível com os dados do repositório, e o peso dos anos foi escolhido nele mesmo, então o resultado tende a ser otimista. O modelo também não prevê o total de vendas: a meta é de quem usa.

O cálculo roda no navegador, em [`predicao_calculo.js`](site/predicao_calculo.js). A versão de referência é em NumPy, em [`predicao.py`](scripts/predicao.py), e um teste automático compara as duas.

## Arquitetura

```mermaid
flowchart TB
  A[Celular ou computador] --> B[Cloudflare Access: login]
  B --> C[Cloudflare Pages: telas]
  B --> D[Pages Functions: API]
  D --> E[(D1: SQLite)]
```

- **Sem framework e sem build.** O que está em `site/` é o que vai para o ar, e o JavaScript não tem dependências para instalar.
- **Uma fonte só para as regras.** Receitas, consumo e preços ficam no banco; a API, as telas e a predição leem de lá.
- **Login conferido duas vezes.** O Cloudflare Access barra quem não é autorizado, e a API confere a assinatura do token em toda rota.
- **Predição no próprio aparelho.** O servidor só entrega contagens; a simulação roda no navegador, em segundo plano.
- **Exclusão reversível.** Pedidos, pagamentos e gastos excluídos são marcados no banco, não apagados.
- **Mais de 400 testes.** Os da API rodam as migrações de verdade em um SQLite em memória; os das telas usam um navegador simulado.

## Privacidade

O repositório não tem dados pessoais. Clientes e pedidos ficam só no banco, o histórico em `data/` não tem nome, telefone nem endereço, e os testes usam dados inventados. O mapa recebe a região mostrada na tela, nunca nome nem endereço.

## Rodar no seu computador

Você precisa do Node 24 ou mais novo e do `wrangler` (`npm install -g wrangler`). Não é preciso ter conta na Cloudflare nem fazer login.

```bash
npm run banco                  # cria o banco local, com dados inventados
npm run dev -- --port 8788     # site e API em http://localhost:8788
npm test                       # testes da API, das telas e do cálculo
```

Para os testes do modelo, com Python 3:

```bash
pip install -r requirements.txt
python -m unittest discover -s tests
```

## Documentação

- [Desenvolvimento](docs/desenvolvimento.md): organização do código, testes, segurança e publicação
- [Contrato da API](docs/api.md): rotas, formatos, erros e regras
- [Banco de dados](db/README.md): migrações, dados de teste e importação do histórico

## Sobre o projeto

Projeto pessoal de [Luís Henrique](https://github.com/luishcarvalho). O foco inicial foi a análise de dados e a modelagem probabilística; a interface e boa parte da implementação foram feitas com o Claude Code, também como experimento sobre a ferramenta.
