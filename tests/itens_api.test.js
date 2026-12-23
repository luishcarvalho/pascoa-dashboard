// PATCH /api/itens/:id com status_anterior: envio atrasado não sobrescreve o mais novo.
import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as item from "../functions/api/itens/[id].js";

const mudar = (env, corpo, id = 1) => chamar(env, item, "PATCH", `/api/itens/${id}`, { params: { id: `${id}` }, corpo });
const linha = (env, id = 1) => ({ ...env.DB.sqlite.prepare("SELECT * FROM itens WHERE id = ?").get(id) });
const preparar = status => {
  const env = criarEnv();
  env.DB.sqlite.prepare("UPDATE itens SET status = ?, alterado_por = 'antes@exemplo.com' WHERE id = 1").run(status);
  return env;
};

test("grava quando o status anterior confere", async () => {
  const env = preparar("a_fazer");
  const r = await mudar(env, { status: "feito", status_anterior: "a_fazer" });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.pedido.itens.find(i => i.id === 1).status, "feito");
  assert.equal(linha(env).alterado_por, "dev@exemplo.com");
});

test("envio atrasado: 409 e nada muda", async () => {
  const env = preparar("feito"), antes = linha(env);
  const r = await mudar(env, { status: "entregue", status_anterior: "a_fazer" });
  assert.equal(r.status, 409);
  assert.equal(r.corpo.erro.codigo, "versao_desatualizada");
  assert.deepEqual(linha(env), antes);
});

test("envio repetido, com o ovo já no status pedido: 200 e nada muda", async () => {
  const env = preparar("feito"), antes = linha(env);
  const r = await mudar(env, { status: "feito", status_anterior: "a_fazer" });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.pedido.itens.find(i => i.id === 1).status, "feito");
  assert.deepEqual(linha(env), antes);
});

test("sem status_anterior vale o último envio; inválido dá 400; pedido excluído dá 404", async () => {
  const env = preparar("entregue");
  assert.equal((await mudar(env, { status: "a_fazer" })).status, 200);
  assert.equal((await mudar(env, { status: "feito", status_anterior: null })).status, 200);
  for (const ruim of ["pronto", 1]) {
    const r = await mudar(env, { status: "a_fazer", status_anterior: ruim });
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.status_anterior);
  }
  env.DB.sqlite.exec("UPDATE pedidos SET excluido_em = '2027-03-01T00:00:00Z' WHERE id = (SELECT pedido_id FROM itens WHERE id = 1)");
  assert.equal((await mudar(env, { status: "a_fazer", status_anterior: "feito" })).status, 404);
});
