"""
SenseAgent - FAIR scoring of the Module 1 speech test (runs on the PC, takes seconds).

Why: the phone's quick counter can't match "two two seven ..." with "227...", so models that
write numbers as words get unfair penalties. Here both texts (what was said, what the model wrote)
go through the OFFICIAL English normaliser from OpenAI Whisper - the same one the Svarah paper
used - before mistakes are counted. Nothing is re-recorded or re-run: it reads the saved JSON files.

It also tells you how SURE we are (bootstrap, Bisani & Ney 2004): it re-draws the test set
2000 times, re-picking whole SPEAKERS (clips from one person are related), and counts how often
each model wins. Same idea as the McNemar test we used in Module 2.

Run (PowerShell, from D:\\dev\\SenseAgent):
  python -m pip install regex more-itertools        (one time; the OpenAI normaliser needs these)
  python tools\\asr_score.py
Options:
  --results  folder with the asr_*.json files   (default D:\\dev\\speech_test\\files\\results)
  --run      which test run, e.g. 2026-11-22T17-28-33   (default: the newest one)
  --selection  Svarah selection.csv (to group clips by speaker)
               (default D:\\dev\\speech_test\\svarah_pak\\selection.csv)
  --files    compare these result files, even from different runs (Step 11: plain Parakeet
             from 22 Nov vs "Parakeet v3 + silence cut"), e.g.
             python tools\\asr_score.py --files D:\\dev\\speech_test\\files\\results\\asr_parakeet_*.json D:\\dev\\speech_test\\files\\results\\asr_parakeet-cut_*.json
"""
import argparse
import csv
import glob
import json
import os
import random
import statistics
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
try:
    from whisper_normalizer import EnglishTextNormalizer  # unchanged copy of OpenAI's code
except ImportError as e:
    sys.exit(f"Missing tool ({e.name}). Run:  python -m pip install regex more-itertools")

REPLICATES = 2000
SEED = 2026


def word_errors(ref, hyp):
    """Smallest number of word changes (wrong + missing + extra) to turn ref into hyp."""
    prev = list(range(len(hyp) + 1))
    for i in range(1, len(ref) + 1):
        cur = [i] + [0] * len(hyp)
        for j in range(1, len(hyp) + 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ref[i - 1] != hyp[j - 1]))
        prev = cur
    return prev[-1]


def find_run(results, run):
    files = glob.glob(os.path.join(results, f"*asr_*_{run}.json")) if run else []
    if not run:
        stamps = sorted({os.path.basename(f).rsplit("_", 1)[-1][:-5] for f in glob.glob(os.path.join(results, "*asr_*_*.json"))})
        if not stamps:
            sys.exit(f"No asr_*.json files in {results}")
        run = stamps[-1]
        files = glob.glob(os.path.join(results, f"*asr_*_{run}.json"))
    if not files:
        sys.exit(f"No result files for run {run} in {results}")
    return run, sorted(files)


