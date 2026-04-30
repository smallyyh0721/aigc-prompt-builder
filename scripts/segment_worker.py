import argparse
import json
import math
import os
import shutil
import sys
from pathlib import Path


def fail(code, message, detail=None):
    payload = {"ok": False, "error": {"code": code, "message": message, "detail": detail}}
    print(json.dumps(payload, ensure_ascii=False))
    sys.exit(1)


try:
    import cv2
    import numpy as np
except Exception as exc:
    fail(
        "FRAME_METRICS_FAILED",
        "Python 依赖 opencv-python 未安装。请先运行：python -m pip install -r requirements-python.txt",
        str(exc),
    )


def ensure_dir(path):
    Path(path).mkdir(parents=True, exist_ok=True)


def clamp(value, low, high):
    return max(low, min(high, value))


def timestamp_label(seconds):
    minutes = int(seconds // 60)
    remain = seconds - minutes * 60
    return f"{minutes}:{remain:05.2f}"


def extract_frame(video, timestamp, output_path):
    video.set(cv2.CAP_PROP_POS_MSEC, max(0.0, timestamp) * 1000.0)
    ok, frame = video.read()
    if not ok or frame is None:
        return False
    height, width = frame.shape[:2]
    if width > 1280:
        ratio = 1280 / width
        frame = cv2.resize(frame, (1280, max(2, int(height * ratio))))
    return write_jpeg(output_path, frame, 92)


def write_jpeg(output_path, image, quality=90):
    ok, encoded = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return False
    try:
        Path(output_path).write_bytes(encoded.tobytes())
        return True
    except Exception:
        return False


def read_image(image_path):
    try:
        data = np.fromfile(str(image_path), dtype=np.uint8)
        if data.size == 0:
            return None
        return cv2.imdecode(data, cv2.IMREAD_COLOR)
    except Exception:
        return None


def sample_metrics(video_path, duration, job_dir):
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        fail("INVALID_VIDEO_FORMAT", "无法打开视频文件，请确认格式是否有效。")

    samples = []
    prev_gray = None
    step = 0.5
    sample_count = max(2, int(math.ceil(duration / step)))
    temp_dir = job_dir / "temp_frames"
    ensure_dir(temp_dir)

    for index in range(sample_count):
        timestamp = min(duration - 0.05, index * step)
        cap.set(cv2.CAP_PROP_POS_MSEC, timestamp * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        motion = 0.0
        if prev_gray is not None:
            prev = cv2.resize(prev_gray, (320, 180))
            current = cv2.resize(gray, (320, 180))
            diff = cv2.absdiff(prev, current)
            motion = float(diff.mean())
        prev_gray = gray
        frame_path = temp_dir / f"frame_{len(samples) + 1:04d}.jpg"
        small = frame
        if frame.shape[1] > 720:
            ratio = 720 / frame.shape[1]
            small = cv2.resize(frame, (720, max(2, int(frame.shape[0] * ratio))))
        if not write_jpeg(frame_path, small, 86):
            fail("FRAME_METRICS_FAILED", f"临时帧写入失败：{frame_path}")
        samples.append(
            {
                "index": len(samples) + 1,
                "timestampSec": round(float(timestamp), 3),
                "timestampLabel": timestamp_label(timestamp),
                "motionScore": round(motion, 4),
                "file": str(frame_path),
            }
        )

    cap.release()
    if len(samples) < 2:
        fail("FRAME_METRICS_FAILED", "可用帧过少，无法分析视频。")
    return samples


def detect_scene_cuts(samples, duration):
    motion_scores = [sample["motionScore"] for sample in samples[1:]]
    if not motion_scores:
        return []
    mean = sum(motion_scores) / len(motion_scores)
    variance = sum((score - mean) ** 2 for score in motion_scores) / len(motion_scores)
    threshold = max(18.0, mean + math.sqrt(variance) * 1.35)
    cuts = []
    last_cut = 0.0
    for sample in samples[1:]:
        timestamp = sample["timestampSec"]
        if sample["motionScore"] >= threshold and timestamp - last_cut >= 2.0 and duration - timestamp >= 2.0:
            cuts.append(timestamp)
            last_cut = timestamp
    return cuts


def normalize_segments(cuts, duration):
    boundaries = [0.0] + sorted(cut for cut in cuts if 1.8 < cut < duration - 1.8) + [duration]
    segments = []
    for start, end in zip(boundaries, boundaries[1:]):
        length = end - start
        if length < 1.5:
            continue
        while length > 5.0:
            split_end = start + 5.0
            segments.append((start, split_end))
            start = split_end
            length = end - start
        if length >= 1.5:
            segments.append((start, end))

    if not segments:
        target = clamp(math.ceil(duration / 4.0), 1, 8)
        step = duration / target
        segments = [(index * step, min(duration, (index + 1) * step)) for index in range(target)]

    merged = []
    for start, end in segments:
        if merged and end - start < 2.0:
            prev_start, _prev_end = merged.pop()
            merged.append((prev_start, end))
        else:
            merged.append((start, end))

    segments = merged
    resplit = []
    for start, end in segments:
        while end - start > 5.0:
            resplit.append((start, start + 5.0))
            start += 5.0
        resplit.append((start, end))
    segments = resplit

    while len(segments) < 4 and any(end - start > 4.0 for start, end in segments):
        longest_index = max(range(len(segments)), key=lambda idx: segments[idx][1] - segments[idx][0])
        start, end = segments.pop(longest_index)
        mid = (start + end) / 2.0
        segments.insert(longest_index, (mid, end))
        segments.insert(longest_index, (start, mid))

    while len(segments) > 8:
        shortest_gap = min(range(len(segments) - 1), key=lambda idx: (segments[idx][1] - segments[idx][0]) + (segments[idx + 1][1] - segments[idx + 1][0]))
        start = segments[shortest_gap][0]
        end = segments[shortest_gap + 1][1]
        segments[shortest_gap : shortest_gap + 2] = [(start, end)]

    return segments


def build_contact_sheet(segment_items, job_dir):
    thumbs = []
    labels = []
    for segment in segment_items:
        for key in ("startFrame", "midFrame", "endFrame"):
            image_path = job_dir / segment[key]
            image = read_image(image_path)
            if image is None:
                continue
            image = cv2.resize(image, (320, 180))
            thumbs.append(image)
            labels.append(f"{segment['segmentId']} {key.replace('Frame', '')}")

    if not thumbs:
        fail("CONTACT_SHEET_FAILED", "没有可用于生成 contact sheet 的帧。")

    cols = 3
    rows = math.ceil(len(thumbs) / cols)
    cell_w, cell_h = 320, 214
    sheet = 255 * cv2.UMat(rows * cell_h, cols * cell_w, cv2.CV_8UC3).get()
    for index, image in enumerate(thumbs):
        row, col = divmod(index, cols)
        y, x = row * cell_h, col * cell_w
        sheet[y : y + 180, x : x + 320] = image
        cv2.putText(sheet, labels[index], (x + 10, y + 202), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (24, 31, 34), 1, cv2.LINE_AA)

    output = job_dir / "contact_sheet.jpg"
    if not write_jpeg(output, sheet, 90):
        fail("CONTACT_SHEET_FAILED", "contact sheet 写入失败。")
    return output


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", required=True)
    parser.add_argument("--job-dir", required=True)
    parser.add_argument("--duration", required=True, type=float)
    args = parser.parse_args()

    video_path = Path(args.video)
    job_dir = Path(args.job_dir)
    segments_dir = job_dir / "segments"
    ensure_dir(segments_dir)

    try:
        samples = sample_metrics(video_path, args.duration, job_dir)
        cuts = detect_scene_cuts(samples, args.duration)
        segment_ranges = normalize_segments(cuts, args.duration)
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            fail("INVALID_VIDEO_FORMAT", "无法打开视频文件，请确认格式是否有效。")

        segment_items = []
        for index, (start, end) in enumerate(segment_ranges, start=1):
            segment_id = f"seg_{index:03d}"
            segment_dir = segments_dir / segment_id
            ensure_dir(segment_dir)
            safe_end = max(start + 0.1, end - 0.05)
            timestamps = {
                "start": clamp(start + 0.12, 0, safe_end),
                "mid": clamp((start + end) / 2.0, 0, safe_end),
                "end": safe_end,
            }
            files = {}
            for label, timestamp in timestamps.items():
                filename = f"frame_{label}.jpg"
                output_path = segment_dir / filename
                if not extract_frame(cap, timestamp, output_path):
                    fail("FFMPEG_EXTRACT_FAILED", f"{segment_id} 的 {label} 帧提取失败。")
                files[label] = str(output_path.relative_to(job_dir)).replace("\\", "/")

            window_scores = [
                sample["motionScore"]
                for sample in samples
                if sample["timestampSec"] >= start and sample["timestampSec"] <= end
            ]
            avg_motion = sum(window_scores) / len(window_scores) if window_scores else 0.0
            segment_items.append(
                {
                    "segmentId": segment_id,
                    "startSec": round(start, 3),
                    "endSec": round(end, 3),
                    "durationSec": round(end - start, 3),
                    "startLabel": timestamp_label(start),
                    "endLabel": timestamp_label(end),
                    "motionScore": round(avg_motion, 4),
                    "startFrame": files["start"],
                    "midFrame": files["mid"],
                    "endFrame": files["end"],
                }
            )

        cap.release()
        contact_sheet = build_contact_sheet(segment_items, job_dir)

        metrics_payload = {
            "durationSec": round(args.duration, 3),
            "sceneCutsSec": [round(cut, 3) for cut in cuts],
            "samples": [
                {
                    "index": item["index"],
                    "timestampSec": item["timestampSec"],
                    "timestampLabel": item["timestampLabel"],
                    "motionScore": item["motionScore"],
                }
                for item in samples
            ],
        }
        (job_dir / "frame_metrics.json").write_text(json.dumps(metrics_payload, ensure_ascii=False, indent=2), encoding="utf8")
        manifest = {
            "segments": segment_items,
            "contactSheet": str(contact_sheet.relative_to(job_dir)).replace("\\", "/"),
        }
        (job_dir / "segment_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf8")
        print(json.dumps({"ok": True, **manifest}, ensure_ascii=False))
    except SystemExit:
        raise
    except Exception as exc:
        fail("SEGMENT_BUILD_FAILED", "分段分析失败。", repr(exc))


if __name__ == "__main__":
    main()
