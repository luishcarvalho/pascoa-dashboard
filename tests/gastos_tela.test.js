// Tela de gastos: funções puras e fluxos com fetch simulado conforme docs/api.md. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = ["comum.js", "cadastro.js", "gastos.js"]
  .map(nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v)); // objetos do vm têm outro protótipo

const VAZIO = {
  data: null, categoria: null, produto: null, volume: null, loja: null, quantidade: null, valor_unitario_centavos: null,
  valor_total_centavos: 0, metodo: null, parcelas: null, banco: null, desconto: null, observacao: null,
};
const LEITE = {
  ...VAZIO, id: 1, temporada: 2027, versao: 2, data: "2027-02-10", categoria: "Matéria Prima", produto: "Leite condensado",
  loja: "Mercado Exemplo", quantidade: 1.5, valor_unitario_centavos: 600, valor_total_centavos: 900, metodo: "Cartão",
};
const CAIXAS = { ...VAZIO, id: 2, temporada: 2027, versao: 1, categoria: "Embalagem", produto: "Caixas", loja: "Loja Exemplo", valor_total_centavos: 15000 };

const CAIU = Symbol("sem conexão");
const erro = (status, codigo, extra = {}) => ({ status, corpo: { erro: { codigo, mensagem: `Mensagem ${codigo}`, ...extra } } });
const ok = (corpo, status = 200) => ({ status, corpo });

