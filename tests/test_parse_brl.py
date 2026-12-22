"""Testes de parse_brl. Rodar: python -m unittest tests/test_parse_brl.py"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from build_financeiro import parse_brl  # noqa: E402


class ParseBrlTest(unittest.TestCase):
    def check(self, casos):
        for entrada, esperado in casos:
            with self.subTest(entrada=entrada):
                self.assertEqual(parse_brl(entrada), esperado)

    def test_ponto_decimal(self):
        self.check([
            ("1234.56", 1234.56),
            ("R$ 1234.56", 1234.56),
            ("80.5", 80.5),
            ("0.500", 0.5),
            ("-1234.56", -1234.56),
        ])

    def test_formato_brasileiro(self):
        self.check([
            ("R$ 1.234,56", 1234.56),
            ("1.234.567,89", 1234567.89),
            ("80,50", 80.5),
            ("-1.234,56", -1234.56),
        ])

    def test_ponto_de_milhar_sem_decimal(self):
        self.check([
            ("1.234", 1234),
            ("R$ 1.234", 1234),
            ("1.234.567", 1234567),
        ])

    def test_vazio_ou_invalido(self):
        self.check([
            ("", 0),
            ("   ", 0),
            ("R$ ", 0),
            (None, 0),
            (float("nan"), 0),
            ("abc", 0),
        ])

    def test_numeros_lidos_pelo_pandas(self):
        self.check([(80, 80), (80.0, 80), (1234.56, 1234.56)])


if __name__ == "__main__":
    unittest.main()
