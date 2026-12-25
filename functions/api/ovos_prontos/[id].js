import { lerId, semConteudo } from "../../_lib/http.js";
import { retirarOvo } from "../../_lib/fila.js";

export async function onRequestDelete({ env, params, data }) {
  await retirarOvo(env.DB, lerId(params.id), data.email);
  return semConteudo();
}
