// Rota de API que não existe. Sem isto, o Pages devolveria a página inicial com status 200.
import { ErroApi } from "../_lib/http.js";

export const onRequest = () => {
  throw new ErroApi(404, "nao_encontrado", "Rota não encontrada.");
};
