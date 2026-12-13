"""Generate independent media files from the checked paragraph and sentence ranges."""

import json
import subprocess
from pathlib import Path


def write_clip(source, target, start, end, sample_rate):
    start_sample = round(start * sample_rate)
    end_sample = round(end * sample_rate)
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source),
            "-af", f"atrim=start_sample={start_sample}:end_sample={end_sample},asetpts=PTS-STARTPTS",
            "-map_metadata", "-1", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "96k",
            str(target),
        ],
        check=True,
    )


def main():
    root = Path(__file__).resolve().parents[1] / "public" / "shadowing"
    catalog = json.loads((root / "catalog.json").read_text())
    for batch_id in catalog["batches"]:
        folder = root / batch_id
        batch = json.loads((folder / "manifest.json").read_text())
        source = folder / batch["audio"]
        sample_rate = int(subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "a:0",
            "-show_entries", "stream=sample_rate", "-of", "csv=p=0", str(source),
        ]))
        for segment in batch["segments"]:
            target = folder / "clips" / segment["id"]
            paragraph = segment.get("timeline", segment)
            write_clip(source, target / "all.mp3", paragraph["startSec"], paragraph["endSec"], sample_rate)
            for index, sentence in enumerate(paragraph.get("sentences", []), start=1):
                write_clip(
                    source, target / f"s{index}.mp3",
                    sentence["playStartSec"], sentence["playEndSec"], sample_rate,
                )


if __name__ == "__main__":
    main()
