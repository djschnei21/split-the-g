# CV service

Stateless pint check for Split the G. Each request is a raw JPEG in a bounded memory buffer. The service decodes it with Pillow from that buffer and returns JSON geometry. It does not write the photo, a spool, or a score.

This app is Python, so it is not installed by the pnpm workspace. From `apps/cv`:

```bash
uv sync --frozen
uv run pytest
uv run ruff check .
CV_BACKEND=heuristic uv run uvicorn app.main:app --host 127.0.0.1 --port 8001 --no-access-log
```

`GET /health` returns `{ok, backend, modelVersion}`.

`POST /v1/verify-before` and `POST /v1/score-after` take `Content-Type: image/jpeg` and `X-Scoring-Variant` (`g_crossbar`, `bottom_of_harp`, or `top_of_guinness`). The body is the JPEG itself, at most 2 MiB. There is no multipart form.

Wire shapes match `packages/shared/fixtures/cv-contract.json`. Do not copy that file into this app.

`CV_BACKEND=heuristic` (`modelVersion` `heuristic-dev`) reads the pale head against the dark stout. For a full photo, `snapped` means the reader found a leading G and the **top edge** of its crossbar. Otherwise `suggestedY` is a manual starting position. The player can move either line before locking. The detector checks framing, sharpness, severe foreshortening or tilt, and support for a clear seam on both photos. It doesn't require visible lettering. Painted marker fixtures still use the old colors. `NODE_ENV=production` refuses this backend unless `CV_ALLOW_HEURISTIC_STAGING` is exactly `1` or `true`. That opt-in is temporary and friends-only. Any other value, including unset, keeps the production refusal.

The API saves numeric glass fractions for the original seam, selected target, and (when readable) printed bar and G height. It reprojects those onto the second glass, using the printed bar to correct a small change of perspective when available. The reader fits the curved foam edge and measures it at the G when visible. An unchanged or higher seam (within 0.003 of glass height) prompts a second-photo retake, not a scored attempt. This tolerance is for measurement jitter, not a minimum sip. Measurements are cleared on settlement or cancellation. Neither service stores photos or image hashes.

`CV_BACKEND=onnx` loads `stage1_pint.onnx`, `stage2_split_line.onnx`, and `manifest.json` from `MODEL_DIR` (default `./models`) once at startup. Missing weights, a bad hash, or a failed smoke run leave the process not ready. It never falls back to the heuristic. Those three files are not in this repository. When training finishes, copy them onto the host at `/opt/split-the-g/models` and mount that directory read-only.

Python returns geometry only. It does not compute `scoreQ`.
