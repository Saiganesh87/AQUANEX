"""AQUANEX Independent Python Predictive ML FastAPI Service."""

from __future__ import annotations

from fastapi import FastAPI
from pydantic import BaseModel, Field
import numpy as np

from .datasets import fetch_era5_historical_df, load_bundled_shelf_baseline
from .models import compute_psi_drift, detect_sst_anomaly, train_and_evaluate_forecaster

app = FastAPI(title="AQUANEX Predictive ML Service", version="1.0.0")


class PredictRequest(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    region_name: str = "Coastal Region"
    current_sst_c: float | None = None
    current_chlorophyll: float | None = None


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "aquanex-ml-service", "version": "1.0.0"}


@app.get("/models/registry")
def model_registry() -> dict[str, object]:
    return {
        "models": [
            {
                "name": "sst_anomaly_isolation_zscore",
                "version": "aquanex-ml-v1.0",
                "type": "IsolationForest + Rolling Z-score",
                "leakagePrevention": "Strict time-ordered rolling baseline",
            },
            {
                "name": "marine_lag_forecaster",
                "version": "aquanex-ml-v1.0",
                "type": "Ridge / XGBoost Lag Regression",
                "validation": "80/20 chronological train/test split without shuffling",
            },
        ]
    }


@app.post("/predict/summary")
def predict_summary(req: PredictRequest) -> dict[str, object]:
    df, dataset_label = fetch_era5_historical_df(req.lat, req.lon, days=90)
    sst_series = df["sst_proxy_c"].to_numpy(dtype=float)
    sst_anomaly = detect_sst_anomaly(sst_series, req.current_sst_c)

    _, eval_report, rmse = train_and_evaluate_forecaster(sst_series, lags=5)

    # Chlorophyll trend from bundled sector snapshots
    shelf_df = load_bundled_shelf_baseline()
    chl_vals = shelf_df["chlorophyll"].to_numpy(dtype=float) if "chlorophyll" in shelf_df.columns else np.array([1.0, 1.1, 1.05])
    if req.current_chlorophyll is not None:
        chl_vals = np.append(chl_vals, float(req.current_chlorophyll))
    slope = round(float((chl_vals[-1] - chl_vals[0]) / max(1, len(chl_vals) - 1)), 3)
    last_chl = float(chl_vals[-1])
    forecast_chl = [round(max(0.05, last_chl + slope * d), 2) for d in (1, 2, 3)]

    precip = df["precip_mm"].to_numpy(dtype=float)
    rain_ratio = 1.0
    if len(precip) >= 14:
        rec = float(np.sum(precip[-7:]))
        base = float(np.mean(precip[:-7]) * 7.0)
        rain_ratio = round(rec / base, 2) if base > 0.5 else 1.0

    drift_status = compute_psi_drift(sst_series[:-10], sst_series[-10:]) if len(sst_series) >= 20 else "nominal"

    return {
        "sstAnomaly": sst_anomaly,
        "chlorophyllTrend": {
            "direction": "increasing" if slope > 0.03 else "declining" if slope < -0.03 else "stable",
            "slopePerDay": slope,
            "forecastNext3Days": forecast_chl,
            "confidenceInterval": [round(max(0.05, forecast_chl[-1] - rmse), 2), round(forecast_chl[-1] + rmse, 2)],
        },
        "rainfallTrend": {
            "direction": "increasing" if rain_ratio > 1.3 else "decreasing" if rain_ratio < 0.7 else "stable",
            "anomalyRatio": rain_ratio,
        },
        "modelVersion": eval_report.model_version,
        "trainingDataset": dataset_label,
        "evaluationMetrics": {
            "mae": eval_report.mae,
            "rmse": eval_report.rmse,
            "r2": eval_report.r2,
            "testSamples": eval_report.test_samples,
        },
        "driftStatus": drift_status,
        "backendSource": "python_ml_service",
    }
