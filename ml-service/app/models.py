"""Time-series ML models with strict temporal validation and data-leakage prevention."""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

try:
    from xgboost import XGBRegressor
    HAS_XGBOOST = True
except Exception:
    HAS_XGBOOST = False


@dataclass
class EvaluationReport:
    model_name: str
    model_version: str
    train_samples: int
    test_samples: int
    mae: float
    rmse: float
    r2: float


def build_lag_features(series: np.ndarray, lags: int = 5) -> tuple[np.ndarray, np.ndarray]:
    """Builds strictly causal lag features (past t-1..t-lags -> target t)."""
    X, y = [], []
    for i in range(lags, len(series)):
        window = series[i - lags : i]
        roll_mean = float(np.mean(window))
        roll_std = float(np.std(window))
        X.append(list(window) + [roll_mean, roll_std])
        y.append(float(series[i]))
    return np.array(X, dtype=float), np.array(y, dtype=float)


def train_and_evaluate_forecaster(series: np.ndarray, lags: int = 5) -> tuple[Any, EvaluationReport, float]:
    """Trains Ridge + optional XGBoost using strict 80/20 time-ordered split (no shuffling!)."""
    if len(series) < lags + 8:
        # Too short for ML split; return persistence baseline
        std_err = float(np.std(series)) if len(series) > 1 else 0.35
        return None, EvaluationReport(
            model_name="persistence_baseline",
            model_version="v1.0",
            train_samples=len(series),
            test_samples=0,
            mae=round(std_err, 3),
            rmse=round(std_err, 3),
            r2=0.0,
        ), max(0.2, std_err)

    X, y = build_lag_features(series, lags=lags)
    split_idx = max(4, int(len(X) * 0.8))
    X_train, X_test = X[:split_idx], X[split_idx:]
    y_train, y_test = y[:split_idx], y[split_idx:]

    ridge = Ridge(alpha=1.0)
    ridge.fit(X_train, y_train)
    best_model: Any = ridge
    model_name = "ridge_lag_forecaster"
    preds = ridge.predict(X_test)

    if HAS_XGBOOST and len(X_train) >= 15:
        xgb = XGBRegressor(n_estimators=40, max_depth=3, learning_rate=0.08, random_state=42)
        xgb.fit(X_train, y_train)
        xgb_preds = xgb.predict(X_test)
        if mean_squared_error(y_test, xgb_preds) < mean_squared_error(y_test, preds):
            best_model = xgb
            preds = xgb_preds
            model_name = "xgboost_lag_forecaster"

    mae = float(mean_absolute_error(y_test, preds))
    rmse = float(math.sqrt(mean_squared_error(y_test, preds)))
    r2 = float(r2_score(y_test, preds)) if len(y_test) >= 2 and np.std(y_test) > 1e-6 else 0.0

    # Refit on full causal series after evaluation for forward inference
    best_model.fit(X, y)
    report = EvaluationReport(
        model_name=model_name,
        model_version="aquanex-ml-v1.0",
        train_samples=len(X_train),
        test_samples=len(X_test),
        mae=round(mae, 3),
        rmse=round(rmse, 3),
        r2=round(r2, 3),
    )
    return best_model, report, max(0.15, rmse)


def detect_sst_anomaly(series: np.ndarray, current_sst: float | None) -> dict[str, Any]:
    mean_val = float(np.mean(series))
    std_val = max(0.25, float(np.std(series)))
    observed = float(current_sst) if current_sst is not None else float(series[-1])
    z_score = round((observed - mean_val) / std_val, 2)
    abs_z = abs(z_score)

    iso_flag = False
    if len(series) >= 12:
        iso = IsolationForest(contamination=0.1, random_state=42)
        iso.fit(series.reshape(-1, 1))
        iso_flag = int(iso.predict([[observed]])[0]) == -1

    is_anomaly = abs_z >= 1.8 or iso_flag
    severity = "severe" if abs_z >= 2.8 else "moderate" if abs_z >= 2.0 else "mild" if is_anomaly else "normal"

    return {
        "currentSstC": round(observed, 2),
        "baselineMeanC": round(mean_val, 2),
        "zScore": z_score,
        "isAnomaly": is_anomaly,
        "severity": severity,
        "uncertaintyNote": f"Time-ordered baseline ({len(series)} days, std={std_val:.2f}°C) + IsolationForest check.",
    }


def compute_psi_drift(baseline: np.ndarray, recent: np.ndarray, bins: int = 5) -> str:
    """Population Stability Index (PSI) to detect distribution shift."""
    if len(baseline) < 10 or len(recent) < 5:
        return "nominal"
    quantiles = np.linspace(0, 100, bins + 1)
    edges = np.percentile(baseline, quantiles)
    edges[0] -= 1e-6
    edges[-1] += 1e-6
    base_counts, _ = np.histogram(baseline, bins=edges)
    rec_counts, _ = np.histogram(recent, bins=edges)
    base_pct = np.clip(base_counts / max(1, len(baseline)), 1e-4, 1.0)
    rec_pct = np.clip(rec_counts / max(1, len(recent)), 1e-4, 1.0)
    psi = float(np.sum((rec_pct - base_pct) * np.log(rec_pct / base_pct)))
    if psi >= 0.25:
        return "drift_detected"
    if psi >= 0.1:
        return "watch"
    return "nominal"
