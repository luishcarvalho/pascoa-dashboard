import { json, lerJson } from "../_lib/http.js";
import { alterarParametros, lerParametros } from "../_lib/parametros.js";

export async function onRequestGet({ request, env }) {
  return json(await lerParametros(env.DB, new URL(request.url).searchParams.get("temporada")));
}

export async function onRequestPatch({ request, env, data }) {
  return json(await alterarParametros(env.DB, await lerJson(request), data.email));
}
