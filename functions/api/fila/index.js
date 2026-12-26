import { json, lerJson } from "../../_lib/http.js";
import { entrarNaFila, lerFila } from "../../_lib/fila.js";

export const onRequestGet = async ({ request, data: { db } }) =>
  json(await lerFila(db, new URL(request.url).searchParams.get("temporada")));

export async function onRequestPost({ request, data }) {
  const { id, criado } = await entrarNaFila(data.db, await lerJson(request), data.email);
  return json({ id }, criado ? 201 : 200);
}
