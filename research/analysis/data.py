"""从归档读取四组实验。按 taskId 配对，保留 CLI 选中的最终作答。"""

import json
from math import isclose
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
RUNS = HERE.parent / "experiments"
BENCHMARKS = {"DABench": "infiagent-dabench", "DSBench-Analysis": "dsbench-analysis"}
EXPERIMENTS = {
    "EXP-001": ("pi-baseline", "general"),
    "EXP-002": ("pi-baseline", "notebook"),
    "EXP-003": ("statigent-exp", "general"),
    "EXP-004": ("statigent-exp", "notebook"),
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_run(directory, benchmark, experiment):
    plan = read(directory / "run.json")
    summary = read(directory / "summary.json")
    agent, tools = EXPERIMENTS[experiment]
    if (plan["agent"], plan["toolset"], plan["benchmark"]) != (agent, tools, directory.name):
        raise ValueError(f"Configuration mismatch: {directory}")
    if summary["pending"] or len(plan["tasks"]) != summary["planned"]:
        raise ValueError(f"Incomplete evaluation: {directory}")

    rows = []
    for i, task in enumerate(plan["tasks"], 1):
        folder = Path(f"task-{i}")
        if task["attempt"] > 1:
            folder = "retries" / folder / f"attempt-{task['attempt']}"
        path = directory / folder / "result.json"
        result = read(path)
        if result["status"] != "graded" or result["taskId"] != task["id"]:
            raise ValueError(f"Invalid task result: {path}")
        grade = result["grade"]
        usage = result["usage"]
        if benchmark == "DABench":
            fields = [item["correct"] for item in grade["items"]]
            correct = all(fields)
        else:
            fields = []
            correct = grade["correct"]
        rows.append(
            {
                "task_id": task["id"],
                "correct": int(correct),
                "fields": len(fields),
                "correct_fields": sum(fields),
                "tokens": usage["tokens"]["total"],
                "output": usage["tokens"]["output"],
                "calls": usage["modelCalls"],
            }
        )

    df = pd.DataFrame(rows).set_index("task_id").sort_index()
    if not df.index.is_unique:
        raise ValueError(f"Duplicate task ID: {directory}")
    if (df.tokens <= 0).any():
        raise ValueError(f"Missing or invalid token count: {directory}")
    scores = summary["scores"]
    accuracy = df.correct.mean()
    metrics = {
        "benchmark": benchmark,
        "experiment": experiment,
        "agent": agent,
        "toolset": tools,
        "tasks": len(df),
        "correct": df.correct.sum(),
        "accuracy_pct": 100 * accuracy,
        "total_tokens": df.tokens.sum(),
        "mean_tokens": df.tokens.mean(),
        "output_tokens": df.output.sum(),
        "model_calls": df.calls.sum(),
    }
    if benchmark == "DABench":
        pasq = (df.correct_fields / df.fields).mean()
        uasq = df.correct_fields.sum() / df.fields.sum()
        metrics.update(pasq_pct=100 * pasq, uasq_pct=100 * uasq)
        expected = {"abq": accuracy, "pasq": pasq, "uasq": uasq}
    else:
        cases = df.correct.groupby(df.index.str.split("/").str[0]).mean()
        metrics.update(case_accuracy_pct=100 * cases.mean())
        expected = {
            "taskAccuracy": accuracy,
            "competitionAccuracy": cases.mean(),
            "correct": df.correct.sum(),
            "cases": len(cases),
        }
    totals = summary["usage"]
    if (
        any(not isclose(scores[k], value, abs_tol=1e-12) for k, value in expected.items())
        or totals["tokens"]["total"] != df.tokens.sum()
        or totals["tokens"]["output"] != df.output.sum()
        or totals["modelCalls"] != df.calls.sum()
    ):
        raise ValueError(f"Summary mismatch: {directory}")
    config = tuple(
        plan.get(k) for k in ("revision", "model", "thinkingLevel", "environment", "judgeModel")
    )
    return df, metrics, config


def load():
    tasks, results = {}, []
    for benchmark, name in BENCHMARKS.items():
        runs = {}
        reference = None
        for experiment, (agent, tools) in EXPERIMENTS.items():
            folder = RUNS / f"{experiment.lower()}-{agent}-{tools}" / name
            frame, metrics, config = load_run(folder, benchmark, experiment)
            if reference is None:
                reference = config, frame.index
            elif config != reference[0] or not frame.index.equals(reference[1]):
                raise ValueError(f"Incompatible runs: {folder}")
            runs[experiment] = frame
            results.append(metrics)
        tasks[benchmark] = runs
    return tasks, pd.DataFrame(results).set_index(["benchmark", "experiment"])
