import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chamar, criarEnv } from "./apoio/api.js";
import * as lista from "../functions/api/gastos/index.js";
import * as um from "../functions/api/gastos/[id].js";

const URL_BASE = "/api/gastos";
const listar = (env, temporada = "") => chamar(env, lista, "GET", `${URL_BASE}?temporada=${temporada}`);
const criar = (env, corpo) => chamar(env, lista, "POST", URL_BASE, { corpo });
/** Cada chamada com MINIMO é um gasto diferente; o teste da chave passa a própria. */
const comChave = corpo => ({ chave_envio: randomUUID(), ...corpo });
const alterar = (env, id, corpo) =>
  chamar(env, um, "PATCH", `${URL_BASE}/${id}`, { corpo, params: { id: String(id) } });
const excluir = (env, id, consulta = "?versao=1") =>
  chamar(env, um, "DELETE", `${URL_BASE}/${id}${consulta}`, { params: { id: String(id) } });
const linha = (env, id) => ({ ...env.DB.sqlite.prepare("SELECT * FROM gastos WHERE id = ?").get(id) });
const total = env => env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM gastos").get().n;
const CHAVE = "11111111-2222-4333-8444-555555555555";
const MINIMO = { categoria: "Outros", valor_total_centavos: 100 };

test("lista os mais recentes primeiro, sem data no fim, com o total da temporada", async () => {
  const env = criarEnv();
  await criar(env, comChave({ ...MINIMO, data: "2027-02-12" }));
  await criar(env, comChave({ ...MINIMO, temporada: 2026, data: "2026-03-01" }));
  const { status, corpo } = await listar(env);
  assert.equal(status, 200);
  assert.deepEqual(corpo.gastos.map(g => g.id), [4, 2, 1, 3]);
  assert.equal(corpo.total_centavos, 14400 + 15000 + 1000 + 100);
  assert.deepEqual(corpo.gastos[2], {
    id: 1, temporada: 2027, data: "2027-02-10", categoria: "Matéria Prima", produto: "Leite condensado",
    volume: null, loja: "Mercado Exemplo", quantidade: 24, valor_unitario_centavos: 600,
    valor_total_centavos: 14400, metodo: "Cartão", parcelas: null, banco: null, desconto: null,
    observacao: null, versao: 1,
  });
  assert.equal((await listar(env, "2026")).corpo.total_centavos, 100);
  assert.deepEqual((await listar(env, "2025")).corpo, { gastos: [], total_centavos: 0 });
  assert.equal((await listar(env, "1999")).status, 400);
});

test("POST só com os obrigatórios e POST completo", async () => {
  const env = criarEnv();
  const minimo = await criar(env, comChave({ ...MINIMO, produto: " ", data: "", metodo: "", criado_por: "falso@exemplo.com" }));
  assert.equal(minimo.status, 201);
  const g = minimo.corpo.gasto;
  assert.deepEqual([g.temporada, g.versao, g.produto, g.data, g.metodo], [2027, 1, null, null, null]);
  assert.equal(linha(env, g.id).criado_por, "dev@exemplo.com");

  const completo = {
    temporada: 2026, data: "2024-02-29", categoria: "Utensílios", produto: `Forma "3D" <b>nova</b>`, volume: "1 kg",
    loja: "Loja d'Exemplo", quantidade: 1.5, valor_unitario_centavos: 0, valor_total_centavos: 0,
    metodo: "Dinheiro", parcelas: 3, banco: "Banco Teste", desconto: "10%", observacao: "'); DROP TABLE gastos;--",
  };
  const { id, versao, ...gravado } = (await criar(env, comChave(completo))).corpo.gasto;
  assert.deepEqual(gravado, completo);
});

