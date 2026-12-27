-- 0015_precos_confirmado.sql
-- Preço também precisa ser conferido: o de cada temporada nova começa como provisório.
ALTER TABLE precos ADD COLUMN confirmado INTEGER NOT NULL DEFAULT 0 CHECK (confirmado IN (0, 1));

-- As temporadas passadas já foram vendidas com estes preços.
UPDATE precos SET confirmado = 1 WHERE temporada < 2027;
