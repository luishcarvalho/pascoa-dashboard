// Parâmetros do negócio: receitas, quantidade por ovo, valores e cardápio. Contrato em docs/api.md.
import { desatualizado, lerTemporada } from "./http.js";
import { AGORA, aplicarRegras, CampoInvalido, centavos, ehObjeto, lerCampos, numero, obrigatorio, recusarSeHouver, texto, versao } from "./validacao.js";

const TIPOS = ["Colher", "Trufado"];
const FAIXAS = ["normal", "premium"];
// Nome da lista = nome da tabela. Só estes entram no texto do SQL.
const LISTAS = ["recheios", "chocolates", "cascas", "docinhos"];
const OBRIGATORIAS = ["recheios", "chocolates", "cascas"]; // todo ovo tem um de cada

const quantidade = obrigatorio(numero(v => Number.isFinite(v) && v > 0 && v <= 100000, "Digite um número maior que zero."), "Digite a quantidade.");
const inteiro = obrigatorio(numero(v => Number.isSafeInteger(v) && v > 0 && v <= 1000, "Digite um número inteiro maior que zero."), "Digite a quantidade.");
/** Texto livre de uma linha: a chave pode ser e-mail, telefone, CPF, CNPJ ou aleatória. O Pix aceita até 77 caracteres. */
function pixChave(valor) {
  const lido = texto(valor);
  if (lido !== null && (lido.length > 77 || /\p{Cc}/u.test(lido))) throw new CampoInvalido("Confira a chave: o limite é de 77 caracteres.");
  return lido;
}
const arredondar = n => Math.round(n * 1000) / 1000;

export async function lerParametros(db, temporada) {
  const { ano } = await lerTemporada(db, temporada);
  const [[controle], [padroes], precos, ingredientes, receitas, partes, consumo, ...listas] = (await db.batch([
    db.prepare("SELECT versao, alterado_em, pix_chave FROM parametros WHERE id = 1"),
    db.prepare("SELECT taxa_entrega_centavos, sinal_percentual FROM temporadas WHERE ano = ?").bind(ano),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos, confirmado FROM precos WHERE temporada = ? ORDER BY tipo_ovo, faixa").bind(ano),
    db.prepare("SELECT id, nome, unidade FROM ingredientes WHERE ativo = 1 ORDER BY nome"),
    db.prepare("SELECT id, nome, categoria, rendimento_unidades, confirmado FROM receitas ORDER BY id"),
    db.prepare("SELECT receita_id, ingrediente_id, quantidade FROM receita_ingredientes ORDER BY receita_id, ingrediente_id"),
    db.prepare("SELECT id, alvo, alvo_id, tipo_ovo, receita_id, ingrediente_id, quantidade, confirmado FROM consumo ORDER BY id"),
    ...LISTAS.map(l => db.prepare(`SELECT id, nome, ativo${l === "recheios" ? ", faixa" : ""} FROM ${l} ORDER BY ordem`)),
  ])).map(r => r.results);

  // A massa do recheio aparece na receita, como rendimento; o resto é quantidade por ovo.
  const daMassa = c => c.alvo === "recheio" && c.receita_id !== null;
  return {
    temporada: ano, ...controle, ...padroes, precos, ingredientes,
    receitas: receitas.map(r => {
      const usos = consumo.filter(c => daMassa(c) && c.receita_id === r.id);
      return {
        ...r,
        ingredientes: partes.filter(p => p.receita_id === r.id).map(({ ingrediente_id, quantidade }) => ({ ingrediente_id, quantidade })),
        // Ovos por receita: o contrário da fração gravada em consumo.
        rende: Object.fromEntries(TIPOS.flatMap(t => {
          const uso = usos.find(c => c.tipo_ovo === t);
          return uso ? [[t, arredondar(1 / uso.quantidade)]] : [];
        })),
        recheios: [...new Set(usos.map(c => c.alvo_id))],
        confirmado: r.confirmado && usos.every(c => c.confirmado) ? 1 : 0,
      };
    }),
    // Docinho feito de receita: a tela mostra unidades por ovo, e não a fração.
    consumo: consumo.filter(c => !daMassa(c)).map(c => {
      const rendimento = receitas.find(r => r.id === c.receita_id)?.rendimento_unidades ?? 1;
      return { ...c, quantidade: arredondar(c.quantidade * rendimento) };
    }),
    ...Object.fromEntries(LISTAS.map((l, i) => [l, listas[i]])),
  };
}