def speaker_blocks(selection_path):
    """Svarah has no speaker id: clips with the same language+gender+age+state+district = one speaker."""
    blocks = {}
    if selection_path and os.path.exists(selection_path):
        with open(selection_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                blocks[r["id"]] = "|".join(r.get(k, "") for k in ("language", "gender", "age_group", "state", "district"))
    return blocks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", default=r"D:\dev\speech_test\files\results")
    ap.add_argument("--run", default="")
    ap.add_argument("--selection", default=r"D:\dev\speech_test\svarah_pak\selection.csv")
    ap.add_argument("--files", nargs="*", default=[])
    args = ap.parse_args()

    if args.files:
        # PowerShell does not expand * for Python, so we do it here
        files = sorted({f for pattern in args.files for f in (glob.glob(pattern) or [pattern])})
        missing = [f for f in files if not os.path.exists(f)]
        if missing:
            sys.exit(f"File not found: {missing[0]}")
        run = "chosen-files"  # used in the output file names
    else:
        run, files = find_run(args.results, args.run)
    norm = EnglishTextNormalizer()
    clip_speaker = speaker_blocks(args.selection)

    engines = []  # [(label, {key: (errors, words)}, rows, phone_summary)]
    for path in files:
        data = json.load(open(path, encoding="utf-8"))
        scored, skipped = {}, 0
        for r in data["rows"]:
            ref, hyp = norm(r["said"]).split(), norm(r["heard"]).split()
            if not ref:  # nothing to compare (e.g. a clip whose text is only noise marks)
                skipped += 1
                continue
            e = word_errors(ref, hyp)
            scored[r["key"]] = dict(row=r, ref=" ".join(ref), hyp=" ".join(hyp), errors=e, words=len(ref))
        engines.append((data["engine"]["label"], scored, data["summary"], skipped))

    common = sorted(set.intersection(*(set(s.keys()) for _, s, _, _ in engines)))  # same clips for every model

    def group_of(key, scored):
        return scored[key]["row"]["group"]

    def block_of(key, scored):
        row = scored[key]["row"]
        if row["group"] == "own":
            return "own:" + row["key"]  # one speaker only, so each recording counts as its own block
        return "pub:" + clip_speaker.get(row["id"], row["key"])

    first = engines[0][1]
    blocks = {}
    for k in common:
        blocks.setdefault(block_of(k, first), []).append(k)
    block_names = sorted(blocks)
    by_speaker = bool(clip_speaker)

    def totals(scored, keys):
        e = sum(scored[k]["errors"] for k in keys)
        w = sum(scored[k]["words"] for k in keys)
        return e, w

    def wer(scored, keys):
        e, w = totals(scored, keys)
        return e / w if w else None

    groups = {
        "own": [k for k in common if group_of(k, first) == "own"],
        "public": [k for k in common if group_of(k, first) == "public"],
        "all": common,
    }

    # ---- bootstrap: re-draw speakers (public) / recordings (own), same draw for every model ----
    rng = random.Random(SEED)
    per_block = {label: {b: totals(s, blocks[b]) for b in block_names} for label, s, _, _ in engines}
    boot = {label: {g: [] for g in groups} for label, _, _, _ in engines}
    for _ in range(REPLICATES):
        draw = [rng.choice(block_names) for _ in block_names]
        for label, _, _, _ in engines:
            sums = {g: [0, 0] for g in groups}
            for b in draw:
                e, w = per_block[label][b]
                g = "own" if b.startswith("own:") else "public"
                for gg in (g, "all"):
                    sums[gg][0] += e
                    sums[gg][1] += w
            for g, (e, w) in sums.items():
                boot[label][g].append(e / w if w else float("nan"))

    def ci(values):
        v = sorted(x for x in values if x == x)
        return v[int(0.025 * len(v))], v[int(0.975 * len(v)) - 1]

    # ---- print the table ----
    pct = lambda x: "  -  " if x is None else f"{100 * x:4.1f}%"
    print(f"\nFAIR SCORES  (run {run}, OpenAI Whisper English normaliser, {len(common)} clips)\n")
    print(f"{'Model':30} {'Your voice':>11} {'Dataset':>9} {'All':>7}   {'Dataset 95% range':>18}  {'Perfect':>8}  {'Speed':>7}")
    out_rows = []
    for label, scored, summary, skipped in engines:
        lo, hi = ci(boot[label]["public"])
        perfect = sum(1 for k in common if scored[k]["errors"] == 0)
        ms = statistics.median(scored[k]["row"]["ms"] for k in common) / 1000
        w_own, w_pub, w_all = (wer(scored, groups[g]) for g in ("own", "public", "all"))
        print(f"{label:30} {pct(w_own):>11} {pct(w_pub):>9} {pct(w_all):>7}   {pct(lo)} to {pct(hi)}   {perfect:5}/{len(common)}  {ms:5.1f} s")
        out_rows.append({
            "model": label, "own_wer": w_own, "public_wer": w_pub, "all_wer": w_all,
            "public_ci_low": lo, "public_ci_high": hi, "perfect": perfect, "clips": len(common),
            "median_seconds": round(ms, 2), "phone_counter_all_wer": summary.get("wer"),
            "skipped_empty_reference": skipped,
        })

    print(f"\nHOW SURE ARE WE?  ({REPLICATES} re-draws of the test set"
          + (", whole speakers re-drawn" if by_speaker else ", clip by clip (selection.csv not found)") + ")")
    labels = [e[0] for e in engines]
    wins = []
    for g in ("public", "own", "all"):
        for i in range(len(labels)):
            for j in range(i + 1, len(labels)):
                a, b = labels[i], labels[j]
                pairs = list(zip(boot[a][g], boot[b][g]))
                # Fixed 26 Nov: a TIE (same WER in a re-draw) is nobody's win. Before, ties were
                # counted as wins for the second model, which overstated its share when the two
                # models often make the same mistakes (small sets, or the same model with/without silence cut).
                a_wins = sum(1 for x, y in pairs if x < y) / len(pairs)
                b_wins = sum(1 for x, y in pairs if y < x) / len(pairs)
                ties = 1 - a_wins - b_wins
                better, worse, share, other = (a, b, a_wins, b_wins) if a_wins >= b_wins else (b, a, b_wins, a_wins)
                print(f"  {g:6}: {better} better in {100 * share:5.1f}% of re-draws, "
                      f"{worse} better in {100 * other:5.1f}%, same in {100 * ties:5.1f}%")
                wins.append({"group": g, "better": better, "worse": worse, "share": round(share, 4),
                             "worse_share": round(other, 4), "ties": round(ties, 4)})

    print("\nPHONE COUNTER vs FAIR COUNTER (all clips):")
    for r in out_rows:
        print(f"  {r['model']:30} phone {pct(r['phone_counter_all_wer'])}  ->  fair {pct(r['all_wer'])}")

    # ---- save ----
    out_dir = args.results
    scores_path = os.path.join(out_dir, f"asr_fair_scores_{run}.csv")
    with open(scores_path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(out_rows[0].keys()))
        w.writeheader()
        w.writerows(out_rows)
    wins_path = os.path.join(out_dir, f"asr_fair_wins_{run}.csv")
    with open(wins_path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["group", "better", "worse", "share"])
        w.writeheader()
        w.writerows(wins)
    rows_path = os.path.join(out_dir, f"asr_fair_rows_{run}.csv")
    with open(rows_path, "w", encoding="utf-8", newline="") as f:
        header = ["key", "group", "said", "said_normalised"]
        for label in labels:
            header += [f"{label} | heard", f"{label} | normalised", f"{label} | errors"]
        w = csv.writer(f)
        w.writerow(header)
        for k in common:
            r0 = first[k]
            line = [k, r0["row"]["group"], r0["row"]["said"], r0["ref"]]
            for _, scored, _, _ in engines:
                line += [scored[k]["row"]["heard"], scored[k]["hyp"], scored[k]["errors"]]
            w.writerow(line)
    print(f"\nSaved: {scores_path}\n       {wins_path}\n       {rows_path}  (every clip, every model - check any one yourself)")


if __name__ == "__main__":
    main()
