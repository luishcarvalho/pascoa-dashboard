-- 0010_pix_chave.sql
-- Chave Pix que vai na mensagem do WhatsApp. Antes vinha do ambiente (PIX_CHAVE); agora se edita na tela Parâmetros.
ALTER TABLE parametros ADD COLUMN pix_chave TEXT;  -- NULL = a mensagem sai sem a chave
