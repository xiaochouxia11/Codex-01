#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["blake3>=1.0,<2"]
# ///
"""One-file reference for textGrain, based on Li et al. (2026).

Paper: https://cdn.openai.com/pdf/e9508624-d767-41b6-a26d-e34ca798ada6/textgrain-entropy-calibrated-watermarking-for-language-model-text.pdf

Sections 3 and A.1 describe embedding and detection. Appendix B.1 describes
block verification. The embed() function represents the procedure for adding
the watermark during token sampling. The detect() function implements the
detector given a text sample to test.

    uv run textgrain.py --demo --window 4 --blocks 16 --columns 32
    uv run textgrain.py --spec-dec-demo --beta 0.3 --iterations 8 --tolerance 0.001
    uv run textgrain.py --self-test
    uv run textgrain.py --detect output_ids.json --key-file key.bin --alpha 0.05

For generation, create History(layout), call embed() on the model's token
probabilities after temperature and truncation, draw from Step.probabilities
using independent randomness, then call history.accept(token). This reference
starts history at the beginning of the output. The prompt can condition the
model. Only the output token IDs enter this reference's watermark history.
Python 3.10+ with the blake3 package. uv reads the dependency above.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import struct
import unittest
from collections import deque
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping, Protocol, Sequence, cast

from blake3 import blake3

_PARTITION_BYTES = 4
_SCORE_BYTES = 4


@dataclass(frozen=True)
class Layout:
    """Only occupied blocks need table rows. One block leaves the token law unchanged."""

    window: int = 3
    blocks: int = 32

    def __post_init__(self) -> None:
        if type(self.window) is not int or self.window < 1:
            raise ValueError("window must be a positive integer")
        # A positive integer is a power of two exactly when it has one set bit.
        if type(self.blocks) is not int or self.blocks < 1 or self.blocks.bit_count() != 1:
            raise ValueError("blocks must be a positive power of two")
        if self.blocks > 2 ** (8 * _PARTITION_BYTES):
            raise ValueError("block count exceeds the 32-bit partition range")


DEFAULT_LAYOUT = Layout()
DEFAULT_BETA = 0.36
DEFAULT_COLUMNS = 64
DEFAULT_ITERATIONS = 5
DEFAULT_TOLERANCE = 1e-3


def _check_columns(columns: int, blocks: int) -> None:
    if type(columns) is not int or columns < 2:
        raise ValueError("columns must be an integer of at least 2")
    # BLAKE3 can output at most 2**64 - 1 bytes.
    if _SCORE_BYTES * blocks * columns >= 2**64:
        raise ValueError("score table exceeds the BLAKE3 output length limit")


def _check_token(token: int) -> None:
    if type(token) is not int or not 0 <= token < 2**32:
        raise ValueError("token ID must be an unsigned 32-bit integer")


def _check_key(key: bytes) -> None:
    if not isinstance(key, bytes) or len(key) != 32:
        raise ValueError("key must be exactly 32 bytes")


def derived_layout_key(key: bytes, layout: Layout) -> bytes:
    """Derive a 32-byte stream key for a window and block count."""
    _check_key(key)
    if not isinstance(layout, Layout):
        raise TypeError("layout must be a Layout")
    shape = f"window={layout.window}/blocks={layout.blocks}"
    return blake3(key, derive_key_context="textgrain/layout-key/v1/" + shape).digest()


class History:
    """Eligible positions have a full window that has not occurred earlier."""

    def __init__(self, layout: Layout) -> None:
        self.layout = layout
        self._window = deque(maxlen=layout.window)
        self._seen = set()

    def eligible_context(self) -> tuple[int, ...] | None:
        context = tuple(self._window)
        if len(context) == self.layout.window and context not in self._seen:
            return context
        return None

    def accept(self, token: int) -> None:
        _check_token(token)
        if len(self._window) == self.layout.window:
            self._seen.add(tuple(self._window))
        self._window.append(token)


def _keyed_streams(key: bytes, context: Sequence[int]) -> tuple[blake3, blake3]:
    encoded = struct.pack(f"<{len(context)}I", *context)
    partition_stream = blake3(b"tg/block/blake3/v1\0" + encoded, key=key)
    scores_stream = blake3(b"tg/table/blake3/v1\0" + encoded, key=key)
    return partition_stream, scores_stream


def _block_id(partition_stream: blake3, token: int, blocks: int = DEFAULT_LAYOUT.blocks) -> int:
    """Map a token ID to a block ID using the low log2(blocks) bits of its partition word."""
    word = partition_stream.digest(length=_PARTITION_BYTES, seek=_PARTITION_BYTES * token)
    return int.from_bytes(word, "little") & (blocks - 1)


def _uniform(scores_stream: blake3, layout: Layout, block: int, column: int) -> float:
    """Read a uniform value in the range (0, 1) at the given column and block from the keyed stream"""
    offset = _SCORE_BYTES * (layout.blocks * column + block)
    word = scores_stream.digest(length=_SCORE_BYTES, seek=offset)
    return (int.from_bytes(word, "little") + 0.5) / 2**32


def _probabilities(weights: Mapping[int, float]) -> dict[int, float]:
    if not weights:
        raise ValueError("empty distribution")
    for token, value in weights.items():
        _check_token(token)
        if not math.isfinite(value) or value < 0:
            raise ValueError("weights must be finite and nonnegative")
    maximum = max(weights.values())
    if maximum <= 0:
        raise ValueError("distribution needs positive mass")
    scaled = {token: value / maximum for token, value in weights.items()}
    total = math.fsum(scaled.values())
    return {token: value / total for token, value in scaled.items()}


def _entropy(probabilities: Iterable[float]) -> float:
    return -math.fsum(p * math.log(p) for p in probabilities if p > 0)


def _logsumexp(values: Iterable[float]) -> float:
    values = list(values)
    high = max(values)
    return high + math.log(math.fsum(math.exp(x - high) for x in values))


def _repair(table: list[list[float]], masses: list[float]) -> list[list[float]]:
    """Equation A.2. Clip excess row/column mass, then fill both deficits."""
    columns = len(table[0])
    for b, row in enumerate(table):
        total = math.fsum(row)
        if total > masses[b]:
            table[b] = [x * (masses[b] / total) for x in row]
    for j in range(columns):
        total = math.fsum(row[j] for row in table)
        if total > 1 / columns:
            factor = (1 / columns) / total
            for row in table:
                row[j] *= factor
    row_deficit = [max(0.0, m - math.fsum(row)) for m, row in zip(masses, table, strict=False)]
    missing = math.fsum(row_deficit)
    if missing > 0:
        col_deficit = [
            max(0.0, 1 / columns - math.fsum(row[j] for row in table)) for j in range(columns)
        ]
        for b, row in enumerate(table):
            share = row_deficit[b] / missing
            for j in range(columns):
                row[j] += share * col_deficit[j]
    return table


@dataclass(frozen=True)
class Budget:
    """Fractions use token entropy. Convergence refers to the capped target."""

    requested: float
    capped: float
    achieved: float
    converged: bool
    iterations: int


@dataclass(frozen=True)
class Step:
    probabilities: dict[int, float]
    budget: Budget | None  # None at a skipped context.


def _transport(
    masses: list[float],
    scores: Sequence[Sequence[float]],
    token_entropy: float,
    beta: float,
    iterations: int,
    tolerance: float,
) -> tuple[list[list[float]], Budget]:
    """Algorithm A.1 on the positive-mass blocks. scores are negative costs."""
    columns = len(scores[0])
    block_entropy = _entropy(masses)
    target = 0.0
    if len(masses) > 1 and token_entropy > 0:
        target = min(
            beta,
            (1 - 1e-8) * block_entropy / token_entropy,
            math.log(columns) / token_entropy,
        )
    if target <= 0:
        return (
            [[m / columns] * columns for m in masses],
            Budget(beta, 0.0, 0.0, True, 0),
        )

    log_masses = [math.log(m) for m in masses]
    log_columns = math.log(columns)
    log_v = [-log_columns] * columns
    regularization = 1.0
    floor = 1e-12 * block_entropy / token_entropy

    def row_factors(kernel: list[list[float]], v: list[float]) -> list[float]:
        return [
            lm - _logsumexp(x + y for x, y in zip(row, v, strict=False))
            for lm, row in zip(log_masses, kernel, strict=False)
        ]

    def column_sums(kernel: list[list[float]], u: list[float]) -> list[float]:
        return [
            _logsumexp(row[j] + x for row, x in zip(kernel, u, strict=False))
            for j in range(columns)
        ]

    for iteration in range(1, iterations + 1):
        kernel = [[s / regularization for s in row] for row in scores]
        log_u = row_factors(kernel, log_v)
        log_v = [-log_columns - x for x in column_sums(kernel, log_u)]
        center = math.fsum(log_v) / columns
        log_v = [v - center for v in log_v]

        # Lines 13–15: refresh the row factors, normalize columns, repair.
        log_u = row_factors(kernel, log_v)
        normalizers = column_sums(kernel, log_u)
        table = _repair(
            [
                [math.exp(s + u - z) / columns for s, z in zip(row, normalizers, strict=False)]
                for row, u in zip(kernel, log_u, strict=False)
            ],
            masses,
        )
        information = math.fsum(
            cell * (math.log(cell) - lm + log_columns)
            for row, lm in zip(table, log_masses, strict=False)
            for cell in row
            if cell > 0
        )
        achieved = max(0.0, information) / token_entropy
        met = abs(achieved - target) <= tolerance
        if met or iteration == iterations:
            return table, Budget(beta, target, achieved, met, iteration)
        log_next = math.log(regularization) + 0.5 * (
            math.log(max(achieved, floor)) - math.log(target)
        )
        next_value = math.exp(min(math.log(100), max(math.log(0.01), log_next)))
        log_v = [v * (regularization / next_value) for v in log_v]
        regularization = next_value
    raise ValueError("iterations must be positive")


def embed(
    weights: Mapping[int, float],
    history: History,
    key: bytes,
    beta: float = DEFAULT_BETA,
    *,
    columns: int = DEFAULT_COLUMNS,
    iterations: int = DEFAULT_ITERATIONS,
    tolerance: float = DEFAULT_TOLERANCE,
) -> Step:
    """Return the conditional token law in Eq. (5) and its achieved budget."""
    _check_key(key)
    if not math.isfinite(beta) or not 0 <= beta <= 1:
        raise ValueError("beta must be in [0, 1]")
    _check_columns(columns, history.layout.blocks)
    if type(iterations) is not int or iterations < 1:
        raise ValueError("iterations must be a positive integer")
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError("tolerance must be finite and nonnegative")
    p = _probabilities(weights)
    context = history.eligible_context()
    if context is None:
        return Step(p, None)
    if beta == 0:
        return Step(p, Budget(beta, 0.0, 0.0, True, 0))

    layout = history.layout
    partition_stream, scores_stream = _keyed_streams(key, context)
    members = {}
    for token, mass in p.items():
        if mass > 0:
            b = _block_id(partition_stream, token, layout.blocks)
            members.setdefault(b, []).append(token)
    blocks = sorted(members)
    masses = [math.fsum(p[t] for t in members[b]) for b in blocks]
    scale = math.pi / math.sqrt(6)
    scores = []
    for b in blocks:
        uniforms = (_uniform(scores_stream, layout, b, c) for c in range(columns))
        scores.append([(-math.log(-math.log(u)) - 0.5772156649015329) / scale for u in uniforms])
    table, budget = _transport(masses, scores, _entropy(p.values()), beta, iterations, tolerance)
    if budget.capped == 0:
        return Step(p, budget)
    law = dict.fromkeys(p, 0.0)
    for b, mass, row in zip(blocks, masses, table, strict=False):
        for token in members[b]:
            law[token] = (p[token] / mass) * (columns * row[0])
    return Step(law, budget)


@dataclass(frozen=True)
class Detection:
    scored: int
    score_sum: float
    p_value: float | None
    detected: bool | None


def _gamma_tail(n: int, total: float) -> float:
    # Integer shape: exp(-total) * sum(total**j / j!, j=0,...,n-1).
    # Evaluate each Poisson probability on its log scale.
    if total == 0:
        return 1.0
    log_total = math.log(total)
    return min(
        1.0,
        math.fsum(math.exp(-total + j * log_total - math.lgamma(j + 1)) for j in range(n)),
    )


def detect(tokens: Sequence[int], key: bytes, layout: Layout, alpha: float) -> Detection:
    """Section 3.2. The Gamma null assumes independent ideal draws at distinct
    contexts and text independent of the key. A p-value refers to this null.
    """
    _check_key(key)
    if not 0 < alpha < 1:
        raise ValueError("alpha must lie strictly between 0 and 1")
    history = History(layout)
    scores = []
    for token in tokens:
        _check_token(token)
        context = history.eligible_context()
        if context is not None:
            partition_stream, scores_stream = _keyed_streams(key, context)
            block = _block_id(partition_stream, token, layout.blocks)
            uniform = _uniform(scores_stream, layout, block, 0)
            scores.append(-math.log1p(-uniform))
        history.accept(token)
    total = math.fsum(scores)
    if not scores:
        return Detection(0, total, None, None)
    p_value = _gamma_tail(len(scores), total)
    return Detection(len(scores), total, p_value, p_value < alpha)


class DrawSource(Protocol):
    def random(self) -> float: ...

    def choices(self, support: Sequence[int], /, *, weights: list[float], k: int) -> list[int]: ...


def _draw(law: Mapping[int, float], rng: DrawSource) -> int:
    support = [t for t, p in law.items() if p > 0]
    return rng.choices(support, weights=[law[t] for t in support], k=1)[0]


def _residual(
    target: Mapping[int, float], draft: Mapping[int, float], prefix_ratio: float
) -> dict[int, float]:
    return {t: max(prefix_ratio * p - draft.get(t, 0.0), 0.0) for t, p in target.items()}


def verify_block(
    proposals: Sequence[int],
    draft: Sequence[Mapping[int, float]],
    target: Sequence[Mapping[int, float]],
    *,
    rng: DrawSource | None = None,
) -> tuple[int, ...]:
    """Appendix B.1, verification and final draw. Supply K proposals sampled
    sequentially from draft[0:K] and K+1 target laws, all already watermarked
    with the shared key. Each law must use its own proposal prefix. Both sides
    use the same token IDs. Supply fresh randomness for verification and the
    final draw. The result is the retained prefix followed by one output token.
    """
    k = len(proposals)
    if k < 1 or len(draft) != k or len(target) != k + 1:
        raise ValueError("supply K >= 1 proposals, K draft laws and K+1 target laws")
    rng = random.SystemRandom() if rng is None else rng
    draft = [_probabilities(law) for law in draft]
    target = [_probabilities(law) for law in target]
    ratios = [1.0]
    for x, p, q in zip(proposals, target, draft, strict=False):
        _check_token(x)
        if q.get(x, 0.0) == 0:
            raise ValueError("proposal has zero mass under its draft law")
        weighted = ratios[-1] * p.get(x, 0.0)
        ratios.append(1.0 if weighted >= q[x] else weighted / q[x])

    keep = 0
    for i in range(1, k + 1):
        r = ratios[i]
        if i == k:
            threshold = r
        else:
            z = math.fsum(_residual(target[i], draft[i], r).values())
            denominator = z + (1.0 - r)
            threshold = z / denominator if denominator else 1.0
        if rng.random() < threshold:
            keep = i
    if keep == k:
        final_law = target[k]
    else:
        final_law = _residual(target[keep], draft[keep], ratios[keep])
        if not any(final_law.values()):
            raise ArithmeticError("zero mass on a selected correction branch")
    return tuple(proposals[:keep]) + (_draw(final_law, rng),)


def demo(
    layout: Layout = DEFAULT_LAYOUT,
    *,
    beta: float = DEFAULT_BETA,
    columns: int = DEFAULT_COLUMNS,
    iterations: int = DEFAULT_ITERATIONS,
    tolerance: float = DEFAULT_TOLERANCE,
) -> None:
    """Generate and score a toy sequence using the same layout."""
    # This example key and these seeds make the demonstration reproducible.
    # For a new watermark, generate a private key with secrets.token_bytes(32).
    key = bytes(range(32))
    base = {t: 1 / (t + 5) for t in range(24)}
    history = History(layout)
    rng = random.Random(7)
    output = []
    for _ in range(72):
        step = embed(
            base,
            history,
            key,
            beta=beta,
            columns=columns,
            iterations=iterations,
            tolerance=tolerance,
        )
        token = _draw(step.probabilities, rng)
        history.accept(token)
        output.append(token)
    print(
        json.dumps(
            {
                "token_count": len(output),
                "last_budget": asdict(step.budget) if step.budget else None,
                "detection": asdict(detect(output, key, layout, alpha=0.05)),
            },
            indent=2,
        )
    )


def block_demo(
    layout: Layout = DEFAULT_LAYOUT,
    *,
    beta: float = DEFAULT_BETA,
    columns: int = DEFAULT_COLUMNS,
    iterations: int = DEFAULT_ITERATIONS,
    tolerance: float = DEFAULT_TOLERANCE,
) -> None:
    """One Appendix B.1 round using two small prefix-dependent toy models."""
    key = bytes(range(32))
    rng = random.Random(17)
    prefix = [i % 8 for i in range(layout.window)]
    # A temporary history follows all proposals. The retained output below
    # determines which prefix would start the next round.
    trial = History(layout)
    for token in prefix:
        trial.accept(token)

    def toy_law(offset: int) -> Mapping[int, float]:
        center = (prefix[-1] + offset) % 8
        weights = {t: 1 / (1 + abs(t - center)) for t in range(8)}
        return embed(
            weights,
            trial,
            key,
            beta=beta,
            columns=columns,
            iterations=iterations,
            tolerance=tolerance,
        ).probabilities

    draft, target, proposals = [], [], []
    for _ in range(3):
        draft.append(toy_law(1))
        target.append(toy_law(2))
        token = _draw(draft[-1], rng)
        proposals.append(token)
        prefix.append(token)
        trial.accept(token)
    target.append(toy_law(2))
    emitted = verify_block(proposals, draft, target, rng=rng)
    print(
        json.dumps(
            {
                "proposals": proposals,
                "retained_count": len(emitted) - 1,
                "emitted": emitted,
            },
            indent=2,
        )
    )


def reference_tests() -> type[unittest.TestCase]:
    from unittest.mock import patch

    # Public stream key shared by the sampling and replay test vectors.
    fixture_key = bytes.fromhex("454777585d65c26fa14d560b5123e4aa90edd303b96d4a8d4ad2457af3193383")

    class ReferenceTests(unittest.TestCase):
        def test_layout_keys(self) -> None:
            root = bytes(range(32))
            key = derived_layout_key(root, Layout())
            self.assertEqual(len(key), 32)
            self.assertEqual(key, derived_layout_key(root, DEFAULT_LAYOUT))
            self.assertNotEqual(key, root)
            self.assertNotEqual(key, derived_layout_key(bytes(32), Layout()))
            for other in (Layout(window=4), Layout(blocks=16)):
                self.assertNotEqual(key, derived_layout_key(root, other))
            for bad in (b"", bytes(31), bytes(33), cast(bytes, "x" * 32)):
                with self.assertRaises(ValueError):
                    derived_layout_key(bad, Layout())
                with self.assertRaises(ValueError):
                    embed({0: 1.0}, History(Layout()), bad)
                with self.assertRaises(ValueError):
                    detect([], bad, Layout(), 0.05)

        def test_entropy_budget_and_marginals(self) -> None:
            masses = [0.5, 0.5]
            scores = [[2.0, -1.0], [-1.0, 2.0]]
            token_entropy = math.log(4)  # Four equiprobable tokens, two per block.
            table, budget = _transport(masses, scores, token_entropy, 0.9, 40, 1e-6)
            self.assertAlmostEqual(budget.capped, (1 - 1e-8) / 2)
            for row in table:
                self.assertAlmostEqual(math.fsum(row), 0.5)
            for j in range(2):
                self.assertAlmostEqual(math.fsum(row[j] for row in table), 0.5)
            information = math.fsum(x * math.log(4 * x) for row in table for x in row if x)
            self.assertAlmostEqual(budget.achieved, information / token_entropy)
            self.assertEqual(budget.converged, abs(budget.achieved - budget.capped) <= 1e-6)

        def test_column_budget_cap(self) -> None:
            # Four equally likely blocks carry two bits, but two columns carry one.
            masses = [0.25] * 4
            scores = [[2.0, -1.0], [-1.0, 2.0]] * 2
            _, budget = _transport(masses, scores, math.log(4), 0.9, 5, 1e-3)
            self.assertAlmostEqual(budget.capped, 0.5)

        def test_row_update(self) -> None:
            # Refresh the row factors before column normalization and repair.
            # The first conditional probability is twice the joint cell.
            masses, scores = [0.3, 0.7], [[2, -1], [-0.5, 1.5]]
            for passes, cell, fraction in [
                (1, 0.2937259218579562, 0.3900611189902112),
                (5, 0.2913159784364395, 0.3721687414762451),
            ]:
                table, budget = _transport(masses, scores, _entropy(masses), 0.36, passes, 1e-3)
                self.assertAlmostEqual(table[0][0], cell, places=12)
                self.assertAlmostEqual(budget.achieved, fraction, places=12)
                self.assertEqual(budget.iterations, passes)
                self.assertFalse(budget.converged)
            _, early = _transport(masses, scores, _entropy(masses), 0.390, 5, 1e-3)
            self.assertTrue(early.converged)
            self.assertEqual(early.iterations, 1)

        def test_tiny_block_mass(self) -> None:
            masses = [1.0, 1e-20, 2e-20]
            scores = [[0, 0, 0, 0], [2, 0, 0, 1], [0, 0, 3, 1]]
            table, budget = _transport(masses, scores, _entropy(masses), 0.36, 5, 1e-3)
            for p, row in zip(masses, table, strict=False):
                self.assertAlmostEqual(math.fsum(row) / p, 1.0, places=12)
            self.assertAlmostEqual(budget.achieved, 0.03040812482251366, places=12)
            table, budget = _transport([1.0], [[1.0, -1.0]], 0.0, 0.36, 5, 1e-3)
            self.assertEqual(table, [[0.5, 0.5]])
            self.assertEqual(budget, Budget(0.36, 0.0, 0.0, True, 0))

        def test_next_token_law(self) -> None:
            history = History(Layout())
            for token in (10, 20, 30):
                history.accept(token)
            step = embed({42: 0.5, 43: 0.3, 76: 0.2}, history, fixture_key)
            # Column zero after five scaling passes over all 64 columns.
            expected = {42: 0.079543331838, 43: 0.673869576415, 76: 0.246587091747}
            for token, p in expected.items():
                self.assertAlmostEqual(step.probabilities[token], p, places=11)
            assert step.budget is not None
            self.assertEqual(step.budget.iterations, 5)

        def test_generation_and_replay(self) -> None:
            layout = Layout()
            key, p = fixture_key, {2: 0.7, 8: 0.3, 9: 0.0}
            history = History(layout)
            for t in (8, 2, 8):
                self.assertIsNone(embed(p, history, key, 0.2).budget)
                history.accept(t)
            self.assertEqual(embed(p, history, key, 0).probabilities, _probabilities(p))
            step = embed(p, history, key, 0.2)
            self.assertAlmostEqual(math.fsum(step.probabilities.values()), 1.0)
            self.assertEqual(step.probabilities[9], 0)
            history.accept(2)
            history.accept(8)
            self.assertIsNone(embed(p, history, key, 0.2).budget)
            self.assertEqual(detect([2, 8, 2, 8, 2], key, layout, 0.05).scored, 2)
            self.assertIsNone(detect([2, 8], key, layout, 0.05).detected)

        def test_averaging_columns_recovers_input(self) -> None:
            layout = Layout()
            key = fixture_key
            weights = {t: t + 1 for t in range(8)}
            history = History(layout)
            history.accept(4)
            history.accept(5)
            history.accept(6)
            # Rotate each column of the repaired plan into position zero.
            transport = _transport
            laws = []
            for j in range(64):

                def rotated(*args: Any, offset: int = j) -> tuple[list[list[float]], Budget]:
                    table, budget = transport(*args)
                    return [row[offset:] + row[:offset] for row in table], budget

                with patch(__name__ + "._transport", side_effect=rotated):
                    laws.append(embed(weights, history, key, beta=0.3).probabilities)
            for token, prob in _probabilities(weights).items():
                self.assertAlmostEqual(
                    math.fsum(law[token] for law in laws) / len(laws), prob, places=12
                )

        def test_keyed_score_encoding(self) -> None:
            # Column zero spans two BLAKE3 output blocks. Column one starts at word 32.
            _, stream = _keyed_streams(fixture_key, (10, 20, 30))
            for block, column, word in [
                (0, 0, 1256043086),
                (15, 0, 663868527),
                (16, 0, 4254546610),
                (31, 0, 3780057243),
                (0, 1, 272373453),
                (31, 63, 657176571),
            ]:
                self.assertEqual(
                    _uniform(stream, DEFAULT_LAYOUT, block, column), (word + 0.5) / 2**32
                )

        def test_column_count(self) -> None:
            key, context = fixture_key, (10, 20, 30)
            history = History(DEFAULT_LAYOUT)
            for token in context:
                history.accept(token)
            for columns in (2, 3, 16, 32, 65, 1024, 1025):
                step = embed({42: 0.5, 76: 0.5}, history, key, columns=columns)
                self.assertAlmostEqual(math.fsum(step.probabilities.values()), 1.0)
                if columns == 3:
                    self.assertAlmostEqual(step.probabilities[42], 0.053584653111, places=11)
            # A width change must not make a repeated context eligible again.
            for token in (42, *context):
                history.accept(token)
            self.assertIsNone(embed({42: 0.5, 76: 0.5}, history, key, columns=8).budget)

        def test_wider_sampler_keeps_existing_scores(self) -> None:
            # Only a few blocks are occupied. The solver sees the same score
            # prefix for each one, though balancing more columns can change the law.
            def scores_at_width(columns: int) -> list[list[float]]:
                history = History(DEFAULT_LAYOUT)
                for token in (10, 20, 30):
                    history.accept(token)
                with patch(__name__ + "._transport", wraps=_transport) as solve:
                    embed({42: 0.5, 43: 0.3, 76: 0.2}, history, fixture_key, columns=columns)
                return solve.call_args.args[1]

            wide = scores_at_width(65)
            self.assertEqual(scores_at_width(16), [row[:16] for row in wide])

        def test_partition_and_replay(self) -> None:
            # BLAKE3 vectors for word indexing and
            # column-zero replay. IDs 15 and 16 straddle an output block boundary.
            for context, token, block, score_word in [
                ((10, 20, 30), 15, 14, 874636452),
                ((10, 20, 30), 16, 27, 2756128709),
                ((10, 20, 30), 42, 20, 302804456),
                ((30, 20, 10), 42, 14, 1532009218),
                ((10, 20, 30), 1048575, 23, 3146083979),
                ((1048575, 255, 256), 200165, 3, 548819428),
                ((0, 0, 0), 0, 2, 889133602),
                ((2**20, 2**31 + 20, 2**32 - 1), 42, 30, 2513606426),
                ((2**20, 2**31 + 20, 2**32 - 1), 2**32 - 1, 15, 3761778046),
            ]:
                partition_stream, _ = _keyed_streams(fixture_key, context)
                self.assertEqual(_block_id(partition_stream, token), block)
                result = detect((*context, token), fixture_key, Layout(), 0.05)
                self.assertEqual(result.scored, 1)
                expected = -math.log1p(-(score_word + 0.5) / 2**32)
                self.assertEqual(result.score_sum, expected)

        def test_experimental_layout(self) -> None:
            key, context = fixture_key, (10, 20)
            # Tokens 4 and 104 both map to block 9 with four partition bits.
            # With six bits they map to blocks 25 and 57.
            weights = {4: 0.5, 104: 0.5}
            for blocks, expected in [(1, 0.5), (16, 0.5), (64, 0.791642870103)]:
                layout = Layout(window=2, blocks=blocks)
                history = History(layout)
                for token in context:
                    history.accept(token)
                step = embed(weights, history, key, columns=5)
                self.assertAlmostEqual(step.probabilities[4], expected, places=11)
            layout = Layout(window=2, blocks=64)
            result = detect((*context, 4), key, layout, 0.05)
            self.assertEqual(result.scored, 1)
            self.assertEqual(result.score_sum, -math.log1p(-(3862891891 + 0.5) / 2**32))

        def test_large_sparse_partition(self) -> None:
            key, context = fixture_key, (10, 20, 30)
            layout = Layout(blocks=2**32)
            history = History(layout)
            for token in context:
                history.accept(token)
            step = embed({42: 0.5, 76: 0.5}, history, key)
            self.assertAlmostEqual(math.fsum(step.probabilities.values()), 1.0)
            # Block 736244404, column zero has score word 3941615629.
            result = detect((*context, 42), key, layout, 0.05)
            self.assertEqual(result.score_sum, -math.log1p(-(3941615629 + 0.5) / 2**32))
            with self.assertRaisesRegex(ValueError, "partition range"):
                Layout(blocks=2**33)
            # An empty history validates the width without constructing the table.
            embed({42: 1.0}, History(layout), key, columns=2**30 - 1)
            with self.assertRaisesRegex(ValueError, "output length"):
                embed({42: 1.0}, History(layout), key, columns=2**30)

        def test_window_lengths_and_repeats(self) -> None:
            for window in (1, 64, 128):
                layout = Layout(window=window, blocks=256)
                # All full contexts are identical. Only the first is eligible.
                result = detect([7] * (window + 2), bytes(32), layout, 0.05)
                self.assertEqual(result.scored, 1)

        def test_invalid_profile_inputs(self) -> None:
            for window in (-1, 0, True, cast(int, 3.0)):
                with self.assertRaises(ValueError):
                    Layout(window=window)
            for blocks in (-1, 0, 3, True, cast(int, 32.0)):
                with self.assertRaises(ValueError):
                    Layout(blocks=blocks)
            for columns in (-1, 0, 1, True, cast(int, 64.0)):
                with self.assertRaises(ValueError):
                    embed({0: 1.0}, History(DEFAULT_LAYOUT), fixture_key, columns=columns)
            for token in [-1, True, 2**32]:
                with self.assertRaises(ValueError):
                    History(Layout()).accept(token)
            with self.assertRaisesRegex(ValueError, "32-bit"):
                detect((10, 20, 30, 2**32), bytes(32), Layout(), 0.05)
            with self.assertRaises(ValueError):
                detect([], b"short", Layout(), 0.05)

        def test_gamma_tail(self) -> None:
            self.assertAlmostEqual(_gamma_tail(1, 2.0), math.exp(-2))
            self.assertAlmostEqual(_gamma_tail(2, 2.0), 3 * math.exp(-2))
            self.assertAlmostEqual(_gamma_tail(1000, 1000), 0.4957947558197845, places=10)

        def test_longer_prefix_can_pass_after_shorter_fails(self) -> None:
            class FixedDraws:
                def __init__(self, uniforms: Iterable[float]) -> None:
                    self.uniforms = iter(uniforms)
                    self.last_law = {}

                def random(self) -> float:
                    return next(self.uniforms)

                def choices(
                    self, support: Sequence[int], weights: list[float], k: int
                ) -> list[int]:
                    self.last_law = dict(zip(support, weights, strict=False))
                    return [support[0]]

            # r1=1/2, h1=1/5, r2=1. Length 1 fails and length 2 passes.
            q = [{0: 0.8, 1: 0.2}, {0: 0.25, 1: 0.75}]
            p = [{0: 0.4, 1: 0.6}, {0: 0.75, 1: 0.25}, {3: 1.0}]
            self.assertEqual(verify_block([0, 0], q, p, rng=FixedDraws([0.8, 0.9])), (0, 0, 3))

            # Retain one, then use [r1*p2 - q2]+. The two nonzero masses
            # are 0.075 and 0.2, giving normalized probabilities 3/11 and 8/11.
            q = [{0: 0.8, 1: 0.2}, {0: 0.6, 1: 0.3, 2: 0.1}]
            p = [{0: 0.6, 1: 0.4}, {0: 0.1, 1: 0.5, 2: 0.4}, {3: 1.0}]
            draws = FixedDraws([0.3, 0.5])
            self.assertEqual(verify_block([0, 0], q, p, rng=draws), (0, 1))
            self.assertAlmostEqual(draws.last_law[1] / math.fsum(draws.last_law.values()), 3 / 11)

        def test_equal_and_disjoint_laws(self) -> None:
            rng = random.Random(5)
            self.assertEqual(
                verify_block([1, 2], [{1: 1}, {2: 1}], [{1: 1}, {2: 1}, {3: 1}], rng=rng),
                (1, 2, 3),
            )
            self.assertEqual(verify_block([1], [{1: 1}], [{2: 1}, {3: 1}], rng=rng), (2,))

    return ReferenceTests


def self_test() -> None:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(reference_tests())
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        raise SystemExit(1)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--demo", action="store_true")
    mode.add_argument("--self-test", action="store_true")
    mode.add_argument("--spec-dec-demo", action="store_true")
    mode.add_argument("--detect", type=Path, metavar="TOKENS_JSON")
    parser.add_argument("--key-file", type=Path, help="file containing the 32 raw stream key bytes")
    parser.add_argument(
        "--window",
        type=int,
        default=DEFAULT_LAYOUT.window,
        help="number of preceding tokens, at least 1 (default %(default)s)",
    )
    parser.add_argument(
        "--blocks",
        type=int,
        default=DEFAULT_LAYOUT.blocks,
        help="partition size, a power of two from 1 to 2**32 (default %(default)s)",
    )
    sampler = parser.add_argument_group("sampler options for both demos")
    sampler.add_argument(
        "--beta",
        type=float,
        default=DEFAULT_BETA,
        help="requested information budget as a fraction of token entropy, from 0 to 1 (default %(default)s)",
    )
    sampler.add_argument(
        "--columns",
        type=int,
        default=DEFAULT_COLUMNS,
        help="number of score columns, at least 2 (default %(default)s)",
    )
    sampler.add_argument(
        "--iterations",
        type=int,
        default=DEFAULT_ITERATIONS,
        help="maximum solver iterations per token, at least 1 (default %(default)s)",
    )
    sampler.add_argument(
        "--tolerance",
        type=float,
        default=DEFAULT_TOLERANCE,
        help="allowed absolute error in the capped budget fraction (default %(default)s)",
    )
    parser.add_argument("--alpha", type=float)
    args = parser.parse_args()
    try:
        layout = Layout(args.window, args.blocks)
        if args.demo or args.spec_dec_demo:
            run_demo = demo if args.demo else block_demo
            run_demo(
                layout,
                beta=args.beta,
                columns=args.columns,
                iterations=args.iterations,
                tolerance=args.tolerance,
            )
            return
    except ValueError as error:
        parser.error(str(error))
    if args.self_test:
        self_test()
    else:
        if args.key_file is None or args.alpha is None:
            parser.error("--detect needs --key-file and --alpha")
        tokens = json.loads(args.detect.read_text(encoding="utf-8"))
        if not isinstance(tokens, list):
            parser.error("expected a JSON list of output token IDs")
        result = detect(tokens, args.key_file.read_bytes(), layout, args.alpha)
        print(json.dumps(asdict(result), indent=2))


if __name__ == "__main__":
    main()
