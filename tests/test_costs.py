import pytest

from fundus.costs import Usage, cost_usd, make_usage


@pytest.mark.parametrize(
    "model,tokens_in,tokens_out,expected",
    [
        ("claude-opus-5-5", 1_000_000, 0, 4.0),
        ("claude-opus-5-5", 0, 1_000_000, 20.0),
        ("claude-sonnet-5-5", 500_000, 100_000, 2.0),
        ("claude-haiku-5-5", 1_000_000, 1_000_000, 0.6),
        ("claude-haiku-4-5-20251001", 1_000_000, 0, 1.0),  # dated variant of a listed model
    ],
)
def test_claude_prices_come_from_anthropics_list(model, tokens_in, tokens_out, expected):
    cost, estimated = cost_usd(model, tokens_in, tokens_out)

    assert cost == pytest.approx(expected)
    assert estimated is False


def test_openai_prices_are_marked_as_estimates():
    cost, estimated = cost_usd("gpt-5-mini-2025-08-07", 1_000_000, 1_000_000)

    assert cost == pytest.approx(2.25)
    assert estimated is True


@pytest.mark.parametrize("model", ["claude-3-opus-20240229", "gpt-5.1", "some-local-model"])
def test_unknown_models_have_no_price(model):
    assert cost_usd(model, 1000, 1000) == (None, False)


def test_make_usage_rounds_and_reports():
    usage = make_usage("claude-opus-5-5", 5200, 640)

    assert usage == Usage(
        input_tokens=5200,
        output_tokens=640,
        cost_usd=pytest.approx(0.0336),
        estimated=False,
        model="claude-opus-5-5",
    )
    assert usage.public()["cost_usd"] == pytest.approx(0.0336)


# -- ledger ---------------------------------------------------------------------------------------


def test_ledger_sums_by_month_and_purpose(library):
    library.record_usage(
        "answer", "anthropic", make_usage("claude-opus-5-5", 1_000_000, 0), at="2026-11-30T23:00:00+00:00"
    )
    library.record_usage(
        "answer", "anthropic", make_usage("claude-opus-5-5", 0, 100_000), at="2026-12-02T10:00:00+00:00"
    )
    library.record_usage(
        "picture", "anthropic", make_usage("claude-haiku-5-5", 1_000_000, 0), at="2026-12-03T10:00:00+00:00"
    )
    library.record_usage(
        "answer", "openai", make_usage("gpt-5-mini", 1_000_000, 0), at="2026-12-04T10:00:00+00:00"
    )
    library.record_usage(
        "answer", "anthropic", make_usage("unknown-model", 10, 10), at="2026-12-05T10:00:00+00:00"
    )

    summary = library.cost_summary(now="2026-12-15T12:00:00+00:00")

    assert summary["this_month_usd"] == pytest.approx(2.0 + 0.1 + 0.25)
    assert summary["total_usd"] == pytest.approx(4.0 + 2.0 + 0.1 + 0.25)
    assert summary["unknown_cost_calls"] == 1
    assert summary["estimated"] is True
    assert summary["average_answer_usd"] == pytest.approx((4.0 + 2.0 + 0.25) / 3)
    december, november = summary["months"]
    assert december == {
        "month": "2026-12",
        "answers_usd": pytest.approx(2.25),
        "pictures_usd": pytest.approx(0.1),
        "total_usd": pytest.approx(2.35),
        "calls": 4,
    }
    assert november == {
        "month": "2026-11",
        "answers_usd": pytest.approx(4.0),
        "pictures_usd": 0,
        "total_usd": pytest.approx(4.0),
        "calls": 1,
    }
    assert library.month_spend(now="2026-12-15T12:00:00+00:00") == pytest.approx(2.35)


def test_empty_ledger(library):
    summary = library.cost_summary(now="2026-12-15T12:00:00+00:00")

    assert summary["total_usd"] == 0
    assert summary["average_answer_usd"] is None
    assert summary["months"] == []
    assert summary["estimated"] is False
