import json
from collections import defaultdict
from subprocess import run
from time import perf_counter

from sklearn import __version__
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.feature_extraction import DictVectorizer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, average_precision_score, classification_report, confusion_matrix,
                             f1_score, mean_absolute_error, precision_score, recall_score)
from sklearn.pipeline import make_pipeline
from threadpoolctl import threadpool_limits

ALGORITHMS = {"intent": "Character TF-IDF + logistic regression", "recommendation": "Random forest classifier",
              "demand": "Random forest regressor", "anomaly": "Balanced random forest classifier"}
BASELINES = {"intent": "PAL deterministic parser", "recommendation": "Training item popularity",
             "demand": "Trailing seven-day mean", "anomaly": "Fixed operational thresholds"}


def inputs(task, records):
    return [row["features"]["text"] if task == "intent" else row["features"] for row in records]


def fit(task, dataset):
    train = [row for row in dataset["tasks"][task] if row["split"] == "train"]
    seed = dataset["config"]["seed"]
    start = perf_counter()
    if task == "intent":
        estimator = make_pipeline(TfidfVectorizer(analyzer="char", ngram_range=(2, 5), sublinear_tf=True),
                                  LogisticRegression(max_iter=500, C=3, random_state=seed))
    elif task == "demand":
        estimator = make_pipeline(DictVectorizer(), RandomForestRegressor(
            n_estimators=60, max_depth=10, min_samples_leaf=3, random_state=seed, n_jobs=1))
    else:
        estimator = make_pipeline(DictVectorizer(), RandomForestClassifier(
            n_estimators=60, max_depth=9, min_samples_leaf=3, random_state=seed, n_jobs=1,
            class_weight="balanced" if task == "anomaly" else None))
    with threadpool_limits(limits=1):
        estimator.fit(inputs(task, train), [row["label"] for row in train])
    popularity = defaultdict(list)
    if task == "recommendation":
        for row in train:
            popularity[row["features"]["item"]].append(row["label"])
    return {"task": task, "estimator": estimator, "schema": 1, "sklearn": __version__,
            "popularity": {item: sum(values)/len(values) for item, values in popularity.items()},
            "fit_seconds": round(perf_counter() - start, 4)}


def baseline(task, values, bundle):
    if task == "intent":
        result = run(["node", "tooling/phase2-intent-baseline.cjs"], input=json.dumps(values), text=True,
                     encoding="utf-8", capture_output=True, timeout=25, check=True)
        return json.loads(result.stdout)
    if task == "demand":
        return [row["recent_mean"] for row in values]
    if task == "recommendation":
        return [bundle.get("popularity", {}).get(row["item"], .5) for row in values]
    return [int(row["units"] > 23 or row["wastage"] >= 7 or row["delay"] > 31 or row["count_gap"] >= 5)
            for row in values]


def evaluate(task, dataset, bundle, split="test"):
    rows = [row for row in dataset["tasks"][task] if row["split"] == split]
    x, y = inputs(task, rows), [row["label"] for row in rows]
    with threadpool_limits(limits=1):
        candidate = bundle["estimator"].predict(x).tolist()
        probabilities = bundle["estimator"].predict_proba(x).tolist() if task != "demand" else []
    ref = baseline(task, x, bundle)
    slices = {}
    if task == "intent":
        labels = sorted(set(y))
        score = f1_score(y, candidate, labels=labels, average="macro", zero_division=0)
        reference = f1_score(y, ref, labels=labels, average="macro", zero_division=0)
        for language in sorted({row["language"] for row in rows}):
            indices = [i for i, row in enumerate(rows) if row["language"] == language]
            slices[language] = {"samples": len(indices), "accuracy": sum(y[i] == candidate[i] for i in indices)/len(indices)}
        with threadpool_limits(limits=1):
            safety = bundle["estimator"].predict_proba(dataset["safety"])
        details = {"accuracy": accuracy_score(y, candidate),
                   "abstention": sum(max(values) < .55 for values in probabilities) / len(y),
                   "classes": labels + ["other"],
                   "confusion": confusion_matrix(y, [value if value in labels else "other" for value in candidate],
                                                  labels=labels + ["other"]).tolist(),
                   "per_class": classification_report(y, candidate, labels=labels, output_dict=True, zero_division=0),
                   "safety_examples": len(safety), "safety_abstention": float((safety.max(axis=1) < .55).mean())}
        metric, passed = "macro_f1", score >= max(.45, reference)
    elif task == "recommendation":
        score = average_precision_score(y, [value[1] for value in probabilities])
        reference = average_precision_score(y, ref)
        details = {"accuracy": accuracy_score(y, candidate), "explicit_accepts": sum(y), "explicit_rejects": len(y)-sum(y)}
        metric, passed = "average_precision", score >= max(.55, reference)
    elif task == "demand":
        score, reference = mean_absolute_error(y, candidate), mean_absolute_error(y, ref)
        errors = [prediction - actual for prediction, actual in zip(candidate, y)]
        details = {"wape": sum(map(abs, errors)) / sum(y) if sum(y) else None, "bias": sum(errors)/len(errors),
                   "seasonal_naive_mae": mean_absolute_error(y, [value["last_week"] for value in x]),
                   "series": [{"actual": actual, "forecast": round(prediction, 2), "baseline": round(naive, 2),
                               "day": row["group"], "item": row["features"]["item"]}
                              for actual, prediction, naive, row in zip(y, candidate, ref, rows)][:80],
                   "error_bins": {str(cut): sum(cut <= error < cut + 5 for error in errors) for cut in range(-30, 35, 5)}}
        for dimension in ("item", "scenario"):
            for value in sorted({sample[dimension] for sample in x}):
                indices = [i for i, sample in enumerate(x) if sample[dimension] == value]
                slices[value] = {"samples": len(indices), "mae": sum(abs(errors[i]) for i in indices)/len(indices)}
        metric, passed = "mae", score <= reference
    else:
        score, reference = f1_score(y, candidate, zero_division=0), f1_score(y, ref, zero_division=0)
        details = {"precision": precision_score(y, candidate, zero_division=0),
                   "recall": recall_score(y, candidate, zero_division=0),
                   "false_positives": sum(a == 0 and b == 1 for a, b in zip(y, candidate)),
                   "false_positive_rate": sum(a == 0 and b == 1 for a, b in zip(y, candidate))/max(1, len(y)-sum(y))}
        metric, passed = "f1", score >= max(.45, reference)
    return {"metric": metric, "baseline_name": BASELINES[task], "candidate": float(score), "baseline": float(reference),
            "samples": len(rows), "source": "synthetic", "split": split, "passed": bool(passed),
            "slices": slices, "details": details}
