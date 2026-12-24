import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarD1, criarEnv } from "./apoio/api.js";
import * as catalogo from "../functions/api/catalogo.js";
import * as sessao from "../functions/api/sessao.js";
import { lerId, lerJson } from "../functions/_lib/http.js";

test("sessão devolve o e-mail do login", async () => {
  const r = await chamar(criarEnv(), sessao, "GET", "/api/sessao");
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, { email: "dev@exemplo.com", pix_chave: null });
  assert.equal(r.headers.get("Cache-Control"), "no-store");
});

test("a chave Pix da sessão vem do banco, não do ambiente", async () => {
  const env = criarEnv({ PIX_CHAVE: "antiga@exemplo.com" });
  assert.equal((await chamar(env, sessao, "GET", "/api/sessao")).corpo.pix_chave, null);
  env.DB.sqlite.exec("UPDATE parametros SET pix_chave = 'pix@exemplo.com'");
  assert.equal((await chamar(env, sessao, "GET", "/api/sessao")).corpo.pix_chave, "pix@exemplo.com");
});

test("catálogo traz só opções ativas e os preços da temporada", async () => {
  const { status, corpo } = await chamar(criarEnv(), catalogo, "GET", "/api/catalogo");
  assert.equal(status, 200);
  assert.equal(corpo.temporada, 2027);
  assert.equal(corpo.data_pascoa, "2027-03-28");
  assert.deepEqual(corpo.chocolates.map(c => c.nome), ["Blend", "Branco"]);
  assert.ok(!corpo.recheios.some(r => r.nome === "Ninho"));
  assert.equal(corpo.precos.length, 4);
  assert.deepEqual(corpo.inativos.chocolates.map(c => c.nome), ["Preto", "Branco e Preto"]);
  assert.deepEqual(corpo.inativos.recheios, [{ id: 9, nome: "Ninho" }]);
  assert.deepEqual(corpo.inativos.cascas, []);
});

test("temporada sem preço vem com lista vazia; desconhecida dá 400", async () => {
  const env = criarEnv();
  assert.deepEqual((await chamar(env, catalogo, "GET", "/api/catalogo?temporada=2025")).corpo.precos, []);
  for (const t of ["1999", "abc", "2027 OR 1=1"]) {
    const r = await chamar(env, catalogo, "GET", `/api/catalogo?temporada=${encodeURIComponent(t)}`);
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.temporada);
  }
});

test("rota inexistente dá 404 em JSON", async () => {
  const r = await chamar(criarEnv(), await import("../functions/api/[[rota]].js"), "GET", "/api/nada");
  assert.equal(r.status, 404);
  assert.equal(r.corpo.erro.codigo, "nao_encontrado");
});

test("erro inesperado vira 500 sem detalhes", async t => {
  t.mock.method(console, "error", () => {});
  const rota = { onRequestGet() { throw new Error("segredo interno"); } };
  const r = await chamar(criarEnv(), rota, "GET", "/api/x");
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(r.corpo).includes("segredo"));
});

test("sem login configurado, recusa; DEV_EMAIL não vale fora de localhost", async () => {
  assert.equal((await chamar(criarEnv({ DEV_EMAIL: undefined }), sessao, "GET", "/api/sessao")).status, 401);
  const forjado = { headers: { "Cf-Access-Authenticated-User-Email": "x@exemplo.com" } };
  assert.equal((await chamar(criarEnv(), sessao, "GET", "https://site.exemplo/api/sessao", forjado)).status, 401);
});

test("token do Access: aceita o válido e recusa os demais", async t => {
  const par = () => crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const [certo, outro] = await Promise.all([par(), par()]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", certo.publicKey), kid: "k1" };
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [jwk] }));

  const b64 = d => Buffer.from(d).toString("base64url");
  const assinar = async (dados, chave = certo, alg = "RS256") => {
    const corpo = `${b64(JSON.stringify({ alg, kid: "k1" }))}.${b64(JSON.stringify(dados))}`;
    return `${corpo}.${b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chave.privateKey, Buffer.from(corpo)))}`;
  };
  const env = criarEnv({ ACCESS_TEAM_DOMAIN: "time.exemplo", ACCESS_AUD: "app" });
  const pedir = async token => (await chamar(env, sessao, "GET", "/api/sessao",
    { headers: token ? { "Cf-Access-Jwt-Assertion": token } : {} }));
  const agora = Math.floor(Date.now() / 1000);
  const bom = { iss: "https://time.exemplo", aud: ["app"], exp: agora + 60, email: "Ana@Exemplo.com" };

  const ok = await pedir(await assinar(bom));
  assert.equal(ok.status, 200);
  assert.equal(ok.corpo.email, "ana@exemplo.com");

  const ruins = {
    "sem token": null,
    "texto qualquer": "a.b.c",
    "outra chave": await assinar(bom, outro),
    "outro algoritmo": await assinar(bom, certo, "none"),
    "vencido": await assinar({ ...bom, exp: agora - 1 }),
    "outro aplicativo": await assinar({ ...bom, aud: ["outro"] }),
    "outro emissor": await assinar({ ...bom, iss: "https://falso.exemplo" }),
    "sem e-mail": await assinar({ ...bom, email: undefined }),
  };
  for (const [nome, token] of Object.entries(ruins)) assert.equal((await pedir(token)).status, 401, nome);
});

test("lerJson exige objeto JSON; lerId exige inteiro positivo", async () => {
  const req = (body, tipo) => new Request("http://localhost", { method: "POST", body, headers: { "Content-Type": tipo } });
  assert.deepEqual(await lerJson(req('{"a":1}', "application/json; charset=utf-8")), { a: 1 });
  await assert.rejects(lerJson(req('{"a":1}', "text/plain")), { status: 415 });
  for (const ruim of ["{", "[]", "null", "1"]) await assert.rejects(lerJson(req(ruim, "application/json")), { status: 400 });
  assert.equal(lerId("12"), 12);
  for (const ruim of ["0", "-1", "1.5", "abc", "", undefined]) assert.throws(() => lerId(ruim), { status: 404 });
});

test("D1 de teste: batch desfaz tudo se um comando falhar", async () => {
  const db = criarD1();
  const n = () => db.sqlite.prepare("SELECT COUNT(*) AS n FROM clientes").get().n;
  const antes = n();
  await assert.rejects(db.batch([
    db.prepare("INSERT INTO clientes (nome) VALUES (?)").bind("Novo Exemplo"),
    db.prepare("INSERT INTO itens (pedido_id, tipo_ovo) VALUES (?, ?)").bind(9999, "Colher"),
  ]));
  assert.equal(n(), antes);
});
