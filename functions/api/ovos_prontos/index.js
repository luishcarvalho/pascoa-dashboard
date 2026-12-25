import { json, lerJson } from "../../_lib/http.js";
import { criarOvosExtras } from "../../_lib/fila.js";

export async function onRequestPost({ request, env, data }) {
  const { ovos, criado } = await criarOvosExtras(env.DB, await lerJson(request), data.email);
  return json({ ovos }, criado ? 201 : 200);
}