/** Simula a API com uma lista de gastos em memória. `rotas` troca a resposta de uma rota. */
function ambiente(rotas = {}, { guarda = {}, confirmar = () => true, banco = [LEITE, CAIXAS], chaves = {}, relogio = { hoje: "2027-02-20", agora: 1e12 } } = {}) {
  const chamadas = [];
  let geradas = 0;
  const api = { gastos: limpo(banco), proximo: 100, chaves };
  // Como na API: a mesma chave devolve o gasto já gravado, como está agora.
  const gravar = ({ chave_envio: chave, ...corpo }) => {
    assert.ok(chave, "todo POST leva chave_envio");
    const igual = api.gastos.find(g => g.id === api.chaves[chave]);
    if (igual) return igual;
    const g = { ...VAZIO, ...corpo, id: api.proximo++, versao: 1 };
    api.chaves[chave] = g.id;
    api.gastos.unshift(g);
    return g;
  };
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, crypto,
    fetch: async (url, { method, body }) => {
      const chamada = { rota: `${method} ${url.replace("/api/", "")}`, corpo: body && JSON.parse(body) };
      chamadas.push(chamada);
      let r = rotas[chamada.rota];
      if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
      if (typeof r === "function") r = r(chamada.corpo, api);
      if (r === CAIU) throw new TypeError("Failed to fetch");
      if (r === "login") return { type: "opaqueredirect", status: 0, ok: false };
      if (!r && chamada.rota === "GET catalogo") r = ok({ temporada: 2027 });
      if (!r && /^GET gastos/.test(chamada.rota)) r = ok({ gastos: api.gastos, total_centavos: 0 });
      if (!r && chamada.rota === "POST gastos") r = ok({ gasto: gravar(chamada.corpo) }, 201);
      assert.ok(r, `rota não simulada: ${chamada.rota}`);
      return { status: r.status, ok: r.status < 400, json: async () => limpo(r.corpo) };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = {
    confirmar, chave: () => `chave-${++geradas}`, hoje: () => relogio.hoje, agora: () => relogio.agora, limiteMs: 1000,
    guarda: { getItem: k => guarda[k] ?? null, setItem: (k, v) => { guarda[k] = String(v); }, removeItem: k => { delete guarda[k]; } },
  };
  const gas = vm.runInContext("criarGastos(opcoes)", ctx);
  return { ctx, gas, e: gas.estado, api, gravar, guarda, relogio, chamadas, html: () => ctx.htmlTelaGastos(gas.estado), escritas: () => chamadas.filter(c => !c.rota.startsWith("GET")) };
}

async function preenchido(rotas, opcoes) {
  const a = ambiente(rotas, opcoes);
  await a.gas.carregarInicio();
  a.gas.novo();
  a.gas.escolher("categoria", "Embalagem");
  a.gas.digitar("produto", " Fitas ");
  a.gas.digitar("valor", "35,50");
  return a;
}

async function corrigindo(rotas, opcoes) {
  const a = ambiente(rotas, opcoes);
  await a.gas.carregarInicio();
  a.gas.abrir(1);
  return a;
}

test("quantidade e parcelas: formatos aceitos e ida e volta", () => {
  const { ctx } = ambiente();
  const casos = { "24": 24, "1,5": 1.5, "0.5": 0.5, "0.500": 0.5, "1.500": 1500, "1.500,25": 1500.25, "": null, "dois": NaN, "-1": NaN, "1,2,3": NaN };
  for (const [t, v] of Object.entries(casos)) assert.equal(ctx.lerQuantidade(t), v, t);
  for (const n of [0, 24, 1.5, 0.125, 1234.567]) assert.equal(ctx.lerQuantidade(ctx.textoQuantidade(n)), n);
  assert.equal(ctx.lerParcelas("3"), 3);
  for (const t of ["0", "1,5", "x"]) assert.equal(ctx.lerParcelas(t), NaN);
});

test("total sugerido não troca o digitado", async () => {
  const a = await preenchido();
  assert.equal(a.ctx.sugerirTotal({ quantidade: "1,005", unitario: "1", valor: "" }), 101, "sem erro de ponto flutuante");
  a.gas.alternarDetalhes();
  a.gas.digitar("quantidade", "24");
  a.gas.digitar("unitario", "6");
  assert.equal(a.e.form.valor, "35,50");
  assert.match(a.html(), /Usar como valor total: R\$\s144,00/);
  a.gas.usarTotal();
  assert.equal(a.e.form.valor, "144,00");
  assert.ok(!a.html().includes("Usar como valor total"));
});

test("lista: total, busca sem acento e filtro por categoria", async () => {
  const a = ambiente();
  await a.gas.carregarInicio();
  assert.match(a.html(), /Total da temporada<\/span><span>2 gastos<.*<strong>R\$\s159,00/s);
  a.e.busca = "mercado";
  assert.match(a.html(), /Total deste filtro<\/span><span>1 gasto<.*<strong>R\$\s9,00<.*de R\$\s159,00 na temporada/s);
  a.e.busca = "";
  a.e.categoria = "Embalagem";
  assert.ok(a.html().includes("Caixas") && !a.html().includes("Leite condensado"));
  assert.match(a.html(), /style="--cor:var\(--cat2\)" id="gasto-/, "cor da Embalagem, a mesma do Financeiro");
  assert.match(a.html(), /data-menu="gastos"/);
});

test("lançar: corpo do POST com a data de hoje e volta à lista", async () => {
  const a = await preenchido();
  await a.gas.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { ...VAZIO, chave_envio: "chave-1", temporada: 2027, data: "2027-02-20", categoria: "Embalagem", produto: "Fitas", valor_total_centavos: 3550 });
  assert.equal(a.e.tela, "lista");
  assert.equal(a.e.gastos.length, 3);
  assert.equal(a.guarda.gastos_rascunho, undefined);
});

test("validação local e da API: abre os detalhes quando o erro está neles", async () => {
  const a = await preenchido({ "POST gastos": erro(400, "dados_invalidos", { campos: { banco: "Banco inválido." } }) });
  a.gas.digitar("valor", "");
  a.gas.digitar("parcelas", "0");
  await a.gas.salvar();
  assert.deepEqual(Object.keys(a.e.campos).sort(), ["parcelas", "valor_total_centavos"]);
  assert.equal(a.e.form.detalhes, true);
  assert.equal(a.escritas().length, 0);
  a.gas.digitar("valor", "10");
  a.gas.digitar("parcelas", "");
  await a.gas.salvar();
  assert.match(a.html(), /data-erro="banco">Banco inválido\./);
  assert.equal(a.e.form.incerto, false, "recusado pela API não deixa dúvida");
});

test("resposta perdida que gravou: o reenvio leva a mesma chave, mesmo com a aba recarregada", async () => {
  const a = await preenchido({ "POST gastos": c => { a.gravar(c); return CAIU; } });
  await a.gas.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.match(a.html(), /está guardado/);
  const b = ambiente({}, { guarda: a.guarda, banco: a.api.gastos, chaves: a.api.chaves });
  await b.gas.carregarInicio();
  await b.gas.salvar();
  assert.deepEqual(b.escritas().map(c => [c.rota, c.corpo.chave_envio]), [["POST gastos", "chave-1"]]);
  assert.equal(b.api.gastos.length, 3);
  assert.equal(b.e.tela, "lista");
});

test("resposta perdida que não gravou: reenvia e grava, mesmo com um gasto igual na lista", async () => {
  const igual = { ...CAIXAS, id: 3, produto: "Fitas", valor_total_centavos: 3550, data: "2027-02-20", loja: null };
  const a = await preenchido({ "POST gastos": [CAIU, undefined] }, { banco: [igual] });
  await a.gas.salvar();
  await a.gas.salvar();
  assert.deepEqual(a.escritas().map(c => c.corpo.chave_envio), ["chave-1", "chave-1"]);
  assert.equal(a.api.gastos.length, 2);
  assert.equal(a.e.tela, "lista");
});

/** POST que grava e perde a primeira resposta; o PATCH segue a API. */
const perdeAPrimeira = a => {
  let n = 0;
  return {
    "POST gastos": c => { const gasto = a().gravar(c); return n++ ? ok({ gasto }) : CAIU; },
    "PATCH gastos/100": ({ versao, ...c }, api) => {
      if (versao !== api.gastos[0].versao) return erro(409, "versao_desatualizada");
      Object.assign(api.gastos[0], c, { versao: versao + 1 });
      return ok({ gasto: api.gastos[0] });
    },
  };
};

test("mudança depois da resposta perdida: vai por PATCH, sem se perder e sem lançar outro", async () => {
  const a = await preenchido(perdeAPrimeira(() => a));
  await a.gas.salvar();
  a.gas.digitar("valor", "40");
  a.gas.digitar("loja", "Loja Nova");
  await a.gas.salvar();
  assert.deepEqual(limpo(a.escritas().at(-1)), { rota: "PATCH gastos/100", corpo: { versao: 1, loja: "Loja Nova", valor_total_centavos: 4000 } });
  assert.equal(a.api.gastos.length, 3);
  assert.equal(a.api.gastos[0].valor_total_centavos, 4000);
  assert.equal(a.e.tela, "lista");
});

test("mudança depois da resposta perdida, e o PATCH também cai: salvar de novo só altera", async () => {
  const rotas = perdeAPrimeira(() => a);
  const patch = rotas["PATCH gastos/100"];
  let caiu = false;
  rotas["PATCH gastos/100"] = (c, api) => { const r = patch(c, api); if (caiu) return r; caiu = true; return CAIU; };
  const a = await preenchido(rotas);
  await a.gas.salvar();
  a.gas.digitar("valor", "40");
  await a.gas.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.equal(JSON.parse(a.guarda.gastos_rascunho).form.id, 100);
  await a.gas.salvar();
  assert.deepEqual(a.escritas().map(c => c.rota), ["POST gastos", "POST gastos", "PATCH gastos/100", "PATCH gastos/100"]);
  assert.equal(a.e.tela, "lista");
  assert.equal(a.api.gastos.length, 3);
});

test("gasto gravado e corrigido por outra pessoa: não grava por cima sem ela conferir", async () => {
  const a = await preenchido(perdeAPrimeira(() => a));
  await a.gas.salvar();
  Object.assign(a.api.gastos[0], { loja: "Loja da Correção", versao: 2 });
  await a.gas.salvar();
  assert.equal(a.e.tela, "form");
  assert.equal(a.e.aviso.codigo, "ja_gravado");
  assert.equal(a.e.enviando, false);
  assert.equal(a.api.gastos[0].loja, "Loja da Correção");
  await a.gas.salvar();
  assert.equal(a.escritas().at(-1).corpo.versao, 2);
  assert.equal(a.e.tela, "lista");
});

test("chave de gasto excluído: só vira gasto novo com um toque", async () => {
  const a = await preenchido({ "POST gastos": [CAIU, erro(404, "nao_encontrado"), undefined] });
  await a.gas.salvar();
  await a.gas.salvar();
  assert.equal(a.e.aviso.codigo, "excluido");
  assert.ok(a.html().includes("Lançar como gasto novo"));
  await a.gas.salvarComoNovo();
  assert.deepEqual(a.escritas().map(c => c.corpo.chave_envio), ["chave-1", "chave-1", "chave-2"]);
  assert.equal(a.e.tela, "lista");
});

test("dois gastos iguais de propósito são dois lançamentos", async () => {
  const a = await preenchido();
  await a.gas.salvar();
  a.gas.novo();
  a.gas.escolher("categoria", "Embalagem");
  a.gas.digitar("produto", "Fitas");
  a.gas.digitar("valor", "35,50");
  await a.gas.salvar();
  assert.equal(a.api.gastos.length, 4);
});

test("corrigir: PATCH só com o que mudou; sem mudança não chama a API", async () => {
  const a = await corrigindo({ "PATCH gastos/1": c => ok({ gasto: { ...LEITE, ...c, versao: 3 } }) });
  assert.equal(a.e.form.detalhes, true);
  assert.match(a.html(), /id="data-gasto"[^>]*data-calendario/);
  assert.doesNotMatch(a.html(), /type="date"/);
  await a.gas.salvar();
  assert.equal(a.escritas().length, 0);
  a.gas.abrir(1);
  a.gas.escolher("metodo", "Cartão");
  a.gas.digitar("data", "");
  await a.gas.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 2, data: null, metodo: null });
});

