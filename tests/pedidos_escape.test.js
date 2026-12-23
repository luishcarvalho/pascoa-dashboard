// Rodar com: node --test tests/pedidos_escape.test.js
// Carrega site/pedidos.js num contexto isolado com um DOM mínimo. Dados fictícios.
const test   = require("node:test");
const assert = require("node:assert/strict");
const fs     = require("node:fs");
const path   = require("node:path");
const vm     = require("node:vm");

const FONTE = fs.readFileSync(path.join(__dirname, "..", "site", "pedidos.js"), "utf8");

const ATAQUE = `<img src=x onerror="alert('x')"> & Cia`;
const ATAQUE_ESCAPADO =
  "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; Cia";

const CAMPOS_TEXTO = [
  "pedido", "nome", "tipo", "recheio", "chocolate", "docinho",
  "endereco", "valor", "obs", "recebido", "faltante",
];

function novoElemento() {
  return {
    innerHTML: "", textContent: "", value: "", className: "",
    listeners: {},
    classList: { add() {}, remove() {} },
    setAttribute() {},
    getAttribute() { return "dark"; },
    addEventListener(tipo, fn) { this.listeners[tipo] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

async function carregar(payload, { autenticado = true } = {}) {
  const elementos = {};
  const el = id => (elementos[id] ??= novoElemento());
  const criados = [];
  const contexto = vm.createContext({
    document: {
      documentElement: novoElemento(),
      getElementById: el,
      querySelector: () => ({ href: "http://teste.invalid/" }),
      createElement: () => { const e = novoElemento(); criados.push(e); return e; },
    },
    window: { isAuth: () => autenticado, addEventListener() {}, print() {} },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: async () => ({ ok: true, json: async () => payload }),
    setInterval: () => 0,
    clearInterval() {},
    setTimeout,
  });
  vm.runInContext(FONTE, contexto);
  await new Promise(res => setImmediate(res));
  assert.equal(el("status-pedidos").textContent, "", "a carga não pode falhar");
  return {
    contexto, criados, el,
    conteudo: el("pedidos-content").innerHTML,
    opcoes:   el("daySelectPedidos").innerHTML,
    stats:    el("pedidos-day-stats").innerHTML,
  };
}

function montar(texto) {
  const pedido = Object.fromEntries(CAMPOS_TEXTO.map(c => [c, texto]));
  pedido.infantil = texto;
  return {
    last_updated_utc: null,
    available_days: [texto],
    days: {
      [texto]: { total: texto, cidades: { [texto]: { [texto]: { Entrega: [pedido], Retirada: [pedido] } } } },
    },
  };
}

const tags = html => html.match(/<[^>]*>/g);
const contar = (html, trecho) => html.split(trecho).length - 1;

test("escapeHtml escapa os cinco caracteres e trata valores não textuais", async () => {
  const { contexto } = await carregar(montar("Teste fictício"));
  const { escapeHtml } = contexto;
  assert.equal(escapeHtml(`<b a="1" c='2'>&</b>`),
    "&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt;&amp;&lt;/b&gt;");
  assert.equal(escapeHtml(ATAQUE), ATAQUE_ESCAPADO);
  assert.equal(escapeHtml("Páscoa às 10h"), "Páscoa às 10h");
  assert.equal(escapeHtml(0), "0");
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
});

for (const campo of CAMPOS_TEXTO) {
  test(`campo ${campo} é escapado uma única vez`, async () => {
    const payload = montar("Texto fictício longo");
    const pedido = Object.values(payload.days)[0]
      .cidades["Texto fictício longo"]["Texto fictício longo"].Entrega[0];
    pedido[campo] = ATAQUE;
    const { conteudo } = await carregar(payload);
    assert.ok(conteudo.includes(ATAQUE_ESCAPADO));
    assert.ok(!conteudo.includes("<img"));
    assert.ok(!conteudo.includes("&amp;lt;"));
    assert.ok(!conteudo.includes("&amp;amp;"));
  });
}

test("dados maliciosos não mudam a estrutura do HTML gerado", async () => {
  const normal = await carregar(montar("Texto fictício longo"));
  const hostil = await carregar(montar(ATAQUE));
  assert.deepEqual(tags(hostil.conteudo), tags(normal.conteudo));
  assert.deepEqual(tags(hostil.stats), tags(normal.stats));
  // 2 tabelas x 11 campos + cidade + turno
  assert.equal(contar(hostil.conteudo, ATAQUE_ESCAPADO), 24);
});

test("cidade, turno, total e dia são escapados", async () => {
  const { conteudo, stats, opcoes } = await carregar(montar(ATAQUE));
  assert.match(conteudo, /<div class="cidade-label">\s*&lt;img /);
  assert.ok(conteudo.includes(`<div class="turno-label">${ATAQUE_ESCAPADO}</div>`));
  assert.ok(stats.includes(`Total <strong>${ATAQUE_ESCAPADO}</strong>`));
  assert.equal(opcoes, `<option value="${ATAQUE_ESCAPADO}">${ATAQUE_ESCAPADO}</option>`);
});

test("observação: curta fica inteira e longa é cortada antes do escape", async () => {
  const { contexto } = await carregar(montar("Teste fictício"));
  assert.equal(contexto.obsCell("A & B"), '<span class="obs-text">A &amp; B</span>');
  // 10 caracteres reais, embora o texto escapado passe do limite
  assert.equal(contexto.obsCell(`<"&'<"&'<"`),
    '<span class="obs-text">&lt;&quot;&amp;&#39;&lt;&quot;&amp;&#39;&lt;&quot;</span>');
  const longa = contexto.obsCell("123456789& resto");
  assert.ok(longa.includes('<summary class="obs-summary">123456789&amp;…</summary>'));
  assert.ok(longa.includes('<span class="obs-full">123456789&amp; resto</span>'));
});

test("o HTML do próprio código não é escapado", async () => {
  const { contexto, conteudo } = await carregar(montar("Teste fictício"));
  const traco = '<span style="color:var(--text3)">—</span>';
  assert.equal(contexto.plain(""), traco);
  assert.equal(contexto.masked(null), traco);
  assert.equal(contexto.obsCell(""), traco);
  assert.equal(contexto.faltanteCell("R$ 0,00"), '<span class="faltante-zero">R$ 0,00</span>');
  assert.ok(conteudo.includes('<span class="badge-infantil">Infantil</span>'));
  assert.ok(!conteudo.includes("&lt;"));
});

test("bloqueado: campos privados continuam mascarados", async () => {
  const { contexto, conteudo } = await carregar(montar(ATAQUE), { autenticado: false });
  assert.equal(contexto.masked(ATAQUE), '<span class="priv">•••</span>');
  assert.equal(contexto.obsCell(ATAQUE), '<span class="priv">•••</span>');
  // 2 tabelas x 5 campos públicos + cidade + turno
  assert.equal(contar(conteudo, ATAQUE_ESCAPADO), 12);
  assert.ok(!conteudo.includes("<img"));
});

test("cabeçalho de impressão reescapa dia e cidade lidos do DOM", async () => {
  const { el, criados } = await carregar(montar(ATAQUE));
  // O navegador devolve o texto já decodificado em value e textContent
  el("daySelectPedidos").value = ATAQUE;
  const secao = novoElemento();
  secao.insertBefore = () => {};
  secao.closest = () => ({
    querySelector: () => ({ childNodes: [{ nodeType: 3, textContent: `\n ${ATAQUE}\n ` }] }),
  });
  el("pedidos-content").querySelectorAll = sel => (sel === ".turno-section" ? [secao] : []);
  el("btnPrint").listeners.click();
  assert.equal(criados.length, 1);
  const html = criados[0].innerHTML;
  assert.ok(html.includes(`Pedidos · ${ATAQUE_ESCAPADO}</span>`));
  assert.ok(html.includes(`<div class="turno-page-cidade">${ATAQUE_ESCAPADO}</div>`));
  assert.ok(!html.includes("<img"));
});
