import { json, lerTemporada } from "../_lib/http.js";

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const temporada = await lerTemporada(db, new URL(request.url).searchParams.get("temporada"));

  const [chocolates, cascas, recheios, docinhos, precos] = (await db.batch([
    db.prepare("SELECT id, nome FROM chocolates WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome FROM cascas WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome, faixa, infantil FROM recheios WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT id, nome FROM docinhos WHERE ativo = 1 ORDER BY ordem"),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos FROM precos WHERE temporada = ? ORDER BY tipo_ovo, faixa")
      .bind(temporada.ano),
  ])).map(r => r.results);

  return json({
    temporada: temporada.ano, data_pascoa: temporada.data_pascoa,
    chocolates, cascas, recheios, docinhos, precos,
  });
}
