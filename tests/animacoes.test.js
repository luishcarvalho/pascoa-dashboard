// Animações das telas de Números: as contas puras. O movimento em si se confere no navegador.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const site = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const ctx = vm.createContext({});
vm.runInContext(site("animacoes.js"), ctx);

test("número animado: volta ao mesmo texto e guarda prefixo e casas", () => {
  for (const texto of ["R$\u00a011.386", "-R$\u00a01.234,50", "160", "0,5", "R$\u00a00", "R$\u00a01.234.567,89"]) {
    const n = ctx.lerNumero(texto);
    assert.equal(ctx.escreverNumero(n, n.valor), texto);
  }
  assert.equal(ctx.escreverNumero(ctx.lerNumero("R$\u00a011.386"), 1234.6), "R$\u00a01.235");
  assert.equal(ctx.lerNumero("sem número"), null);
});

test("as quatro telas de Números carregam as animações antes do próprio código", () => {
  for (const tela of ["metricas", "financeiro", "gastos", "predicao"]) {
    const html = site(`${tela}.html`);
    const [comum, animacoes, propria] = ["comum", "animacoes", tela].map(n => html.indexOf(`src="/${n}.js"`));
    assert.ok(comum > 0 && comum < animacoes && animacoes < propria, tela);
  }
});
