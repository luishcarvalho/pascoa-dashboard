import { json, lerTemporada } from "../_lib/http.js";

export async function onRequestGet({ request, env }) {
  const { ano } = await lerTemporada(env.DB, new URL(request.url).searchParams.get("temporada"));
  const linha = await env.DB.prepare(`
    SELECT temporada, calculado_em, versao_modelo, payload
      FROM predicoes WHERE temporada = ? ORDER BY id DESC LIMIT 1`).bind(ano).first();
  if (!linha) return json({ predicao: null });
  const { payload, ...resto } = linha;
  return json({ predicao: { ...resto, dados: JSON.parse(payload) } });
}
