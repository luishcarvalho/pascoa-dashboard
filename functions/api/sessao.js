import { json } from "../_lib/http.js";

export const onRequestGet = ({ data, env }) =>
  json({ email: data.email, pix_chave: env.PIX_CHAVE ?? null });
