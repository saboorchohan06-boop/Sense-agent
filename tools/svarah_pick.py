"""
SenseAgent - pick public test clips for the Module 1 speech test (runs on the PC, not the phone).

What it does, in order:
  1. Downloads the Svarah dataset (Indian-accented English, AI4Bharat, licence CC BY 4.0)
     from Hugging Face: 3 files, about 1.1 GB. Interrupted? Run again: it continues.
  2. Keeps EVERY clip whose speaker's first language is Urdu, Punjabi, Sindhi or Kashmiri
     (the accents closest to Pakistan): about 1.5 of Svarah's 9.6 hours (~15%).
     No sampling, so nobody can say "you picked easy clips".
     (Optional: --count 30 takes a quick random sample instead, fixed seed = repeatable.)
  4. Converts each clip to the phone's format: 16 kHz, mono, 16-bit WAV
     (the same format our recorder writes, so all models get the same kind of file).
  5. Writes manifest.json (what the app reads), selection.csv (for the report)
     and ATTRIBUTION.txt (the licence requires credit).

Run (PowerShell):
  $env:HF_TOKEN = "hf_your_read_token"      # your own token; never share or commit it
  python tools\\svarah_pick.py

Needs: pip install huggingface_hub pyarrow numpy scipy
"""
import argparse
import csv
import io
import json
import os
import random
import sys
import wave
from collections import defaultdict
from itertools import zip_longest
from math import gcd

REPO = "ai4bharat/Svarah"
SHARDS = [f"data/test-0000{i}-of-00003.parquet" for i in range(3)]
AUDIO_COL = "audio_filepath"  # Hugging Face "audio" column: {"bytes": ..., "path": ...}
META_COLS = [
    "duration", "text", "gender", "age-group", "primary_language",
    "native_place_state", "native_place_district", "highest_qualification",
    "job_category", "occupation_domain",
]
# Svarah has no speaker id column, so we treat the same background details as one speaker
SPEAKER_COLS = [c for c in META_COLS if c not in ("duration", "text")]
PAK_LANGUAGES = ["urdu", "punjabi", "sindhi", "kashmiri"]
TARGET_RATE = 16000


# ---------- 1. Choosing clips (pure Python, no downloads) ----------
def speaker_key(row):
    return tuple(str(row.get(c, "")).strip().lower() for c in SPEAKER_COLS)


def language_of(row):
    return str(row.get("primary_language", "")).strip().lower()


def eligible(row, languages, min_s, max_s, min_words):
    text = str(row.get("text") or "").strip()
    try:
        dur = float(row.get("duration") or 0)
    except (TypeError, ValueError):
        return False
    return (
        (languages is None or language_of(row) in languages)
        and min_s <= dur <= max_s
        and len(text.split()) >= min_words
    )


def spread_pick(rows, count, rng):
    """Round-robin over speakers (languages taken in turns): every speaker gets 1 clip
    before anyone gets a 2nd. So 30 clips come from as many different people as possible."""
    by_speaker = defaultdict(list)
    for r in rows:
        by_speaker[speaker_key(r)].append(r)
    for clips in by_speaker.values():
        rng.shuffle(clips)
    by_lang = defaultdict(list)
    speakers = sorted(by_speaker)  # sorted first, then shuffled with the seed = repeatable
    rng.shuffle(speakers)
    for s in speakers:
        by_lang[language_of(by_speaker[s][0])].append(s)
    order = [s for group in zip_longest(*(by_lang[k] for k in sorted(by_lang))) for s in group if s]

    picked, round_no = [], 0
    while len(picked) < count:
        added = False
        for s in order:
            if round_no < len(by_speaker[s]) and len(picked) < count:
                picked.append(by_speaker[s][round_no])
                added = True
        if not added:
            break  # no clips left
        round_no += 1
    return picked


def choose_all(rows, languages):
    """Every clip of these languages (only empty or sub-second clips are skipped)."""
    keep = [r for r in rows if eligible(r, languages, 1.0, 60.0, 1)]
    return sorted(keep, key=lambda r: (language_of(r), r["_shard"], r["_row"])), ""


