import { json, lerJson } from "../../_lib/http.js";
import { entrarNaFila, lerFila } from "../../_lib/fila.js";

export const onRequestGet = async ({ request, env }) =>
  json(await lerFila(env.DB, new URL(request.url).searchParams.get("temporada")));

export async function onRequestPost({ request, env, data }) {
  const { id, criado } = await entrarNaFila(env.DB, await lerJson(request), data.email);
  return json({ id }, criado ? 201 : 200);
}
