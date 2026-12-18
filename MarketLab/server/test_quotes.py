from datetime import date, datetime, timezone
import unittest
from .quotes import comparison_dates, parse


def stamp(day):
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())


def series(symbol, prices):
    return dict(symbol=symbol, response=[dict(
        meta=dict(symbol=symbol, currency="USD", regularMarketPrice=125,
                  regularMarketTime=stamp("2026-12-15")),
        timestamp=[stamp(d) for d in prices],
        indicators=dict(quote=[dict(close=list(prices.values()))]))])


class Quotes(unittest.TestCase):
    def test_dates(self):
        dates = comparison_dates(date(2024, 2, 29), list(map(date.fromisoformat, [
            "2019-02-28", "2021-02-26", "2023-02-28", "2023-12-29",
            "2024-01-31", "2024-02-23", "2024-02-28", "2024-02-29"])))
        self.assertEqual([str(d) for d in dates.values()], [
            "2024-02-28", "2024-02-23", "2024-01-31", "2023-12-29",
            "2023-02-28", "2021-02-26", "2019-02-28"])

    def test_missing_session(self):
        spy = series("SPY", {"2026-12-11": 5, "2026-12-14": 6, "2026-12-15": None})
        stock = series("BRK-B", {"2026-12-11": 100, "2026-12-15": None})
        data = {"spark": {"result": [spy, stock]}}
        q = parse(data, {"BRK.B": "BRK-B"})["BRK.B"]
        self.assertEqual(q["price"], 125)
        self.assertEqual(q["bars"]["2026-12-11"][3],100)
        self.assertNotIn("day", q["bases"])
        self.assertEqual(q["bases"]["week"], ["2026-12-11", 100])
        stock["response"][0]["meta"]["regularMarketTime"] = stamp("2026-12-14")
        self.assertEqual(parse(data, {"BRK.B": "BRK-B"}), {})
