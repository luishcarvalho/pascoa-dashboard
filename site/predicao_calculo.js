// Cálculo da predição: quanto comprar de cada ingrediente para uma meta de ovos. Roda em segundo plano (Worker),
// chamado por predicao.js, com as contagens de GET /api/predicao. Sem rede e sem DOM.
//
// Modelo (o mesmo de scripts/predicao.py, que existe para conferir este; tests/test_predicao.py compara os dois)
//   - Ovo já vendido entra com o consumo exato, calculado pelo banco. Só se sorteia o que falta para a meta.
//   - Cada ovo novo tem um tipo e, dado o tipo, recheio, chocolate, casca e docinho independentes entre si.
//     Meio a meio é uma opção de recheio como as outras: a mistura já vista, metade do consumo de cada.
//   - Proporções: Dirichlet com as contagens de cada ano. O ano da temporada pesa 1 e cada ano para trás
//     multiplica o peso por `peso_ano`, escolhido no backtest.
//   - Opção inativa conta no histórico, mas não é prevista: a parte dela vai para as opções ativas do mesmo
//     grupo, na proporção de cada uma. "Sem docinho" não recebe essa parte.
//   - O total de vendas não é previsto. A meta é de quem usa.

const SEMENTE = 42; // fixa: os mesmos pedidos dão sempre a mesma lista
const SIMULACOES = 4000;
const SIMULACOES_TESTE = 2000; // por peso e por ano, no backtest
const METAS = Array.from({ length: 31 }, (_, i) => i * 10);
const PERCENTIS = [50, 75, 90, 95];
const PESOS_ANO = [1, 0.5, 0.25, 0.1];
const PESO_PADRAO = 0.5; // sem anos suficientes para o backtest
const MINIMO_OVOS = 30; // um ano com menos ovos que isso não serve para medir acerto

const soma = lista => lista.reduce((s, v) => s + v, 0);
const arredondar = (n, casas) => Math.round(n * 10 ** casas) / 10 ** casas;

// ── SORTEIOS ─────────────────────────────────────────────────────────────────

/** Gerador sfc32: números de 0 (inclusive) a 1 (exclusive). */
function criarSorteio(semente) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = semente | 0;
  const proximo = () => {
    const t = (a + b | 0) + d | 0;
    d = d + 1 | 0;
    a = b ^ b >>> 9;
    b = c + (c << 3) | 0;
    c = (c << 21 | c >>> 11) + t | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 20; i++) proximo();
  return proximo;
}

function normal(sorteio) {
  for (;;) {
    const x = 2 * sorteio() - 1, y = 2 * sorteio() - 1, s = x * x + y * y;
    if (s > 0 && s < 1) return x * Math.sqrt(-2 * Math.log(s) / s);
  }
}

/** Gama(alfa, 1), pelo método de Marsaglia e Tsang. */
function gama(sorteio, alfa) {
  if (alfa < 1) return gama(sorteio, alfa + 1) * (1 - sorteio()) ** (1 / alfa);
  const d = alfa - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(sorteio), v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(1 - sorteio()) < x * x / 2 + d - d * v + d * Math.log(v)) return d * v;
  }
}

function dirichlet(sorteio, alfas) {
  const g = alfas.map(a => gama(sorteio, a)), total = soma(g);
  return g.map(v => v / total);
}

/** Proporções → soma acumulada, terminada em 1 na última opção possível, para o arredondamento não escolher outra. */
function acumular(p) {
  let total = 0;
  const saida = p.map(v => (total += v));
  for (let i = p.length - 1; i >= 0; i--) { saida[i] = 1; if (p[i] > 0) break; }
  return saida;
}

function escolher(sorteio, acumulada) {
  const u = sorteio();
  let i = 0;
  while (u >= acumulada[i]) i++;
  return i;
}

/** Quantos de n saem com chance p, por inversão. */
function binomial(sorteio, n, p) {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (p > 0.5) return n - binomial(sorteio, n, 1 - p);
  if (n > 500) return binomial(sorteio, 500, p) + binomial(sorteio, n - 500, p); // (1 − p) ** n não pode virar zero
  const razao = p / (1 - p);
  let chance = (1 - p) ** n, u = sorteio(), k = 0;
  while (u >= chance && k < n) { u -= chance; k++; chance *= razao * (n - k + 1) / k; }
  return k;
}

