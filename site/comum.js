// Funções comuns das telas. Carregar antes do script da página.

// No computador, os dados são inventados e a tela é igual à publicada: a faixa no topo evita cadastrar no lugar errado.
const ehSiteDeTeste = endereco => ["localhost", "127.0.0.1"].includes(endereco);
if (typeof location !== "undefined" && ehSiteDeTeste(location.hostname)) {
  document.documentElement.classList.add("teste");
  document.title = `TESTE · ${document.title}`;
}

// ── Dados de teste (provisório): mostra o site com outro banco, só de dados inventados. Vale só nesta aba. ──
const CHAVE_FICTICIO = "dados_ficticios";
const lerFicticio = () => { try { return sessionStorage.getItem(CHAVE_FICTICIO) === "1"; } catch { return false; } };
const DADOS_FICTICIOS = lerFicticio(); // fixo até recarregar: a tela, a faixa e o que ela grava são sempre do mesmo banco
if (DADOS_FICTICIOS) {
  document.documentElement.classList.add("teste", "ficticio");
  document.title = `DADOS DE TESTE · ${document.title.replace("TESTE · ", "")}`;
}
if (typeof window !== "undefined") {
  // Voltar pelo navegador pode trazer a página guardada do outro modo.
  window.addEventListener?.("pageshow", ev => { if (ev.persisted && lerFicticio() !== DADOS_FICTICIOS) location.reload(); });
}
function alternarFicticio() {
  try { DADOS_FICTICIOS ? sessionStorage.removeItem(CHAVE_FICTICIO) : sessionStorage.setItem(CHAVE_FICTICIO, "1"); } catch { return; }
  location.assign(location.pathname); // sem ?pedido=: os números são de outro banco
}
/** localStorage ou sessionStorage com os rascunhos de cada modo separados. */
const guardaDoModo = guarda => (!DADOS_FICTICIOS ? guarda : {
  getItem: nome => guarda.getItem(`ficticio_${nome}`),
  setItem: (nome, texto) => guarda.setItem(`ficticio_${nome}`, texto),
  removeItem: nome => guarda.removeItem(`ficticio_${nome}`),
});

