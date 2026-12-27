import { json, lerTemporada } from "../_lib/http.js";

/** Quantos de cada docinho vêm no combinado: { "1": 6, "3": 3 }. */
const comQuantidades = ({ quantidades, ...docinho }) => ({
  ...docinho, quantidades: Object.fromEntries(Object.entries(JSON.parse(quantidades ?? "{}")).map(([id, n]) => [id, Math.round(n)])),
});
const DOCINHOS = "SELECT d.id, d.nome, q.docinhos AS quantidades FROM docinhos d LEFT JOIN v_docinho_quantidades q ON q.docinho_id = d.id";

const LISTAS = ["chocolates", "cascas", "recheios", "docinhos"];

export async function onRequestGet({ request, data: { db } }) {
  const temporada = await lerTemporada(db, new URL(request.url).searchParams.get("temporada"));

  const inativos = tabela => db.prepare(tabela === "docinhos" ? `${DOCINHOS} WHERE d.ativo = 0 ORDER BY d.ordem` : `SELECT id, nome FROM ${tabela} WHERE ativo = 0 ORDER BY ordem`);

  const [chocolates, cascas, recheios, docinhos, docinho_unidades, precos, [padroes], ...fora] = (await db.batch([
    db.prepare("SELECT id, nome FROM chocolates WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome FROM cascas WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome, faixa, infantil, docinho_id FROM recheios WHERE ativo = 1 ORDER BY ordem"),
    db.prepare(`${DOCINHOS} WHERE d.ativo = 1 ORDER BY d.ordem`),
    db.prepare("SELECT id, nome FROM docinho_unidades ORDER BY ordem"),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos FROM precos WHERE temporada = ? ORDER BY tipo_ovo, faixa")
      .bind(temporada.ano),
    db.prepare("SELECT taxa_entrega_centavos, sinal_percentual FROM temporadas WHERE ano = ?").bind(temporada.ano),
    ...LISTAS.map(inativos),
  ])).map(r => r.results);

  return json({
    temporada: temporada.ano, data_pascoa: temporada.data_pascoa,
    chocolates, cascas, recheios, docinhos: docinhos.map(comQuantidades), docinho_unidades, precos, ...padroes,
    inativos: Object.fromEntries(LISTAS.map((lista, i) => [lista, lista === "docinhos" ? fora[i].map(comQuantidades) : fora[i]])),
  });
}
