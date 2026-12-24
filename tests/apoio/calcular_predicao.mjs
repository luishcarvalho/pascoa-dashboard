// Lê a entrada da predição (JSON) no stdin e escreve o resultado do cálculo da tela. Usado por tests/test_predicao.py.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const fonte = readFileSync(new URL("../../site/predicao_calculo.js", import.meta.url), "utf8");
const calcular = vm.runInNewContext(`${fonte}\n(texto => JSON.stringify(calcularPredicao(JSON.parse(texto))))`, {});
process.stdout.write(calcular(readFileSync(0, "utf8")));