def choose(rows, count, seed, languages, min_s=2.0, max_s=12.0, min_words=3):
    if count == 0:
        return choose_all(rows, languages)
    rng = random.Random(seed)
    main = [r for r in rows if eligible(r, languages, min_s, max_s, min_words)]
    picked = spread_pick(main, count, rng)
    note = ""
    if len(picked) < count:  # not enough Pakistan-near clips: fill from the other languages
        used = {id(r) for r in picked}
        rest = [r for r in rows if id(r) not in used and eligible(r, None, min_s, max_s, min_words)]
        extra = spread_pick(rest, count - len(picked), rng)
        note = f"Only {len(picked)} Urdu/Punjabi/Sindhi/Kashmiri clips fit; {len(extra)} added from other languages."
        picked += extra
    return picked, note


# ---------- 2. Audio: any WAV -> 16 kHz mono 16-bit ----------
def decode_audio(data):
    """Returns (samples as float32 numpy array -1..1, mono; sample_rate)."""
    import numpy as np

    try:
        with wave.open(io.BytesIO(data), "rb") as w:
            rate, ch, width, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
            raw = w.readframes(n)
        if width == 1:
            x = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128) / 128
        elif width == 2:
            x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768
        elif width == 3:
            b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
            v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
            v = np.where(v >= 1 << 23, v - (1 << 24), v)
            x = v.astype(np.float32) / (1 << 23)
        elif width == 4:
            x = np.frombuffer(raw, dtype="<i4").astype(np.float32) / (1 << 31)
        else:
            raise ValueError(f"unsupported sample width {width}")
        x = x.reshape(-1, ch).mean(axis=1)
        return x, rate
    except (wave.Error, EOFError):
        pass
    try:  # not a plain PCM WAV (e.g. FLAC/MP3/float WAV): use soundfile if installed
        import soundfile as sf
    except ImportError:
        sys.exit("This clip is not a plain WAV file. Run: pip install soundfile   and try again.")
    x, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    return x.mean(axis=1), rate