/** Escapa texto para innerHTML e atributos entre aspas. */
function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** 7550 → "R$ 75,50" */
function reais(centavos) {
  return ((centavos ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** "2027-03-26" → "sex 26/03" */
function dataBr(iso) {
  if (!iso) return "—";
  const [a, m, d] = iso.split("-").map(Number);
  const semana = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return `${semana} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

/** Nome de uma opção do catálogo, inclusive das que saíram de linha. */
const nomeNoCatalogo = (catalogo, grupo, id) => [...catalogo[grupo], ...(catalogo.inativos?.[grupo] ?? [])].find(o => o.id === id)?.nome
  ?? `Fora do catálogo (nº ${id})`;

/** Quantos docinhos de cada: { id: n }. Ovo antigo guarda só um combinado; null se não der para saber as quantidades. */
function quantidadesDocinhos(catalogo, i) {
  if (i.docinhos) return i.docinhos;
  if (!i.docinho_id) return {};
  return [...catalogo.docinhos, ...(catalogo.inativos?.docinhos ?? [])].find(d => d.id === i.docinho_id)?.quantidades ?? null;
}

/** "6 Brigadeiro + 3 Morango", o nome do combinado num ovo antigo, ou "" sem docinho. */
function textoDocinhos(catalogo, i) {
  if (!i.docinhos) return i.docinho_id ? nomeNoCatalogo(catalogo, "docinhos", i.docinho_id) : "";
  const unidades = catalogo.docinho_unidades ?? [];
  const lugar = id => { const n = unidades.findIndex(u => u.id === Number(id)); return n < 0 ? unidades.length : n; };
  return Object.entries(i.docinhos).sort((a, b) => lugar(a[0]) - lugar(b[0]))
    .map(([id, n]) => `${n} ${unidades[lugar(id)]?.nome ?? "docinho"}`).join(" + ");
}

/** O ovo por extenso, na Produção e nas Entregas: { principal, detalhes }. */
function ovoPorExtenso(i, catalogo) {
  const nome = (grupo, id) => nomeNoCatalogo(catalogo, grupo, id);
  const recheio = !i.recheio_id ? "recheio não informado"
    : i.recheio2_id ? `½ ${nome("recheios", i.recheio_id)} + ½ ${nome("recheios", i.recheio2_id)}`
    : nome("recheios", i.recheio_id);
  return {
    principal: `${i.tipo_ovo} · ${recheio}`,
    detalhes: [
      i.chocolate_id ? `chocolate ${nome("chocolates", i.chocolate_id)}` : "chocolate não informado",
      i.casca_id && `casca ${nome("cascas", i.casca_id)}`,
      textoDocinhos(catalogo, i) ? `${i.docinhos ? "docinhos" : "docinho"}: ${textoDocinhos(catalogo, i).replace(/(\d) /g, "$1\u00a0")}` : "sem docinho",
    ].filter(Boolean).join(" · "),
  };
}

/** Só para mostrar: o "·" não começa linha e a quantidade não se separa do nome ("4 Ninho"). */
const prender = texto => texto.replace(/ · /g, "\u00a0· ").replace(/(\d) (?=\p{Lu}|ovo)/gu, "$1\u00a0");

/** Etiqueta com o número do pedido, igual em todas as telas. */
const etiquetaPedido = numero => (numero ? `<span class="numero-pedido" title="Pedido ${escapeHtml(numero)}">${escapeHtml(numero)}</span>` : "");

// Telas na ordem da gaveta: [endereço, nome, desenho]. Desenhos em traço, numa grade de 24 × 24.
// A ordem das formas importa: styles.css move cada uma quando o mouse passa. pathLength="1": traço que se desenha.
const TELAS = [
  ["Dia a dia", [
    ["cadastro", "Pedidos", '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9z"/><path pathLength="1" d="M9 11h6"/><path pathLength="1" d="M9 15h4"/>'],
    ["pedidos", "Produção", '<path d="M12 3c-3.5 0-6.5 5-6.5 10a6.5 6.5 0 0 0 13 0C18.5 8 15.5 3 12 3z"/><path d="M6 11l3 2 3-2 3 2 3-2"/>'],
    ["rotas", "Entregas", '<path d="M12 21s-7-6.3-7-11.5a7 7 0 0 1 14 0C19 14.7 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'],
    ["fila", "Pronta entrega", '<circle cx="9" cy="8" r="3"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path pathLength="1" d="M17 8h4"/><path pathLength="1" d="M17 12h4"/><path pathLength="1" d="M18 16h3"/>'],
  ]],
  ["Números", [
    ["metricas", "Métricas", '<path d="M4 20h16"/><path d="M7 20v-7"/><path d="M12 20V5"/><path d="M17 20v-10"/>'],
    ["financeiro", "Financeiro", '<rect class="nota" x="3" y="6" width="18" height="12" rx="2"/><rect class="nota" x="3" y="6" width="18" height="12" rx="2"/><rect class="frente" x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 12h.01M17.5 12h.01"/>'],
    ["gastos", "Gastos", '<clipPath id="recorte-cupom"><path d="M0 0h24v22.2H0z"/></clipPath><g class="recibo"><g clip-path="url(#recorte-cupom)"><path class="cupom" d="M6 21V3h12v18M9 8h6M9 12h6"/></g><path class="rasgo" pathLength="1" d="M6 21l3-2 3 2 3-2 3 2"/></g>'],
    ["predicao", "Predição", '<path pathLength="1" d="M4 17l5-5 4 3 7-8"/><path pathLength="1" d="M20 7h-5"/><path pathLength="1" d="M20 7v5"/>'],
  ]],
];
// Fica no pé da gaveta, separada das telas do dia a dia. Cada trilho tem dois traços, um de cada lado do botão;
// o tracejado é o tamanho à vista, que muda quando o botão desliza.
const TELA_PARAMETROS = ["parametros", "Parâmetros", '<path stroke-dasharray="9 20" d="M4 7h9"/><path stroke-dasharray="1 20" d="M20 7h-7"/><path stroke-dasharray="1 20" d="M4 17h7"/><path stroke-dasharray="9 20" d="M20 17h-9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>'];
const DESENHOS = {
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  fechar: '<path d="M6 6l12 12M18 6L6 18"/>',
  voltar: '<path d="M15 5l-7 7 7 7"/>',
  atualizar: '<path class="giro" d="M19.7 15.6A8.5 8.5 0 1 1 12 3.5c2.4 0 4.6.95 6.3 2.6L20.5 8.3M20.5 3.5v4.8h-4.8"/>',
  // O papel entra por cima e sai impresso por baixo. Enquanto ele não sai, papel-fundo fecha a base da impressora; os recortes escondem o que ainda está dentro da impressora.
  imprimir: '<clipPath id="papel-entra"><path d="M0-2h24V9H0z"/></clipPath><clipPath id="papel-sai"><path d="M0 14h24v12H0z"/></clipPath>' +
    '<g clip-path="url(#papel-entra)"><path class="papel-entrando" d="M7 12V3h10v9z"/></g><path d="M7 17H4v-8h16v8h-3M7 14h10"/><path class="papel-fundo" d="M7 17h10"/>' +
    '<g clip-path="url(#papel-sai)"><path class="papel-saindo" d="M7 12v9h10v-9"/></g>',
  calendario: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  feito: '<circle cx="12" cy="12" r="11" fill="currentColor" stroke="none"/><path class="traco" pathLength="1" d="M7.2 12.4l3.2 3.2 6.4-6.8"/>',
  lapis: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5-11 11zM13.5 7l3.5 3.5"/>',
  avancar: '<path d="M9 5l7 7-7 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  local: '<path d="M12 21s-7-6.3-7-11.5a7 7 0 0 1 14 0C19 14.7 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  ficticio: '<path d="M9.5 3h5M10.5 3v6.2L5 18.6A1.6 1.6 0 0 0 6.4 21h11.2a1.6 1.6 0 0 0 1.4-2.4L13.5 9.2V3"/><path d="M7.6 14.5h8.8"/>', // frasco de laboratório
  alerta: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.3 4a2 2 0 0 1 3.4 0l8 13.9a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM10.9 8.6v6h2.2v-6zM10.9 16.2v2.2h2.2v-2.2z"/>',
  // Um astro só: na lua, o círculo cresce e outro entra e o morde; no sol, ele encolhe e os raios saem.
  tema: '<mask id="fora-da-mordida"><path fill="#fff" stroke="none" d="M-6-6h36v36H-6z"/><circle class="mordida" cx="18" cy="6" r="7.8" fill="#000" stroke="none"/></mask>' +
    '<clipPath id="dentro-do-astro"><circle class="astro borda" cx="12" cy="12" r="9.3"/></clipPath>' +
    '<g mask="url(#fora-da-mordida)"><circle class="astro" cx="12" cy="12" r="8.4"/></g><g clip-path="url(#dentro-do-astro)"><circle class="mordida" cx="18" cy="6" r="8.7"/></g>' +
    '<path class="raios" d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
};
const desenho = traco => `<svg class="desenho" viewBox="0 0 24 24" aria-hidden="true">${traco}</svg>`;
const icone = nome => desenho(DESENHOS[nome]);

/** Botão do topo que abre a gaveta com as telas. `atual` é o endereço da tela aberta: menu("pedidos"). */
function menu(atual) {
  return `<button type="button" id="btn-menu" class="icone" data-menu="${escapeHtml(atual)}" aria-haspopup="dialog" aria-label="Abrir menu">${icone("menu")}</button>`;
}

/** Valores ainda provisórios em Parâmetros: ["precos.Colher.normal", "receitas.1", "consumo.23"]. */
function caminhosAConferir(p) {
  return [...p.precos.filter(x => !x.confirmado).map(x => `precos.${x.tipo_ovo}.${x.faixa}`),
    ...p.receitas.filter(r => !r.confirmado).map(r => `receitas.${r.id}`), ...p.consumo.filter(c => !c.confirmado).map(c => `consumo.${c.id}`)];
}

/** Só as que aparecem na tela: regra de opção fora do cardápio não conta como pendência. */
function pendenciasDosParametros(p) {
  return caminhosAConferir(p).filter(caminho => {
    const c = p.consumo.find(x => `consumo.${x.id}` === caminho);
    return !c || !!p[`${c.alvo}s`].find(o => o.id === c.alvo_id)?.ativo;
  });
}

let haPendencias = false; // última resposta, para o alerta não piscar ao abrir a gaveta de novo

/** Alerta no link de Parâmetros enquanto houver valor provisório. Sem resposta, fica como estava. */
async function conferirPendencias(gaveta) {
  try { haPendencias = pendenciasDosParametros(await apiComPrazo(10000, "GET", "parametros")).length > 0; }
  catch { return; }
  marcarPendencias(gaveta);
}
function marcarPendencias(gaveta) {
  const lugar = gaveta.querySelector(".gaveta-parametros"), link = lugar.querySelector("a");
  lugar.classList.toggle("a-conferir", haPendencias);
  if (haPendencias) link.setAttribute("aria-label", "Parâmetros, há valores a conferir");
  else link.removeAttribute("aria-label");
}

/** Conteúdo da gaveta, com a tela atual marcada. */
function htmlGaveta(atual) {
  const link = ([url, nome, traco], depois = "") =>
    `<a href="/${url}"${url === atual ? ' aria-current="page" autofocus' : ""} data-tela="${url}">${desenho(traco)}${nome}${depois}</a>`;
  return `<div class="gaveta-topo"><button type="button" class="icone" data-gaveta="fechar" aria-label="Fechar menu">${icone("fechar")}</button><strong>Páscoa</strong>
      <button type="button" class="icone gaveta-ficticio" data-gaveta="ficticio" aria-pressed="${DADOS_FICTICIOS}" aria-label="Mostrar com dados de teste" title="Dados de teste">${icone("ficticio")}</button>
      <button type="button" class="icone gaveta-tema" data-gaveta="tema" aria-label="Trocar entre tema claro e escuro">${icone("tema")}</button></div>
    <nav aria-label="Telas">${TELAS.map(([grupo, telas]) => `<h2>${grupo}</h2>${telas.map(t => link(t)).join("")}`).join("")}</nav>
    <div class="gaveta-parametros">${link(TELA_PARAMETROS, icone("alerta"))}</div>`;
}

// ── Gráficos. `cor` é o nome de uma variável de styles.css; os números sempre aparecem também em texto. ──

// Categorias de gasto, na ordem das cores conferidas para daltonismo. A cor é fixa em todas as telas.
const CATEGORIAS_GASTO = ["Matéria Prima", "Embalagem", "Utensílios", "Custo Operacional", "Marketing", "Outros"];
const corDaCategoria = nome => (CATEGORIAS_GASTO.includes(nome) ? `cat${CATEGORIAS_GASTO.indexOf(nome) + 1}` : "neutra");

const quadradinho = cor => `<i class="cor" style="background:var(--${cor})"></i>`;
const parteDe = (valor, total) => (valor > 0 && valor / total < 0.01 ? "<1%" : `${Math.round(valor / total * 100)}%`);
/** Para o centro da rosca, onde os centavos não cabem: 1138550 → "R$ 11.386" */
const reaisRedondos = centavos => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

/**
 * Rosca: partes de um todo, com o total no centro e a legenda ao lado.
 * partes: [{ nome, valor, cor }]; texto(valor) escreve o número da legenda.
 */
function htmlRosca(partes, centro, rotuloCentro, texto) {
  const total = partes.reduce((s, p) => s + p.valor, 0);
  const visiveis = partes.filter(p => p.valor > 0);
  const vao = visiveis.length > 1 ? 1 : 0; // espaço entre as fatias, em % da volta
  let inicio = 0;
  const fatias = visiveis.map(p => {
    const tamanho = p.valor / total * 100;
    const html = `<circle cx="50" cy="50" r="41" pathLength="100" style="stroke:var(--${p.cor})" stroke-dasharray="${Math.max(tamanho - vao, 0.5).toFixed(2)} 100" stroke-dashoffset="${(-inicio - vao / 2).toFixed(2)}"><title>${escapeHtml(`${p.nome}: ${texto(p.valor)} (${parteDe(p.valor, total)})`)}</title></circle>`;
    inicio += tamanho;
    return html;
  }).join("");
  return `<div class="rosca"><div class="rosca-figura"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="fundo" cx="50" cy="50" r="41"/>${fatias}</svg>
      <p><strong>${escapeHtml(centro)}</strong><span>${escapeHtml(rotuloCentro)}</span></p></div>
    <ul class="legenda">${partes.map(p => `<li>${quadradinho(p.cor)}<span>${escapeHtml(p.nome)}</span><strong>${escapeHtml(texto(p.valor))}</strong><small>${total ? escapeHtml(parteDe(p.valor, total)) : ""}</small></li>`).join("")}</ul></div>`;
}

/** Colunas em pé, com o número em cima. itens: [{ nome, valor, destaque }] */
function htmlColunas(itens) {
  const maior = Math.max(...itens.map(i => i.valor), 1);
  return `<ul class="colunas">${itens.map(i => `<li${i.destaque ? ' class="destaque"' : ""}><div><strong>${escapeHtml(i.valor.toLocaleString("pt-BR"))}</strong>
    <i style="--parte:${(i.valor / maior).toFixed(3)}"></i></div><span>${escapeHtml(i.nome).replace(/^(\S{3}) (?=\d)/, "$1<br>")}</span></li>`).join("")}</ul>`;
}

/** Barra deitada, dividida em partes [{ nome, valor, cor }]; `maior` é o valor que ocupa a largura toda. */
function htmlBarra(partes, maior, texto) {
  return `<div class="barra" aria-hidden="true">${partes.filter(p => p.valor > 0).map(p =>
    `<i style="width:${(p.valor / maior * 100).toFixed(1)}%;background:var(--${p.cor})" title="${escapeHtml(`${p.nome}: ${texto(p.valor)}`)}"></i>`).join("")}</div>`;
}

/** Tabela com barra: linhas [{ nome (HTML), partes, celulas: [HTML] }]; colunas são os títulos das células, em HTML. */
function htmlTabelaBarras(titulo, colunas, linhas, texto) {
  const soma = l => l.partes.reduce((s, p) => s + p.valor, 0);
  const maior = Math.max(...linhas.map(soma), 1e-9);
  return `<table class="tabela"><thead><tr><th scope="col">${titulo}</th>${colunas.map(c => `<th scope="col">${c}</th>`).join("")}</tr></thead>
    <tbody>${linhas.map(l => `<tr><th scope="row"><div class="tabela-nome"><div>${l.nome}</div>${htmlBarra(l.partes, maior, texto)}</div></th>${l.celulas.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

// Ingredientes na ordem da lista de compras. O nome é o do catálogo; o que não estiver aqui aparece em "Outros".
const GRUPOS_INGREDIENTES = [
  ["Chocolate", ["Chocolate Blend", "Chocolate Branco", "Chocolate Preto"]],
  ["Recheio", ["Leite Condensado", "Creme de Leite", "Nutella", "Suco Concentrado de Maracujá", "Pó de Sobremesa de Maracujá",
    "Chocolate em Pó", "Coco Ralado", "Leite em Pó", "Margarina"]],
  ["Toppings", ["Morango", "Bala Fini", "Ferrero Rocher", "Marshmallow", "Tortuguita"]],
];

/** Lista de ingredientes em subseções. linhas: [{ nome, ... }]; htmlLinhas(linhas) desenha cada subseção. */
function htmlIngredientes(linhas, htmlLinhas) {
  const conhecidos = GRUPOS_INGREDIENTES.flatMap(([, nomes]) => nomes);
  const grupos = GRUPOS_INGREDIENTES.map(([titulo, nomes]) => [titulo, nomes.flatMap(nome => linhas.filter(l => l.nome === nome))]);
  grupos.push(["Outros", linhas.filter(l => !conhecidos.includes(l.nome))]);
  const cheios = grupos.filter(([, doGrupo]) => doGrupo.length);
  if (!cheios.length) return htmlLinhas([]);
  return `<div class="ingredientes">${cheios.map(([titulo, doGrupo]) => `<section><h4>${titulo}</h4>${htmlLinhas(doGrupo)}</section>`).join("")}</div>`;
}

const PRIMEIRA_TEMPORADA = 2024; // a mais antiga do histórico importado

/** Opções da escolha de temporada, da mais recente à mais antiga. */
function htmlTemporadas(recente, escolhida) {
  let opcoes = "";
  for (let ano = recente; ano >= PRIMEIRA_TEMPORADA; ano--) {
    opcoes += `<option value="${ano}"${ano === escolhida ? " selected" : ""}>${ano}</option>`;
  }
  return opcoes;
}

/** Bloco da página: título, uma frase e os cartões. */
const htmlBloco = (titulo, frase, cartoes, grade = "") =>
  `<section class="bloco"><header><h2>${titulo}</h2><p>${frase}</p></header><div class="grade ${grade}">${cartoes}</div></section>`;
const htmlCartaoGrafico = (titulo, corpo, classe = "") => `<article class="cartao ${classe}">${titulo ? `<h3>${titulo}</h3>` : ""}${corpo}</article>`;

function alternarTema() {
  const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", novo);
  localStorage.setItem("theme", novo);
}

/**
 * Abre a gaveta. Ela fica no body, fora do que as telas redesenham, para não fechar sozinha quando os dados chegam.
 * O <dialog> já cuida do Esc, do voltar do Android e de prender o foco.
 */
function abrirGaveta(atual) {
  let gaveta = document.getElementById("gaveta");
  if (!gaveta) {
    gaveta = Object.assign(document.createElement("dialog"), { id: "gaveta", className: "gaveta" });
    gaveta.setAttribute("aria-label", "Menu");
    gaveta.addEventListener("click", ev => {
      const acao = ev.target.closest("[data-gaveta]")?.dataset.gaveta;
      if (acao === "tema") alternarTema();
      else if (acao === "ficticio") alternarFicticio();
      // Tocar fora é um clique no próprio dialog. O link também fecha: voltar pelo navegador não deve achar a gaveta aberta.
      else if (acao === "fechar" || ev.target === gaveta && ev.clientX > gaveta.getBoundingClientRect().right || ev.target.closest("a")) gaveta.close();
    });
    // O botão que abriu pode ter sido redesenhado; o foco volta para o atual.
    gaveta.addEventListener("close", () => document.getElementById("btn-menu")?.focus({ preventScroll: true }));
    document.body.append(gaveta);
  }
  gaveta.innerHTML = htmlGaveta(atual);
  marcarPendencias(gaveta);
  gaveta.showModal();
  conferirPendencias(gaveta);
}

// ── Escolha do dia: um botão que abre um calendário com a quantidade de cada dia ──

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeDaEscolha = valor => (valor === "" ? "Todos os dias" : valor === "sem" ? "Sem dia combinado" : dataBr(valor));
const quantos = (n, [um, varios]) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;

/**
 * Botão com o dia escolhido. `dias`: [{ dia, quantidade }], com dia null para "sem dia combinado".
 * `escolhido`: "AAAA-MM-DD", "sem" ou "" (todos; só com `todos: true`). `unidade`: ["ovo", "ovos"].
 * A escolha chega à página pelo evento "escolher-dia", com o valor em `detail`.
 * Para marcar uma data, em vez de filtrar: `livre`: { titulo, mes, destaque: [datas] } aceita qualquer dia
 * e "sem" vira "A combinar". Nesse modo, `escolhido` undefined é "ainda não escolheu". Com `livre.ate` (hoje),
 * é a data de algo que já aconteceu: vai só até hoje, com atalhos Hoje e Ontem e sem "A combinar".
 */
function htmlEscolhaDia({ dias = [], escolhido, unidade, todos = false, livre = null, atributos = "", id = "dia" }) {
  if (livre) {
    const nome = escolhido === undefined ? "Escolher o dia" : escolhido === "sem" ? "A combinar" : `${escolhido === livre.ate ? "Hoje, " : ""}${dataBr(escolhido)}`;
    const dados = { lista: dias.filter(d => d.dia).map(d => [d.dia, d.quantidade]), escolhido, unidade, todos: false, livre };
    return `<button type="button" id="${id}" class="escolha-dia" aria-haspopup="dialog" aria-label="${escapeHtml(`${livre.titulo}: ${nome}`)}" ${atributos}
      data-calendario="${escapeHtml(JSON.stringify(dados))}">${icone("calendario")}<strong>${escapeHtml(nome)}</strong></button>`;
  }
  const lista = dias.map(d => [d.dia ?? "sem", d.quantidade]);
  // O dia escolhido pode ter ficado vazio; continua no calendário para o filtro não mudar sozinho.
  if (escolhido && !lista.some(([v]) => v === escolhido)) lista.push([escolhido, 0]);
  const total = escolhido ? lista.find(([v]) => v === escolhido)[1] : lista.reduce((s, [, n]) => s + n, 0);
  const nome = nomeDaEscolha(escolhido), quantidade = quantos(total, unidade);
  return `<button type="button" id="dia" class="escolha-dia" aria-haspopup="dialog" aria-label="${escapeHtml(`Dia da entrega: ${nome}, ${quantidade}`)}"
    data-calendario="${escapeHtml(JSON.stringify({ lista, escolhido, unidade, todos }))}">${icone("calendario")}<strong>${escapeHtml(nome)}</strong><span>${escapeHtml(quantidade)}</span></button>`;
}

/** Mês que abre primeiro: o do dia escolhido; senão, o do próximo dia com pedido ou o do último. */
function mesInicial({ lista, escolhido, livre }, hoje) {
  if (livre) return /^\d/.test(escolhido ?? "") ? escolhido.slice(0, 7) : livre.mes;
  const datas = lista.map(([v]) => v).filter(v => v !== "sem").sort();
  const dia = /^\d/.test(escolhido) ? escolhido : datas.find(d => d >= hoje) ?? datas.at(-1);
  return dia?.slice(0, 7) ?? null;
}

/** Um mês ("AAAA-MM") do calendário. Sem `livre`, só dá para tocar nos dias com pedido e no escolhido. */
function htmlCalendario({ lista, escolhido, unidade, todos, livre }, mes, hoje) {
  const quantidade = new Map(lista);
  const meses = [...quantidade.keys()].filter(v => v !== "sem").map(v => v.slice(0, 7)).sort();
  const marca = valor => (valor === escolhido ? ' aria-current="date" autofocus' : "");
  let html = "";
  if (mes) {
    const [ano, m] = mes.split("-").map(Number);
    const vazios = new Date(Date.UTC(ano, m - 1, 1)).getUTCDay(), ultimo = new Date(Date.UTC(ano, m, 0)).getUTCDate();
    const seta = (passo, nome, existe) => {
      const alvo = new Date(Date.UTC(ano, m - 1 + passo, 1)).toISOString().slice(0, 7);
      return `<button type="button" class="icone" data-mes="${alvo}" aria-label="${nome}"${existe ? "" : " disabled"}>${icone(passo < 0 ? "voltar" : "avancar")}</button>`;
    };
    const celulas = Array.from({ length: ultimo }, (_, i) => {
      const dia = `${mes}-${String(i + 1).padStart(2, "0")}`, n = quantidade.get(dia);
      const classes = [dia === hoje && "hoje", livre?.destaque.includes(dia) && "destaque"].filter(Boolean).join(" ");
      const classe = classes && ` class="${classes}"`;
      if (livre) return `<button type="button"${classe}${livre.ate && dia > livre.ate ? " disabled" : ""} data-dia="${dia}"${marca(dia)} aria-label="${escapeHtml(dataBr(dia) + (n ? `, ${quantos(n, unidade)}` : ""))}">${i + 1}${n ? `<b>${n}</b>` : ""}</button>`;
      return n === undefined ? `<span${classe}>${i + 1}</span>`
        : `<button type="button"${classe} data-dia="${dia}"${marca(dia)} aria-label="${escapeHtml(`${dataBr(dia)}, ${quantos(n, unidade)}`)}">${i + 1}<b>${n}</b></button>`;
    }).join("");
    if (livre) html += `<p class="calendario-titulo">${escapeHtml(livre.titulo)}</p>`;
    html += `<div class="calendario-topo">${seta(-1, "Mês anterior", livre || meses[0] < mes)}<h2 aria-live="polite">${MESES[m - 1]} de ${ano}</h2>${seta(1, "Próximo mês", livre ? !livre.ate || mes < livre.ate.slice(0, 7) : meses.at(-1) > mes)}</div>
      <div class="calendario-semana" aria-hidden="true">${["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map(d => `<span>${d}</span>`).join("")}</div>
      <div class="calendario-dias${livre ? " livre" : ""}${livre?.ate ? " passado" : ""}" style="--vazios:${vazios + 1}">${celulas}</div>
      ${livre && !lista.length ? "" : `<p class="calendario-dica"><b></b> quantidade de ${escapeHtml(unidade[1])} no dia</p>`}`;
  } else html += '<p class="calendario-dica">Nenhum pedido com dia marcado.</p>';
  if (livre?.ate) {
    const ontem = new Date(Date.parse(livre.ate) - 864e5).toISOString().slice(0, 10);
    return `${html}<div class="calendario-extras atalhos"><button type="button" data-dia="${ontem}">Ontem</button><button type="button" data-dia="${livre.ate}">Hoje</button></div>`;
  }
  if (livre) return `${html}<div class="calendario-extras"><button type="button" data-dia="sem"${marca("sem")}>A combinar</button></div>`;
  const extra = (valor, n) => `<button type="button" data-dia="${valor}"${marca(valor)}>${nomeDaEscolha(valor)}<b>${n.toLocaleString("pt-BR")}</b></button>`;
  const extras = (todos ? extra("", lista.reduce((s, [, n]) => s + n, 0)) : "") + (quantidade.has("sem") ? extra("sem", quantidade.get("sem")) : "");
  return html + (extras && `<div class="calendario-extras">${extras}</div>`);
}

/** Abre o calendário embaixo do botão. Como a gaveta, fica no body para não fechar quando os dados chegam. */
function abrirCalendario(botao) {
  const dados = JSON.parse(botao.dataset.calendario);
  const hoje = new Date().toLocaleDateString("sv-SE");
  document.getElementById("calendario")?.remove();
  const caixa = Object.assign(document.createElement("dialog"), { id: "calendario", className: "calendario" });
  caixa.setAttribute("aria-label", dados.livre?.titulo ?? "Escolher o dia");
  caixa.innerHTML = htmlCalendario(dados, mesInicial(dados, hoje), hoje);
  const posicionar = () => {
    const alvo = document.getElementById(botao.id) ?? botao, b = alvo.getBoundingClientRect(), margem = 8;
    const janela = document.documentElement.clientWidth, area = alvo.closest(".corpo, .cad-corpo, .cad");
    if (janela < 600) { // no celular, a largura dos cartões
      caixa.style.width = `${janela - 32}px`;
      caixa.style.left = "16px";
    } else { // a largura do botão, se for parecida. Não passa da borda do conteúdo: aí se alinha pela direita do botão
      const largura = b.width >= 300 && b.width <= 400 ? b.width : 360;
      const fim = area ? area.getBoundingClientRect().right - parseFloat(getComputedStyle(area).paddingRight) : janela - margem;
      caixa.style.width = `${largura}px`;
      caixa.style.left = `${Math.max(margem, b.left + largura > fim + 1 ? b.right - largura : b.left)}px`;
    }
    caixa.style.top = `${Math.max(margem, Math.min(b.bottom + 6, window.innerHeight - caixa.offsetHeight - margem))}px`;
  };
  caixa.addEventListener("click", ev => {
    const mes = ev.target.closest("[data-mes]")?.dataset.mes, dia = ev.target.closest("[data-dia]")?.dataset.dia;
    if (mes) {
      const rotulo = ev.target.closest("[data-mes]").getAttribute("aria-label");
      caixa.innerHTML = htmlCalendario(dados, mes, hoje);
      (caixa.querySelector(`[aria-label="${rotulo}"]:not(:disabled)`) ?? caixa.querySelector("[data-mes]:not(:disabled)"))?.focus();
    } else if (dia !== undefined) {
      caixa.close();
      if (dia !== dados.escolhido) document.getElementById(botao.id)?.dispatchEvent(new CustomEvent("escolher-dia", { bubbles: true, detail: dia }));
    } else if (ev.target === caixa) {
      const r = caixa.getBoundingClientRect();
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) caixa.close();
    }
  });
  const fechar = () => caixa.close();
  caixa.addEventListener("close", () => {
    window.removeEventListener("popstate", fechar);
    window.removeEventListener("resize", posicionar);
    caixa.remove();
    document.getElementById(botao.id)?.focus({ preventScroll: true });
  });
  window.addEventListener("popstate", fechar);
  window.addEventListener("resize", posicionar);
  document.body.append(caixa);
  caixa.showModal();
  posicionar();
}

/** Pergunta em um modal com Sim e Não. Devolve uma promessa: true só com "Sim"; Esc, voltar ou tocar fora é "Não". */
function perguntar(texto) {
  document.getElementById("pergunta")?.close();
  return new Promise(responder => {
    const caixa = Object.assign(document.createElement("dialog"), { id: "pergunta", className: "pergunta" });
    caixa.setAttribute("role", "alertdialog");
    caixa.setAttribute("aria-labelledby", "pergunta-texto");
    caixa.innerHTML = `<div><p id="pergunta-texto">${escapeHtml(texto)}</p>
      <div class="pergunta-botoes"><button type="button" data-resposta="nao" autofocus>Não</button><button type="button" class="principal" data-resposta="sim">Sim</button></div></div>`;
    const fechar = () => caixa.close();
    let sim = false;
    caixa.addEventListener("click", ev => {
      const resposta = ev.target.closest("[data-resposta]")?.dataset.resposta;
      if (!resposta && ev.target !== caixa) return;
      sim = resposta === "sim";
      fechar();
    });
    caixa.addEventListener("close", () => {
      window.removeEventListener("popstate", fechar);
      caixa.remove();
      responder(sim);
    });
    window.addEventListener("popstate", fechar);
    document.body.append(caixa);
    caixa.showModal();
  });
}

// ── MOVIMENTO: curto, e só quando algo muda. Desligado com "reduzir movimento" no aparelho. ──

const podeMover = () => typeof Element !== "undefined" && "animate" in Element.prototype && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const FREADA = "cubic-bezier(0.2, 0.7, 0.2, 1)"; // rápido no começo, manso no fim

/** A tela nova entra pela direita (sentido 1) ou, ao voltar, pela esquerda (-1). */
function deslizar(el, sentido) {
  if (!el || !sentido || !podeMover()) return;
  el.animate([{ opacity: 0, transform: `translateX(${sentido * 48}px)` }, { opacity: 1, transform: "none" }], { duration: 260, easing: FREADA });
}

/**
 * Troca o HTML e mostra o que mudou: a parte que abriu ou fechou estica ou encolhe, e a chave desliza.
 * Vale para botões com id e aria-expanded, ou role="switch"; o que abre fica no mesmo elemento que o botão.
 * Vale também para id com data-parte: campos que uma escolha põe ou tira. O elemento fica na tela mesmo vazio.
 */
function redesenhar(raiz, html) {
  if (!podeMover()) { raiz.innerHTML = html; return; }
  const estado = b => b.getAttribute("aria-expanded") ?? b.getAttribute("aria-checked");
  const antes = [...raiz.querySelectorAll('[id][aria-expanded], [id][role="switch"]')].map(b => [b.id, estado(b), b.parentElement.offsetHeight]);
  const partes = [...raiz.querySelectorAll("[id][data-parte]")].map(p => [p.id, p.offsetHeight]);
  raiz.innerHTML = html;
  for (const [id, altura] of partes) moverParte(document.getElementById(id), altura);
  for (const [id, valor, altura] of antes) {
    const b = document.getElementById(id);
    if (!b || estado(b) === valor) continue;
    if (b.getAttribute("role") === "switch") {
      const novo = estado(b);
      b.setAttribute("aria-checked", valor);
      b.querySelector("i")?.offsetWidth; // o navegador precisa ver o estado antigo para haver transição
      getComputedStyle(b.querySelector("i"), "::before").transform;
      b.setAttribute("aria-checked", novo);
      continue;
    }
    const caixa = b.parentElement;
    caixa.animate([{ height: `${altura}px`, overflow: "clip" }, { height: `${caixa.offsetHeight}px`, overflow: "clip" }], { duration: 260, easing: FREADA });
    b.querySelector(".seta .desenho")?.animate([{ rotate: valor === "true" ? "-90deg" : "90deg" }, {}], { duration: 200, easing: "ease-out" });
    if (valor === "true") continue;
    for (let parte = b.nextElementSibling; parte; parte = parte.nextElementSibling) parte.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
  }
}

/** Empurra ou puxa o que vem depois, em vez de pular. Campos novos entram de leve e, se ficarem fora da vista, a página desce até eles. */
function moverParte(parte, altura) {
  if (!parte || Math.abs(parte.offsetHeight - altura) < 2) return;
  const estica = parte.animate([{ height: `${altura}px`, overflow: "clip" }, { height: `${parte.offsetHeight}px`, overflow: "clip" }], { duration: 300, easing: FREADA });
  if (altura) return;
  for (const filho of parte.children) filho.animate([{ opacity: 0, transform: "translateY(-10px)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: 60, easing: "ease-out", fill: "backwards" });
  estica.onfinish = () => {
    if (!parte.isConnected) return;
    const fim = document.querySelector(".cad-rodape")?.getBoundingClientRect().top ?? innerHeight;
    const falta = parte.getBoundingClientRect().bottom + 16 - fim;
    if (falta > 0) scrollBy({ top: falta, behavior: "smooth" });
  };
}

/**
 * Números que contam do valor antigo ao novo. Chamar a função devolvida depois de cada redesenho: ela acha os
 * números de novo e segue de onde estava, porque a tela pode ser redesenhada no meio. `chave` identifica cada um.
 */
function criarContador(raiz, seletor, chave) {
  const DURACAO_MS = 450, itens = new Map(); // chave → { de, alvo, atual, inicio }
  let quadro = 0;
  const cada = fazer => { for (const el of raiz.querySelectorAll(seletor)) fazer(el, itens.get(chave(el))); };
  function mostrar(el, item) {
    el.textContent = Math.round(item.atual);
    // Um pulso leve: de 5 para 4 quase não há o que contar.
    el.style.transform = item.t < 1 ? `scale(${1 + 0.22 * Math.sin(Math.PI * item.t)})` : "";
  }
  function passo(agora) {
    let falta = false;
    for (const item of itens.values()) {
      if (item.t >= 1) continue;
      item.inicio ??= agora;
      item.t = Math.min((agora - item.inicio) / DURACAO_MS, 1);
      item.atual = item.alvo + (item.de - item.alvo) * (1 - item.t) ** 3;
      falta ||= item.t < 1;
    }
    cada((el, item) => { if (item) mostrar(el, item); });
    quadro = falta ? requestAnimationFrame(passo) : 0;
  }
  return () => {
    if (!podeMover()) return;
    cada((el, item) => {
      const alvo = Number(el.textContent);
      if (!item) { itens.set(chave(el), { de: alvo, alvo, atual: alvo, t: 1 }); return; }
      if (item.alvo !== alvo) Object.assign(item, { de: item.atual, alvo, inicio: null, t: 0 });
      if (item.t < 1) { mostrar(el, item); quadro ||= requestAnimationFrame(passo); }
    });
  };
}

/** Espera com o ovo no meio de um anel que gira, no centro da tela. */
const htmlEspera = (titulo, texto = "") => `<div class="espera" role="status"><div class="espera-anel">${desenho(TELAS[0][1].find(([tela]) => tela === "pedidos")[2])}</div>
  <strong>${escapeHtml(titulo)}</strong>${texto && `<p>${escapeHtml(texto)}</p>`}</div>`;

/**
 * Dá uma volta na seta de Atualizar e continua enquanto a tela carrega. O ângulo é posto a cada quadro no botão
 * do momento, porque as telas o redesenham no meio do giro e uma animação de CSS recomeçaria do zero.
 */
let girando = false;
function girarAtualizar() {
  if (girando || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  girando = true;
  const VOLTA_MS = 700, inicio = performance.now();
  let voltas = 0;
  const quadro = agora => {
    const seta = document.querySelector(".giro")?.closest(".desenho"), botao = seta?.closest("button");
    const t = (agora - inicio) / VOLTA_MS - voltas;
    if (t >= 1) {
      voltas = Math.floor((agora - inicio) / VOLTA_MS);
      if (!botao || !(botao.disabled || botao.getAttribute("aria-disabled") === "true")) {
        if (seta) seta.style.transform = "";
        girando = false;
        return;
      }
    } else if (seta) seta.style.transform = `rotate(${360 * Math.max(0, t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2)}deg)`;
    requestAnimationFrame(quadro);
  };
  requestAnimationFrame(quadro);
}

if (typeof document !== "undefined") {
  // O contorno de foco é para quem usa o teclado; no toque ou no mouse, ficaria "selecionado" sem motivo.
  document.addEventListener("pointerdown", () => { document.documentElement.dataset.ponteiro = ""; }, true);
  document.addEventListener("keydown", () => { delete document.documentElement.dataset.ponteiro; }, true);
  document.addEventListener("click", ev => {
    if (ev.target.closest?.("button")?.querySelector(".giro")) girarAtualizar();
    const botao = ev.target.closest?.("[data-menu]"), dia = ev.target.closest?.("[data-calendario]");
    if (botao) abrirGaveta(botao.dataset.menu);
    if (dia) abrirCalendario(dia);
  });
}

/** Erro da API. codigo "sem_conexao" quando não houve resposta; "nao_autenticado" quando o login expirou. */
class ErroDaApi extends Error {
  constructor(status, erro) {
    super(erro.mensagem);
    this.status = status;
    this.codigo = erro.codigo;
    this.campos = erro.campos ?? {};
    this.dados = erro;
  }
}

/**
 * api("GET", "catalogo") ou api("POST", "pedidos", {...}). Contrato em docs/api.md.
 * `sinal` (AbortSignal, opcional) cancela o envio; cancelado, conta como sem conexão.
 */
async function api(metodo, caminho, corpo, sinal) {
  const semConexao = () => new ErroDaApi(0, { codigo: "sem_conexao", mensagem: "Sem conexão. Tente de novo." });
  let r;
  try {
    r = await fetch(`/api/${caminho}`, {
      method: metodo,
      redirect: "manual",
      headers: { ...(corpo === undefined ? {} : { "Content-Type": "application/json" }), ...(DADOS_FICTICIOS ? { "X-Dados": "ficticios" } : {}) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: sinal,
    });
  } catch {
    throw semConexao();
  }
  // Com o login expirado, o Access redireciona para a página dele em vez de chamar a API.
  if (r.type === "opaqueredirect") {
    throw new ErroDaApi(401, { codigo: "nao_autenticado", mensagem: "Seu login expirou. Entre novamente." });
  }
  if (r.status === 204) return null;
  const dados = await r.json().catch(() => null);
  if (dados === null && sinal?.aborted) throw semConexao();
  if (!r.ok || dados === null) {
    throw new ErroDaApi(r.status, dados?.erro ?? { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." });
  }
  return dados;
}

/** api() que cancela o envio depois de `limiteMs`: rede de celular pode ficar muda por minutos. */
async function apiComPrazo(limiteMs, metodo, caminho, corpo) {
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), limiteMs);
  try { return await api(metodo, caminho, corpo, controle.signal); }
  finally { clearTimeout(relogio); }
}

const DESCANSO_MS = 5 * 60 * 1000;

/**
 * Recarrega ao voltar ao app e ao voltar pelo navegador, que pode mostrar a página guardada na memória.
 * Tela que lê muito do banco passa `lidoEm`, a hora da última leitura que deu certo (0 se não houver):
 * ao voltar ao app antes de 5 minutos, os números continuam os mesmos.
 */
function aoVoltar(recarregar, lidoEm = () => 0) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lidoEm() >= DESCANSO_MS) recarregar();
  });
  window.addEventListener("pageshow", ev => { if (ev.persisted) recarregar(); });
}

/** Hora do aparelho: "14:05" */
function horaCurta(momento = new Date()) {
  return momento.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
