"""Train the experimental digit classifier with NumPy 2.4.1 and Pillow 12.2.0.

Run with python scripts/scale-reading/train-digits.py from apps/app.
This script generates its own grayscale signal patches. It never opens photos,
evaluation frames, or the evaluation generator.
"""

import base64
from pathlib import Path
from textwrap import wrap

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

WIDTH, HEIGHT = 12, 18
HIDDEN = 48
PATTERNS = (
    "abcdef",
    "bc",
    "abdeg",
    "abcdg",
    "bcfg",
    "acdfg",
    "acdefg",
    "abc",
    "abcdefg",
    "abcdfg",
)
STROKES = (
    (0.13, 0.06, 0.87, 0.06),
    (0.92, 0.14, 0.92, 0.42),
    (0.92, 0.58, 0.92, 0.86),
    (0.13, 0.94, 0.87, 0.94),
    (0.08, 0.58, 0.08, 0.86),
    (0.08, 0.14, 0.08, 0.42),
    (0.13, 0.50, 0.87, 0.50),
)


def samples(count, seed):
    rng = np.random.default_rng(seed)
    data = np.empty((count, HEIGHT * WIDTH), dtype=np.float32)
    labels = rng.integers(0, len(PATTERNS), count)
    yy, xx = np.mgrid[:HEIGHT, :WIDTH]
    for i, digit in enumerate(labels):
        background = rng.uniform(0, 0.23)
        lit = rng.uniform(0.69, 1)
        ghost = background + rng.uniform(0, 0.26)
        width = rng.uniform(27, 51)
        height = rng.uniform(67, 85)
        image = Image.new("L", (80, 100), round(255 * background))
        draw = ImageDraw.Draw(image)
        slant = rng.uniform(-0.24, 0.24)
        tilt = rng.uniform(-0.09, 0.09)
        taper = rng.uniform(-0.22, 0.22)
        thickness = int(rng.uniform(4, 11))
        pattern = "abcf" if digit == 7 and rng.random() < 0.5 else PATTERNS[digit]

        def point(x, y):
            return (
                40
                + (x - 0.5) * width * (1 + taper * (y - 0.5))
                + slant * height * (y - 0.5),
                50 + (y - 0.5) * height + tilt * width * (x - 0.5),
            )

        for key, (x1, y1, x2, y2) in zip("abcdefg", STROKES):
            intensity = lit if key in pattern else ghost
            intensity += rng.uniform(-0.08, 0.08)
            fill = round(255 * np.clip(intensity, 0, 1))
            a, b = point(x1, y1), point(x2, y2)
            draw.line((a, b), width=thickness, fill=fill)
            if rng.random() < 0.65:
                r = thickness / 2
                for x, y in (a, b):
                    draw.ellipse((x - r, y - r, x + r, y + r), fill=fill)
        pixels = np.asarray(image)
        ys, xs = np.where(pixels > 255 * (ghost + lit) / 2)
        if len(xs) == 0:
            raise RuntimeError("Synthetic digit has no bright pixels")
        # The worker samples within the bounds of each visible glyph.
        bounds = tuple(
            int(v + rng.uniform(-3, 3))
            for v in (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        )
        image = image.filter(ImageFilter.GaussianBlur(rng.uniform(0, 3.4)))
        cell = (
            np.asarray(
                image.resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR, box=bounds),
                dtype=np.float32,
            )
            / 255
        )
        # Simulate local reflections, uneven exposure, dirt and sensor noise.
        if rng.random() < 0.7:
            distance = (xx - rng.uniform(0, WIDTH)) ** 2 + (
                yy - rng.uniform(0, HEIGHT)
            ) ** 2
            opacity = rng.uniform(0.04, 0.48) * np.exp(-distance / rng.uniform(2, 32))
            cell = cell * (1 - opacity) + opacity * rng.uniform(0.05, 1.0)
        cell += rng.normal(0, rng.uniform(0.005, 0.065), cell.shape)
        data[i] = np.clip(cell, 0, 1).ravel()
    return data, labels


def train(data, labels):
    rng = np.random.default_rng(63275)
    weights = [
        rng.normal(0, np.sqrt(2 / data.shape[1]), (data.shape[1], HIDDEN)).astype("f"),
        np.zeros(HIDDEN, dtype="f"),
        rng.normal(0, np.sqrt(2 / HIDDEN), (HIDDEN, len(PATTERNS))).astype("f"),
        np.zeros(len(PATTERNS), dtype="f"),
    ]
    first = [np.zeros_like(array) for array in weights]
    second = [np.zeros_like(array) for array in weights]
    step = 0
    for epoch in range(24):
        for batch in np.array_split(rng.permutation(len(data)), 125):
            x, y = data[batch], labels[batch]
            w1, b1, w2, b2 = weights
            hidden = np.maximum(x @ w1 + b1, 0)
            logits = hidden @ w2 + b2
            error = np.exp(logits - logits.max(axis=1, keepdims=True))
            error /= error.sum(axis=1, keepdims=True)
            error[np.arange(len(y)), y] -= 1
            error /= len(y)
            residual = (error @ w2.T) * (hidden > 0)
            gradients = (
                x.T @ residual,
                residual.sum(0),
                hidden.T @ error,
                error.sum(0),
            )
            step += 1
            rate = 0.003 if epoch < 16 else 0.001
            for weight, grad, m, v in zip(weights, gradients, first, second):
                m[:] = 0.9 * m + 0.1 * grad
                v[:] = 0.999 * v + 0.001 * grad**2
                weight -= (
                    rate
                    * (m / (1 - 0.9**step))
                    / (np.sqrt(v / (1 - 0.999**step)) + 1e-8)
                )
    return weights


def export(weights, validation, labels):
    arrays = []
    lines = ["// Generated by scripts/scale-reading/train-digits.py.", ""]
    for name, array in zip(
        ("inputWeights", "hiddenBias", "outputWeights", "outputBias"), weights
    ):
        scale = float(np.max(np.abs(array))) / 127
        quantized = np.rint(array / scale).astype(np.int8)
        arrays.append(quantized.astype("f") * scale)
        encoded = base64.b64encode(quantized.T.tobytes()).decode("ascii")
        lines.append(f"export const {name}Scale = {scale:.10g};")
        lines.append(f"export const {name} =")
        lines.append(" +\n".join(f'  "{line}"' for line in wrap(encoded, 72)) + ";")
    output = Path(__file__).with_name("digit-weights.ts")
    output.write_text("\n".join(lines) + "\n", encoding="utf-8")
    w1, b1, w2, b2 = arrays
    logits = np.maximum(validation @ w1 + b1, 0) @ w2 + b2
    best = logits.argmax(axis=1)
    ranked = np.sort(logits, axis=1)
    for margin in (0, 2, 4, 6, 8):
        accepted = ranked[:, -1] - ranked[:, -2] >= margin
        print(
            f"Margin {margin}: {np.sum(accepted & (best == labels))} exact, "
            f"{np.sum(accepted & (best != labels))} wrong of {len(labels)} cells"
        )


if __name__ == "__main__":
    training, targets = samples(24000, 180465)
    validation, expected = samples(6000, 829043)
    export(train(training, targets), validation, expected)
