import pytest

from app.services.ai.accuracy import mae, pearson, summarize, within


def test_metrics_on_known_values():
    ai, human = [80.0, 70.0, 90.0], [78.0, 75.0, 60.0]
    assert mae(ai, human) == pytest.approx((2 + 5 + 30) / 3)
    assert within(ai, human, 10) == pytest.approx(200 / 3)
    assert pearson([1, 2, 3], [2, 4, 6]) == pytest.approx(1.0)
    assert pearson([1, 2, 3], [6, 4, 2]) == pytest.approx(-1.0)


def test_correlation_is_undefined_without_spread_or_pairs():
    assert pearson([5, 5, 5], [1, 2, 3]) is None
    assert pearson([5], [5]) is None


def test_summary_and_input_checks():
    out = summarize([(80, 80), (70, 75)])
    assert out == {"cases": 2, "mae": 2.5, "correlation": 1.0, "within10Percent": 100.0}
    with pytest.raises(ValueError):
        mae([], [])
    with pytest.raises(ValueError):
        within([1], [1, 2])


def test_script_reports_blocked_instead_of_inventing_results(tmp_path, monkeypatch):
    import asyncio
    import importlib.util
    from pathlib import Path

    spec = importlib.util.spec_from_file_location(
        "eval_ai_accuracy", Path(__file__).resolve().parent.parent / "scripts" / "eval_ai_accuracy.py"
    )
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)

    monkeypatch.setenv("TEST_MOCK_LLM", "true")
    assert asyncio.run(script.run(tmp_path, None)) == script.EXIT_BLOCKED  # mock is never accuracy
    monkeypatch.setenv("TEST_MOCK_LLM", "false")
    assert asyncio.run(script.run(tmp_path / "tidak-ada", None)) == script.EXIT_BLOCKED  # no data folder
    assert asyncio.run(script.run(tmp_path, None)) == script.EXIT_BLOCKED  # empty folder