/** Reparte n entre as opções; chama `cada(opção, quantos)` só para as sorteadas. */
function repartir(sorteio, n, acumulada, cada) {
  for (let i = 0, antes = 0; n > 0; antes = acumulada[i++]) {
    const quantos = binomial(sorteio, n, (acumulada[i] - antes) / (1 - antes));
    if (quantos) cada(i, quantos);
    n -= quantos;
  }
}

// ── MODELO ───────────────────────────────────────────────────────────────────

/** Itens (receitas e ingredientes), contagens por ano e consumo de cada opção. */
function preparar(dados) {
  const itens = [...dados.ingredientes.map(i => `ingrediente.${i.id}`), ...dados.receitas.map(r => `receita.${r.id}`)];
  const coluna = new Map(itens.map((item, i) => [item, i]));
  const zeros = n => new Array(n).fill(0);
  const tipos = [...new Set(dados.consumo.map(c => c.tipo_ovo))].sort();
  const somarEm = (mapa, chave, tamanho, i, valor) => {
    if (!mapa.has(chave)) mapa.set(chave, zeros(tamanho));
    mapa.get(chave)[i] += valor;
  };

  const ovos = new Map(), usado = new Map(), porOpcao = new Map();
  for (const o of dados.ovos) somarEm(ovos, o.temporada, tipos.length, tipos.indexOf(o.tipo_ovo), o.quantidade);
  for (const u of dados.usado) somarEm(usado, u.temporada, itens.length, coluna.get(`${u.item}.${u.id}`), u.quantidade);
  for (const c of dados.consumo) somarEm(porOpcao, `${c.tipo_ovo}.${c.alvo}.${c.alvo_id}`, itens.length, coluna.get(`${c.item}.${c.id}`), c.quantidade);

  const ativo = new Map(dados.opcoes.map(o => [`${o.alvo}.${o.id}`, !!o.ativo]));
  const grupos = [];
  for (const tipo of tipos) for (const alvo of [...new Set(dados.opcoes.map(o => o.alvo))].sort()) {
    const linhas = dados.escolhas.filter(e => e.tipo_ovo === tipo && e.alvo === alvo);
    const nome = (a, b) => `${a}+${b}`;
    // Cada opção é a lista dos ids que a formam: um, dois no meio a meio ou nenhum em "sem docinho".
    const opcoes = new Map(dados.opcoes.filter(o => o.alvo === alvo).map(o => [nome(o.id, null), [o.id]]));
    for (const e of linhas) if (e.id2 !== null) opcoes.set(nome(e.id1, e.id2), [e.id1, e.id2]);
    if (alvo === "docinho") opcoes.set(nome(null, null), []);
    const nomes = [...opcoes.keys()], contagens = new Map();
    for (const e of linhas) somarEm(contagens, e.temporada, nomes.length, nomes.indexOf(nome(e.id1, e.id2)), e.quantidade);
    grupos.push({
      tipo: tipos.indexOf(tipo), alvo, contagens,
      // Só o que a opção gasta: [item, quantidade]. No meio a meio, média das duas metades.
      consumo: [...opcoes.values()].map(ids => itens.map((_, i) => [i, soma(ids.map(id => porOpcao.get(`${tipo}.${alvo}.${id}`)?.[i] ?? 0)) / (ids.length || 1)]).filter(([, q]) => q)),
      ativa: [...opcoes.values()].map(ids => ids.every(id => ativo.get(`${alvo}.${id}`))),
      nenhuma: [...opcoes.values()].map(ids => !ids.length),
    });
  }

  // As regras por opção têm de dar o mesmo que as views do banco; se uma mudar, para aqui.
  for (const ano of ovos.keys()) {
    const conta = zeros(itens.length);
    for (const g of grupos) (g.contagens.get(ano) ?? []).forEach((n, o) => { for (const [i, q] of g.consumo[o]) conta[i] += n * q; });
    const real = usado.get(ano) ?? zeros(itens.length);
    if (conta.some((v, i) => Math.abs(v - real[i]) > 1e-6 + 1e-5 * Math.abs(real[i]))) throw new Error(`${ano}: o consumo por opção não bate com as views do banco.`);
  }
  return { itens, tipos, ovos, usado, grupos };
}

