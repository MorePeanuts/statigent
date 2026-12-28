"""配对比较、分位数和高消耗题的贡献。差值均为后者减前者。"""

from math import ceil

import pandas as pd
from data import HERE

BG, BN, DG, DN = "EXP-001", "EXP-002", "EXP-003", "EXP-004"
CONTRASTS = {
    "General": (BG, DG),
    "Notebook": (BN, DN),
    "Baseline": (BG, BN),
    "Dual agent": (DG, DN),
}
QUANTILES = (0.5, 0.9, 0.95, 0.99)


def compare(left, right, scores):
    diff = right.correct - left.correct
    return {
        "both_correct": (left.correct & right.correct).sum(),
        "left_only": (diff < 0).sum(),
        "right_only": (diff > 0).sum(),
        "both_wrong": ((left.correct + right.correct) == 0).sum(),
        "delta_pp": diff.mean() * 100,
        **{
            f"delta_{metric}_pp": scores[f"{metric}_pct"]
            for metric in ("pasq", "uasq", "case_accuracy")
        },
        "right_uses_fewer_tokens": (right.tokens < left.tokens).sum(),
        "equal_tokens": (right.tokens == left.tokens).sum(),
        **{
            f"delta_{col}_pct": (right[col].sum() / left[col].sum() - 1) * 100
            for col in ("tokens", "output", "calls")
        },
    }


def analyze(tasks, results):
    comparisons, percentiles, tails, paired = [], [], [], []
    for bench, runs in tasks.items():
        scores = results.loc[bench, ["pasq_pct", "uasq_pct", "case_accuracy_pct"]]
        for label, (a, b) in CONTRASTS.items():
            comparisons.append(
                {
                    "benchmark": bench,
                    "fixed": label,
                    "left": a,
                    "right": b,
                    **compare(runs[a], runs[b], scores.loc[b] - scores.loc[a]),
                }
            )
        for experiment, frame in runs.items():
            percentiles.append(
                {
                    "benchmark": bench,
                    "experiment": experiment,
                    **{f"p{q * 100:.0f}": frame.tokens.quantile(q) for q in QUANTILES},
                }
            )

        # 两组共同排序，保证比较的是同一批题。并列时按已排序的 task_id 取值。
        general, notebook = runs[DG], runs[DN]
        combined = general.tokens + notebook.tokens
        top = combined.nlargest(ceil(len(combined) * 0.10)).index
        savings = general.tokens - notebook.tokens
        for label, mask in [
            ("top_10pct", combined.index.isin(top)),
            ("rest", ~combined.index.isin(top)),
        ]:
            tails.append(
                {
                    "benchmark": bench,
                    "subset": label,
                    "tasks": mask.sum(),
                    "general_correct": general.correct[mask].sum(),
                    "notebook_correct": notebook.correct[mask].sum(),
                    "general_tokens": general.tokens[mask].sum(),
                    "notebook_tokens": notebook.tokens[mask].sum(),
                    "tokens_saved": savings[mask].sum(),
                }
            )

        table = pd.concat(
            [df[["correct", "tokens"]].add_prefix(f"{exp}_") for exp, df in runs.items()], axis=1
        )
        table["dual_top_10pct"] = table.index.isin(top)
        paired.append(table.assign(benchmark=bench).reset_index())

    output = HERE / "tables"
    output.mkdir(exist_ok=True)
    pairs = pd.DataFrame(comparisons).set_index(["benchmark", "fixed"])
    quantiles = pd.DataFrame(percentiles).set_index(["benchmark", "experiment"])
    tables = {
        "main-results": results.reset_index(),
        "paired-comparisons": pairs.reset_index(),
        "token-quantiles": quantiles.reset_index(),
        "token-tail": pd.DataFrame(tails),
        "paired-tasks": pd.concat(paired).set_index(["benchmark", "task_id"]).reset_index(),
    }
    for name, table in tables.items():
        table.to_csv(output / f"{name}.csv", index=False, float_format="%.6f")
    return pairs
