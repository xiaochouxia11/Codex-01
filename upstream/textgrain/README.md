# textGrain

Python reference implementation of [textGrain](https://openai.com/index/eu-text-provenance/).

## Quick start

Requires Python 3.10 or later. [uv](https://docs.astral.sh/uv/) installs `blake3>=1.0,<2` automatically.

Embed and detect a watermark in a toy token sequence using an example key:

```sh
uv run textgrain.py --demo
```

Run the self-tests:

```sh
uv run textgrain.py --self-test
```

## License

[Apache 2.0](LICENSE)