def to_16k(x, rate):
    import numpy as np

    if rate != TARGET_RATE:
        from scipy.signal import resample_poly  # proper filter, so no harsh "aliasing" sounds

        g = gcd(int(rate), TARGET_RATE)
        x = resample_poly(x, TARGET_RATE // g, int(rate) // g)
    x = np.clip(x, -1.0, 1.0)
    return (x * 32767).astype("<i2")


def write_wav(path, samples):
    with wave.open(path, "wb") as w:  # Python's wave module writes the standard 44-byte header
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(TARGET_RATE)
        w.writeframes(samples.tobytes())


# ---------- 3. Download + read the dataset ----------
def download(folder):
    try:
        from huggingface_hub import hf_hub_download
    except ImportError:
        sys.exit("Missing tools. Run:  pip install huggingface_hub pyarrow numpy scipy")
    paths = []
    for i, name in enumerate(SHARDS, 1):
        print(f"[download] part {i} of 3 ({name}) ... (about 365 MB each; skipped if already done)")
        try:
            paths.append(hf_hub_download(REPO, name, repo_type="dataset", local_dir=folder))
        except Exception as e:  # noqa: BLE001 - we explain the common causes below
            text = f"{type(e).__name__}: {e}"
            if "Gated" in text or "401" in text or "403" in text:
                sys.exit(
                    "Hugging Face refused the download.\n"
                    "  1) Log in at https://huggingface.co and open https://huggingface.co/datasets/ai4bharat/Svarah\n"
                    "  2) Click the button to agree to the conditions (access is given at once)\n"
                    "  3) Make a READ token: https://huggingface.co/settings/tokens\n"
                    '  4) In this PowerShell window: $env:HF_TOKEN = "hf_..."   then run the script again\n'
                    f"(details: {text[:300]})"
                )
            sys.exit(f"Download failed: {text[:500]}\nCheck the internet connection and run the script again.")
    return paths


def read_rows(paths):
    try:
        import pyarrow.parquet as pq
    except ImportError:
        sys.exit("Missing tools. Run:  pip install huggingface_hub pyarrow numpy scipy")
    rows = []
    for shard, path in enumerate(paths):
        names = set(pq.read_schema(path).names)
        needed = {"duration", "text", "primary_language", AUDIO_COL}
        if not needed <= names:
            sys.exit(f"Svarah's file layout changed: missing {sorted(needed - names)}. Found: {sorted(names)}")
        cols = [c for c in META_COLS if c in names]  # read only what exists
        meta = pq.read_table(path, columns=cols).to_pylist()  # small: no audio yet
        for i, r in enumerate(meta):
            r["_shard"], r["_row"] = shard, i
            rows.append(r)
    return rows


def read_audio(paths, picked):
    import pyarrow.parquet as pq

    out = {}
    for shard, path in enumerate(paths):
        wanted = [r["_row"] for r in picked if r["_shard"] == shard]
        if not wanted:
            continue
        table = pq.read_table(path, columns=[AUDIO_COL]).take(wanted)
        for row_no, cell in zip(wanted, table.column(AUDIO_COL).to_pylist()):
            out[(shard, row_no)] = cell  # {"bytes": b"RIFF...", "path": "..."}
    return out


# ---------- 4. Save everything ----------
def save(picked, audio, out_dir, note, seed):
    os.makedirs(out_dir, exist_ok=True)
    manifest, table, total_s = [], [], 0.0
    for n, r in enumerate(picked, 1):
        clip_id = f"P{n:04d}"
        cell = audio[(r["_shard"], r["_row"])]
        x, rate = decode_audio(cell["bytes"])
        samples = to_16k(x, rate)
        write_wav(os.path.join(out_dir, f"{clip_id}.wav"), samples)
        seconds = len(samples) / TARGET_RATE
        total_s += seconds
        lang = language_of(r)
        text = " ".join(str(r["text"]).split())
        manifest.append({"id": clip_id, "file": f"{clip_id}.wav", "text": text, "source": f"svarah-{lang}"})
        table.append({
            "id": clip_id, "language": lang, "gender": r.get("gender"), "age_group": r.get("age-group"),
            "state": r.get("native_place_state"), "district": r.get("native_place_district"),
            "seconds": round(seconds, 2), "original_rate": rate, "original_file": cell.get("path"),
            "text": text,
        })
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    with open(os.path.join(out_dir, "selection.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(table[0].keys()))
        w.writeheader()
        w.writerows(table)
    with open(os.path.join(out_dir, "ATTRIBUTION.txt"), "w", encoding="utf-8") as f:
        f.write(
            "Audio clips and transcripts from Svarah (AI4Bharat), licence CC BY 4.0\n"
            "https://huggingface.co/datasets/ai4bharat/Svarah\n"
            "T. Javed et al., 'Svarah: Evaluating English ASR Systems on Indian Accents', Interspeech 2023.\n"
            f"Changes: converted to 16 kHz mono 16-bit WAV; {len(picked)} clips "
            + ("(all Urdu/Punjabi/Sindhi/Kashmiri speakers' clips).\n" if seed is None else f"chosen with random seed {seed}.\n")
        )
    return total_s, table


def main():
    ap = argparse.ArgumentParser(description="Pick Svarah clips for the SenseAgent speech test")
    ap.add_argument("--out", default=r"D:\dev\speech_test\svarah_pak", help="folder for the clips")
    ap.add_argument("--download", default=r"D:\dev\speech_test\svarah_download", help="folder for the 1.1 GB dataset")
    ap.add_argument("--count", type=int, default=0, help="0 = ALL Urdu/Punjabi/Sindhi/Kashmiri clips (default)")
    ap.add_argument("--seed", type=int, default=2026)
    args = ap.parse_args()

    paths = download(args.download)
    rows = read_rows(paths)
    print(f"[read] {len(rows)} clips in Svarah")
    picked, note = choose(rows, args.count, args.seed, PAK_LANGUAGES)
    if not picked:
        sys.exit("No clips matched. Nothing was written.")
    all_h = sum(float(r.get("duration") or 0) for r in rows) / 3600
    pick_h = sum(float(r.get("duration") or 0) for r in picked) / 3600
    print(f"[pick] {len(picked)} clips from {len({speaker_key(r) for r in picked})} different speakers")
    print(f"[pick] = {100 * len(picked) / len(rows):.1f}% of Svarah's {len(rows)} clips, "
          f"{pick_h:.2f} h of its {all_h:.2f} h ({100 * pick_h / all_h:.1f}%)")
    if note:
        print("[pick] " + note)
    audio = read_audio(paths, picked)
    total_s, table = save(picked, audio, args.out, note, args.seed if args.count else None)

    per_lang = defaultdict(int)
    for t in table:
        per_lang[t["language"]] += 1
    print("[done] languages: " + ", ".join(f"{k} {v}" for k, v in sorted(per_lang.items())))
    print(f"[done] {len(table)} WAV files, {total_s:.0f} s of speech, saved in {args.out}")
    print("[done] next: copy the folder to the phone (see the steps in the chat)")


if __name__ == "__main__":
    main()
