"""What AI calls cost: token usage × the provider's price list."""

from dataclasses import asdict, dataclass

# USD per million tokens (input, output).
# Claude: Anthropic's price list (as of 2026-11). Haiku 5.5 is priced for prompts up to 100K tokens,
# far above what Fundus sends.
CLAUDE_PRICES = {
    "claude-fable-5-2": (8.0, 40.0),
    "claude-mythos-5-2": (8.0, 40.0),
    "claude-fable-5-1": (10.0, 50.0),
    "claude-mythos-5-1": (10.0, 50.0),
    "claude-fable-5": (10.0, 50.0),
    "claude-opus-5-5": (4.0, 20.0),
    "claude-opus-5": (5.0, 25.0),
    "claude-opus-4-8": (5.0, 25.0),
    "claude-opus-4-7": (5.0, 25.0),
    "claude-opus-4-6": (5.0, 25.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-sonnet-5": (2.0, 10.0),
    "claude-sonnet-4-6": (3.0, 15.0),
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-haiku-4-5": (1.0, 5.0),
}
# OpenAI: published list prices; they change without notice here, so costs are marked as estimates.
OPENAI_PRICES = {
    "gpt-5": (1.25, 10.0),
    "gpt-5-mini": (0.25, 2.0),
    "gpt-5-nano": (0.05, 0.40),
    "gpt-4.1": (2.0, 8.0),
    "gpt-4.1-mini": (0.40, 1.60),
    "gpt-4.1-nano": (0.10, 0.40),
    "gpt-4o": (2.50, 10.0),
    "gpt-4o-mini": (0.15, 0.60),
    "o3": (2.0, 8.0),
    "o3-mini": (1.10, 4.40),
    "o4-mini": (1.10, 4.40),
}


@dataclass
class Usage:
    input_tokens: int
    output_tokens: int
    cost_usd: float | None
    estimated: bool
    model: str

    def public(self) -> dict:
        return asdict(self)


def _price(model: str) -> tuple[tuple[float, float], bool] | None:
    for table, estimated in ((CLAUDE_PRICES, False), (OPENAI_PRICES, True)):
        if model in table:
            return table[model], estimated
        # Dated snapshots such as claude-haiku-4-5-20251001 or gpt-5-mini-2025-08-07.
        matches = [
            key for key in table if model.startswith(key + "-") and model[len(key) + 1 :][:1].isdigit()
        ]
        if matches:
            return table[max(matches, key=len)], estimated
    return None


def cost_usd(model: str, input_tokens: int, output_tokens: int) -> tuple[float | None, bool]:
    found = _price(model)
    if found is None:
        return None, False
    (price_in, price_out), estimated = found
    return (input_tokens * price_in + output_tokens * price_out) / 1_000_000, estimated


def make_usage(model: str, input_tokens: int, output_tokens: int) -> Usage:
    cost, estimated = cost_usd(model, input_tokens, output_tokens)
    return Usage(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=round(cost, 6) if cost is not None else None,
        estimated=estimated,
        model=model,
    )
