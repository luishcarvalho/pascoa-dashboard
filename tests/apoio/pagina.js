// Apoio aos testes de tela: roda a página inteira com um DOM mínimo e fetch simulado.
//
//   const p = abrirPagina("financeiro", async (url, opcoes) => ({ ...dados }));
//   await p.pronto(); p.el("conteudo").innerHTML; await p.voltarAoApp();
// voltarAoApp() passa 6 minutos fora; voltarAoApp(0) volta na hora.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "..", "site", nome), "utf8");

function no() {
  const ouvintes = {};
  return {
    innerHTML: "", textContent: "", value: "", hidden: false, dataset: {},
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null, scrollIntoView() {}, focus() {},
    querySelector: () => null, contains: () => false,
    addEventListener(tipo, f) { (ouvintes[tipo] ??= []).push(f); },
    disparar(tipo, ev = {}) { for (const f of ouvintes[tipo] ?? []) f(ev); },
  };
}

/** responder(url, opcoes) devolve o JSON da resposta ou lança, como numa queda de conexão. */
function abrirPagina(tela, responder, { search = "" } = {}) {
  let adiantado = 0;
  class Relogio extends Date {
    constructor(...a) { super(...(a.length ? a : [Date.now() + adiantado])); }
    static now() { return Date.now() + adiantado; }
  }
  const nos = {}, chamadas = [], window = no();
  const document = Object.assign(no(), {
    visibilityState: "visible", activeElement: null, documentElement: no(),
    getElementById: id => (nos[id] ??= no()), querySelector: no, querySelectorAll: () => [],
  });
  // A conta da predição não roda aqui: o Worker devolve o que vier em `resultado`, ou falha se não vier.
  class Worker {
    terminate() {}
    postMessage(entrada) { chamadas.push("(conta)"); setTimeout(() => (entrada.resultado ? this.onmessage({ data: entrada.resultado }) : this.onerror({}))); }
  }
  vm.runInNewContext(`${fonte("comum.js")}\n${fonte(`${tela}.js`)}`, {
    document, window, console: { error() {} }, setTimeout, clearTimeout, AbortController, URLSearchParams, Worker, Date: Relogio,
    location: { search, pathname: `/${tela}`, reload() {} }, history: { replaceState() {} }, localStorage: {},
    fetch: async (url, opcoes) => {
      chamadas.push(url.replace("/api/", ""));
      const dados = JSON.parse(JSON.stringify(await responder(url, opcoes)));
      return { status: 200, ok: true, json: async () => dados };
    },
  });
  const pronto = () => new Promise(r => setTimeout(r, 30)); // folga para o PC ocupado
  return {
    document, chamadas, pronto, el: document.getElementById,
    async irEmbora() { document.visibilityState = "hidden"; document.disparar("visibilitychange"); await pronto(); },
    async voltarAoApp(minutos = 6) { adiantado += minutos * 60000; document.visibilityState = "visible"; document.disparar("visibilitychange"); await pronto(); },
    async voltarPeloNavegador(persisted) { window.disparar("pageshow", { persisted }); await pronto(); },
  };
}

module.exports = { abrirPagina };
