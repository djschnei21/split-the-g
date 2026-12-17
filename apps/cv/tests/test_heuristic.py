from pathlib import Path

from app.config import HEURISTIC_MODEL_VERSION
from app.detector_base import CLASS_BEER, CLASS_FOAM, CLASS_G, CLASS_GLASS
from app.detector_heuristic import BACKGROUND, COLOR_TOLERANCE, MARKER_COLORS, HeuristicDetector
from app.pipeline import run_score_after, run_verify_before
from tests.fixtures import ALT_BEER, ALT_FOAM, render_pint


def test_marker_colors_do_not_collide() -> None:
    colors = [BACKGROUND, ALT_FOAM, ALT_BEER, *MARKER_COLORS.values()]
    for index, left in enumerate(colors):
        for right in colors[index + 1 :]:
            distance = max(abs(a - b) for a, b in zip(left, right, strict=True))
            assert distance > 2 * COLOR_TOLERANCE + 8


def test_heuristic_needs_no_files(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.chdir(tmp_path)
    rgb = render_pint()
    detector = HeuristicDetector()
    hits = detector.detect_landmarks(rgb)
    assert any(hit.class_id == CLASS_GLASS for hit in hits)
    assert detector.detect_line(rgb[80:180, 80:240])
    assert list(tmp_path.iterdir()) == []


def test_full_low_and_lacing_geometry() -> None:
    detector = HeuristicDetector()
    full = {hit.class_id: hit for hit in detector.detect_landmarks(render_pint())}
    assert full[CLASS_BEER].box.y1 < full[CLASS_G].box.y1 - 20
    before = run_verify_before(render_pint(), detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
    assert before.verified is True
    assert before.isGuinness00 is False

    low_rgb = render_pint("low")
    low = {hit.class_id: hit for hit in detector.detect_landmarks(low_rgb)}
    assert low[CLASS_BEER].box.y1 < low[CLASS_G].box.y1
    try:
        run_verify_before(low_rgb, detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
    except Exception as exc:
        assert exc.reason_code == "PINT_NOT_FULL"
    else:
        raise AssertionError("low fill was accepted")

    laced = render_pint(lacing=True)
    foam = {hit.class_id: hit for hit in detector.detect_landmarks(laced)}[CLASS_FOAM]
    assert foam.box.y2 < 200
    assert run_verify_before(laced, detector, "g_crossbar", HEURISTIC_MODEL_VERSION).verified


def test_uncertain_seam_has_landmarks_but_no_line() -> None:
    detector = HeuristicDetector()
    rgb = render_pint("uncertain")
    assert detector.detect_landmarks(rgb)
    crop = rgb[80:180, 90:230]
    assert detector.detect_line(crop) == []
    try:
        run_score_after(rgb, detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
    except Exception as exc:
        assert exc.reason_code == "LINE_UNCERTAIN"
    else:
        raise AssertionError("weak seam was scored")


def test_wide_miss_returns_geometry_without_a_score() -> None:
    detector = HeuristicDetector()
    result = run_score_after(render_pint("wide"), detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
    payload = result.model_dump()
    assert "scoreQ" not in payload
    geometry = result.geometry
    g_height = geometry.gBox.y2 - geometry.gBox.y1
    bar_y = (geometry.barBox.y1 + geometry.barBox.y2) / 2
    assert abs(geometry.detectedY - bar_y) / g_height >= 3
