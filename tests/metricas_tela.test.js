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
  assert.equal(tela.umaCasa(1.91), "2");
  assert.equal(tela.umaCasa(1.81), "1,9");
  assert.equal(tela.umaCasa(0.01), "0,1");
  assert.equal(tela.umaCasa(0.1 + 0.2), "0,3");
  assert.equal(tela.umaCasa(1 / 3 + 1 / 3 + 1 / 3), "1");
  assert.equal(tela.umaCasa(1575), "1.575");
  assert.equal(tela.comUnidade(1.91, "lata"), "2 latas");
  assert.equal(tela.comUnidade(1.2, "colher"), "1,2 colher");
  assert.equal(tela.comUnidade(300, "g"), "300 g");
  assert.equal(tela.comUnidade(24730, "g"), "24,8 kg");
  assert.deepEqual([tela.contagem(3), tela.contagem(0.5)], ["3", "0,5"]);
});

test("avisa sobre receitas a confirmar só quando há", () => {
  assert.ok(!tela.htmlMetricas(BASE).includes("a confirmar"));
  assert.match(tela.htmlMetricas({ ...BASE, regras_assumidas: 2 }), /receitas a confirmar \(2 regras\)/);
  assert.match(tela.htmlMetricas({ ...BASE, total_ovos: 0 }), /Nenhum ovo/);
});

test("temporada passada não fala em comprar nem em conferir receitas", () => {
  const html = tela.htmlMetricas({ ...BASE, regras_assumidas: 2 }, { temporada: "2026", dia: "", status: "" });
  assert.match(html, /Receitas e ingredientes.*com as receitas de hoje/s);
  assert.doesNotMatch(html, /comprar|a fazer</);
  assert.match(tela.htmlMetricas(BASE, { temporada: "", dia: "", status: "" }), /O que fazer e comprar/);
});

test("nomes são escapados e o dia escolhido não some da lista", () => {
  const mau = "<img src=x onerror=alert(1)>";
  const html = tela.htmlMetricas({ ...BASE,
    recheios: [{ tipo_ovo: "Colher", nome: mau, quantidade: 1 }], cascas: [{ nome: mau, quantidade: 1 }],
    ingredientes: [{ nome: mau, unidade: mau, quantidade: 1 }] });
  assert.ok(!html.includes("<img"));
  const dias = tela.htmlDias([{ dia: "2027-03-26", ovos: 1 }, { dia: null, ovos: 2 }], "2027-03-27");
  assert.match(dias, /2027-03-26&quot;,1\],\[&quot;sem&quot;,2\],\[&quot;2027-03-27&quot;,0\]/);
  assert.match(dias, /<strong>sáb 27\/03<\/strong><span>0 ovos/);
});

test("ingredientes em subseções, na ordem da compra; os desconhecidos não somem", () => {
  const nomes = ["Tortuguita", "Nutella", "Creme de Leite", "Novo <b>", "Chocolate Branco", "Leite Condensado", "Morango", "Chocolate Blend"];
  const html = tela.htmlMetricas({ ...BASE, ingredientes: nomes.map(nome => ({ nome, unidade: "un", quantidade: 1 })) });
  const lista = html.slice(html.indexOf('class="ingredientes"'));
  assert.deepEqual([...lista.matchAll(/<h4>([^<]+)|<li><span>([^<]+)/g)].map(m => m[1] ?? m[2]), ["Chocolate", "Chocolate Blend", "Chocolate Branco",
    "Recheio", "Leite Condensado", "Creme de Leite", "Nutella", "Toppings", "Morango", "Tortuguita", "Outros", "Novo &lt;b&gt;"]);
});

test("todo ingrediente do catálogo está em uma subseção", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "0002_catalogo.sql"), "utf8");
  const nomes = [...sql.match(/INSERT INTO ingredientes [^;]+/)[0].matchAll(/\(\s*\d+, '([^']+)'/g)].map(m => m[1]);
  assert.equal(nomes.length, 17);
  assert.doesNotMatch(tela.htmlMetricas({ ...BASE, ingredientes: nomes.map(nome => ({ nome, unidade: "un", quantidade: 1 })) }), /<h4>Outros/);
});