/** Dirichlet a posteriori: um ovo repartido por igual entre as opções + contagens com peso por ano. */
function alfas(contagens, anos, referencia, pesoAno, tamanho) {
  const saida = new Array(tamanho).fill(1 / tamanho);
  for (const ano of anos) contagens.get(ano)?.forEach((n, i) => { saida[i] += pesoAno ** (referencia - ano) * n; });
  return saida;
}

/** Tira as opções inativas; a parte delas vai para as ativas, menos para "sem docinho". */
function soAtivas(p, g) {
  const fica = p.map((_, i) => g.ativa[i] && !g.nenhuma[i]);
  const escolheu = soma(p.filter((_, i) => !g.nenhuma[i])), daqui = soma(p.filter((_, i) => fica[i]));
  return p.map((v, i) => (g.nenhuma[i] ? v : fica[i] ? v * escolheu / daqui : 0));
}

/**
 * Consumo dos ovos novos para cada total de `novos` (crescente): [total][item] → valores de todas as simulações.
 * Cada total continua do anterior, com as mesmas proporções; por isso meta maior nunca pede menos.
 */
function simular(sorteio, modelo, { anos, referencia, pesoAno, ativas }, novos, simulacoes) {
  const saida = novos.map(() => modelo.itens.map(() => new Float64Array(simulacoes)));
  const grupos = modelo.grupos.filter(g => !ativas || g.ativa.some((a, i) => a && !g.nenhuma[i])); // grupo todo fora do catálogo: nada a prever
  const alfaTipos = alfas(modelo.ovos, anos, referencia, pesoAno, modelo.tipos.length);
  const alfaGrupos = grupos.map(g => alfas(g.contagens, anos, referencia, pesoAno, g.consumo.length));
  const doTipo = modelo.tipos.map((_, t) => grupos.map((g, k) => ({ ...g, k })).filter(g => g.tipo === t));
  const consumo = new Float64Array(modelo.itens.length);
  for (let s = 0; s < simulacoes; s++) {
    const tipos = acumular(dirichlet(sorteio, alfaTipos));
    const opcoes = grupos.map((g, k) => { const p = dirichlet(sorteio, alfaGrupos[k]); return acumular(ativas ? soAtivas(p, g) : p); });
    consumo.fill(0);
    let feitos = 0;
    novos.forEach((n, m) => {
      if (n - feitos > 50) { // muitos de uma vez: sorteia quantos ovos em cada opção, bem mais rápido que um por um
        repartir(sorteio, n - feitos, tipos, (t, doTotal) => {
          for (const g of doTipo[t]) repartir(sorteio, doTotal, opcoes[g.k], (o, quantos) => {
            for (const [i, q] of g.consumo[o]) consumo[i] += quantos * q;
          });
        });
        feitos = n;
      }
      // Laços simples de propósito: este trecho roda milhões de vezes, e no celular a diferença aparece.
      for (; feitos < n; feitos++) {
        const daqui = doTipo[escolher(sorteio, tipos)];
        for (let j = 0; j < daqui.length; j++) {
          const gasto = daqui[j].consumo[escolher(sorteio, opcoes[daqui[j].k])];
          for (let x = 0; x < gasto.length; x++) consumo[gasto[x][0]] += gasto[x][1];
        }
      }
      for (let i = 0; i < consumo.length; i++) saida[m][i][s] = consumo[i];
    });
  }
  return saida;
}

/** Percentis de uma lista, com interpolação linear. Ordena a própria lista. */
function percentis(valores) {
  if (valores.every(v => v === valores[0])) return PERCENTIS.map(() => valores[0]); // item que não é usado
  valores.sort();
  return PERCENTIS.map(p => {
    const lugar = p / 100 * (valores.length - 1), i = Math.floor(lugar);
    return valores[i] + (lugar - i) * ((valores[i + 1] ?? valores[i]) - valores[i]);
  });
}

// ── BACKTEST ─────────────────────────────────────────────────────────────────

