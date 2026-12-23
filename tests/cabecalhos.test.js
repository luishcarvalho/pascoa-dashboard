// Cabeçalhos de segurança do site (site/_headers) e da API.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { ErroApi, json, lerJson, respostaDeErro, semConteudo } from "../functions/_lib/http.js";

const SITE = new URL("../site/", import.meta.url);
const ler = nome => readFileSync(new URL(nome, SITE), "utf8");
const linhas = existsSync(new URL("_headers", SITE)) ? ler("_headers").split(/\r?\n/) : [];
const cabecalho = nome => linhas.find(l => l.trim().toLowerCase().startsWith(`${nome}:`))?.split(/:(.*)/s)[1].trim();
const csp = Object.fromEntries((cabecalho("content-security-policy") ?? "").split(";").map(d => d.trim().split(/\s+/)).map(([d, ...v]) => [d, v]));
const paginas = readdirSync(SITE).filter(n => n.endsWith(".html"));

test("site: regra para todas as páginas, sem iframe, nosniff e Referer só com a origem", () => {
  assert.equal(linhas.find(l => l && !l.startsWith("#")), "/*");
  assert.deepEqual(csp["frame-ancestors"], ["'none'"]);
  assert.deepEqual(csp["default-src"], ["'none'"]);
  assert.deepEqual(csp["connect-src"], ["'self'"]);
  assert.equal(cabecalho("x-content-type-options"), "nosniff");
  // O mapa do OpenStreetMap recusa pedidos sem Referer; o caminho (?pedido=) não pode ir junto.
  assert.equal(cabecalho("referrer-policy"), "strict-origin-when-cross-origin");
  for (const l of linhas) assert.ok(l.length <= 2000, "o Pages ignora linhas com mais de 2000 caracteres");
});

test("CSP tem o hash do script embutido de cada página, e nada além dele", () => {
  assert.ok(paginas.length >= 7);
  const usados = new Set();
  for (const pagina of paginas) {
    const html = ler(pagina);
    for (const [, atributos, codigo] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc=/.test(atributos)) continue;
      const hash = `'sha256-${createHash("sha256").update(codigo).digest("base64")}'`;
      assert.ok(csp["script-src"]?.includes(hash), `${pagina}: falta ${hash} em script-src de site/_headers`);
      usados.add(hash);
    }
    assert.doesNotMatch(html, /<[^>]+\son\w+\s*=|javascript:/i, `${pagina}: a CSP bloqueia script em atributo`);
  }
  assert.deepEqual(csp["script-src"].filter(v => v.startsWith("'sha256-")), [...usados], "hash que nenhuma página usa");
  assert.ok(!csp["script-src"].some(v => /unsafe|\*/.test(v)));
});

test("CSP permite os endereços externos das telas", () => {
  const leaflet = ler("rotas.js").match(/const LEAFLET = "([^"]+)"/)[1];
  assert.ok(csp["script-src"]?.includes(`${leaflet}.js`));
  assert.ok(csp["style-src"].includes(`${leaflet}.css`));
  assert.ok(csp["style-src"].includes("https://fonts.googleapis.com"));
  assert.ok(csp["font-src"].includes("https://fonts.gstatic.com"));
  assert.ok(csp["img-src"].includes(new URL(ler("rotas.js").match(/tileLayer\("([^"{]+)/)[1]).origin));
});

test("API: toda resposta leva nosniff e no-store", () => {
  for (const r of [json({}), semConteudo(), respostaDeErro(new ErroApi(404, "x", "x"))]) {
    assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(r.headers.get("Cache-Control"), "no-store");
  }
});

test("escrita recusa os tipos que um formulário de outro site consegue enviar", async () => {
  for (const tipo of ["application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain", "text/plain; application/json"]) {
    const pedido = new Request("http://localhost", { method: "POST", body: '{"a":1}', headers: { "Content-Type": tipo } });
    await assert.rejects(lerJson(pedido), { status: 415 }, tipo);
  }
});
