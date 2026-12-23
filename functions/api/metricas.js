import { json } from "../_lib/http.js";
import { calcularMetricas } from "../_lib/metricas.js";

export async function onRequestGet({ request, env }) {
  return json(await calcularMetricas(env.DB, new URL(request.url).searchParams));
}
