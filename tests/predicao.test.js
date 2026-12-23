import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/predicao.js";

const fonte = nome => readFileSync(new URL(`../site/${nome}`, import.meta.url), "utf8");
const tela = vm.runInNewContext(`${fonte("comum.js")}\n${fonte("predicao.js")}
  ({ compra, acharMeta, avisoDeMudanca, htmlAvisos, htmlPredicao, htmlNiveis, metaInicial, momentoBr })`, {});

const linha = (nome, unidade, vendido, valores) =>
  ({ nome, unidade, vendido, p50: valores, p75: valores, p90: valores.map(v => v * 2), p95: valores.map(v => v * 3) });
const DADOS = {
  vendidos: 12, metas: [0, 10, 20, 30],
  ingredientes: [linha("Leite Condensado", "lata", 4.1, [4.1, 4.1, 7.2, 10.5])],
  receitas: [{ ...linha("Recheio de Ninho", undefined, 1, [1, 1, 2.01, 3]), categoria: "recheio" }],
  historico: [{ temporada: 2026, ovos: 23 }], peso_ano: 0.5,
  backtest: [{ peso_ano: 1, temporada: 2026, ovos: 23, itens: 10, erro: 1, cobertura: { p50: 0, p75: 0, p90: 0, p95: 0 } },
    { peso_ano: 0.5, temporada: 2026, ovos: 23, itens: 10, erro: 0.5, cobertura: { p50: 0.5, p75: 0.7, p90: 0.9, p95: 1 } }],
};
const metricas = (total, lc = 4.1) => ({ total_ovos: total, ingredientes: [{ nome: "Leite Condensado", quantidade: lc }] });

test("API: sem predição, a mais recente da temporada e login", async () => {
  const env = criarEnv();
  const pedir = consulta => chamar(env, rota, "GET", `/api/predicao${consulta}`);
  assert.deepEqual((await pedir("")).corpo, { predicao: null });
  env.DB.sqlite.exec(`INSERT INTO predicoes (temporada, calculado_em, versao_modelo, payload) VALUES
    (2027, '2027-02-01T10:00:00.000Z', '2.0', '{"vendidos":1}'), (2027, '2027-02-02T10:00:00.000Z', '2.0', '{"vendidos":2}'),
    (2026, '2026-02-01T10:00:00.000Z', '2.0', '{"vendidos":3}')`);
  assert.deepEqual((await pedir("")).corpo, { predicao: {
    temporada: 2027, calculado_em: "2027-02-02T10:00:00.000Z", versao_modelo: "2.0", dados: { vendidos: 2 } } });
  assert.equal((await pedir("?temporada=2026")).corpo.predicao.dados.vendidos, 3);
  assert.equal((await pedir("?temporada=1999")).status, 400);
  assert.equal((await chamar({ ...env, DEV_EMAIL: undefined }, rota, "GET", "/api/predicao")).status, 401);
});

test("compra sempre para cima, em unidades inteiras", () => {
  assert.equal(tela.compra(4.1, "lata"), "5 latas");
  assert.equal(tela.compra(1 / 3 + 1 / 3 + 1 / 3, "lata"), "1 lata");
  assert.equal(tela.compra(0.2, "colher"), "1 colher");
  assert.equal(tela.compra(999.2, "g"), "1.000 g");
  assert.equal(tela.compra(1520, "g"), "1,6 kg");
  assert.equal(tela.compra(1200, "ml"), "1,2 litros");
  assert.equal(tela.compra(3, "un"), "3 un");
});

test("meta: arredonda para cima, respeita o vendido e o limite", () => {
  const meta = n => { const { i, total, nota } = tela.acharMeta(DADOS, n); return [i, total, nota]; };
  assert.deepEqual(meta(20), [2, 20, ""]);
  assert.deepEqual(meta(21), [3, 30, "A conta é feita de 10 em 10: usando 30 ovos."]);
  assert.deepEqual(meta(5), [0, 12, "Já foram vendidos 12 ovos: a conta usa esse total."]);
  assert.deepEqual(meta(12), [0, 12, ""]);
  assert.deepEqual(meta(500), [3, 30, "O cálculo só vai até 30 ovos: a conta usa esse total."]);
  assert.equal(tela.metaInicial(DADOS), 30);
});

test("a segurança escolhida muda a lista", () => {
  assert.match(tela.htmlPredicao(DADOS, 20, "p75"), /8 latas/);
  assert.match(tela.htmlPredicao(DADOS, 20, "p90"), /15 latas/);
  assert.match(tela.htmlPredicao(DADOS, 20, "p75"), /5 latas só para os já vendidos/);
  assert.match(tela.htmlPredicao(DADOS, 20, "p75"), /Recheio de Ninho<\/span><strong>2,1</);
  assert.match(tela.htmlPredicao(DADOS, 20, "p75"), /9 de 10 itens em “Com folga”/);
  assert.match(tela.htmlNiveis("p90"), /value="p90" checked/);
});

test("avisa quando os pedidos mudaram depois do cálculo", () => {
  assert.equal(tela.avisoDeMudanca(DADOS, metricas(12)), "");
  assert.equal(tela.avisoDeMudanca(DADOS, metricas(13)), "Entrou 1 ovo depois deste cálculo.");
  assert.equal(tela.avisoDeMudanca(DADOS, metricas(15)), "Entraram 3 ovos depois deste cálculo.");
  assert.equal(tela.avisoDeMudanca(DADOS, metricas(11)), "Saiu 1 ovo depois deste cálculo.");
  assert.match(tela.avisoDeMudanca(DADOS, metricas(12, 5)), /mudou depois/);
  assert.equal(tela.htmlAvisos(DADOS, metricas(12)), "");
  assert.match(tela.htmlAvisos(DADOS, null), /Não deu para conferir/);
});

test("nomes são escapados e a hora é a de Brasília", () => {
  const mau = "<img src=x onerror=alert(1)>";
  const html = tela.htmlPredicao({ ...DADOS, ingredientes: [linha(mau, mau, 1, [1, 1, 2, 3])],
    receitas: [linha(mau, undefined, 1, [1, 1, 2, 3])], historico: [{ temporada: mau, ovos: 1 }],
    backtest: DADOS.backtest.map(t => ({ ...t, temporada: mau })) }, 20, "p90");
  assert.ok(html.includes("&lt;img"));
  assert.ok(!html.includes("<img"));
  assert.equal(tela.momentoBr("2027-02-02T01:30:00.000Z"), "01/02 às 22:30");
});