const RUINS = {
  temporada: [1999, "2027", 2027.5, [2027]],
  data: ["2027-02-30", "2027-02-29", "2027-13-01", "2027-00-10", "10/02/2027", "2027-2-1", "2027-02-10T00:00:00Z", 20270210],
  categoria: ["Comida", "outros", 1, null, ""],
  produto: [1, {}, true],
  volume: [1], loja: [[]], banco: [1], desconto: [10], observacao: [false],
  quantidade: [-1, "2", true],
  valor_unitario_centavos: [-1, 1.5, "100", 1e20],
  valor_total_centavos: [-1, 1.5, "100", 1e20, null, true],
  metodo: ["Cheque", "pix", 1],
  parcelas: [0, -1, 1.5, "2"],
};

test("POST e PATCH recusam valores inválidos, apontam o campo e não gravam", async () => {
  const env = criarEnv();
  const [n, antes] = [total(env), linha(env, 1)];
  for (const [campo, valores] of Object.entries(RUINS)) {
    for (const valor of valores) {
      const nome = `${campo}=${JSON.stringify(valor)}`;
      for (const r of [
        await criar(env, comChave({ ...MINIMO, [campo]: valor })),
        await alterar(env, 1, { versao: 1, [campo]: valor }),
      ]) {
        assert.equal(r.status, 400, nome);
        assert.deepEqual(Object.keys(r.corpo.erro.campos), [campo], nome);
      }
    }
  }
  const vazio = await criar(env, {});
  assert.deepEqual(Object.keys(vazio.corpo.erro.campos), ["chave_envio", "categoria", "valor_total_centavos"]);
  for (const corpo of [[], null, "texto"]) {
    assert.equal((await criar(env, corpo)).status, 400);
    assert.equal((await alterar(env, 1, corpo)).status, 400);
  }
  assert.equal(total(env), n);
  assert.deepEqual(linha(env, 1), antes);
});

test("chave_envio ausente ou inválida dá 400 e não grava", async () => {
  const env = criarEnv();
  const n = total(env);
  for (const chave of [undefined, null, "", "123", 5, [CHAVE], `${CHAVE}0`]) {
    const r = await criar(env, { ...MINIMO, chave_envio: chave });
    assert.equal(r.status, 400, String(chave));
    assert.deepEqual(Object.keys(r.corpo.erro.campos), ["chave_envio"]);
  }
  assert.equal(total(env), n);
});

test("reenvio com a mesma chave devolve 200 com o gasto gravado, sem duplicar nem alterar", async () => {
  const env = criarEnv();
  const n = total(env);
  const a = await criar(env, { ...MINIMO, chave_envio: CHAVE });
  assert.equal(a.status, 201);
  assert.ok(!("chave_envio" in a.corpo.gasto));
  const b = await criar(env, { ...MINIMO, valor_total_centavos: 999, chave_envio: CHAVE.toUpperCase() });
  assert.equal(b.status, 200);
  assert.deepEqual(b.corpo, a.corpo);
  assert.equal((await criar(env, { chave_envio: CHAVE })).status, 200, "a chave vale antes da validação");
  assert.equal(total(env), n + 1);
});

