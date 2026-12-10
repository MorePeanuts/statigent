# Statigent

Statigent explores how to build a capable AI agent for end-to-end data science. We use data analysis benchmarks to study how prompts, tools, and agent design affect the quality of its answers.

The `benchmarks` package currently provides one benchmark adapter:

- **InfiAgent-DABench** evaluates how accurately an agent answers questions about data in CSV files. See the [InfiAgent-DABench Overview](packages/benchmarks/README_zh.md#infiagent-dabench).

## Quick Start

Clone the repository from GitHub:

```sh
git clone https://github.com/MorePeanuts/statigent.git
```

Statigent provides a CLI to prepare datasets, run evaluations, and resume interrupted runs. See the [CLI Guide](apps/cli/README_zh.md).

## License

Statigent is licensed under the [MIT License](LICENSE).
