// Animações das telas de Números: Métricas, Financeiro, Gastos e Predição. Carregar depois de comum.js e antes da tela.
//
// Cada gráfico cresce quando aparece na rolagem, uma vez só. Quando os números mudam (filtro, ano, meta), ele vai do
// valor que estava na tela até o novo. As telas não sabem disso: animarAoRolar() percebe o que elas desenham.
// O HTML já vem no estado final: sem este arquivo, ou com "reduzir movimento" ligado no aparelho, nada muda.

const SUAVE = t => 1 - (1 - t) ** 3; // rápido no começo, manso no fim

/** "R$ 11.386" → { antes: "R$ ", valor: 11386, casas: 0, depois: "" }; sem número → null. */
function lerNumero(texto) {
  const m = /^(\D*)(\d[\d.]*)(?:,(\d+))?(.*)$/s.exec(texto);
  return m && { antes: m[1], valor: Number(`${m[2].replace(/\./g, "")}.${m[3] ?? 0}`), casas: m[3]?.length ?? 0, depois: m[4] };
}
function escreverNumero({ antes, casas, depois }, valor) {
  return antes + valor.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas }) + depois;
}

/**
 * Partes que se movem em cada gráfico: [{ nome, alvo: [números], zero: [números], aplicar(valores), terminar() }].
 * terminar() devolve exatamente o que a tela tinha desenhado.
 */
const GRAFICOS = {
  ".rosca-figura": { duracao: 1100, partes: figura => [
    ...[...figura.querySelectorAll("circle:not(.fundo)")].map(c => {
      const traco = c.getAttribute("stroke-dasharray"), inicio = c.getAttribute("stroke-dashoffset"), titulo = c.textContent;
      const aplicar = ([t, i]) => { c.setAttribute("stroke-dasharray", `${t} 100`); c.setAttribute("stroke-dashoffset", i); };
      // Tamanho e começo crescem juntos: a volta inteira se abre como um leque.
      return { nome: titulo.slice(0, titulo.lastIndexOf(": ")), alvo: [parseFloat(traco), Number(inicio)], zero: [0, 0], aplicar,
        terminar: () => { c.setAttribute("stroke-dasharray", traco); c.setAttribute("stroke-dashoffset", inicio); } };
    }), ...parteNumero(figura.querySelector("strong"))] },
  ".barra": { duracao: 800, partes: barra => [...barra.children].map(i => {
    const largura = i.style.width;
    return { nome: i.title.slice(0, i.title.lastIndexOf(": ")), alvo: [parseFloat(largura)], zero: [0],
      aplicar: ([v]) => { i.style.width = `${v}%`; i.style.minWidth = "0"; },
      terminar: () => { i.style.width = largura; i.style.minWidth = ""; } };
  }) },
  ".colunas": { duracao: 900, partes: colunas => [...colunas.children].map(li => {
    const i = li.querySelector("i"), parte = i.style.getPropertyValue("--parte");
    return { nome: li.querySelector("span").textContent, alvo: [Number(parte)], zero: [0],
      aplicar: ([v]) => i.style.setProperty("--parte", v), terminar: () => i.style.setProperty("--parte", parte) };
  }) },
  ".gas-resumo > strong": { duracao: 1100, partes: parteNumero },
};

/** Número que conta até o valor. Muda só o texto do nó, para não parecer que a tela foi redesenhada. */
function parteNumero(el) {
  const no = el?.firstChild, texto = no?.data, n = texto && lerNumero(texto);
  if (!n) return [];
  return [{ nome: "numero", alvo: [n.valor], zero: [0], aplicar: ([v]) => { no.data = escreverNumero(n, v); }, terminar: () => { no.data = texto; } }];
}

const CARTOES = ".cartao, .gas-resumo, .gas-cartao";

/** Nome que continua o mesmo quando a tela é redesenhada: o título do cartão e, na tabela, o nome da linha. */
function chaveDe(el, tipo) {
  const cartao = el.closest(CARTOES);
  const linha = el.closest("tr")?.querySelector(".tabela-nome > div")?.firstChild?.textContent.trim() ?? "";
  return [tipo, cartao?.id || cartao?.querySelector("h3")?.textContent || "", linha].join("|");
}