test("dois envios ao mesmo tempo criam um gasto só", async () => {
  const env = criarEnv();
  const n = total(env);
  const corpo = { ...MINIMO, chave_envio: CHAVE };
  const [a, b] = await Promise.all([criar(env, corpo), criar(env, corpo)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.deepEqual(a.corpo, b.corpo);
  assert.equal(total(env), n + 1);
});

test("chave de gasto excluído dá 404; PATCH não muda a chave", async () => {
  const env = criarEnv();
  const corpo = { ...MINIMO, chave_envio: CHAVE };
  const { id } = (await criar(env, corpo)).corpo.gasto;
  assert.equal((await alterar(env, id, { versao: 1, chave_envio: randomUUID() })).status, 200);
  assert.equal(linha(env, id).chave_envio, CHAVE);
  const n = total(env);
  await excluir(env, id, "?versao=2");
  assert.equal((await criar(env, corpo)).status, 404);
  assert.equal(total(env), n);
});

test("todas as categorias e métodos do banco são aceitos", async () => {
  const env = criarEnv();
  const esquema = env.DB.sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'gastos'").get().sql;
  for (const campo of ["categoria", "metodo"]) {
    const valores = esquema.match(new RegExp(`${campo} IN \\(([^)]+)\\)`))[1].match(/'[^']+'/g);
    assert.ok(valores.length >= 3);
    for (const v of valores) {
      assert.equal((await criar(env, comChave({ ...MINIMO, [campo]: v.slice(1, -1) }))).status, 201, v);
    }
  }
});

test("PATCH muda só o enviado, limpa com null e registra a autoria", async () => {
  const env = criarEnv();
  const antes = (await listar(env)).corpo.gastos.find(g => g.id === 1);
  const r = await alterar(env, 1, {
    versao: 1, valor_total_centavos: 500, loja: null, data: null, alterado_por: "falso@exemplo.com", origem: "x",
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.gasto, { ...antes, valor_total_centavos: 500, loja: null, data: null, versao: 2 });
  const l = linha(env, 1);
  assert.equal(l.alterado_por, "dev@exemplo.com");
  assert.match(l.alterado_em, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  assert.equal(l.origem, "cadastro");
  assert.equal((await alterar(env, 1, { versao: 2, temporada: 2026 })).corpo.gasto.temporada, 2026);
});

test("PATCH e DELETE: versão antiga dá 409 e nada muda; versão é obrigatória", async () => {
  const env = criarEnv();
  await alterar(env, 1, { versao: 1, produto: "Primeiro" });
  const antes = linha(env, 1);
  for (const r of [await alterar(env, 1, { versao: 1, produto: "Segundo" }), await excluir(env, 1)]) {
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, "versao_desatualizada");
  }
  for (const r of [
    await alterar(env, 1, { produto: "X" }), await alterar(env, 1, { versao: "2" }),
    await excluir(env, 1, ""), await excluir(env, 1, "?versao="), await excluir(env, 1, "?versao=abc"),
    await excluir(env, 1, "?versao=0"),
  ]) {
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.versao);
  }
  assert.deepEqual(linha(env, 1), antes);
});

test("PATCH só com a versão é aceito e apenas a incrementa", async () => {
  const env = criarEnv();
  const antes = env.DB.sqlite.prepare("SELECT produto, valor_total_centavos, versao FROM gastos WHERE id = 1").get();
  const r = await alterar(env, 1, { versao: antes.versao });
  assert.equal(r.status, 200);
  assert.deepEqual([r.corpo.gasto.produto, r.corpo.gasto.valor_total_centavos, r.corpo.gasto.versao], [antes.produto, antes.valor_total_centavos, antes.versao + 1]);
});

test("DELETE é lógico: some da lista e do total, e depois dá 404", async () => {
  const env = criarEnv();
  const r = await excluir(env, 2);
  assert.equal(r.status, 204);
  assert.equal(r.corpo, null);
  const { corpo } = await listar(env);
  assert.deepEqual(corpo.gastos.map(g => g.id), [1, 3]);
  assert.equal(corpo.total_centavos, 15400);

  const l = linha(env, 2);
  assert.ok(l.excluido_em && l.alterado_em);
  assert.equal(l.alterado_por, "dev@exemplo.com");
  assert.equal(l.versao, 2);
  assert.equal((await excluir(env, 2, "?versao=2")).status, 404);
  assert.equal((await alterar(env, 2, { versao: 2, produto: "X" })).status, 404);
});

test("id inexistente ou inválido dá 404", async () => {
  const env = criarEnv();
  for (const id of [999, "abc", "0", "-1", "1.5"]) {
    assert.equal((await alterar(env, id, { versao: 1, produto: "X" })).status, 404, String(id));
    assert.equal((await excluir(env, id)).status, 404, String(id));
  }
});
