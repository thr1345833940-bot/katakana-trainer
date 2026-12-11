"""Build the trainer's public catalogue from a resource ZIP and the local aligner."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path
from zipfile import ZipFile


def write_json(file, data):
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def detect_silence(audio, settings):
    result = subprocess.run(
        ['ffmpeg', '-hide_banner', '-nostats', '-i', str(audio), '-af',
         f"silencedetect=n={settings['noiseDb']}dB:d={settings['minSilenceSec']}", '-f', 'null', '-'],
        check=True, capture_output=True, text=True,
    )
    starts = re.findall(r'silence_start: (\d+(?:\.\d+)?)', result.stderr)
    ends = re.findall(r'silence_end: (\d+(?:\.\d+)?)', result.stderr)
    return [(float(start), float(end)) for start, end in zip(starts, ends, strict=True)]


def make_windows(manifest, text):
    offset = 0
    windows = []
    for segment in manifest['segments']:
        start = text.index(segment['ja'], offset)
        if text[offset:start].strip():
            raise ValueError(f"Extra Japanese text before {segment['id']}")
        offset = start + len(segment['ja'])
        windows.append({
            'char_start': start, 'char_end': offset,
            'start_s': max(0, segment['startSec'] - .35),
            'end_s': min(manifest['durationSec'], segment['endSec'] + .35),
        })
    if text[offset:].strip():
        raise ValueError('Extra Japanese text after final segment')
    return windows


def empty_fallback(segment):
    return {
        'startSec': segment['startSec'], 'endSec': segment['endSec'],
        'sentences': [], 'units': [], 'method': 'ffmpeg',
    }


def attach_timeline(manifest, timeline, windows, silence):
    duration = manifest['durationSec']
    match = timeline['paragraphs']
    items = manifest['segments']
    if timeline['language'] not in ('ja', 'Japanese') or abs(timeline['audio']['duration_s'] - duration) > .015 or len(match) != len(items):
        raise ValueError('Forced aligner output does not match the input audio and paragraphs')
    manifest['alignment']['review'] = {
        'method': 'qwen3-forced-aligner+ffmpeg',
        'model': timeline['model'],
        'warnings': timeline['warnings'],
        'silenceGapsRechecked': len(silence),
    }
    for index, (segment, paragraph, window) in enumerate(zip(items, match, windows, strict=True)):
        if paragraph['text'] != segment['ja'] or (paragraph['char_start'], paragraph['char_end']) != (window['char_start'], window['char_end']):
            raise ValueError(f"Aligner changed Japanese source for {segment['id']}")
        start, end = paragraph['start_s'], paragraph['end_s']
        if start is None or end is None or end - start < .5:
            segment['timeline'] = empty_fallback(segment)
            continue
        if abs(start - segment['startSec']) > .45 or abs(end - segment['endSec']) > .45:
            segment['timeline'] = empty_fallback(segment)
            continue

        # Keep a short lead/tail in the confirmed inter-paragraph silence.
        left = sum(silence[index - 1]) / 2 if index else 0
        right = sum(silence[index]) / 2 if index < len(silence) else duration
        clip_start = max(left, min(start, segment['startSec']) - .18)
        clip_end = min(right, max(end, segment['endSec']) + .20)
        chunk_sentences = [s for s in timeline['sentences'] if s['paragraph_id'] == paragraph['id']]
        offset = window['char_start']
        units = [{
            'charStart': u['char_start'] - offset, 'charEnd': u['char_end'] - offset,
            'startSec': u['start_s'], 'endSec': u['end_s'], 'flags': u['flags'],
        } for u in timeline['units'] if paragraph['id'] in u['paragraph_ids']]

        sentences = []
        for sentence in chunk_sentences:
            first, last = sentence['start_s'], sentence['end_s']
            if (first is None or last is None or last - first < .32
                    or first < clip_start or last > clip_end or (sentences and first < sentences[-1]['endSec'])):
                sentences = []
                break
            sentences.append({
                'charStart': sentence['char_start'] - offset, 'charEnd': sentence['char_end'] - offset,
                'startSec': first, 'endSec': last,
            })
        # Interleave small replay margins without overlapping a neighbouring sentence's estimated voice.
        original = [(s['startSec'], s['endSec']) for s in sentences]
        for i, (sentence, (first, last)) in enumerate(zip(sentences, original, strict=True)):
            previous = (original[i - 1][1] + first) / 2 if i else clip_start
            following = (last + original[i + 1][0]) / 2 if i + 1 < len(sentences) else clip_end
            sentence['playStartSec'] = round(max(previous, first - .07), 3)
            sentence['playEndSec'] = round(min(following, last + .08), 3)

        segment['timeline'] = {
            'startSec': round(clip_start, 3), 'endSec': round(clip_end, 3),
            'voiceStartSec': start, 'voiceEndSec': end,
            'method': 'qwen3+ffmpeg', 'sentences': sentences, 'units': units,
        }


def prepare(archive, output, work, tts, audio_source):
    indexes = []
    seen_entries = set()
    with ZipFile(archive) as source:
        names = sorted(n for n in source.namelist() if not n.startswith('__MACOSX/') and n.endswith('/manifest.json'))
        if not names:
            raise ValueError('The ZIP has no batch manifest')
        for name in names:
            prefix = name.rsplit('/', 1)[0] + '/'
            manifest = json.loads(source.read(name))
            batch = manifest['batchId']
            audio_name = manifest['audio']
            if not re.fullmatch(r'[A-Za-z0-9_-]+', batch) or not re.fullmatch(r'[A-Za-z0-9_.-]+\.mp3', audio_name, re.I):
                raise ValueError('Batch IDs and audio names must be simple filenames')
            batch_work = work / batch
            batch_work.mkdir(parents=True, exist_ok=True)
            for filename in (audio_name, 'ja.txt', 'zh.txt'):
                (batch_work / filename).write_bytes(source.read(prefix + filename))
            japanese = (batch_work / 'ja.txt').read_text(encoding='utf-8')
            chinese = (batch_work / 'zh.txt').read_text(encoding='utf-8')
            if [part.strip() for part in re.split(r'\n\s*\n', chinese.strip())] != [s['zh'] for s in manifest['segments']]:
                raise ValueError(f'Chinese text does not match the manifest for {batch}')
            for segment in manifest['segments']:
                key = (batch, segment['id'])
                if key in seen_entries:
                    raise ValueError(f'Duplicate stable ID: {key}')
                seen_entries.add(key)
            windows = make_windows(manifest, japanese)
            settings = manifest['alignment']
            measured = detect_silence(batch_work / audio_name, settings)
            expected = [(g['startSec'], g['endSec']) for g in settings['gaps']]
            if len(measured) != len(expected) or len(measured) + 1 != len(windows) or any(
                abs(a - b) > .025 for x, y in zip(measured, expected, strict=True) for a, b in zip(x, y, strict=True)
            ):
                raise ValueError(f'Long pauses do not match the supplied segment candidates for {batch}')
            write_json(batch_work / 'chunks.json', windows)
            aligned = batch_work / 'aligned'
            subprocess.run(
                [str(tts), 'align', str(batch_work / audio_name), str(batch_work / 'ja.txt'), str(aligned),
                 '--language', 'ja', '--chunks', str(batch_work / 'chunks.json')],
                check=True,
            )
            attach_timeline(manifest, json.loads((aligned / 'timeline.json').read_text(encoding='utf-8')), windows, measured)
            manifest['format'] = 'katakana-shadowing-batch'
            if audio_source and not manifest.get('audioSource'):
                manifest['audioSource'] = audio_source
            manifest['audioSha256'] = hashlib.sha256((batch_work / audio_name).read_bytes()).hexdigest()
            destination = output / batch
            destination.mkdir(parents=True, exist_ok=True)
            for filename in (audio_name, 'ja.txt', 'zh.txt'):
                shutil.copyfile(batch_work / filename, destination / filename)
            write_json(destination / 'manifest.json', manifest)
            indexes.append(batch)
            enabled = sum(bool(s['timeline']['sentences']) for s in manifest['segments'])
            print(f'{batch}: {len(windows)} paragraphs, {enabled} with sentence timing', flush=True)
    write_json(output / 'catalog.json', {'format': 'katakana-shadowing', 'version': 1, 'batches': indexes})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--work', type=Path, required=True, help='Intermediate WAV and cached MLX outputs')
    parser.add_argument('--tts', type=Path, default=Path.home() / 'Documents/ChatGPT/开发/qwen3-tts-local/tts')
    parser.add_argument('--audio-source', help='Source label for incoming batches without an attribution')
    args = parser.parse_args()
    prepare(args.archive, args.output.resolve(), args.work.resolve(), args.tts.expanduser().resolve(), args.audio_source)
