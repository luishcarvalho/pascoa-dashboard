-- 0011_conferir_tudo.sql
-- Todas as receitas e quantidades por ovo voltam a ser provisórias, para conferência na tela Parâmetros antes das
-- compras de 2027. Os valores não mudam.
UPDATE consumo SET confirmado = 0;
