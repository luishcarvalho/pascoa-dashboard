import { json, lerTemporada } from "../_lib/http.js";

const LISTAS = ["chocolates", "cascas", "recheios", "docinhos"];

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const temporada = await lerTemporada(db, new URL(request.url).searchParams.get("temporada"));

  const inativos = tabela => db.prepare(`SELECT id, nome FROM ${tabela} WHERE ativo = 0 ORDER BY ordem`);

  const [chocolates, cascas, recheios, docinhos, precos, [padroes], ...fora] = (await db.batch([
    db.prepare("SELECT id, nome FROM chocolates WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome FROM cascas WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome, faixa, infantil FROM recheios WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome FROM docinhos WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos FROM precos WHERE temporada = ? ORDER BY tipo_ovo, faixa")
      .bind(temporada.ano),
    db.prepare("SELECT taxa_entrega_centavos, sinal_percentual FROM temporadas WHERE ano = ?").bind(temporada.ano),
    ...LISTAS.map(inativos),
  ])).map(r => r.results);

  return json({
    temporada: temporada.ano, data_pascoa: temporada.data_pascoa,
    chocolates, cascas, recheios, docinhos, precos, ...padroes,
    inativos: Object.fromEntries(LISTAS.map((lista, i) => [lista, fora[i]])),
  });
}
