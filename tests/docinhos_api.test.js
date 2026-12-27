// Docinhos por quantidade: gravação, consumo, pronta entrega e predição. Migração 0014.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chamar, criarD1, criarEnv } from "./apoio/api.js";
import * as pedidos from "../functions/api/pedidos/index.js";
import * as pedido from "../functions/api/pedidos/[id].js";
import * as catalogo from "../functions/api/catalogo.js";
import * as metricas from "../functions/api/metricas.js";
import * as predicao from "../functions/api/predicao.js";
import * as fila from "../functions/api/fila/index.js";

const OVO = { tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, infantil: 0 };
const vazio = () => criarEnv({ DB: criarD1({ seed: false }) });
const criar = (env, itens) => chamar(env, pedidos, "POST", "/api/pedidos", { corpo: {
  chave_envio: randomUUID(), temporada: 2027, cliente: { nome: "Ana Exemplo" }, modalidade: "retirada", itens, pagamentos: [] } });
const alterar = (env, p, itens) => chamar(env, pedido, "PATCH", `/api/pedidos/${p.id}`, { params: { id: String(p.id) }, corpo: { versao: p.versao, itens } });

test("catálogo traz as unidades e a sugestão de cada recheio, com as quantidades de Parâmetros", async () => {
  const c = (await chamar(criarEnv(), catalogo, "GET", "/api/catalogo")).corpo;
  assert.deepEqual(c.docinho_unidades.map(u => u.nome), ["Brigadeiro", "Ninho", "Morango", "Ferrero Rocher", "Tortuguita", "Bala Fini", "Marshmallow"]);
  const sugestao = nome => c.docinhos.find(d => d.id === c.recheios.find(r => r.nome === nome).docinho_id)?.quantidades;
  assert.deepEqual(sugestao("Brigadeiro"), { 1: 6, 3: 3 });
  assert.deepEqual(sugestao("Kids"), { 1: 3, 5: 1, 6: 2, 7: 2 });
  assert.equal(sugestao("Prestígio"), undefined);
  assert.deepEqual(c.inativos.docinhos.find(d => d.id === 9).quantidades, { 3: 5 });
});

test("grava, altera e valida as quantidades; zero sai da conta", async () => {
  const env = vazio();
  const r = await criar(env, [{ ...OVO, docinhos: { 1: 6, 3: 3, 4: 0 } }, { ...OVO, docinhos: {} }]);
  assert.equal(r.status, 201);
  const p = r.corpo.pedido;
  assert.deepEqual(p.itens.map(i => [i.docinhos, i.docinho_id]), [[{ 1: 6, 3: 3 }, null], [{}, null]]);
  // Igual ao gravado não conta como mudança do ovo.
  const outro = (await alterar(env, p, [{ id: p.itens[0].id, docinhos: { 1: 6, 4: 1 } }, { id: p.itens[1].id }])).corpo.pedido;
  assert.deepEqual(outro.itens.map(i => i.docinhos), [{ 1: 6, 4: 1 }, {}]);
  for (const docinhos of [{ 99: 1 }, { 1: -1 }, { 1: 1.5 }, { 1: 100 }, { 1: "2" }, { x: 1 }, [1], "a"]) {
    const ruim = await criar(env, [{ ...OVO, docinhos }]);
    assert.deepEqual([ruim.status, Object.keys(ruim.corpo.erro.campos)], [400, ["itens.0.docinhos"]], JSON.stringify(docinhos));
  }
});

test("ovo antigo: mudar as quantidades tira o combinado; sem mexer nele, fica igual", async () => {
  const env = criarEnv(), ler = async () => (await chamar(env, pedido, "GET", "/api/pedidos/1", { params: { id: "1" } })).corpo.pedido;
  let p = await ler();
  p = (await alterar(env, p, [{ id: 1, observacao: "x" }, { id: 2 }])).corpo.pedido;
  assert.deepEqual([p.itens[0].docinho_id, p.itens[0].docinhos], [2, null]);
  p = (await alterar(env, p, [{ id: 1, docinhos: { 1: 7 } }, { id: 2 }])).corpo.pedido;
  assert.deepEqual([p.itens[0].docinho_id, p.itens[0].docinhos], [null, { 1: 7 }]);
});

test("o consumo usa a quantidade de cada ovo", async () => {
  const env = vazio();
  await criar(env, [{ ...OVO, docinhos: { 1: 6, 3: 3 } }, { ...OVO, docinhos: { 1: 4, 4: 2 } }]);
  const m = (await chamar(env, metricas, "GET", "/api/metricas")).corpo;
  assert.deepEqual(m.docinhos, [{ nome: "Brigadeiro", quantidade: 10 }, { nome: "Morango", quantidade: 3 }, { nome: "Ferrero Rocher", quantidade: 2 }]);
  assert.ok(Math.abs(m.receitas.find(r => r.nome === "Docinho de Brigadeiro").quantidade - 0.5) < 1e-9);
  assert.equal(m.ingredientes.find(i => i.nome === "Ferrero Rocher").quantidade, 2);
  assert.equal(m.regras_assumidas, 3); // recheio, chocolate e a receita do docinho
});

test("pedido cancelado e venda do ovo pronto levam as quantidades", async () => {
  const env = vazio(), docinhos = { 1: 5, 4: 2 };
  const p = (await criar(env, [{ ...OVO, docinhos }])).corpo.pedido;
  env.DB.sqlite.exec("UPDATE itens SET status = 'feito'");
  assert.equal((await chamar(env, pedido, "DELETE", `/api/pedidos/${p.id}?versao=${p.versao}`, { params: { id: String(p.id) } })).status, 204);
  const [ovo] = (await chamar(env, fila, "GET", "/api/fila")).corpo.ovos;
  assert.deepEqual(ovo.docinhos, docinhos);
  const venda = await criar(env, [{ ovo_pronto_id: ovo.id }]);
  assert.deepEqual([venda.status, venda.corpo.pedido.itens[0].docinhos], [201, docinhos]);
});

test("predição: composição igual à de um combinado ativo conta como ele; a diferente vira opção própria", async () => {
  const env = vazio();
  await criar(env, [{ ...OVO, docinhos: { 1: 7 } }, { ...OVO, docinhos: { 1: 6, 4: 1 } }, { ...OVO, docinhos: { 1: 6, 4: 1 } }, { ...OVO, docinhos: {} }]);
  const { entrada } = (await chamar(env, predicao, "GET", "/api/predicao")).corpo;
  assert.deepEqual(entrada.escolhas.filter(e => e.alvo === "docinho").map(e => [e.id1, e.quantidade]).sort((a, b) => a[0] - b[0]),
    [[null, 1], [2, 1], [1000001, 2]]);
  assert.equal(entrada.opcoes.filter(o => o.alvo === "docinho" && o.id > 1000).length, 1);
  assert.equal(entrada.consumo.find(c => c.alvo_id === 1000001 && c.tipo_ovo === "Colher" && c.item === "ingrediente" && c.id === 11).quantidade, 1);
});
