// Tela do financeiro: números, avisos e escape. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const tela = vm.runInNewContext(
  `${fonte("comum.js")}\n${fonte("financeiro.js")}\n({ htmlFinanceiro, htmlTemporadas })`, {});
const texto = html => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const BASE = {
  temporada: 2027, receita_centavos: 9300, recebido_centavos: 7000, a_receber_centavos: 3000, gastos_centavos: 8000,
  caixa_centavos: -1000, lucro_previsto_centavos: 1300,
  por_dia: [{ dia: null, pedidos: 2, ovos: 2, total_centavos: 9300, recebido_centavos: 7000, faltante_centavos: 3000 }],
  por_cidade: [{ cidade: null, pedidos: 2, total_centavos: 9300 }], por_recheio: [], por_metodo: [],
  gastos_por_categoria: [{ categoria: "Outros", total_centavos: 8000 }],
  devedores: [{ pedido_id: 2, cliente: "<b>Ana</b> & Cia", dia_entrega: null, faltante_centavos: 3000 }],
};

test("mostra o valor pago a mais, o caixa negativo e os nomes que faltam", () => {
  const html = tela.htmlFinanceiro(BASE), t = texto(html);
  assert.match(t, /inclui R\$ 7,00 pagos a mais/);
  assert.match(html, /class="negativo">-R\$\s10,00/);
  assert.match(t, /Não informado/);
  assert.match(t, /Sem dia combinado/);
  assert.match(t, /2 pedidos, média de R\$ 46,50/);
  assert.match(t, /Gastos -R\$ 80,00 — Sobra -R\$ 10,00 R\$ 13,00 Margem de lucro — 14%/);
  assert.ok(!html.includes("<b>Ana") && html.includes("&lt;b&gt;Ana&lt;/b&gt; &amp; Cia"));
});

test("temporada sem gasto avisa; temporada vazia não quebra", () => {
  assert.match(tela.htmlFinanceiro({ ...BASE, gastos_centavos: 0, gastos_por_categoria: [] }), /Nenhum gasto lançado em 2027/);
  const zeros = Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, Array.isArray(v) ? [] : k === "temporada" ? v : 0]));
  const html = tela.htmlFinanceiro(zeros);
  assert.match(html, /Ninguém deve nada/);
  assert.ok(!/NaN|Infinity|Nenhum gasto lançado/.test(html));
});

test("seletor vai da temporada mais recente até 2024", () => {
  assert.deepEqual(tela.htmlTemporadas(2027, 2026).match(/value="\d+"( selected)?/g),
    ['value="2027"', 'value="2026" selected', 'value="2025"', 'value="2024"']);
});
