"""Reproduce the retrieval study in docs/SMART_CITY_PRODUCT_SPEC.md.

Usage: python research/check_passage_search.py corpus.jsonl dev_questions.jsonl
Both files come from the pinned public dataset. Standard-library Python only.
This is a batch diagnostic without answer generation. Each search uses only
the question text. Keeping postings only for terms used by the batch leaves
all document lengths, document frequencies of query terms, and ranks intact.
"""

import argparse
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path


CYRILLIC = "абвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюяә"
LATIN = "a b v g ğ d e io j z i i k q l m n ñ o ö p r s t u ū ü f h h ts ch ş şş _ y ı _ e iu ia ä".split()
TRANSLITERATE = str.maketrans(dict(zip(CYRILLIC, (s if s != "_" else "" for s in LATIN), strict=True)))
WORDS = re.compile(r"[^\W_]+")
SCENARIOS = [
    ("holiday", "Мереке күні жұмыс істедім. Оның орнына басқа демалыс күнін таңдай аламын ба? Ақшалай төлемді таңдасам, ең төменгі мөлшері қанша?"),
    ("marriage", "Некені тіркеуге екеуміз де келуіміз керек пе? Әрқайсымыз өз тегімізді сақтай аламыз ба?"),
]
SCENARIO_REFERENCES = {
    "holiday": ("K1500000414:85", "K1500000414:109"),
    "marriage": ("K1100000518:13", "K1100000518:31"),
}


def load_rows(path):
    with path.open(encoding="utf-8-sig") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def uses_latin(text):
    letters = [letter for letter in text if letter.isalpha()]
    return bool(letters) and sum(ord(letter) < 592 for letter in letters) > len(letters) / 2


def tokenize(text, latin):
    text = text.lower()
    if latin:
        text = text.translate(TRANSLITERATE)
    return [word[:6] for word in WORDS.findall(text)]


def rank_batch(corpus, questions):
    ranked = [None] * len(questions)
    for latin in (False, True):
        queries = [(i, tokenize(q, latin)) for i, q in enumerate(questions) if uses_latin(q) == latin]
        if not queries:
            continue
        vocabulary = {word for _, query in queries for word in query}
        postings = defaultdict(list)
        lengths, article_numbers = [], []
        for article_number, article in enumerate(corpus):
            title = tokenize(article["title"], latin)
            body = tokenize(article["text"], latin)
            for start in range(0, max(1, len(body)), 80):
                window = title + body[start : start + 100]
                window_number = len(lengths)
                lengths.append(len(window))
                article_numbers.append(article_number)
                for word, count in Counter(word for word in window if word in vocabulary).items():
                    postings[word].append((window_number, count))
                if start + 100 >= len(body):
                    break
        window_count = len(lengths)
        mean_length = sum(lengths) / window_count
        for index, query in queries:
            scores = defaultdict(float)
            for word in sorted(set(query)):
                hits = postings[word]
                idf = math.log1p((window_count - len(hits) + 0.5) / (len(hits) + 0.5))
                for window_number, frequency in hits:
                    normalizer = 0.9 * (0.6 + 0.4 * lengths[window_number] / mean_length)
                    scores[window_number] += idf * frequency * 1.9 / (frequency + normalizer)
            best = {}
            for window_number, score in scores.items():
                article_number = article_numbers[window_number]
                best[article_number] = max(best.get(article_number, 0), score)
            order = sorted(best, key=lambda number: (-best[number], number))
            ranked[index] = [corpus[number]["doc_id"] for number in order[:10]]
    return ranked


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("questions", type=Path)
    args = parser.parse_args()
    corpus, rows = load_rows(args.corpus), load_rows(args.questions)
    queries = [row["question"] for row in rows] + [text for _, text in SCENARIOS]
    ranked = rank_batch(corpus, queries)
    # Evaluation starts only after every query has received its independent ranking.
    hit, complete = {}, {}
    for row, result in zip(rows, ranked):
        reference = set(row["gold_articles"])
        hit[row["id"]] = bool(reference.intersection(result[:5]))
        complete[row["id"]] = reference.issubset(result[:5])
    noisy = [row for row in rows if row.get("noise_type")]
    for label in ("all", "lat", "nokz", "typo"):
        group = [row["id"] for row in noisy if label == "all" or row["noise_type"] == label]
        pair_hits = sum(hit[key] and hit[key.split("_")[0]] for key in group)
        print(f"Pairs {label}: {pair_hits}/{len(group)}")
    complex_questions = [row["id"] for row in rows if row["level"] == "complex"]
    print(f"All sources, complex: {sum(complete[key] for key in complex_questions)}/{len(complex_questions)}")
    print(f"Any source, all inputs: {sum(hit.values())}/{len(rows)}")
    for (label, _), result in zip(SCENARIOS, ranked[len(rows):], strict=True):
        positions = {key: result.index(key) + 1 if key in result else ">10" for key in SCENARIO_REFERENCES[label]}
        print(label, positions)


if __name__ == "__main__":
    main()
