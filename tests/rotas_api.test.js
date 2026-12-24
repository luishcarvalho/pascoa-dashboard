import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rotas from "../functions/api/rotas.js";

const ler = (env, q = "") => chamar(env, rotas, "GET", `/api/rotas${q}`);
const ids = r => r.corpo.entregas.map(x => x.pedido_id);
const relogio = (t, agora) => t.mock.timers.enable({ apis: ["Date"], now: new Date(agora) });

test("entregas do dia no formato do contrato, sem as retiradas", async () => {
  const r = await ler(criarEnv(), "?temporada=2027&dia=2027-03-26");
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, {
    temporada: 2027, dia: "2027-03-26",
    dias: [{ dia: "2027-03-26", entregas: 1 }, { dia: "2027-03-28", entregas: 1 }, { dia: null, entregas: 1 }],
    origem: null,
    entregas: [{
      pedido_id: 1, numero: 1, cliente: "Ana Exemplo", telefone: "37900000001", turno: "Tarde",
      endereco_entrega: "Rua Fictícia 10", cidade: "Cidade Teste", lat: null, lon: null,
      ovos: 2, prontos: 1, entregues: 0, faltante_centavos: 10500, observacao: null,
    }],
  });
});

test("sem dia na URL: o primeiro a partir de hoje em São Paulo ou o último", async t => {
  relogio(t, "2027-03-27T02:30:00Z"); // ainda é dia 26 em São Paulo
  assert.equal((await ler(criarEnv())).corpo.dia, "2027-03-26");
  t.mock.timers.setTime(Date.parse("2027-03-27T12:00:00Z"));
  assert.equal((await ler(criarEnv())).corpo.dia, "2027-03-28");
  t.mock.timers.setTime(Date.parse("2027-05-01T12:00:00Z"));
  assert.equal((await ler(criarEnv())).corpo.dia, "2027-03-28");
});

test("dia=sem, dia sem entrega e temporada só com entregas sem dia", async () => {
  const env = criarEnv();
  let r = await ler(env, "?dia=sem");
  assert.equal(r.corpo.dia, null);
  assert.deepEqual(ids(r), [7]);
  r = await ler(env, "?dia=2027-03-27");
  assert.equal(r.corpo.dia, "2027-03-27");
  assert.deepEqual(ids(r), []);
  env.DB.sqlite.exec("UPDATE pedidos SET dia_entrega = NULL");
  r = await ler(env);
  assert.equal(r.corpo.dia, null);
  assert.deepEqual(ids(r), [4, 1, 7]);
});

test("dia ou temporada inválidos dão 400", async () => {
  for (const [q, campo] of [["?dia=26/03", "dia"], ["?dia=2027-02-30", "dia"], ["?temporada=1999", "temporada"]]) {
    const r = await ler(criarEnv(), q);
    assert.equal(r.status, 400, q);
    assert.ok(r.corpo.erro.campos[campo], q);
  }
});

test("ordem por turno, cidade e id; excluídos nunca entram", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec(`
    INSERT INTO pedidos (id, temporada, dia_entrega, turno, modalidade, cidade, excluido_em) VALUES
      (20, 2027, '2027-03-26', NULL,    'entrega', 'A', NULL), (21, 2027, '2027-03-26', 'Noite', 'entrega', 'A', NULL),
      (22, 2027, '2027-03-26', 'Manhã', 'entrega', NULL, NULL), (23, 2027, '2027-03-26', 'Manhã', 'entrega', 'B', NULL),
      (24, 2027, '2027-03-26', 'Manhã', 'entrega', 'A', NULL), (25, 2027, '2027-03-26', 'Manhã', 'entrega', 'A', NULL),
      (26, 2027, '2027-03-26', 'Manhã', 'entrega', 'A', '2027-01-01')`);
  const r = await ler(env, "?dia=2027-03-26");
  assert.deepEqual(ids(r), [24, 25, 23, 22, 1, 21, 20]);
  assert.equal(r.corpo.dias[0].entregas, 7);
  assert.deepEqual([r.corpo.entregas[0].cliente, r.corpo.entregas[0].ovos, r.corpo.entregas[0].prontos], [null, 0, 0]);
});

test("coordenadas do pedido, contagem de prontos e entregues", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE pedidos SET lat = -10.5, lon = -20.25 WHERE id = 4");
  const [x] = (await ler(env, "?dia=2027-03-28")).corpo.entregas;
  assert.deepEqual([x.lat, x.lon, x.ovos, x.prontos, x.entregues], [-10.5, -20.25, 1, 1, 1]);
});

test("origem vem só do ambiente; incompleta ou inválida é null", async () => {
  const origem = async extra => (await ler(criarEnv(extra))).corpo.origem;
  assert.deepEqual(await origem({ ORIGEM_LAT: "-10.5", ORIGEM_LON: "-20" }), { lat: -10.5, lon: -20 });
  for (const ruim of [{}, { ORIGEM_LAT: "-10" }, { ORIGEM_LAT: "", ORIGEM_LON: "" }, { ORIGEM_LAT: "-10,5", ORIGEM_LON: "-20" }, { ORIGEM_LAT: "-100", ORIGEM_LON: "-20" }]) {
    assert.equal(await origem(ruim), null, JSON.stringify(ruim));
  }
});