/** Prevê um ano já encerrado só com os anteriores e compara com o gasto de verdade. Todas as opções valem. */
function testarAno(modelo, ano, pesoAno) {
  const n = soma(modelo.ovos.get(ano)), anteriores = [...modelo.ovos.keys()].filter(a => a < ano), ateAno = [...anteriores, ano];
  const [consumo] = simular(criarSorteio(SEMENTE), modelo, { anos: anteriores, referencia: ano, pesoAno, ativas: false }, [n], SIMULACOES_TESTE);
  const real = modelo.usado.get(ano) ?? modelo.itens.map(() => 0);
  // Consumo médio até aquele ano: põe gramas e latas na mesma escala e tira o que nunca foi usado.
  const total = soma(ateAno.map(a => soma(modelo.ovos.get(a))));
  const escala = modelo.itens.map((_, i) => n * soma(ateAno.map(a => modelo.usado.get(a)?.[i] ?? 0)) / total);
  const valem = modelo.itens.map((_, i) => i).filter(i => escala[i] > 0);
  const previsto = new Map(valem.map(i => [i, percentis(consumo[i])]));
  // Erro de quantil: no P90, faltar custa 9 vezes o que custa sobrar.
  const erros = valem.flatMap(i => PERCENTIS.map((p, k) => { const falta = real[i] - previsto.get(i)[k]; return Math.max(p / 100 * falta, (p / 100 - 1) * falta) / escala[i]; }));
  return {
    peso_ano: pesoAno, temporada: ano, ovos: n, itens: valem.length, erro: arredondar(soma(erros) / erros.length, 4),
    cobertura: Object.fromEntries(PERCENTIS.map((p, k) => [`p${p}`, arredondar(valem.filter(i => real[i] <= previsto.get(i)[k] + 1e-9).length / valem.length, 2)])),
  };
}

/** Backtest de cada peso nos anos encerrados. Fica o de menor erro médio; no empate, o primeiro. */
function escolherPeso(modelo, temporada) {
  const grandes = [...modelo.ovos.keys()].filter(a => a < temporada && soma(modelo.ovos.get(a)) >= MINIMO_OVOS).sort((a, b) => a - b);
  const testes = PESOS_ANO.flatMap(peso => grandes.slice(1).map(ano => testarAno(modelo, ano, peso)));
  if (!testes.length) return [PESO_PADRAO, []];
  const erro = peso => soma(testes.filter(t => t.peso_ano === peso).map(t => t.erro));
  return [PESOS_ANO.reduce((melhor, peso) => (erro(peso) < erro(melhor) ? peso : melhor)), testes];
}

// ── RESULTADO ────────────────────────────────────────────────────────────────

/** `entrada` da API → { vendidos, metas, ingredientes, receitas, historico, peso_ano, backtest }. */
function calcularPredicao(dados) {
  const modelo = preparar(dados), { temporada } = dados;
  const vendidos = soma(modelo.ovos.get(temporada) ?? []);
  const [pesoAno, backtest] = escolherPeso(modelo, temporada);
  const exato = modelo.usado.get(temporada) ?? modelo.itens.map(() => 0);
  const tabela = simular(criarSorteio(SEMENTE), modelo, { anos: [...modelo.ovos.keys()], referencia: temporada, pesoAno, ativas: true },
    METAS.map(m => Math.max(0, m - vendidos)), SIMULACOES).map(itens => itens.map(percentis));
  const linhas = (item, cadastro, campos) => cadastro.flatMap(c => {
    const i = modelo.itens.indexOf(`${item}.${c.id}`);
    if (!(exato[i] + tabela.at(-1)[i].at(-1) > 0)) return [];
    return [{
      ...Object.fromEntries(campos.map(campo => [campo, c[campo]])), vendido: arredondar(exato[i], 4),
      ...Object.fromEntries(PERCENTIS.map((p, k) => [`p${p}`, tabela.map(meta => arredondar(exato[i] + meta[i][k], 4))])),
    }];
  });
  return {
    vendidos, metas: METAS,
    ingredientes: linhas("ingrediente", dados.ingredientes, ["nome", "unidade"]),
    receitas: linhas("receita", dados.receitas, ["nome", "categoria"]),
    historico: [...modelo.ovos.keys()].filter(a => a < temporada).sort((a, b) => a - b).map(a => ({ temporada: a, ovos: soma(modelo.ovos.get(a)) })),
    peso_ano: pesoAno, backtest,
  };
}

if (typeof WorkerGlobalScope !== "undefined") self.onmessage = ev => self.postMessage(calcularPredicao(ev.data));
