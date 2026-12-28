# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["matplotlib==3.11.2", "numpy==2.5.5", "pandas==3.1.2"]
# ///

"""从 research/experiments 生成分析表和论文插图。"""

import argparse

import numpy as np
from data import BENCHMARKS, load
from matplotlib.ticker import MultipleLocator, NullLocator, PercentFormatter
from metrics import BG, BN, DG, DN, analyze
from style import (
    BASE,
    BOLD,
    DUAL,
    MUTED,
    NOTE,
    ORANGE,
    figure,
    legend,
    panel,
    save,
    tokens,
)

AGENTS = {"Baseline": "单智能体", "Dual agent": "双智能体"}


def architecture(pairs):
    """固定工具集，比较双智能体与单智能体在各项指标上的百分点差。"""
    fig = figure(75)
    panels = [
        (
            "DABench",
            [0.09, 0.205, 0.475, 0.685],
            ["ABQ", "PASQ", "UASQ"],
            ["delta_pp", "delta_pasq_pp", "delta_uasq_pp"],
        ),
        (
            "DSBench-Analysis",
            [0.62, 0.205, 0.36, 0.685],
            ["TLAcc", "CLAcc"],
            ["delta_pp", "delta_case_accuracy_pp"],
        ),
    ]
    for bench, bounds, labels, columns in panels:
        ax = panel(fig, bounds, bench, "y")
        x = np.arange(len(labels))
        ax.set(xlim=(-0.5, len(labels) - 0.5), ylim=(-1, 7.25), yticks=range(-1, 8))
        ax.set_xticks(x, labels)
        ax.axhline(0, color=MUTED, lw=0.8)
        if bench == "DABench":
            ax.set_ylabel("双智能体得分增量（百分点）", labelpad=5)
        for offset, tools, color, hatch in [
            (-0.18, "General", BASE, None),
            (0.18, "Notebook", NOTE, "///"),
        ]:
            values = pairs.loc[(bench, tools), columns].to_numpy(dtype=float)
            bars = ax.bar(
                x + offset,
                values,
                width=0.32,
                label=tools,
                color=color,
                hatch=hatch,
                edgecolor="white",
                linewidth=0.25,
            )
            ax.bar_label(
                bars,
                labels=[f"{v:+.2f}".replace("-", "−") for v in values],
                padding=3,
                color=color,
                **BOLD,
            )
    fig.legend(
        *ax.get_legend_handles_labels(),
        loc="lower center",
        ncols=2,
        bbox_to_anchor=(0.5, 0.005),
        handlelength=1.6,
    )
    return fig


def tradeoff(results):
    fig = figure(77)
    for i, bench in enumerate(BENCHMARKS):
        metric = "ABQ" if bench == "DABench" else "TLAcc"
        ax = panel(fig, [0.095 + i * 0.476, 0.275, 0.408, 0.62], f"{bench} ({metric})", "both")
        ax.set_xlim((10000, 34000) if i == 0 else (750000, 2050000))
        ax.set_ylim((80, 88) if i == 0 else (79.5, 84))
        ax.xaxis.set_major_formatter(tokens)
        ax.yaxis.set_major_locator(MultipleLocator(1))
        ax.yaxis.set_major_formatter(PercentFormatter(100, decimals=0))
        ax.set_xlabel("平均每题 token 用量", labelpad=4)
        if not i:
            ax.set_ylabel("准确率", labelpad=4)
        # 用图例区分配置，仅在点旁标注准确率。
        for exp, row in results.loc[bench].iterrows():
            color = BASE if exp in (BG, BN) else DUAL
            marker = "o" if exp in (BG, DG) else "^"
            x, y = row.mean_tokens, row.accuracy_pct
            ax.plot(x, y, marker, ms=7, color=color, mec="white", mew=0.6)
            above = exp in (BG, DG) if not i else exp != DN
            ax.annotate(
                f"{y:.2f}%",
                (x, y),
                xytext=(0, 10 if above else -10),
                textcoords="offset points",
                va="center",
                ha="center",
                color=color,
                **BOLD,
            )
    legend(
        fig,
        [
            ("单智能体 · General", BASE, "o", ""),
            ("单智能体 · Notebook", BASE, "^", ""),
            ("双智能体 · General", DUAL, "o", ""),
            ("双智能体 · Notebook", DUAL, "^", ""),
        ],
    )
    return fig


def log_ticks(ax):
    for axis in (ax.xaxis, ax.yaxis):
        axis.set_minor_locator(NullLocator())
    ax.xaxis.set_major_formatter(tokens)


