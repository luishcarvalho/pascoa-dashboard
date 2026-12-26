import { lerId, semConteudo } from "../../_lib/http.js";
import { retirarOvo } from "../../_lib/fila.js";

export async function onRequestDelete({ params, data }) {
  await retirarOvo(data.db, lerId(params.id), data.email);
  return semConteudo();
}
