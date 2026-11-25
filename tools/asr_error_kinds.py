"""tools/asr_error_kinds.py - which KINDS of word mistakes did the speech model make? (25 Nov 2026)

Reads the fair-scored rows written by tools/asr_score.py (both texts already passed through
OpenAI Whisper's English normaliser), lines up each correct sentence with the model's words
(the same edit distance as WER) and counts every swapped / missing / extra word.

Run on the PC (from the SenseAgent folder):
    python tools/asr_error_kinds.py evidence/module1/asr_fair_rows_2026-11-22T17-28-33.csv

Result on the 916 Svarah clips (Parakeet): 483 different kinds of swapped word, 92% of them seen
only once; the 20 most common kinds cover only 10% -> a "long tail" (see Module1_Final_Results).
"""
import collections
import csv
import sys

MODEL = 'NVIDIA Parakeet v3'


def align(ref, hyp):
    """Smallest set of word changes turning ref into hyp: list of (kind, said, heard)."""
    n, m = len(ref), len(hyp)
    d = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        d[i][0] = i
    for j in range(m + 1):
        d[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]))
    i, j, ops = n, m, []
    while i > 0 or j > 0:
        if i > 0 and j > 0 and d[i][j] == d[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]):
            if ref[i - 1] != hyp[j - 1]:
                ops.append(('swap', ref[i - 1], hyp[j - 1]))
            i, j = i - 1, j - 1
        elif i > 0 and d[i][j] == d[i - 1][j] + 1:
            ops.append(('missing', ref[i - 1], ''))
            i -= 1
        else:
            ops.append(('extra', '', hyp[j - 1]))
            j -= 1
    return ops


def main(path):
    rows = [r for r in csv.DictReader(open(path, encoding='utf-8')) if r['group'] == 'public']
    swaps, missing, extra = collections.Counter(), collections.Counter(), collections.Counter()
    words = errors = 0
    for r in rows:
        ref = r['said_normalised'].split()
        hyp = r[f'{MODEL} | normalised'].split()
        words += len(ref)
        for kind, said, heard in align(ref, hyp):
            errors += 1
            if kind == 'swap':
                swaps[(said, heard)] += 1
            elif kind == 'missing':
                missing[said] += 1
            else:
                extra[heard] += 1
    total_swaps = sum(swaps.values())
    counts = sorted(swaps.values(), reverse=True)
    once = sum(1 for c in counts if c == 1)
    print(f'clips {len(rows)}, words {words}, mistakes {errors} (WER {100 * errors / words:.1f}%)')
    print(f'swapped {total_swaps}, missing {sum(missing.values())}, extra {sum(extra.values())}')
    print(f'different kinds of swap: {len(swaps)}; seen only once: {once} ({100 * once / len(swaps):.0f}%)')
    print(f'share of swaps covered by the 20 most common kinds: {100 * sum(counts[:20]) / total_swaps:.0f}%')
    print('most common swaps:')
    for (said, heard), c in swaps.most_common(20):
        print(f'  {c:3d}  {said} -> {heard}')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'evidence/module1/asr_fair_rows_2026-11-22T17-28-33.csv')