test("corrigir: 409 oferece recarregar; se o gravado já é o da tela, conta como salvo", async () => {
  const a = await corrigindo({ "PATCH gastos/1": erro(409, "versao_desatualizada") });
  a.gas.digitar("loja", "Outra loja");
  await a.gas.salvar();
  assert.ok(a.html().includes("Recarregar o gasto"));
  assert.equal(a.e.form.loja, "Outra loja");
  a.api.gastos[0] = { ...LEITE, loja: "Outra loja", versao: 3 };
  await a.gas.salvar();
  assert.equal(a.e.tela, "lista");
});

/** PATCH do gasto 1 com as regras da API; `perder` diz o que fazer com cada envio. */
const patchDoLeite = perder => ({ versao, ...c }, api) => {
  const falha = perder.shift();
  if (falha === "envio") return CAIU;
  const g = api.gastos.find(x => x.id === 1);
  if (versao !== g.versao) return erro(409, "versao_desatualizada");
  Object.assign(g, c, { versao: versao + 1 });
  return falha === "resposta" ? CAIU : ok({ gasto: g });
};

test("corrigir com resposta perdida: reconhece a própria alteração e grava só a diferença", async () => {
  const a = await corrigindo({ "PATCH gastos/1": patchDoLeite(["resposta"]) });
  a.gas.digitar("loja", "L1");
  await a.gas.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  a.gas.digitar("produto", "P1");
  await a.gas.salvar();
  assert.equal(a.e.tela, "lista");
  assert.deepEqual(limpo(a.escritas().at(-1).corpo), { versao: 3, produto: "P1" });

  const b = await corrigindo({ "PATCH gastos/1": patchDoLeite(["resposta"]) });
  b.gas.digitar("loja", "L1");
  await b.gas.salvar();
  b.gas.digitar("loja", LEITE.loja);
  await b.gas.salvar();
  assert.equal(b.api.gastos[0].loja, LEITE.loja, "desfeita na tela, desfeita no banco");
});

