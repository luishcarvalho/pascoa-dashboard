// Posição das entregas no mapa. Marcada uma vez, vale para todo pedido do mesmo cliente no mesmo endereço.
import { AGORA } from "./validacao.js";

/** Endereço e cidade sem acento, maiúscula nem pontuação: "Rua A, 10" e "rua a 10" são o mesmo lugar. Sem endereço, null. */
export function chaveDoLugar(endereco, cidade) {
  if (!endereco) return null;
  return [endereco, cidade ?? ""].map(t =>
    t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()).join("|");
}

/** Completa as entregas sem posição com a que já foi marcada para o cliente naquele endereço. */
export async function completarLocais(db, entregas) {
  const faltam = entregas.filter(x => x.lat === null && x.cliente_id !== null && x.endereco_entrega);
  if (!faltam.length) return;
  const clientes = JSON.stringify([...new Set(faltam.map(x => x.cliente_id))]);
  const { results } = await db.prepare(`
    SELECT cliente_id, endereco_entrega AS endereco, cidade, lat, lon, id AS ordem FROM pedidos
     WHERE lat IS NOT NULL AND lon IS NOT NULL AND cliente_id IN (SELECT value FROM json_each(?1))
    UNION ALL
    SELECT id, endereco, cidade, lat, lon, 0 FROM clientes
     WHERE lat IS NOT NULL AND lon IS NOT NULL AND id IN (SELECT value FROM json_each(?1))
     ORDER BY ordem`).bind(clientes).all();
  const lembrados = new Map(); // o pedido mais novo fica por último e vale
  for (const l of results) {
    const lugar = chaveDoLugar(l.endereco, l.cidade);
    if (lugar) lembrados.set(`${l.cliente_id}|${lugar}`, l);
  }
  for (const x of faltam) {
    const l = lembrados.get(`${x.cliente_id}|${chaveDoLugar(x.endereco_entrega, x.cidade)}`);
    if (l) Object.assign(x, { lat: l.lat, lon: l.lon });
  }
}

/**
 * Grava a posição no pedido e em tudo do mesmo cliente no mesmo endereço, inclusive o cadastro dele; null apaga.
 * Não mexe na versão: quem está com o pedido aberto não perde a edição. Se o endereço mudar entre a leitura e a
 * gravação, nada muda naquele registro. Devolve os ids dos pedidos do lugar.
 */
export async function gravarLocal(db, pedido, { lat, lon }, email) {
  const lugar = chaveDoLugar(pedido.endereco_entrega, pedido.cidade);
  const alvos = [pedido];
  let cadastro = null;
  if (lugar && pedido.cliente_id !== null) {
    const { results } = await db.prepare(
      "SELECT id, endereco_entrega, cidade FROM pedidos WHERE cliente_id = ? AND id <> ?").bind(pedido.cliente_id, pedido.id).all();
    alvos.push(...results.filter(p => chaveDoLugar(p.endereco_entrega, p.cidade) === lugar));
    cadastro = await db.prepare("SELECT id, endereco, cidade FROM clientes WHERE id = ?").bind(pedido.cliente_id).first();
    if (chaveDoLugar(cadastro?.endereco, cadastro?.cidade) !== lugar) cadastro = null;
  }
  const comandos = alvos.map(p => db.prepare(`
    UPDATE pedidos SET lat = ?, lon = ?, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND endereco_entrega IS ? AND cidade IS ?`).bind(lat, lon, email, p.id, p.endereco_entrega, p.cidade));
  if (cadastro) {
    comandos.push(db.prepare(`
      UPDATE clientes SET lat = ?, lon = ?, alterado_em = ${AGORA}, alterado_por = ?
       WHERE id = ? AND endereco IS ? AND cidade IS ?`).bind(lat, lon, email, cadastro.id, cadastro.endereco, cadastro.cidade));
  }
  await db.batch(comandos);
  return alvos.map(p => p.id);
}
