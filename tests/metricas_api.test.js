import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/metricas.js";

const pedir = async (env, consulta = "") => chamar(env, rota, "GET", `/api/metricas${consulta}`);
const ler = async (env, consulta) => {
  const r = await pedir(env, consulta);
  assert.equal(r.status, 200);
  return r.corpo;
};
const soma = lista => lista.reduce((s, l) => s + l.quantidade, 0);
const quase = (obtido, esperado, nome) => assert.ok(Math.abs(obtido - esperado) < 1e-9, `${nome}: ${obtido} ≠ ${esperado}`);
const mapa = lista => Object.fromEntries(lista.map(l => [l.nome, l.quantidade]));
function conferir(lista, esperado) {
  const obtido = mapa(lista);
  assert.deepEqual(Object.keys(obtido).sort(), Object.keys(esperado).sort());
  for (const [nome, q] of Object.entries(esperado)) quase(obtido[nome], q, nome);
}

/** Banco sem pedidos, para a conta caber no papel. */
function vazio(sql = "") {
  const env = criarEnv();
  env.DB.sqlite.exec(`DELETE FROM pagamentos; DELETE FROM itens; DELETE FROM pedidos; DELETE FROM gastos; ${sql}`);
  return env;
}

test("meio a meio: 0,5 de cada recheio e consumo conferido à mão", async () => {
  // Colher, Blend, casca Oreo, Brigadeiro + Maracujá, docinho Ninho e Brigadeiros.
  const m = await ler(vazio(`
    INSERT INTO pedidos (id, temporada, dia_entrega) VALUES (1, 2027, '2027-03-26');
    INSERT INTO itens (pedido_id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id)
      VALUES (1, 'Colher', 1, 2, 1, 5, 5);`));
  assert.deepEqual(m.recheios, [
    { tipo_ovo: "Colher", nome: "Brigadeiro", quantidade: 0.5 }, { tipo_ovo: "Colher", nome: "Maracujá", quantidade: 0.5 },
  ]);
  assert.deepEqual(m.chocolates, [{ tipo_ovo: "Colher", nome: "Blend", quantidade: 1 }]);
  assert.deepEqual(m.cascas, [{ nome: "Oreo", quantidade: 1 }]);
  assert.deepEqual(m.docinhos, [{ nome: "Ninho", quantidade: 4 }, { nome: "Brigadeiro", quantidade: 3 }]);
  // Colher leva 1/3 de receita; metade disso é 1/6. Docinhos: 3 e 4 de uma receita de 20.
  conferir(m.receitas, {
    "Recheio de Brigadeiro": 1 / 6, "Recheio de Maracujá": 1 / 6, "Docinho de Brigadeiro": 0.15, "Docinho de Ninho": 0.2,
  });
  conferir(m.ingredientes, {
    "Leite Condensado": 1 / 6 + 1 / 6 + 0.15 + 0.2, // uma lata por receita
    "Creme de Leite": 2 / 6 + 2 / 6,
    "Chocolate em Pó": 3 / 6 + 2 * 0.15,
    "Leite em Pó": 2 * 0.2,
    "Pó de Sobremesa de Maracujá": 1 / 6,
    "Suco Concentrado de Maracujá": 10,
    "Margarina": 0.15 + 0.2,
    "Chocolate Blend": 175,
  });
  assert.equal(m.regras_assumidas, 5); // os dois recheios, os dois docinhos e o chocolate (tudo a conferir desde a 0011)
});

test("dois ovos com Nutella e Morango: consumo somado e regras assumidas contadas uma vez", async () => {
  // Trufado Ninho com Nutella + 2 Trufados Ninho com Morango, sem docinho.
  const m = await ler(vazio(`
    INSERT INTO pedidos (id, temporada) VALUES (1, 2027);
    INSERT INTO itens (pedido_id, tipo_ovo, chocolate_id, recheio_id)
      VALUES (1, 'Trufado', 2, 3), (1, 'Trufado', 2, 4), (1, 'Trufado', 2, 4);`));
  conferir(m.receitas, { "Recheio de Ninho": 0.75 });
  conferir(m.ingredientes, {
    "Leite Condensado": 0.75, "Creme de Leite": 1.5, "Leite em Pó": 2.25, "Nutella": 60, "Chocolate Branco": 1200,
  });
  assert.deepEqual([m.docinhos, m.cascas], [[], []]);
  assert.equal(m.regras_assumidas, 4); // massa e Nutella do primeiro, massa do segundo e o chocolate
});