def distribution(tasks):
    fig = figure(77)
    for i, (bench, runs) in enumerate(tasks.items()):
        ax = panel(fig, [0.10 + i * 0.48, 0.275, 0.395, 0.62], bench, "both")
        ax.set(xscale="log", yscale="log", ylim=(0.15, 120))
        ax.set_yticks([0.2, 1, 5, 10, 50, 100], ["0.2%", "1%", "5%", "10%", "50%", "100%"])
        if not i:
            ax.set_ylabel("超过阈值的题目占比", labelpad=4)
            ax.set_xticks([10000, 20000, 50000, 100000, 200000, 500000])
        ax.set_xlabel("单题 token 阈值", labelpad=4)
        log_ticks(ax)
        for exp, col, line in [(DG, BASE, "--"), (DN, NOTE, "-")]:
            # 严格超过阈值的任务占比，零概率落在对数轴显示范围外。
            values, counts = np.unique(runs[exp].tokens, return_counts=True)
            survival = 100 * (1 - counts.cumsum() / counts.sum())
            ax.step(
                np.r_[values[0] * 0.8, values],
                np.r_[100, survival],
                where="post",
                lw=1.3,
                color=col,
                ls=line,
            )
    legend(fig, [("General", BASE, "", "--"), ("Notebook", NOTE, "", "-")])
    return fig


def scatter(tasks):
    fig = figure(88)
    groups = [
        (1, 1, "均答对", "#99ABBD", "o"),
        (0, 0, "均答错", "#42586B", "x"),
        (0, 1, "仅 Notebook 答对", DUAL, "^"),
        (1, 0, "仅 General 答对", ORANGE, "s"),
    ]
    for i, (bench, runs) in enumerate(tasks.items()):
        a, b = runs[DG], runs[DN]
        lower = min(a.tokens.min(), b.tokens.min()) * 0.75
        upper = max(a.tokens.max(), b.tokens.max()) * 1.35
        ax = panel(fig, [0.106 + i * 0.48, 0.235, 0.388, 0.68], bench, "both")
        ax.set(xscale="log", yscale="log", xlim=(lower, upper), ylim=(lower, upper))
        ax.set_aspect("equal", adjustable="box")
        ax.plot([lower, upper], [lower, upper], color=MUTED, ls="--", lw=0.8)
        for ca, cb, _, color, marker in groups:
            mask = (a.correct == ca) & (b.correct == cb)
            ax.scatter(
                a.tokens[mask],
                b.tokens[mask],
                color=color,
                marker=marker,
                s=9 if ca == cb else 15,
                alpha=0.55 if ca and cb else 0.88,
                lw=0.55,
            )
        log_ticks(ax)
        ax.yaxis.set_major_formatter(tokens)
        if not i:
            ticks = [10000, 20000, 50000, 100000, 200000, 500000]
            ax.set(xticks=ticks, yticks=ticks)
            ax.set_ylabel("Notebook 单题 token 用量", labelpad=4)
        ax.set_xlabel("General 单题 token 用量", labelpad=4)
    legend(fig, [(label, col, marker, "") for _, _, label, col, marker in groups])
    return fig


def correctness(pairs):
    fig = figure(66)
    for i, (labels, left, right, color) in enumerate(
        [
            (["General", "Notebook"], "单智能体", "双智能体", DUAL),
            (["Baseline", "Dual agent"], "General", "Notebook", NOTE),
        ]
    ):
        ax = panel(fig, [0.128 + i * 0.494, 0.18, 0.365, 0.71])
        ax.set(xlim=(-55, 55), ylim=(-0.5, 4.8), xticks=[-40, -20, 0, 20, 40], yticks=[])
        ax.set_xticklabels(["40", "20", "0", "20", "40"])
        ax.axvline(0, lw=0.8, color=BASE)
        for x, label, col in [(-28, left, BASE), (28, right, color)]:
            header = f"仅 {label} 答对" if i else f"仅{label}答对"
            ax.text(x, 5.05, header, color=col, ha="center")
        for j, bench in enumerate(BENCHMARKS):
            top = 3.4 - j * 2.6
            ax.text(
                -0.31,
                top + 0.76,
                bench,
                transform=ax.get_yaxis_transform(),
                **BOLD,
                backgroundcolor="white",
            )
            for k, fixed in enumerate(labels):
                y = top - k * 0.96
                row = pairs.loc[bench, fixed]
                ax.text(
                    -0.04,
                    y,
                    AGENTS.get(fixed, fixed),
                    transform=ax.get_yaxis_transform(),
                    ha="right",
                    va="center",
                    color=MUTED,
                )
                for val, col in [(-row.left_only, BASE), (row.right_only, color)]:
                    ax.barh(y, val, color=col, height=0.56)
                    ax.text(
                        val + (-2 if val < 0 else 2),
                        y,
                        str(abs(val)),
                        **BOLD,
                        ha="right" if val < 0 else "left",
                        va="center",
                        color=col,
                    )
        ax.set_xlabel("题数", labelpad=3)
    return fig


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--svg", action="store_true", help="在 PNG 之外同时输出 SVG")
    args = parser.parse_args()
    tasks, results = load()
    pairs = analyze(tasks, results)
    save(architecture(pairs), "architecture-accuracy", args.svg)
    save(tradeoff(results), "accuracy-token-tradeoff", args.svg)
    save(distribution(tasks), "token-distribution", args.svg)
    save(scatter(tasks), "paired-token-usage", args.svg)
    save(correctness(pairs), "paired-correctness", args.svg)
    print(f"已核验 {len(results)} 次评测、{results.tasks.sum():,} 份作答。")


if __name__ == "__main__":
    main()
