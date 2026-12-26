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
  "RUA SETE DE SETEMBRO": [[120, -12, -22]],
  "RUA PADRE LUIS": [[50, -13, -23]], "RUA PADRE LUIZ": [[52, -13, -23.0001]],
};
const contexto = fetch => { const ctx = vm.createContext({ fetch }); vm.runInContext(FONTE, ctx); return ctx; };
const ctx = contexto();
const achar = t => limpo(ctx.sugerirLocais(LISTA, t)).map(s => `${s.nome}, ${s.numero}`);

test("separa rua e número", () => {
  const s = t => limpo(ctx.separarEndereco(t));
  assert.deepEqual(s("Rua Modelo, 118 casa B"), { rua: "Rua Modelo", numero: 118 });
  assert.deepEqual(s("Rua Modelo nº 118, apto 2"), { rua: "Rua Modelo", numero: 118 });
  assert.deepEqual(s("Rua Modelo 118A"), { rua: "Rua Modelo", numero: 118 });
  assert.deepEqual(s("Rua 7 de Setembro, 120"), { rua: "Rua 7 de Setembro", numero: 120 });
  assert.deepEqual(s("Rua 15, 200"), { rua: "Rua 15", numero: 200 });
  for (const t of [null, "", "Rua Modelo", "118", "Rua Modelo, 0"]) assert.equal(s(t), null, t);
});

test("acha a rua com abreviação, acento, grafia parecida e erro de digitação", () => {
  for (const t of ["Rua Capitão Modelo, 118", "r. cap. modelo 118", "Modelo, 118", "Rua Capitao Modlo, 118"]) assert.deepEqual(achar(t), ["Rua Capitao Modelo, 118"], t);
  assert.deepEqual(achar("Rua 7 de Setembro, 120"), ["Rua Sete de Setembro, 120"]);
  assert.deepEqual(achar("Rua Inexistente, 118"), []);
  assert.deepEqual(limpo(ctx.sugerirLocais({ "RUA A": [[5, -10, -20]], "RUA B": [[5, -11, -20]] }, "Rua A, 5")).map(s => s.nome), ["Rua A"]);
});

test("mesmo nome em rua e travessa: o tipo escrito decide; sem ele, mostra as duas", () => {
  assert.deepEqual(achar("Travessa Modelino, 12"), ["Travessa Modelino, 12"]);
  assert.deepEqual(achar("Modelino, 12"), ["Travessa Modelino, 12", "Rua Modelino, 10"]);
});

test("a mesma rua com duas grafias vira uma sugestão, com o número mais próximo", () => {
  assert.deepEqual(achar("Rua Padre Luiz, 50"), ["Rua Padre Luis, 50"]);
  assert.deepEqual(achar("Rua Padre Luis, 52"), ["Rua Padre Luiz, 52"]);
});

test("número que falta: vizinho próximo, avisando; longe demais, nada", () => {
  const [s] = limpo(ctx.sugerirLocais(LISTA, "Rua Capitão Modelo, 125"));
  assert.deepEqual([s.numero, s.pedido], [118, 125]);
  assert.match(ctx.htmlSugestoes([s]), /Rua Capitao Modelo, 118 \(não achei o 125\)/);
  assert.deepEqual(achar("Rua Capitão Modelo, 200"), []);
  assert.equal(ctx.sugerirLocais(LISTA, "Rua Capitão Modelo, 300")[0].duvida, true);
});

test("só baixa a lista para Dores; se falhar, tenta de novo na próxima", async () => {
  let pedidos = 0;
  const c = contexto(async () => ({ ok: ++pedidos > 1, json: async () => LISTA }));
  const buscar = (rua, cidade) => { c.alvo = { rua, cidade }; return vm.runInContext("buscarSugestoes(alvo)", c); };
  assert.equal(await buscar("Rua Capitão Modelo, 118", "Divinópolis"), null);
  assert.equal(await buscar("Rua Capitão Modelo", "Dores"), null);
  assert.equal(pedidos, 0);
  await assert.rejects(buscar("Rua Capitão Modelo, 118", "Dores"));
  assert.equal((await buscar("Rua Capitão Modelo, 118", "Dores")).length, 1);
  await buscar("Rua Capitão Modelo, 118", "Dores");
  assert.equal(pedidos, 2);
});

test("a janela escapa o que vem da lista e diz quando não achou", () => {
  assert.doesNotMatch(ctx.htmlSugestoes([{ nome: "<img>", numero: 1, pedido: 1 }]), /<img>/);
  assert.match(ctx.htmlSugestoes([]), /não está na lista/);
  assert.equal(ctx.htmlSugestoes(null), "");
});

test("lista do site: formato certo e posições dentro da região", () => {
  const lista = JSON.parse(fs.readFileSync(site("enderecos.json"), "utf8")), pontos = Object.values(lista).flat();
  assert.ok(pontos.length > 5000);
  for (const [n, lat, lon] of pontos) assert.ok(Number.isInteger(n) && n > 0 && lat > -20 && lat < -19 && lon > -46.2 && lon < -45, `${n} ${lat} ${lon}`);
});