test("corrigir com resposta perdida e mudança de outra pessoa: o aviso continua", async () => {
  for (const falha of ["resposta", "envio"]) {
    const a = await corrigindo({ "PATCH gastos/1": patchDoLeite([falha]) });
    a.gas.digitar("loja", "L1");
    await a.gas.salvar();
    const g = a.api.gastos.find(x => x.id === 1);
    Object.assign(g, { banco: "Banco da outra pessoa", versao: g.versao + 1 });
    a.gas.digitar("produto", "P1");
    await a.gas.salvar();
    assert.equal(a.e.aviso.codigo, "versao_desatualizada", falha);
    assert.equal(g.produto, LEITE.produto);
  }
});

test("toque duplo em Salvar gasto envia uma vez", async () => {
  const a = await preenchido();
  await Promise.all([a.gas.salvar(), a.gas.salvar()]);
  assert.equal(a.escritas().length, 1);
  assert.equal(a.api.gastos.length, 3);
});

test("gasto intacto não vira rascunho nem pede confirmação depois da meia-noite", async () => {
  const a = ambiente();
  await a.gas.carregarInicio();
  a.gas.novo();
  a.relogio.hoje = "2027-02-21";
  assert.equal(a.gas.temMudanca(), false);
  a.gas.digitar("loja", "x");
  assert.equal(a.gas.temMudanca(), true);
});

