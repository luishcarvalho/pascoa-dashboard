import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/predicao.js";

const fonte = nome => readFileSync(new URL(`../site/${nome}`, import.meta.url), "utf8");
const tela = vm.runInNewContext(`${fonte("comum.js")}\n${fonte("predicao.js")}
  ({ compra, acharMeta, htmlPredicao, htmlNiveis, metaInicial })`, {});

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

const calculo = vm.runInNewContext(`${fonte("predicao_calculo.js")}\n({ calcularPredicao, percentis, criarSorteio, gama, acumular, repartir, escolher })`, {});

test("API: entrega só contagens, sem pedido excluído, e exige login", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE pedidos SET excluido_em = '2027-01-01'");
  const pedir = () => chamar(env, rota, "GET", "/api/predicao");
  const { entrada } = (await pedir()).corpo;
  assert.deepEqual(Object.keys(entrada).sort(), ["consumo", "escolhas", "ingredientes", "opcoes", "ovos", "receitas", "temporada", "usado"]);
  assert.deepEqual([entrada.temporada, entrada.ovos], [2027, []]);
  env.DB.sqlite.exec(`INSERT INTO pedidos (id, temporada, observacao) VALUES (901, 2027, 'segredo'), (902, 2027, NULL);
    INSERT INTO itens (pedido_id, tipo_ovo, chocolate_id, recheio_id) VALUES (901, 'Colher', 1, 1), (902, 'Colher', 1, 1);
    UPDATE pedidos SET excluido_em = '2027-01-01' WHERE id = 902;`);
  const { corpo } = await pedir();
  assert.deepEqual(corpo.entrada.ovos, [{ temporada: 2027, tipo_ovo: "Colher", quantidade: 1 }]);
  assert.doesNotMatch(JSON.stringify(corpo), /segredo/);
  assert.equal((await chamar({ ...env, DEV_EMAIL: undefined }, rota, "GET", "/api/predicao")).status, 401);
});

// A comparação com o modelo de referência, em Python, está em tests/test_predicao.py.
test("cálculo: mesma entrada, mesmo resultado; para se as regras divergirem do banco", async () => {
  const { entrada } = (await chamar(criarEnv(), rota, "GET", "/api/predicao")).corpo;
  const r = calculo.calcularPredicao(entrada);
  assert.equal(r.vendidos, entrada.ovos.filter(o => o.temporada === 2027).reduce((s, o) => s + o.quantidade, 0));
  assert.equal(JSON.stringify(r), JSON.stringify(calculo.calcularPredicao(entrada)));
  entrada.usado[0].quantidade *= 2;
  assert.throws(() => calculo.calcularPredicao(entrada), /não bate com as views/);
});

test("sorteios: percentil interpolado e gama com média e variância certas", () => {
  assert.deepEqual([...calculo.percentis(Float64Array.from([4, 1, 3, 2]))], [2.5, 3.25, 3.7, 3.8499999999999996]);
  const sorteio = calculo.criarSorteio(1), n = 100_000;
  for (const alfa of [0.1, 1, 7]) {
    let soma = 0, quadrados = 0;
    for (let i = 0; i < n; i++) { const v = calculo.gama(sorteio, alfa); soma += v; quadrados += v * v; }
    const media = soma / n;
    assert.ok(Math.abs(media / alfa - 1) < 0.05, `média ${media}`);
    assert.ok(Math.abs((quadrados / n - media ** 2) / alfa - 1) < 0.1, `variância com alfa ${alfa}`);
  }
});

test("sorteios: repartir de uma vez dá o mesmo que um por um, e sempre soma n", () => {
  const sorteio = calculo.criarSorteio(2), p = [0.6, 0, 0.3, 0.1], acumulada = calculo.acumular(p), vezes = 20_000;
  for (const n of [7, 120, 1300]) {
    const soma = [0, 0, 0, 0], quadrados = [0, 0, 0, 0];
    for (let v = 0; v < vezes; v++) {
      let total = 0;
      calculo.repartir(sorteio, n, acumulada, (i, q) => { total += q; soma[i] += q; quadrados[i] += q * q; });
      assert.equal(total, n);
    }
    p.forEach((chance, i) => {
      const media = soma[i] / vezes, variancia = quadrados[i] / vezes - media ** 2;
      assert.ok(Math.abs(media - n * chance) <= 0.03 * n * chance, `média ${media}, n ${n}`);
      assert.ok(Math.abs(variancia - n * chance * (1 - chance)) <= 0.06 * n * chance * (1 - chance), `variância ${variancia}, n ${n}`);
    });
  }
  const vistos = [0, 0, 0, 0];
  for (let v = 0; v < vezes; v++) vistos[calculo.escolher(sorteio, acumulada)]++;
  p.forEach((chance, i) => assert.ok(Math.abs(vistos[i] / vezes - chance) < 0.015));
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

test("nomes são escapados", () => {
  const mau = "<img src=x onerror=alert(1)>";
  const html = tela.htmlPredicao({ ...DADOS, ingredientes: [linha(mau, mau, 1, [1, 1, 2, 3])],
    receitas: [linha(mau, undefined, 1, [1, 1, 2, 3])], historico: [{ temporada: mau, ovos: 1 }],
    backtest: DADOS.backtest.map(t => ({ ...t, temporada: mau })) }, 20, "p90");
  assert.ok(html.includes("&lt;img"));
  assert.ok(!html.includes("<img"));
});
