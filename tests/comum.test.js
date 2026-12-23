// api() de site/comum.js: opções do fetch, cancelamento e login vencido.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = fs.readFileSync(path.join(__dirname, "..", "site", "comum.js"), "utf8");
const abrir = fetch => vm.runInNewContext(`${FONTE}\n({ api, apiComPrazo })`, { fetch, setTimeout, clearTimeout, AbortController });
const resposta = dados => ({ status: 200, ok: true, json: async () => dados });

test("o redirecionamento do login não é seguido e vira login expirado", async () => {
  let opcoes;
  const { api } = abrir(async (url, o) => { opcoes = o; return { type: "opaqueredirect", status: 0, ok: false }; });
  await assert.rejects(api("GET", "sessao"), { codigo: "nao_autenticado", status: 401 });
  assert.equal(opcoes.redirect, "manual");
});

test("sem sinal, api() continua como antes; com sinal, ele chega ao fetch", async () => {
  const vistas = [];
  const { api } = abrir(async (url, o) => { vistas.push([url, o]); return resposta({ ok: 1 }); });
  assert.deepEqual(await api("POST", "gastos", { a: 1 }), { ok: 1 });
  assert.equal(vistas[0][0], "/api/gastos");
  assert.equal(vistas[0][1].body, '{"a":1}');
  assert.equal(vistas[0][1].signal, undefined);
  const { signal } = new AbortController();
  await api("GET", "gastos", undefined, signal);
  assert.equal(vistas[1][1].signal, signal);
  assert.equal(vistas[1][1].body, undefined);
});

test("passado o limite, o envio é cancelado de verdade e conta como sem conexão", async () => {
  let sinal;
  const mudo = signal => new Promise((_, recusar) => signal.addEventListener("abort", () => recusar(signal.reason)));
  const semResposta = abrir((url, { signal }) => { sinal = signal; return mudo(signal); });
  await assert.rejects(semResposta.apiComPrazo(10, "GET", "pedidos"), { codigo: "sem_conexao" });
  assert.ok(sinal.aborted);
  // O cabeçalho chegou, mas o corpo não.
  const pelaMetade = abrir(async (url, { signal }) => ({ status: 200, ok: true, json: () => mudo(signal) }));
  await assert.rejects(pelaMetade.apiComPrazo(10, "GET", "pedidos"), { codigo: "sem_conexao" });
  // Respondeu a tempo: nada é cancelado depois.
  const rapido = abrir(async (url, { signal }) => { sinal = signal; return resposta({}); });
  await rapido.apiComPrazo(10, "GET", "pedidos");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sinal.aborted, false);
});