function animarAoRolar(raiz) {
  const parado = matchMedia("(prefers-reduced-motion: reduce)");
  const prontos = new WeakSet(); // elementos já preparados
  const vistos = new Set(); // chaves do que já apareceu: não entra de novo
  const valores = new Map(); // chave da parte → o que está na tela agora
  const movendo = new Map(); // chave da parte → movimento em curso
  const esperando = new Map(); // elemento fora da tela → aparecer(ordem)
  let quadro = 0;

  function passo(agora) {
    for (const [chave, m] of movendo) {
      m.inicio ??= agora;
      const t = Math.min(Math.max((agora - m.inicio - m.espera) / m.duracao, 0), 1);
      const atual = m.parte.alvo.map((v, n) => m.de[n] + (v - m.de[n]) * SUAVE(t));
      valores.set(chave, atual);
      if (t < 1) m.parte.aplicar(atual);
      else { m.parte.terminar(); movendo.delete(chave); }
    }
    quadro = movendo.size ? requestAnimationFrame(passo) : 0;
  }
  function mover(chave, parte, de, duracao, espera) {
    if (de.every((v, n) => v === parte.alvo[n])) { movendo.delete(chave); valores.set(chave, parte.alvo); return; }
    parte.aplicar(de);
    movendo.set(chave, { parte, de, duracao, espera });
    quadro ||= requestAnimationFrame(passo);
  }

  function aoAparecer(entradas) {
    let ordem = 0;
    for (const x of entradas) {
      if (!x.isIntersecting || !esperando.has(x.target)) continue;
      const aparecer = esperando.get(x.target);
      esperando.delete(x.target);
      logo.unobserve(x.target); metade.unobserve(x.target);
      aparecer(Math.min(ordem++, 8));
    }
  }
  // Margem em pixels e menor que o espaço no fim da página: senão o último item nunca apareceria.
  const logo = new IntersectionObserver(aoAparecer, { rootMargin: "0px 0px -40px 0px" });
  const metade = new IntersectionObserver(aoAparecer, { rootMargin: "0px 0px -40px 0px", threshold: 0.3 });

  function prepararCartao(el, chave) {
    if (vistos.has(chave)) return;
    el.style.opacity = "0";
    esperando.set(el, ordem => {
      vistos.add(chave);
      el.style.opacity = "";
      el.animate([{ opacity: 0, transform: "translateY(20px)" }, { opacity: 1, transform: "none" }],
        { duration: 500, delay: ordem * 60, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)", fill: "backwards" });
    });
    logo.observe(el);
  }

  function prepararGrafico(el, chave, { duracao, partes }, observador) {
    const lista = partes(el).map(parte => ({ parte, chave: `${chave}|${parte.nome}` }));
    if (vistos.has(chave)) {
      for (const p of lista) mover(p.chave, p.parte, valores.get(p.chave) ?? p.parte.zero, 500, 0);
      return;
    }
    for (const p of lista) p.parte.aplicar(p.parte.zero);
    esperando.set(el, ordem => {
      vistos.add(chave);
      for (const p of lista) mover(p.chave, p.parte, p.parte.zero, duracao, 120 + ordem * 50);
    });
    observador.observe(el);
  }

  /** Roda antes de o navegador pintar: o estado final não chega a piscar. */
  function preparar() {
    for (const el of esperando.keys()) if (!el.isConnected) { logo.unobserve(el); metade.unobserve(el); esperando.delete(el); }
    if (parado.matches) return;
    const vezes = new Map();
    const cada = (seletor, fazer) => {
      for (const el of raiz.querySelectorAll(seletor)) {
        const base = chaveDe(el, seletor), n = vezes.get(base) ?? 0;
        vezes.set(base, n + 1);
        if (prontos.has(el)) continue;
        prontos.add(el);
        fazer(el, n ? `${base}#${n}` : base);
      }
    };
    cada(CARTOES, prepararCartao);
    for (const [seletor, grafico] of Object.entries(GRAFICOS)) {
      cada(seletor, (el, chave) => prepararGrafico(el, chave, grafico, /rosca|colunas/.test(seletor) ? metade : logo));
    }
  }

  // No papel sai tudo, inclusive o que ainda não apareceu na tela.
  window.addEventListener("beforeprint", () => {
    for (const aparecer of [...esperando.values()]) aparecer(0);
    esperando.clear();
    for (const [chave, m] of movendo) { m.parte.terminar(); valores.set(chave, m.parte.alvo); }
    movendo.clear();
    for (const a of raiz.getAnimations({ subtree: true })) a.finish();
  });
  new MutationObserver(preparar).observe(raiz, { childList: true, subtree: true });
  preparar();
}

if (typeof document !== "undefined" && "IntersectionObserver" in window) {
  const raiz = document.getElementById("conteudo") ?? document.getElementById("gastos");
  if (raiz) animarAoRolar(raiz);
}
