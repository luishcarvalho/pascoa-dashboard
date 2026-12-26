// Sugestão do local pela lista do IBGE. Lista e endereços inventados.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const site = n => path.join(__dirname, "..", "site", n);
const FONTE = ["comum.js", "sugestao.js", "local.js"].map(n => fs.readFileSync(site(n), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v));
const LISTA = {
  "RUA CAPITAO MODELO": [[100, -10, -20], [118, -10.001, -20], [300, -10.002, -20, 1]],
  "RUA MODELINO": [[10, -11, -21]], "TRAVESSA MODELINO": [[12, -11.1, -21]],
  "RUA GOIANIA MODELO": [[5, -14, -24]], "RUA SETE DE SETEMBRO": [[120, -12, -22]],
  "RUA PADRE LUIS": [[50, -13, -23]], "RUA PADRE LUIZ": [[52, -13, -23.0001]],
};
const contexto = fetch => { const ctx = vm.createContext({ fetch }); vm.runInContext(FONTE, ctx); return ctx; };
const ctx = contexto();
const procurar = t => limpo(ctx.procurarNaLista(LISTA, t));
const achar = t => procurar(t).sugestoes.map(s => `${s.nome}, ${s.numero}`);

test("separa rua e número", () => {
  const s = t => limpo(ctx.separarEndereco(t)).map(x => [x.antes, x.numero])[0];
  assert.deepEqual(s("Rua Modelo, 118 casa B"), ["Rua Modelo", 118]);
  assert.deepEqual(s("Rua Modelo nº 118, apto 2"), ["Rua Modelo", 118]);
  assert.deepEqual(s("Rua Modelo número 118"), ["Rua Modelo", 118]);
  assert.deepEqual(s("Rua Modelo 118A"), ["Rua Modelo", 118]);
  assert.deepEqual(s("Rua 7 de Setembro, 120"), ["Rua 7 de Setembro", 120]);
  assert.deepEqual(s("Rua 15, 200"), ["Rua 15", 200]);
  assert.deepEqual(s("Loja 2, Rua Modelo, 118"), ["Loja 2, Rua Modelo", 118]);
  for (const t of [null, "", "Rua Modelo", "118", "Rua Modelo, 0"]) assert.equal(s(t), undefined, t);
});

test("acha a rua com abreviação, acento, grafia parecida e erro de digitação", () => {
  for (const t of ["Rua Capitão Modelo, 118", "r. cap. modelo 118", "Capitão Modelo, 118", "Rua Capitao Modlo, 118"]) assert.deepEqual(achar(t), ["Rua Capitao Modelo, 118"], t);
  assert.deepEqual(achar("Rua 7 de Setembro, 120"), ["Rua Sete de Setembro, 120"]);
  assert.deepEqual(procurar("Rua Inexistente, 118"), { situacao: "sem_rua", sugestoes: [] });
  assert.deepEqual(limpo(ctx.procurarNaLista({ "RUA A": [[5, -10, -20]], "RUA B": [[5, -11, -20]] }, "Rua A, 5")).sugestoes.map(s => s.nome), ["Rua A"]);
});

test("comércio, bairro e referência em volta do endereço não atrapalham", () => {
  for (const t of ["Posto Exemplo Rua Capitão Modelo, 118", "Posto Exemplo - R. Capitão Modelo, 118", "Loja 2, Rua Capitão Modelo, 118", "Rua Capitão Modelo, Centro, 118",
    "Rua Capitão Modelo 118, Posto Exemplo", "Posto Exemplo Capitão Modelo 118", "Rua Capitão Modelo Posto Exemplo 118", "Posto Exemplo, Rua Capitao Modlo, 118"])
    assert.deepEqual(achar(t), ["Rua Capitao Modelo, 118"], t);
  assert.deepEqual(achar("Posto Goiânia Modelo, Rua Inexistente, 5"), [], "o nome do comércio não vale como rua");
});

test("mesmo nome em rua e travessa: o tipo escrito decide; sem ele, o número; sem os dois, mostra ambas", () => {
  assert.deepEqual(achar("Rua Modelino, 12"), ["Rua Modelino, 10"]);
  assert.deepEqual(achar("Modelino, 12"), ["Travessa Modelino, 12"]);
  assert.deepEqual(achar("Modelino, 13"), ["Travessa Modelino, 12", "Rua Modelino, 10"]);
});

test("a mesma rua com duas grafias vira uma sugestão, com o número mais próximo", () => {
  assert.deepEqual(achar("Rua Padre Luiz, 50"), ["Rua Padre Luis, 50"]);
  assert.deepEqual(achar("Rua Padre Luis, 52"), ["Rua Padre Luiz, 52"]);
});

test("a janela diz com clareza se achou, se o número é outro, se falta o número ou se não achou", () => {
  const h = (t, usada) => ctx.htmlAchados(ctx.procurarNaLista(LISTA, t), usada);
  assert.match(h("Rua Capitão Modelo, 118"), /✓ Encontrado[\s\S]*Rua Capitao Modelo, 118[\s\S]*Ver no mapa/);
  assert.match(h("Rua Capitão Modelo, 118", 0), /aria-pressed="true"[\s\S]*No mapa/);
  assert.match(h("Rua Capitão Modelo, 200"), /mas não o número[\s\S]*Rua Capitao Modelo, 118<small>número mais próximo/);
  assert.match(h("Rua Capitão Modelo"), /Escreva a rua e o número/);
  assert.match(h("Rua Inexistente, 118"), /Não encontrado/);
  assert.equal(procurar("Rua Capitão Modelo, 300").sugestoes[0].duvida, true);
  assert.doesNotMatch(ctx.htmlAchados({ situacao: "achou", sugestoes: [{ nome: "<img>", numero: 1, pedido: 1 }] }), /<img>/);
});

test("a lista só aparece para Dores", () => {
  const alvo = { cliente: "A", endereco: "B", link: "x", ponto: null, rua: '"><img>', cidade: "Dores" };
  const h = ctx.htmlLocal(alvo), outra = ctx.htmlLocal({ ...alvo, cidade: "Divinópolis" });
  assert.match(h, /data-aba="ibge" aria-pressed="true"[\s\S]*data-painel="google" hidden/);
  assert.doesNotMatch(h, /<img>/);
  assert.doesNotMatch(outra, /IBGE|data-aba|data-painel="google" hidden/);
});

test("a lista é baixada uma vez; se falhar, tenta de novo", async () => {
  let pedidos = 0;
  const c = contexto(async () => ({ ok: ++pedidos > 1, json: async () => LISTA }));
  await assert.rejects(c.carregarEnderecos());
  await c.carregarEnderecos();
  await c.carregarEnderecos();
  assert.equal(pedidos, 2);
});

test("lista do site: formato certo e posições dentro da região", () => {
  const lista = JSON.parse(fs.readFileSync(site("enderecos.json"), "utf8")), pontos = Object.values(lista).flat();
  assert.ok(pontos.length > 5000);
  for (const [n, lat, lon] of pontos) assert.ok(Number.isInteger(n) && n > 0 && lat > -20 && lat < -19 && lon > -46.2 && lon < -45, `${n} ${lat} ${lon}`);
});
