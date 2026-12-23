// Tela de métricas: arredondamento, avisos e escape. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const tela = vm.runInNewContext(
  `${fonte("comum.js")}\n${fonte("metricas.js")}\n({ umaCasa, comUnidade, contagem, htmlMetricas, htmlDias })`, {});

const BASE = {
  temporada: 2027, dias: [], total_ovos: 1, total_pedidos: 1,
  status: [{ status: "a_fazer", quantidade: 1 }, { status: "feito", quantidade: 0 }, { status: "entregue", quantidade: 0 }],
  tipos: [{ nome: "Colher", quantidade: 1 }], recheios: [{ tipo_ovo: "Colher", nome: "Brigadeiro", quantidade: 0.5 }],
  chocolates: [], cascas: [], docinhos: [], receitas: [],
  ingredientes: [{ nome: "Leite Condensado", unidade: "lata", quantidade: 1.91 }], regras_assumidas: 0,
};

test("compra nunca é arredondada para baixo, nem para cima por erro de soma", () => {
  assert.equal(tela.umaCasa(1.91), "2,0");
  assert.equal(tela.umaCasa(1.81), "1,9");
  assert.equal(tela.umaCasa(0.01), "0,1");
  assert.equal(tela.umaCasa(0.1 + 0.2), "0,3");
  assert.equal(tela.umaCasa(1 / 3 + 1 / 3 + 1 / 3), "1,0");
  assert.equal(tela.umaCasa(1575), "1.575,0");
  assert.equal(tela.comUnidade(1.91, "lata"), "2,0 latas");
  assert.equal(tela.comUnidade(1.2, "colher"), "1,2 colher");
  assert.equal(tela.comUnidade(300, "g"), "300,0 g");
  assert.deepEqual([tela.contagem(3), tela.contagem(0.5)], ["3", "0,5"]);
});

test("avisa sobre receitas a confirmar só quando há", () => {
  assert.ok(!tela.htmlMetricas(BASE).includes("a confirmar"));
  assert.match(tela.htmlMetricas({ ...BASE, regras_assumidas: 2 }), /receitas a confirmar \(2 regras\)/);
  assert.match(tela.htmlMetricas({ ...BASE, total_ovos: 0 }), /Nenhum ovo/);
});

test("nomes são escapados e o dia escolhido não some da lista", () => {
  const mau = "<img src=x onerror=alert(1)>";
  const html = tela.htmlMetricas({ ...BASE,
    recheios: [{ tipo_ovo: "Colher", nome: mau, quantidade: 1 }], cascas: [{ nome: mau, quantidade: 1 }],
    ingredientes: [{ nome: mau, unidade: mau, quantidade: 1 }] });
  assert.ok(!html.includes("<img"));
  const dias = tela.htmlDias([{ dia: "2027-03-26", ovos: 1 }, { dia: null, ovos: 2 }], "2027-03-27");
  assert.match(dias, /sex 26\/03 · 1 ovo</);
  assert.match(dias, /value="sem">Sem dia combinado · 2 ovos/);
  assert.match(dias, /value="2027-03-27" selected>sáb 27\/03 · 0 ovos/);
});
