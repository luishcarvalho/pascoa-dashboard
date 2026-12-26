import { json } from "../_lib/http.js";
import { lerEntrada } from "../_lib/predicao.js";

export const onRequestGet = async ({ data: { db } }) => json({ entrada: await lerEntrada(db) });
