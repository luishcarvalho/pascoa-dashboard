// Apoio aos testes da API: um D1 em memória (node:sqlite) com as migrações e os dados fictícios.
//
//   const env = criarEnv();
//   const r = await chamar(env, await import("../functions/api/catalogo.js"), "GET", "/api/catalogo");
//   r.status, r.corpo
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { onRequest as middleware } from "../../functions/api/_middleware.js";

const DB = new URL("../../db/", import.meta.url);

class Comando {
  constructor(sqlite, sql, args = []) { Object.assign(this, { sqlite, sql, args }); }
  bind(...args) {
    // O D1 recusa undefined; node:sqlite também, mas com mensagem menos clara.
    if (args.includes(undefined)) throw new TypeError("bind() recebeu undefined; use null");
    return new Comando(this.sqlite, this.sql, args.map(a => typeof a === "boolean" ? Number(a) : a));
  }
  executar() {
    const stmt = this.sqlite.prepare(this.sql);
    if (stmt.columns().length) {
      const results = stmt.all(...this.args).map(l => ({ ...l }));
      return { success: true, results, meta: { changes: this.sqlite.prepare("SELECT changes() AS n").get().n } };
    }
    const r = stmt.run(...this.args);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async all() { return this.executar(); }
  async run() { return this.executar(); }
  async first(coluna) {
    const linha = this.executar().results[0] ?? null;
    return coluna === undefined ? linha : linha?.[coluna] ?? null;
  }
}

export function criarD1({ seed = true } = {}) {
  const sqlite = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  for (const arquivo of readdirSync(new URL("migrations/", DB)).sort()) {
    sqlite.exec(readFileSync(new URL(`migrations/${arquivo}`, DB), "utf8"));
  }
  if (seed) sqlite.exec(readFileSync(new URL("seed_dev.sql", DB), "utf8"));
  return {
    sqlite, // para o teste conferir ou preparar o banco direto
    prepare: sql => new Comando(sqlite, sql),
    async batch(comandos) { // como no D1: tudo ou nada
      sqlite.exec("BEGIN");
      try {
        const r = comandos.map(c => c.executar());
        sqlite.exec("COMMIT");
        return r;
      } catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
  };
}

export const criarEnv = (extra = {}) => ({ DB: criarD1(), DEV_EMAIL: "dev@exemplo.com", ...extra });

/** Chama uma rota passando pelo middleware, como no Pages. params: { id: "1" } nas rotas [id].js. */
export async function chamar(env, rota, metodo, url, { corpo, params = {}, headers = {} } = {}) {
  const request = new Request(new URL(url, "http://localhost"), {
    method: metodo,
    headers: { ...(corpo === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const nome = `onRequest${metodo[0]}${metodo.slice(1).toLowerCase()}`;
  const contexto = { request, env, params, data: {}, waitUntil() {} };
  contexto.next = async () => {
    const f = rota[nome] ?? rota.onRequest;
    if (!f) throw new Error(`A rota não exporta ${nome}`);
    return f(contexto);
  };
  const r = await middleware(contexto);
  const texto = await r.text();
  return { status: r.status, corpo: texto ? JSON.parse(texto) : null, headers: r.headers };
}
