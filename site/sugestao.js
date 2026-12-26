// Sugestão do local pelo endereço escrito, com a lista pública do IBGE (CNEFE, Censo 2022), só de Dores.
// A lista é site/enderecos.json, gerada por scripts/enderecos_ibge.py. Carregar antes de local.js.

const TIPOS_DE_RUA = { r: "rua", rua: "rua", av: "avenida", avenida: "avenida", tv: "travessa", trav: "travessa", travessa: "travessa",
  pc: "praca", pca: "praca", praca: "praca", al: "alameda", alameda: "alameda", bc: "beco", beco: "beco", estrada: "estrada", fazenda: "fazenda" };
const POR_EXTENSO = { dr: "doutor", dra: "doutora", gov: "governador", cap: "capitao", cel: "coronel", pe: "padre", prof: "professor", profa: "professora",
  sta: "santa", sto: "santo", mal: "marechal", sen: "senador", pres: "presidente", dep: "deputado", 1: "primeiro", 7: "sete", 13: "treze" };
const NUMERO_ATE = 30; // sem o número pedido, até onde um vizinho da mesma rua ainda ajuda

/** "R. Cap. Luiz" → { tipo: "rua", nome: "capitao luis" }. Grafias que soam igual (z/s, y/i, letra dobrada) ficam iguais. */
function chaveDaRua(texto) {
  const partes = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const tipo = partes.length > 1 ? TIPOS_DE_RUA[partes[0]] ?? null : null;
  const nome = partes.slice(tipo ? 1 : 0).filter(p => !/^(de|da|do|das|dos|e)$/.test(p)).map(p => POR_EXTENSO[p] ?? p).join(" ")
    .replace(/z/g, "s").replace(/y/g, "i").replace(/([a-z])\1/g, "$1");
  return { tipo, nome };
}

/** "Rua 7 de Setembro, 120 casa B" → { rua: "Rua 7 de Setembro", numero: 120 }, ou null sem rua e número. */
function separarEndereco(texto) {
  for (const m of String(texto ?? "").matchAll(/(?<!\d)\d{1,5}(?!\d)/g)) {
    const rua = texto.slice(0, m.index).replace(/(\bn[º°o]?\.?|[,\s-])+$/i, "").trim(), depois = texto.slice(m.index + m[0].length);
    if (!/\p{L}/u.test(rua) || /^\s+de\s/i.test(depois) || /^\p{L}+\.?$/u.test(rua) && TIPOS_DE_RUA[chaveDaRua(`${rua} x`).tipo]) continue;
    return Number(m[0]) ? { rua, numero: Number(m[0]) } : null;
  }
  return null;
}

/** Quantas letras mudar para ir de `a` a `b`. */
function letrasDiferentes(a, b) {
  let linha = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const nova = [i];
    for (let j = 1; j <= b.length; j++) nova[j] = Math.min(nova[j - 1] + 1, linha[j] + 1, linha[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    linha = nova;
  }
  return linha[b.length];
}

/** Ruas da lista que podem ser a escrita. Para na primeira regra que achar: nome igual, parte do nome, erro de digitação. */
function acharRuas(lista, rua) {
  const { tipo, nome } = chaveDaRua(rua);
  if (!nome) return [];
  const todas = Object.keys(lista).map(r => ({ rua: r, ...chaveDaRua(r) })), palavras = nome.split(" ");
  for (const serve of [
    r => r.nome === nome,
    r => nome.length > 3 && palavras.every(p => r.nome.split(" ").includes(p)),
    r => nome.length > 5 && letrasDiferentes(r.nome, nome) <= (nome.length > 9 ? 2 : 1),
  ]) {
    const achadas = todas.filter(serve), doTipo = achadas.filter(r => r.tipo === tipo);
    if (achadas.length) return (tipo && doTipo.length ? doTipo : achadas).map(r => r.rua);
  }
  return [];
}

/** "RUA DOUTOR DE TAL" → "Rua Doutor de Tal" */
const nomeDaRua = rua => rua.toLowerCase().replace(/\p{L}+/gu, (p, i) => i && /^(de|da|do|das|dos|e)$/.test(p) ? p : p[0].toUpperCase() + p.slice(1));

/**
 * Até 3 sugestões { nome, numero, pedido, lat, lon, duvida }, a mais certa primeiro. `numero` diferente de `pedido`: é o vizinho mais próximo.
 * A mesma rua com duas grafias conta como uma só, se as posições baterem.
 */
function sugerirLocais(lista, endereco) {
  const e = separarEndereco(endereco);
  if (!e) return [];
  const longe = s => Math.abs(s.numero - e.numero), unicas = [];
  const achadas = acharRuas(lista, e.rua).map(rua => {
    const [numero, lat, lon, duvida] = lista[rua].reduce((a, b) => Math.abs(b[0] - e.numero) < Math.abs(a[0] - e.numero) ? b : a);
    return { nome: nomeDaRua(rua), chave: JSON.stringify(chaveDaRua(rua)), numero, pedido: e.numero, lat, lon, duvida: Boolean(duvida) };
  }).filter(s => longe(s) <= NUMERO_ATE).sort((a, b) => longe(a) - longe(b));
  for (const { chave, ...s } of achadas) {
    if (!unicas.some(u => u.chave === chave)) unicas.push({ chave, ...s });
  }
  return unicas.slice(0, 3).map(({ chave, ...s }) => s);
}

let cargaDosEnderecos = null; // uma carga só; se falhar, a próxima janela tenta de novo
function carregarEnderecos() {
  return cargaDosEnderecos ??= fetch("/enderecos.json").then(r => {
    if (!r.ok) throw new Error("lista de endereços indisponível");
    return r.json();
  }).catch(erro => { cargaDosEnderecos = null; throw erro; });
}
/** A lista só tem Dores: para outra cidade, nem baixa. */
const buscarSugestoes = async ({ rua, cidade }) => cidade === "Dores" && separarEndereco(rua) ? sugerirLocais(await carregarEnderecos(), rua) : null;
