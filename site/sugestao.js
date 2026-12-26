// Sugestão do local pelo endereço escrito, com a lista pública do IBGE (CNEFE, Censo 2022), só de Dores.
// A lista é site/enderecos.json, gerada por scripts/enderecos_ibge.py. Carregar antes de local.js.

const TIPOS_DE_RUA = { r: "rua", rua: "rua", av: "avenida", avenida: "avenida", tv: "travessa", trav: "travessa", travessa: "travessa",
  pc: "praca", pca: "praca", praca: "praca", al: "alameda", alameda: "alameda", bc: "beco", beco: "beco", estrada: "estrada", fazenda: "fazenda" };
const POR_EXTENSO = { dr: "doutor", dra: "doutora", gov: "governador", cap: "capitao", cel: "coronel", pe: "padre", prof: "professor", profa: "professora",
  sta: "santa", sto: "santo", mal: "marechal", sen: "senador", pres: "presidente", dep: "deputado", 1: "primeiro", 7: "sete", 13: "treze" };

/** "R. Cap. Luiz" → { tipo: "rua", nome: "capitao luis" }. Grafias que soam igual (z/s, y/i, letra dobrada) ficam iguais. */
function chaveDaRua(texto) {
  const partes = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const tipo = partes.length > 1 ? TIPOS_DE_RUA[partes[0]] ?? null : null;
  const nome = partes.slice(tipo ? 1 : 0).filter(p => !/^(de|da|do|das|dos|e)$/.test(p)).map(p => POR_EXTENSO[p] ?? p).join(" ")
    .replace(/z/g, "s").replace(/y/g, "i").replace(/([a-z])\1/g, "$1");
  return { tipo, nome };
}

const palavrasDe = texto => texto.split(/[^\p{L}\p{N}.]+/u).filter(p => /[\p{L}\p{N}]/u.test(p));
const ehTipo = palavra => Boolean(chaveDaRua(`${palavra} x`).tipo);

/**
 * "Posto Tal, Rua 7 de Setembro, 120 casa B" → [{ antes: "Posto Tal, Rua 7 de Setembro", numero: 120 }]: cada número que pode ser o da
 * casa e o que vem antes dele. Primeiro os que vêm depois de "rua", "av."…: em "Loja 2, Rua Tal, 10", o 10 antes do 2.
 */
