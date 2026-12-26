import { json, lerTemporada } from "../_lib/http.js";
import { completarLocais } from "../_lib/locais.js";
import { data, lerCampos } from "../_lib/validacao.js";

const ENTREGA = "p.excluido_em IS NULL AND p.modalidade = 'entrega' AND p.temporada = ?";

const ORIGEM_FICTICIA = { lat: -19.463, lon: -45.602 }; // centro da cidade: a de verdade não aparece com dados de teste

/** Ponto de partida, só do ambiente: o repositório é público. Valor ausente ou inválido vira null. */
function lerOrigem({ ORIGEM_LAT, ORIGEM_LON }) {
  const [lat, lon] = [ORIGEM_LAT, ORIGEM_LON].map(v => (String(v ?? "").trim() ? Number(v) : NaN));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** Primeiro dia com entrega a partir de hoje ou, se já passaram todos, o último. */
function diaPadrao(dias) {
  const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const datas = dias.map(d => d.dia).filter(Boolean);
  return datas.find(d => d >= hoje) ?? datas.at(-1) ?? null;
}

export async function onRequestGet({ request, env, data: { db, ficticio } }) {
  const filtros = new URL(request.url).searchParams;
  const { ano } = await lerTemporada(db, filtros.get("temporada"));
  const pedido = filtros.get("dia");
  const escolhido = pedido && pedido !== "sem" ? lerCampos({ dia: pedido }, { dia: data }).dia : null;

  const { results: dias } = await db.prepare(`
    SELECT p.dia_entrega AS dia, COUNT(*) AS entregas FROM pedidos p WHERE ${ENTREGA}
     GROUP BY p.dia_entrega ORDER BY p.dia_entrega IS NULL, p.dia_entrega`).bind(ano).all();
  const dia = pedido === "sem" ? null : escolhido ?? diaPadrao(dias);

  const { results: entregas } = await db.prepare(`
    SELECT p.id AS pedido_id, p.numero, p.cliente_id, c.nome AS cliente, c.telefone, p.turno, p.endereco_entrega, p.cidade, p.lat, p.lon,
           (SELECT COUNT(*) FROM itens i WHERE i.pedido_id = p.id) AS ovos,
           (SELECT COUNT(*) FROM itens i WHERE i.pedido_id = p.id AND i.status IN ('feito', 'entregue')) AS prontos,
           (SELECT COUNT(*) FROM itens i WHERE i.pedido_id = p.id AND i.status = 'entregue') AS entregues,
           s.faltante_centavos, p.observacao
      FROM pedidos p
      JOIN v_pedidos_saldo s ON s.pedido_id = p.id
      LEFT JOIN clientes c ON c.id = p.cliente_id
     WHERE ${ENTREGA} AND p.dia_entrega IS ?
     ORDER BY CASE p.turno WHEN 'Manhã' THEN 1 WHEN 'Tarde' THEN 2 WHEN 'Noite' THEN 3 ELSE 4 END,
              p.cidade IS NULL, p.cidade, p.id`).bind(ano, dia).all();

  await completarLocais(db, entregas);
  return json({ temporada: ano, dia, dias, origem: ficticio ? ORIGEM_FICTICIA : lerOrigem(env), entregas: entregas.map(({ cliente_id, ...x }) => x) });
}
