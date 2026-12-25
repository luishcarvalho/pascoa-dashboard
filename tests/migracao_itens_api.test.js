// 0004_itens_autoincrement.sql: recriar a tabela não pode perder nem mudar nada.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const ler = arquivo => readFileSync(new URL(`../db/${arquivo}`, import.meta.url), "utf8");
const migrar = db => db.exec(`BEGIN; ${ler("migrations/0004_itens_autoincrement.sql")}; COMMIT;`);
const VIEWS = ["v_pedidos_saldo", "v_item_componentes", "v_item_ingredientes"];

/** Banco como estava antes da 0004, com um item que usa todas as colunas. */
function bancoAntigo() {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  for (const m of ["0001_esquema", "0002_catalogo", "0003_chave_envio"]) db.exec(ler(`migrations/${m}.sql`));
  // As tabelas da pronta entrega só existem a partir da 0013.
  db.exec(ler("seed_dev.sql").replace(/DELETE FROM (ovos_prontos|fila);/g, ""));
  db.exec(`INSERT INTO itens VALUES (50, 6, 'Trufado', 4, 3, 9, 1, 12, 1, 123, 'feito', 'obs', 'P001', '{"a":1}',
    '2025-01-01T00:00:00.000Z', 'a@exemplo.com', '2025-01-02T00:00:00.000Z', 'b@exemplo.com')`);
  return db;
}
const todas = (db, sql) => db.prepare(sql).all().map(l => ({ ...l }));
const esquema = db => Object.fromEntries(
  todas(db, "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name <> 'sqlite_sequence'")
    .map(l => [l.name, l.sql.replaceAll("\r\n", "\n")]));

test("0004 preserva os dados e o resultado das views", () => {
  const db = bancoAntigo();
  const foto = () => Object.fromEntries(["itens", "pedidos", "pagamentos", "clientes", ...VIEWS]
    .map(t => [t, todas(db, `SELECT * FROM ${t}`).map(l => JSON.stringify(l)).sort()]));
  const antes = foto();
  assert.equal(antes.itens.length, 9);
  for (const v of VIEWS) assert.ok(antes[v].length, v);
  migrar(db);
  assert.deepEqual(foto(), antes);
  assert.deepEqual(todas(db, "PRAGMA foreign_key_check"), []);
});

test("0004 só muda o AUTOINCREMENT no esquema", () => {
  const db = bancoAntigo();
  const antes = esquema(db);
  migrar(db);
  const depois = esquema(db);
  assert.match(depois.itens, /PRIMARY KEY AUTOINCREMENT/);
  depois.itens = depois.itens.replace('"itens"', "itens").replace(" AUTOINCREMENT", "");
  assert.deepEqual(depois, antes); // tabelas com CHECKs e chaves estrangeiras, índices e views
});

test("depois da 0004, CHECKs e chaves estrangeiras continuam valendo", () => {
  const db = bancoAntigo();
  migrar(db);
  for (const [campos, valores] of [
    ["pedido_id, tipo_ovo", "999, 'Colher'"], ["pedido_id, tipo_ovo", "1, 'Outro'"],
    ["pedido_id, tipo_ovo, recheio_id", "1, 'Colher', 999"], ["pedido_id, tipo_ovo, recheio2_id", "1, 'Colher', 1"],
    ["pedido_id, tipo_ovo, status", "1, 'Colher', 'x'"], ["pedido_id, tipo_ovo, preco_centavos", "1, 'Colher', -1"],
  ]) assert.throws(() => db.exec(`INSERT INTO itens (${campos}) VALUES (${valores})`), /constraint failed/, valores);
});

test("id de item apagado não volta a ser usado", () => {
  const inserir = db => Number(db.prepare("INSERT INTO itens (pedido_id, tipo_ovo) VALUES (1, 'Colher')").run().lastInsertRowid);
  const reusa = db => {
    const id = inserir(db);
    db.prepare("DELETE FROM itens WHERE id = ?").run(id);
    return inserir(db) === id;
  };
  const db = bancoAntigo();
  assert.equal(reusa(db), true); // o problema que a migração resolve
  migrar(db);
  db.exec("DELETE FROM itens WHERE id >= 50"); // inclusive o maior id gravado antes dela
  assert.ok(inserir(db) > 50);
  assert.equal(reusa(db), false);
  db.exec("DELETE FROM itens");
  assert.ok(inserir(db) > 50);
});