function separarEndereco(texto) {
  const achados = [];
  for (const m of String(texto ?? "").matchAll(/(?<!\d)\d{1,5}(?!\d)/g)) {
    const antes = texto.slice(0, m.index).replace(/(\b(n[º°o]?|n[uú]m(ero)?)\.?|[º°,\s-])+$/i, "").trim(), palavras = palavrasDe(antes);
    if (!Number(m[0]) || !/\p{L}/u.test(antes) || /^\s+de\s/i.test(texto.slice(m.index + m[0].length)) || ehTipo(palavras.at(-1))) continue;
    achados.push({ antes, numero: Number(m[0]), comTipo: palavras.some(ehTipo) });
  }
  return achados.sort((a, b) => b.comTipo - a.comTipo).map(({ antes, numero }) => ({ antes, numero }));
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

/**
 * Ruas da lista que podem ser a escrita em `antes`, que também pode trazer comércio, bairro ou referência.
 * Primeiro o nome exato em qualquer pedaço do texto, do maior para o menor; depois parte do nome; por fim, erro de digitação.
 */
function acharRuas(lista, antes) {
  const todas = Object.keys(lista).map(r => ({ rua: r, ...chaveDaRua(r) }));
  const escolher = (chave, serve) => {
    const achadas = todas.filter(serve), doTipo = achadas.filter(r => r.tipo === chave.tipo);
    return (chave.tipo && doTipo.length ? doTipo : achadas).map(r => r.rua);
  };
  const palavras = palavrasDe(antes), tipos = palavras.flatMap((p, i) => ehTipo(p) && i < palavras.length - 1 ? [i] : []).reverse();
  // Com "rua", "av."… escritos, o nome começa ali: "Posto Goiás, Rua Tal" não é a Rua Goiás.
  const inicios = tipos.length ? tipos : palavras.map((_, i) => i);
  const pedacos = inicios.flatMap(i => palavras.slice(i).map((_, n, resto) => resto.slice(0, n + 1)))
    .map(p => ({ tamanho: p.length, ...chaveDaRua(p.join(" ")) })).filter(k => k.nome && (k.tipo || k.nome.length > 3)).sort((a, b) => b.tamanho - a.tamanho);
  for (const k of pedacos) {
    const achadas = escolher(k, r => r.nome === k.nome);
    if (achadas.length) return achadas;
  }
  // Sem nome exato, só os trechos inteiros: entre vírgulas, a partir do tipo, e o texto todo.
  const trechos = [...antes.split(/[,;()]|\s-\s/), antes].map(palavrasDe).filter(p => p.length)
    .map(p => { const i = p.findLastIndex((x, n) => ehTipo(x) && n < p.length - 1); return { comTipo: i >= 0, ...chaveDaRua(p.slice(Math.max(i, 0)).join(" ")) }; })
    .filter(k => k.nome && (k.comTipo || !tipos.length));
  for (const serve of [
    (r, nome) => nome.length > 3 && nome.split(" ").every(p => r.nome.split(" ").includes(p)),
    (r, nome) => nome.length > 5 && letrasDiferentes(r.nome, nome) <= (nome.length > 9 ? 2 : 1),
  ]) {
    for (const k of trechos) {
      const achadas = escolher(k, r => serve(r, k.nome));
      if (achadas.length) return achadas;
    }
  }
  return [];
}

/** "RUA DOUTOR DE TAL" → "Rua Doutor de Tal" */
const nomeDaRua = rua => rua.toLowerCase().replace(/\p{L}+/gu, (p, i) => i && /^(de|da|do|das|dos|e)$/.test(p) ? p : p[0].toUpperCase() + p.slice(1));

/**
 * { situacao, sugestoes }. situacao: "achou", "perto" (só há outros números da rua), "sem_numero" ou "sem_rua". Até 3 sugestões
 * { nome, numero, pedido, lat, lon, duvida }, a mais certa primeiro. A mesma rua com duas grafias conta como uma só.
 */
function procurarNaLista(lista, endereco) {
  const candidatos = separarEndereco(endereco);
  if (!candidatos.length) return { situacao: "sem_numero", sugestoes: [] };
  for (const { antes, numero: pedido } of candidatos) {
    const longe = s => Math.abs(s.numero - pedido), unicas = [];
    const achadas = acharRuas(lista, antes).map(rua => {
      const [numero, lat, lon, duvida] = lista[rua].reduce((a, b) => Math.abs(b[0] - pedido) < Math.abs(a[0] - pedido) ? b : a);
      return { nome: nomeDaRua(rua), chave: JSON.stringify(chaveDaRua(rua)), numero, pedido, lat, lon, duvida: Boolean(duvida) };
    }).sort((a, b) => longe(a) - longe(b));
    if (!achadas.length) continue;
    for (const s of achadas) if (!unicas.some(u => u.chave === s.chave)) unicas.push(s);
    // Com o número certo em alguma rua, as que só têm vizinhos saem.
    const exatas = unicas.filter(s => s.numero === pedido);
    return { situacao: exatas.length ? "achou" : "perto", sugestoes: (exatas.length ? exatas : unicas).slice(0, 3).map(({ chave, ...s }) => s) };
  }
  return { situacao: "sem_rua", sugestoes: [] };
}

let cargaDosEnderecos = null; // uma carga só; se falhar, a próxima janela tenta de novo
function carregarEnderecos() {
  return cargaDosEnderecos ??= fetch("/enderecos.json").then(r => {
    if (!r.ok) throw new Error("lista de endereços indisponível");
    return r.json();
  }).catch(erro => { cargaDosEnderecos = null; throw erro; });
}
