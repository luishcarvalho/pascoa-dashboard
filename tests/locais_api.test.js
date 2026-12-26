// Posição das entregas: marcar, lembrar no mesmo endereço e abrir link curto. Contrato em docs/api.md. Dados fictícios.
import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as local from "../functions/api/pedidos/[id]/local.js";
import * as pedido from "../functions/api/pedidos/[id].js";
import * as rotas from "../functions/api/rotas.js";
import * as link from "../functions/api/rotas/link.js";

const RUA = { endereco_entrega: "Rua Fictícia 10", cidade: "Cidade Teste" };
const marcar = (env, id, corpo) => chamar(env, local, "PUT", `/api/pedidos/${id}/local`, { corpo, params: { id: String(id) } });
const entregas = async (env, dia) => (await chamar(env, rotas, "GET", `/api/rotas?dia=${dia}`)).corpo.entregas;
const novo = (env, id, extra = {}) => {
  const p = { cliente_id: 1, endereco_entrega: "rua ficticia, 10", cidade: "CIDADE TESTE", ...extra };
  env.DB.sqlite.prepare(`INSERT INTO pedidos (id, temporada, dia_entrega, modalidade, cliente_id, endereco_entrega, cidade)
    VALUES (?, 2027, '2027-03-27', 'entrega', ?, ?, ?)`).run(id, p.cliente_id, p.endereco_entrega, p.cidade);
};

test("marcada uma vez, a posição vale para o cliente naquele endereço, inclusive em pedido futuro", async () => {
  const env = criarEnv();
  novo(env, 30);
  novo(env, 31, { endereco_entrega: "Outra Rua 5" });
  novo(env, 32, { cliente_id: 2 });
  const r = await marcar(env, 1, { ...RUA, lat: -19.12345678, lon: -45.5 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, { lat: -19.123457, lon: -45.5, pedidos: [1, 5, 30] }); // o 5 é de 2026
  novo(env, 33); // depois de marcar
  const dia = await entregas(env, "2027-03-27");
  assert.deepEqual(Object.fromEntries(dia.map(x => [x.pedido_id, x.lat])), { 30: -19.123457, 31: null, 32: null, 33: -19.123457 });
  assert.ok(!("cliente_id" in dia[0]));
  assert.equal(env.DB.sqlite.prepare("SELECT lat FROM clientes WHERE id = 1").get().lat, -19.123457);
});

test("corrigir e apagar valem para todos do lugar; a versão do pedido não muda", async () => {
  const env = criarEnv();
  novo(env, 30);
  const versao = () => env.DB.sqlite.prepare("SELECT versao FROM pedidos WHERE id = 1").get().versao;
  const antes = versao();
  await marcar(env, 1, { ...RUA, lat: -19, lon: -45 });
  await marcar(env, 30, { endereco_entrega: "rua ficticia, 10", cidade: "CIDADE TESTE", lat: -19.5, lon: -45.5 });
  assert.equal((await entregas(env, "2027-03-26"))[0].lat, -19.5);
  await marcar(env, 1, { ...RUA, lat: null, lon: null });
  assert.equal((await entregas(env, "2027-03-27"))[0].lat, null);
  assert.equal(versao(), antes);
});

test("posição de 2026 no cadastro do cliente serve ao pedido novo; endereço novo pede outra", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE clientes SET lat = -19.4, lon = -45.4 WHERE id = 1");
  assert.equal((await entregas(env, "2027-03-26"))[0].lat, -19.4);
  const { versao } = (await chamar(env, pedido, "GET", "/api/pedidos/1", { params: { id: "1" } })).corpo.pedido;
  await chamar(env, pedido, "PATCH", "/api/pedidos/1", { params: { id: "1" }, corpo: { versao, endereco_entrega: "Rua Nova 1" } });
  assert.equal((await entregas(env, "2027-03-26"))[0].lat, null);
});

test("sem endereço, a posição é só daquele pedido", async () => {
  const env = criarEnv();
  novo(env, 30, { endereco_entrega: null });
  novo(env, 31, { endereco_entrega: null });
  const r = await marcar(env, 30, { endereco_entrega: null, cidade: "CIDADE TESTE", lat: -19, lon: -45 });
  assert.deepEqual(r.corpo.pedidos, [30]);
  assert.deepEqual((await entregas(env, "2027-03-27")).map(x => x.lat), [-19, null]);
});

test("endereço mudado dá 409; posição inválida, 400; pedido inexistente, 404", async () => {
  const env = criarEnv();
  assert.equal((await marcar(env, 1, { ...RUA, endereco_entrega: "Rua Velha", lat: -19, lon: -45 })).corpo.erro.codigo, "versao_desatualizada");
  for (const ruim of [{ lat: -91, lon: 0 }, { lat: 0, lon: 181 }, { lat: "-19", lon: -45 }, { lat: -19 }]) {
    assert.equal((await marcar(env, 1, { ...RUA, ...ruim })).status, 400, JSON.stringify(ruim));
  }
  assert.equal((await marcar(env, 999, { ...RUA, lat: -19, lon: -45 })).status, 404);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM pedidos WHERE lat IS NOT NULL").get().n, 0);
});

test("link curto: segue só dentro do Google", async t => {
  const env = criarEnv(), visitados = [];
  let destinos = {};
  t.mock.method(globalThis, "fetch", async (url, { redirect }) => {
    assert.equal(redirect, "manual");
    visitados.push(url);
    if (destinos[url] === "caiu") throw new TypeError("sem rede");
    return new Response(null, { status: 302, headers: destinos[url] ? { Location: destinos[url] } : {} });
  });
  const abrir = corpo => chamar(env, link, "POST", "/api/rotas/link", { corpo });
  const curto = "https://maps.app.goo.gl/abc", longo = "https://www.google.com/maps/search/-19.4,+-45.5";
  destinos = { [curto]: longo };
  assert.deepEqual((await abrir({ link: curto })).corpo, { url: longo });
  assert.deepEqual(visitados, [curto], "o endereço completo não é visitado");
  for (const destino of ["https://exemplo.com/", "http://www.google.com/maps", "https://www.google.com.exemplo.com/", undefined, "caiu", curto]) {
    destinos = { [curto]: destino };
    assert.equal((await abrir({ link: curto })).status, 400, String(destino));
  }
  visitados.length = 0;
  for (const ruim of ["https://exemplo.com/x", "http://localhost/", "https://maps.app.goo.gl:8080/a", "", null, 5]) {
    assert.equal((await abrir({ link: ruim })).status, 400, String(ruim));
  }
  assert.deepEqual(visitados, []);
});