/** Lista do corpo, já conferida: só objetos, sem `chave` repetida. `ler(linha)` devolve o item ou anota erros. */
function lerLista(corpo, nome, chave, erros, ler) {
  if (corpo[nome] === undefined) return [];
  if (!Array.isArray(corpo[nome]) || !corpo[nome].every(ehObjeto)) { erros[nome] = "Envie uma lista."; return []; }
  const chaves = corpo[nome].map(chave);
  if (new Set(chaves).size !== chaves.length) erros[nome] = "Há itens repetidos.";
  return corpo[nome].map(ler);
}

/** Só o que vier no corpo muda. Preço, receita ou quantidade enviada, mesmo sem mudar, passa a valer como conferida. */
export async function alterarParametros(db, corpo, email) {
  const { versao: lida } = lerCampos(corpo, { versao });
  const atual = await lerParametros(db, corpo.temporada);
  const erros = {}, comandos = [];
  // Tudo vai num batch, e cada comando só vale se a versão ainda for a lida. A versão sobe no último.
  const GUARDA = "EXISTS (SELECT 1 FROM parametros WHERE id = 1 AND versao = ?)";
  const gravar = (sql, ...valores) => comandos.push(db.prepare(`${sql} ${GUARDA}`).bind(...valores, lida));
  const achar = (lista, id, caminho) => {
    const linha = atual[lista].find(l => l.id === id);
    if (!linha) erros[caminho] = "Não encontrado.";
    return linha;
  };

  const padroes = aplicarRegras(corpo, {
    taxa_entrega_centavos: centavos,
    sinal_percentual: obrigatorio(numero(v => Number.isSafeInteger(v) && v >= 1 && v <= 100, "Digite de 1 a 100."), "Digite de 1 a 100."),
  }, erros, { parcial: true });
  for (const [coluna, valor] of Object.entries(padroes)) {
    gravar(`UPDATE temporadas SET ${coluna} = ? WHERE ano = ? AND`, valor, atual.temporada);
  }

  const { pix_chave } = aplicarRegras(corpo, { pix_chave: pixChave }, erros, { parcial: true });
  if (pix_chave !== undefined) gravar("UPDATE parametros SET pix_chave = ? WHERE id = 1 AND", pix_chave);

  lerLista(corpo, "precos", p => `${p.tipo_ovo}.${p.faixa}`, erros, p => {
    const caminho = `precos.${p.tipo_ovo}.${p.faixa}`;
    if (!TIPOS.includes(p.tipo_ovo) || !FAIXAS.includes(p.faixa)) { erros[caminho] = "Não encontrado."; return; }
    const { [caminho]: valor } = aplicarRegras({ [caminho]: p.preco_centavos ?? null }, { [caminho]: obrigatorio(centavos, "Digite o preço.") }, erros);
    if (valor !== undefined) {
      gravar("INSERT OR REPLACE INTO precos (temporada, tipo_ovo, faixa, preco_centavos, confirmado) SELECT ?, ?, ?, ?, 1 WHERE",
        atual.temporada, p.tipo_ovo, p.faixa, valor);
    }
  });

  for (const lista of LISTAS) {
    const novos = new Map(atual[lista].map(o => [o.id, o.ativo]));
    lerLista(corpo, lista, o => o.id, erros, o => {
      if (!achar(lista, o.id, `${lista}.${o.id}`)) return;
      if (o.ativo !== undefined) {
        if (o.ativo !== 0 && o.ativo !== 1) { erros[`${lista}.${o.id}.ativo`] = "Use 0 ou 1."; return; }
        novos.set(o.id, o.ativo);
        gravar(`UPDATE ${lista} SET ativo = ? WHERE id = ? AND`, o.ativo, o.id);
      }
      if (lista === "recheios" && o.faixa !== undefined) {
        if (!FAIXAS.includes(o.faixa)) { erros[`recheios.${o.id}.faixa`] = "Escolha normal ou premium."; return; }
        gravar("UPDATE recheios SET faixa = ? WHERE id = ? AND", o.faixa, o.id);
      }
    });
    if (OBRIGATORIAS.includes(lista) && ![...novos.values()].includes(1)) erros[lista] = "Deixe ao menos uma opção no cardápio.";
  }

  lerLista(corpo, "receitas", r => r.id, erros, r => {
    const caminho = `receitas.${r.id}`, receita = achar("receitas", r.id, caminho);
    if (!receita) return;
    if (r.ingredientes !== undefined) {
      const partes = lerLista(r, "ingredientes", i => i.ingrediente_id, erros, i => {
        achar("ingredientes", i.ingrediente_id, `${caminho}.ingredientes.${i.ingrediente_id}`);
        const chave = String(i.ingrediente_id);
        return [i.ingrediente_id, aplicarRegras({ [chave]: i.quantidade ?? null }, { [chave]: quantidade }, erros, { prefixo: `${caminho}.ingredientes.` })[chave]];
      });
      if (!partes.length) erros[`${caminho}.ingredientes`] = "A receita precisa de ao menos um ingrediente.";
      gravar("DELETE FROM receita_ingredientes WHERE receita_id = ? AND", r.id);
      for (const [id, q] of partes) {
        if (q !== undefined) gravar("INSERT INTO receita_ingredientes (receita_id, ingrediente_id, quantidade) SELECT ?, ?, ? WHERE", r.id, id, q);
      }
    }
    if (ehObjeto(r.rende)) {
      const regras = Object.fromEntries(Object.keys(receita.rende).map(t => [t, quantidade]));
      for (const [tipo, ovos] of Object.entries(aplicarRegras(r.rende, regras, erros, { prefixo: `${caminho}.rende.`, parcial: true }))) {
        gravar("UPDATE consumo SET quantidade = 1.0 / ? WHERE alvo = 'recheio' AND receita_id = ? AND tipo_ovo = ? AND", ovos, r.id, tipo);
      }
    }
    if (r.rendimento_unidades !== undefined && receita.categoria === "docinho") {
      const { rendimento_unidades: novo } = aplicarRegras(r, { rendimento_unidades: inteiro }, erros, { prefixo: `${caminho}.` });
      if (novo !== undefined) {
        // As unidades por ovo continuam as mesmas: só a fração da receita muda.
        gravar("UPDATE consumo SET quantidade = quantidade * ? / ? WHERE receita_id = ? AND", receita.rendimento_unidades, novo, r.id);
        gravar("UPDATE receitas SET rendimento_unidades = ? WHERE id = ? AND", novo, r.id);
      }
    }
    gravar("UPDATE receitas SET confirmado = 1 WHERE id = ? AND", r.id);
    gravar("UPDATE consumo SET confirmado = 1 WHERE alvo = 'recheio' AND receita_id = ? AND", r.id);
  });

  // Depois das receitas: a conversão de unidades usa o rendimento novo.
  lerLista(corpo, "consumo", c => c.id, erros, c => {
    if (!achar("consumo", c.id, `consumo.${c.id}`)) return;
    const chave = String(c.id);
    const { [chave]: q } = aplicarRegras({ [chave]: c.quantidade ?? null }, { [chave]: quantidade }, erros, { prefixo: "consumo." });
    if (q === undefined) return;
    gravar(`UPDATE consumo SET confirmado = 1,
              quantidade = ? * 1.0 / COALESCE((SELECT rendimento_unidades FROM receitas WHERE id = consumo.receita_id), 1)
             WHERE id = ? AND`, q, c.id);
  });

  recusarSeHouver(erros);
  comandos.push(db.prepare(
    `UPDATE parametros SET versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ? WHERE id = 1 AND versao = ? RETURNING versao`)
    .bind(email, lida));
  if (!(await db.batch(comandos)).at(-1).results.length) throw desatualizado();
  return lerParametros(db, atual.temporada);
}
