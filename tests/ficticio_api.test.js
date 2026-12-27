// Dados de teste: banco separado, escolhido pelo cabeçalho. O de verdade nunca é tocado.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chamar, criarD1, criarEnv } from "./apoio/api.js";
import * as pedidos from "../functions/api/pedidos/index.js";
import * as clientes from "../functions/api/clientes/index.js";
import * as rotas from "../functions/api/rotas.js";
import * as predicao from "../functions/api/predicao.js";
import * as metricas from "../functions/api/metricas.js";
import * as financeiro from "../functions/api/financeiro.js";
import * as fila from "../functions/api/fila/index.js";

const SEED = readFileSync(new URL("../db/seed_ficticio.sql", import.meta.url), "utf8");
const headers = { "X-Dados": "ficticios" };
function ambiente() {
  const DB_FICTICIO = criarD1({ seed: false });
  DB_FICTICIO.sqlite.exec(SEED);
  return criarEnv({ DB_FICTICIO, ORIGEM_LAT: "-10", ORIGEM_LON: "-20" });
}
const total = db => db.sqlite.prepare("SELECT COUNT(*) AS n FROM clientes").get().n;

test("o cabeçalho troca o banco; sem ele, tudo como antes", async () => {
  const env = ambiente(), antes = total(env.DB), inventados = total(env.DB_FICTICIO);
  const corpo = { nome: "Novo Exemplo" };
  assert.equal((await chamar(env, clientes, "POST", "/api/clientes", { corpo, headers })).status, 201);
  assert.deepEqual([total(env.DB), total(env.DB_FICTICIO)], [antes, inventados + 1]);
  await chamar(env, clientes, "POST", "/api/clientes", { corpo });
  assert.deepEqual([total(env.DB), total(env.DB_FICTICIO)], [antes + 1, inventados + 1]);
});

test("sem o banco de teste dá erro, nunca cai no de verdade; o login continua valendo", async () => {
  const env = criarEnv(), antes = total(env.DB);
  const r = await chamar(env, clientes, "POST", "/api/clientes", { corpo: { nome: "X" }, headers });
  assert.deepEqual([r.status, r.corpo.erro.codigo, total(env.DB)], [503, "sem_dados_ficticios", antes]);
  assert.equal((await chamar({ ...ambiente(), DEV_EMAIL: null }, clientes, "GET", "/api/clientes", { headers })).status, 401);
});

test("nenhuma rota usa env.DB direto", () => {
  const pasta = new URL("../functions/", import.meta.url);
  const usam = readdirSync(pasta, { recursive: true }).filter(n => n.endsWith(".js") && /env\.DB|\bDB\b/.test(readFileSync(new URL(n.replaceAll("\\", "/").replaceAll("[", "%5B").replaceAll("]", "%5D"), pasta), "utf8")));
  assert.deepEqual(usam.map(n => n.replaceAll("\\", "/")), ["api/_middleware.js"]);
});

test("dados de teste enchem as telas e escondem o ponto de partida de verdade", async () => {
  const env = ambiente(), ler = async (rota, url) => { const r = await chamar(env, rota, "GET", url, { headers }); assert.equal(r.status, 200, url); return r.corpo; };
  const r = await ler(rotas, "/api/rotas");
  assert.notEqual(r.origem.lat, -10);
  for (const x of r.entregas) assert.match(x.endereco_entrega, /^Rua d[oa]s? \p{L}+, \d+$/u);
  assert.ok(r.entregas.some(x => x.lat !== null) && r.entregas.some(x => x.observacao));
  assert.equal((await chamar(env, rotas, "GET", "/api/rotas")).corpo.origem.lat, -10);
  assert.equal((await ler(pedidos, "/api/pedidos")).pedidos.length, 90);
  assert.equal((await ler(fila, "/api/fila")).pessoas.length, 3);
  await ler(metricas, "/api/metricas"); await ler(financeiro, "/api/financeiro");
  assert.equal(new Set((await ler(predicao, "/api/predicao")).entrada.ovos.map(o => o.temporada)).size, 4);
  assert.equal(env.DB_FICTICIO.sqlite.prepare("SELECT COUNT(*) AS n FROM v_pedidos_saldo WHERE faltante_centavos < 0").get().n, 0);
});

test("a carga recusa um banco que já tem pedidos", () => {
  const db = criarD1(), antes = total(db);
  assert.throws(() => db.sqlite.exec(SEED), /NOT NULL/);
  assert.equal(total(db), antes);
});

test("a carga segue as regras de hoje: casca, cidade da lista e docinhos por quantidade", () => {
  const db = ambiente().DB_FICTICIO.sqlite, contar = onde => db.prepare(`SELECT COUNT(*) AS n FROM itens i JOIN pedidos p ON p.id = i.pedido_id WHERE p.temporada = 2027 AND ${onde}`).get().n;
  assert.ok(contar("1") > 120);
  for (const errado of ["i.casca_id IS NULL", "i.docinhos IS NULL", "p.cidade NOT IN ('Dores', 'Divinópolis')", "p.cidade IS NULL", "i.tipo_ovo = 'Trufado' AND i.docinhos <> '{}'", "i.tipo_ovo = 'Colher' AND i.docinhos = '{}'"]) {
    assert.equal(contar(errado), 0, errado);
  }
  assert.ok(contar("i.infantil = 1") && contar("i.recheio2_id IS NOT NULL") && contar("i.docinhos LIKE '%\"4\":1%'"));
});
