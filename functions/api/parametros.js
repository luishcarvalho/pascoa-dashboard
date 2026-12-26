import { json, lerJson } from "../_lib/http.js";
import { alterarParametros, lerParametros } from "../_lib/parametros.js";

export async function onRequestGet({ request, data: { db } }) {
  return json(await lerParametros(db, new URL(request.url).searchParams.get("temporada")));
}

export async function onRequestPatch({ request, data }) {
  return json(await alterarParametros(data.db, await lerJson(request), data.email));
}