test("rascunho de gasto: sobrevive a fechar a aba, vence em 48 horas e leva junto o de pedido vencido", async () => {
  const a = await preenchido();
  const nova = async horas => {
    const b = ambiente({}, { guarda: { ...a.guarda, cadastro_rascunho: JSON.stringify({ em: 1 }) }, relogio: { hoje: "2027-02-22", agora: 1e12 + horas * 3600e3 } });
    await b.gas.carregarInicio();
    assert.equal(b.guarda.cadastro_rascunho, undefined);
    return b;
  };
  assert.equal((await nova(47)).e.form.valor, "35,50");
  const vencido = await nova(49);
  assert.equal(vencido.e.form, null);
  assert.equal(vencido.guarda.gastos_rascunho, undefined);
});

test("gastos em duas abas: a segunda a mexer é avisada e não grava por cima", async () => {
  const a = await preenchido();
  const b = ambiente({}, { guarda: a.guarda });
  await b.gas.carregarInicio();
  b.gas.digitar("loja", "aba B");
  a.gas.digitar("loja", "aba A");
  assert.equal(a.e.outraAba, "mudou");
  assert.match(a.html(), /data-acao="usarOutraAba"/);
  assert.equal(JSON.parse(a.guarda.gastos_rascunho).form.loja, "aba B");
  await a.gas.usarOutraAba();
  assert.equal(a.e.form.loja, "aba B");
});

test("voltar ao app recarrega a lista de gastos e não toca no formulário aberto", async () => {
  const a = await preenchido();
  const buscas = () => a.chamadas.filter(c => c.rota.startsWith("GET gastos")).length;
  const antes = buscas();
  await a.gas.voltouAoApp();
  assert.equal(buscas(), antes);
  assert.equal(a.e.form.valor, "35,50");
  a.gas.voltar();
  const naLista = buscas();
  await a.gas.voltouAoApp();
  assert.equal(buscas(), naLista + 1);
});

test("excluir: confirma com nome e valor; resposta perdida e 404 acabam na lista", async () => {
  const perguntas = [];
  const a = await corrigindo({ "DELETE gastos/1?versao=2": [CAIU, erro(404, "nao_encontrado")] }, { confirmar: m => { perguntas.push(m); return true; } });
  await a.gas.excluir();
  assert.match(perguntas[0], /Leite condensado, de R\$\s9,00/);
  assert.equal(a.e.aviso.codigo, "exclusao_incerta");
  await a.gas.excluir();
  assert.equal(a.e.tela, "lista");
  assert.match(a.e.aviso.mensagem, /já estava excluído/);
});

test("login expirado mantém o rascunho; trocar de gasto com mudança pede confirmação", async () => {
  const a = await preenchido({ "POST gastos": "login" }, { confirmar: () => false });
  await a.gas.salvar();
  assert.ok(a.html().includes("Entrar de novo"));
  assert.equal(JSON.parse(a.guarda.gastos_rascunho).form.valor, "35,50");
  a.gas.voltar();
  a.gas.abrir(1);
  assert.equal(a.e.form.produto, " Fitas ");
  assert.ok(a.html().includes("Não salvo: Fitas"));
});

test("dados hostis são escapados na lista e no formulário", async () => {
  const mau = '"><img src=x onerror=1>';
  const g = { ...LEITE, produto: mau, loja: mau, categoria: "Outros", volume: mau, banco: mau, desconto: mau, observacao: `</textarea>${mau}` };
  const a = ambiente({}, { banco: [g] });
  await a.gas.carregarInicio();
  a.e.busca = mau;
  const telas = [a.html()];
  a.gas.abrir(1);
  telas.push(a.html());
  for (const h of telas) assert.ok(h.includes("&lt;img") && !h.includes("<img"));
});
