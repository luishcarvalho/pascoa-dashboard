import { calcularFinanceiro } from "../_lib/financeiro.js";
import { json } from "../_lib/http.js";

export async function onRequestGet({ request, env }) {
  return json(await calcularFinanceiro(env.DB, new URL(request.url).searchParams.get("temporada")));
}
