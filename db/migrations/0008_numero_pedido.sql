-- 0008_numero_pedido.sql
-- numero: identifica o pedido para as pessoas (1, 2, 3… em cada temporada). O id continua sendo o código interno.
-- O gatilho numera qualquer INSERT. Pedido excluído mantém o número, que não é usado de novo.
ALTER TABLE pedidos ADD COLUMN numero INTEGER;
UPDATE pedidos SET numero = n.numero
  FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY temporada ORDER BY id) AS numero FROM pedidos) n
 WHERE n.id = pedidos.id;
CREATE UNIQUE INDEX ux_pedidos_numero ON pedidos (temporada, numero);
CREATE TRIGGER tr_pedidos_numero AFTER INSERT ON pedidos WHEN NEW.numero IS NULL
BEGIN
  UPDATE pedidos SET numero = (SELECT COALESCE(MAX(numero), 0) + 1 FROM pedidos WHERE temporada = NEW.temporada)
   WHERE id = NEW.id;
END;