test("dados de exemplo: formato do contrato e partes iguais ao total", async () => {
  const m = await ler(criarEnv());
  assert.deepEqual(Object.keys(m), ["temporada", "dias", "total_ovos", "total_pedidos", "status", "tipos", "recheios",
    "chocolates", "cascas", "docinhos", "receitas", "ingredientes", "regras_assumidas"]);
  assert.deepEqual(m.dias, [
    { dia: "2027-03-26", ovos: 3 }, { dia: "2027-03-27", ovos: 1 }, { dia: "2027-03-28", ovos: 1 }, { dia: null, ovos: 1 },
  ]);
  assert.deepEqual([m.temporada, m.total_ovos, m.total_pedidos], [2027, 6, 5]);
  assert.deepEqual(m.status, [
    { status: "a_fazer", quantidade: 4 }, { status: "feito", quantidade: 1 }, { status: "entregue", quantidade: 1 },
  ]);
  assert.deepEqual(m.tipos, [{ nome: "Colher", quantidade: 4 }, { nome: "Trufado", quantidade: 2 }]);
  for (const lista of ["status", "tipos", "recheios", "chocolates"]) quase(soma(m[lista]), 6, lista);
  assert.equal(soma(m.docinhos), 28); // em unidades: 7 + 8 (Kids) + 7 + 6 (Ferrero)
  for (const lista of ["recheios", "chocolates", "docinhos", "receitas", "ingredientes"]) {
    m[lista].forEach((l, i) => i && assert.ok(m[lista][i - 1].quantidade >= l.quantidade - 1e-9, lista));
  }
});

test("filtros por dia e status mudam tudo, menos a lista de dias", async () => {
  const env = criarEnv();
  const { dias } = await ler(env);
  const dia = await ler(env, "?dia=2027-03-26");
  assert.deepEqual([dia.total_ovos, dia.total_pedidos], [3, 2]);
  const falta = await ler(env, "?dia=2027-03-26&status=a_fazer");
  assert.deepEqual([falta.total_ovos, falta.total_pedidos], [2, 2]);
  assert.deepEqual(falta.status.map(s => s.quantidade), [2, 0, 0]);
  assert.deepEqual(falta.recheios.map(r => r.nome), ["Kids", "Ninho com Nutella"]);
  const sem = await ler(env, "?dia=sem");
  assert.equal(sem.total_ovos, 1);
  conferir(sem.receitas, { "Recheio de Maracujá": 0.25 });
  const ninguem = await ler(env, "?dia=2027-01-01");
  assert.equal(ninguem.total_ovos, 0);
  for (const m of [dia, falta, sem, ninguem]) assert.deepEqual(m.dias, dias);

  // O consumo dos três status somado é o consumo total.
  const total = mapa((await ler(env)).ingredientes);
  const partes = {};
  for (const s of ["a_fazer", "feito", "entregue"]) {
    for (const i of (await ler(env, `?status=${s}`)).ingredientes) partes[i.nome] = (partes[i.nome] ?? 0) + i.quantidade;
  }
  for (const nome of Object.keys(total)) quase(partes[nome], total[nome], nome);
});

test("pedido excluído não entra em nada, nem nos dias", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE pedidos SET excluido_em = '2027-03-01T00:00:00Z' WHERE id IN (1, 7)");
  const m = await ler(env);
  assert.deepEqual([m.total_ovos, m.total_pedidos], [3, 3]);
  assert.deepEqual(m.dias.map(d => d.dia), ["2027-03-26", "2027-03-27", "2027-03-28"]);
  assert.ok(!mapa(m.recheios)["Ninho com Nutella"]);
});

test("temporada vazia, ovo antigo sem recheio e outra temporada", async () => {
  const env = vazio(`
    INSERT INTO pedidos (id, temporada) VALUES (1, 2025);
    INSERT INTO itens (pedido_id, tipo_ovo) VALUES (1, 'Colher');`);
  const m = await ler(env);
  assert.deepEqual([m.total_ovos, m.total_pedidos, m.regras_assumidas], [0, 0, 0]);
  assert.deepEqual(m.status.map(s => s.quantidade), [0, 0, 0]);
  for (const l of ["dias", "tipos", "recheios", "chocolates", "cascas", "docinhos", "receitas", "ingredientes"]) assert.deepEqual(m[l], []);
  const antigo = await ler(env, "?temporada=2025");
  assert.deepEqual(antigo.recheios, [{ tipo_ovo: "Colher", nome: null, quantidade: 1 }]);
  assert.deepEqual(antigo.chocolates, [{ tipo_ovo: "Colher", nome: null, quantidade: 1 }]);
});

test("filtro inválido dá 400 e aponta o campo", async () => {
  const env = criarEnv();
  for (const [consulta, campo] of [
    ["temporada=1999", "temporada"], ["dia=2027-02-30", "dia"], ["dia=' OR 1=1", "dia"], ["status=pronto", "status"],
  ]) {
    const r = await pedir(env, `?${consulta}`);
    assert.equal(r.status, 400, consulta);
    assert.deepEqual(Object.keys(r.corpo.erro.campos), [campo]);
  }
  assert.equal((await pedir(env, "?temporada=&dia=&status=")).corpo.total_ovos, 6);
});

test("o número de consultas não cresce com os pedidos", async () => {
  const contar = async env => {
    let n = 0;
    const { prepare } = env.DB;
    env.DB.prepare = sql => { n++; return prepare(sql); };
    await ler(env);
    return n;
  };
  assert.equal(await contar(criarEnv()), await contar(vazio()));
});

test("consumo: cada ovo busca só as regras dele, sem reler todos os ovos por regra", () => {
  const plano = criarEnv().DB.sqlite.prepare("EXPLAIN QUERY PLAN SELECT * FROM v_item_componentes").all().map(l => l.detail);
  const buscas = plano.filter(l => l.includes("idx_consumo_alvo"));
  assert.ok(buscas.length, plano.join("\n"));
  for (const b of buscas) assert.match(b, /alvo=\? AND alvo_id=\?/);
});
