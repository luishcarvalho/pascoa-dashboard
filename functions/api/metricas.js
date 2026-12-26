import { json } from "../_lib/http.js";
import { calcularMetricas } from "../_lib/metricas.js";

export async function onRequestGet({ request, data: { db } }) {
  return json(await calcularMetricas(db, new URL(request.url).searchParams));
}
