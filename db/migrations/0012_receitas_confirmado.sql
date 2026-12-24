-- 0012_receitas_confirmado.sql
-- Receita de docinho também precisa ser conferida: o confirmado de consumo só cobre a quantidade em cada ovo.
ALTER TABLE receitas ADD COLUMN confirmado INTEGER NOT NULL DEFAULT 0 CHECK (confirmado IN (0, 1));
