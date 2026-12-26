import { calcularFinanceiro } from "../_lib/financeiro.js";
import { json } from "../_lib/http.js";

export async function onRequestGet({ request, data: { db } }) {
  return json(await calcularFinanceiro(db, new URL(request.url).searchParams.get("temporada")));
}
