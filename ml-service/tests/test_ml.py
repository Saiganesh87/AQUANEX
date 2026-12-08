import numpy as np
from app.models import build_lag_features, compute_psi_drift, detect_sst_anomaly, train_and_evaluate_forecaster


def test_causal_lag_features_no_leakage():
    series = np.arange(20, dtype=float)
    X, y = build_lag_features(series, lags=5)
    assert X.shape == (15, 7)
    # Row 0 predicts y[0] == 5.0 using only indices [0,1,2,3,4]
    assert y[0] == 5.0
    assert list(X[0, :5]) == [0.0, 1.0, 2.0, 3.0, 4.0]


def test_chronological_forecaster_evaluation():
    rng = np.random.default_rng(7)
    series = 28.0 + 0.3 * np.sin(np.linspace(0, 6, 40)) + rng.normal(0, 0.05, 40)
    model, report, rmse = train_and_evaluate_forecaster(series, lags=5)
    assert model is not None
    assert report.train_samples > report.test_samples
    assert report.test_samples >= 1
    assert report.rmse >= 0.0
    assert rmse > 0.0


def test_sst_anomaly_detection():
    baseline = np.array([28.1, 28.2, 28.0, 28.3, 28.1, 28.2, 28.0, 28.1, 28.2, 28.3, 28.1, 28.2])
    normal = detect_sst_anomaly(baseline, 28.2)
    assert normal["isAnomaly"] is False
    spike = detect_sst_anomaly(baseline, 31.8)
    assert spike["isAnomaly"] is True
    assert spike["severity"] in ("moderate", "severe")


def test_psi_drift():
    base = np.linspace(27.0, 29.0, 30)
    same = np.linspace(27.1, 28.9, 15)
    shifted = np.linspace(31.0, 33.0, 15)
    assert compute_psi_drift(base, same) == "nominal"
    assert compute_psi_drift(base, shifted) in ("watch", "drift_detected")
