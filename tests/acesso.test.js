// Chaves do Cloudflare Access: nbf, troca, vencimento do cache e queda do serviço. Chaves geradas no teste.
import test from "node:test";
import assert from "node:assert/strict";
import { emailDoToken } from "../functions/_lib/acesso.js";
import { chamar, criarEnv } from "./apoio/api.js";
import * as sessao from "../functions/api/sessao.js";

const MIN = 60_000, HORA = 60 * MIN;
const par = () => crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const [velha, nova] = await Promise.all([par(), par()]);
const jwk = async (chave, kid) => ({ ...await crypto.subtle.exportKey("jwk", chave.publicKey), kid });
const VELHA = await jwk(velha, "velha"), NOVA = await jwk(nova, "nova");
const b64 = d => Buffer.from(d).toString("base64url");

let casos = 0;
/** Relógio e serviço de chaves simulados; um domínio por teste, porque o cache é do módulo. */
function ambiente(t) {
  const dominio = `time${++casos}.exemplo`;
  const a = { buscas: 0, agora: Date.now(), certs: () => Response.json({ keys: [VELHA] }) };
  t.mock.method(Date, "now", () => a.agora);
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () => { a.buscas++; return a.certs(); });
  a.entrar = async (chave = velha, kid = "velha", extra = {}) => {
    const s = Math.floor(a.agora / 1000);
    const corpo = `${b64(JSON.stringify({ alg: "RS256", kid }))}.${b64(JSON.stringify(
      { iss: `https://${dominio}`, aud: ["app"], exp: s + 60, email: "ana@exemplo.com", ...extra }))}`;
    const assinatura = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chave.privateKey, Buffer.from(corpo));
    return emailDoToken(`${corpo}.${b64(assinatura)}`, dominio, "app");
  };
  return a;
}
const FORA_DO_AR = {
  "503": () => new Response("", { status: 503 }),
  "sem rede": () => { throw new TypeError("fetch failed"); },
  "200 sem keys": () => Response.json({ success: false }),
  "200 com keys vazio": () => Response.json({ keys: [] }),
  "200 com chave incompleta": () => Response.json({ keys: [{ kid: "velha" }] }),
  "200 com null": () => Response.json(null),
};

test("nbf: token que ainda não vale é recusado, com 60 s de folga", async t => {
  const a = ambiente(t), s = Math.floor(a.agora / 1000);
  assert.equal(await a.entrar(velha, "velha", { nbf: s + 30 }), "ana@exemplo.com");
  assert.equal(await a.entrar(velha, "velha", { nbf: s + 120, exp: s + 600 }), null);
});

test("troca de chave: a nova é aceita depois de um minuto, sem esperar o cache vencer", async t => {
  const a = ambiente(t);
  assert.equal(await a.entrar(), "ana@exemplo.com");
  a.certs = () => Response.json({ keys: [NOVA, VELHA] });
  assert.equal(await a.entrar(nova, "nova"), null);
  a.agora += MIN + 1;
  assert.equal(await a.entrar(nova, "nova"), "ana@exemplo.com");
  assert.equal(await a.entrar(), "ana@exemplo.com");
  assert.equal(a.buscas, 2);
});

test("cache vence em uma hora: chave retirada deixa de valer", async t => {
  const a = ambiente(t);
  await a.entrar();
  a.certs = () => Response.json({ keys: [NOVA] });
  a.agora += HORA - 1;
  assert.equal(await a.entrar(), "ana@exemplo.com");
  assert.equal(a.buscas, 1);
  a.agora += 1;
  assert.equal(await a.entrar(), null);
  assert.equal(a.buscas, 2);
});

for (const [nome, certs] of Object.entries(FORA_DO_AR)) {
  test(`busca falha (${nome}): as chaves conhecidas valem por até 24 h e a volta é percebida em um minuto`, async t => {
    const a = ambiente(t);
    await a.entrar();
    a.certs = certs;
    a.agora += HORA;
    assert.equal(await a.entrar(), "ana@exemplo.com");
    assert.equal(await a.entrar(nova, "velha"), null, "assinatura de outra chave");
    assert.equal(await a.entrar(nova, "nova"), null, "chave desconhecida");
    assert.equal(a.buscas, 2, "uma tentativa por minuto");
    a.agora += 23 * HORA - 1;
    assert.equal(await a.entrar(), "ana@exemplo.com");
    a.agora += 1;
    await assert.rejects(a.entrar());
    a.certs = () => Response.json({ keys: [VELHA] });
    assert.equal(await a.entrar(), "ana@exemplo.com");
  });

  test(`sem nenhuma chave conhecida (${nome}): ninguém entra, e a resposta ruim não fica em cache`, async t => {
    const a = ambiente(t);
    a.certs = certs;
    await assert.rejects(a.entrar());
    a.certs = () => Response.json({ keys: [VELHA] });
    assert.equal(await a.entrar(), "ana@exemplo.com");
  });
}

test("DEV_EMAIL só vale no host exato da própria máquina", async () => {
  const pedir = async origem => (await chamar(criarEnv(), sessao, "GET", `${origem}/api/sessao`)).status;
  for (const host of ["http://localhost:8802", "http://127.0.0.1"]) assert.equal(await pedir(host), 200, host);
  for (const host of ["https://localhost.exemplo", "https://meulocalhost", "https://localhost.pages.dev", "https://x.localhost", "https://localhost."]) {
    assert.equal(await pedir(host), 401, host);
  }
});
