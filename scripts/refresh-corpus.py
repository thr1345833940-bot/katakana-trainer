#!/usr/bin/env python3
"""Build the offline word list from EDRDG's compressed XML releases."""
import argparse
import gzip
import hashlib
import json
import re
import subprocess
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

BASE_URL = "https://www.edrdg.org/pub/Nihongo/"
FILES = {"JMdict": "JMdict_e.gz", "JMnedict": "JMnedict.xml.gz"}
PATTERN = re.compile(r"[ァ-ヺー]+(?:・[ァ-ヺー]+)*")
OLD = {"archaic", "obsolete term", "rare term", "historical term"}
TECH = {"computing", "Internet", "telecommunications", "technology", "engineering", "electronics"}
NEWS = {"politics", "economics", "finance", "business", "law", "stock market", "insurance"}
SCIENCE = {
    "botany", "zoology", "chemistry", "medicine", "biology", "physics", "astronomy",
    "anatomy", "biochemistry", "geology", "genetics", "microbiology", "ecology",
    "pharmacy", "paleontology", "food, cooking", "mathematics", "meteorology",
}
TARGETS = {"常用": 2200, "IT 与科技": 1600, "新闻与经济": 1300, "科学与动植物": 1700,
           "扩展外来语": 4200, "人名": 950, "地名": 950}


def spelling(value):
    text = unicodedata.normalize("NFKC", value or "")
    length = len(text.replace("・", ""))
    if 2 <= length <= 26 and PATTERN.fullmatch(text) and re.search(r"[ァ-ヺ]", text):
        if text[0] not in "ーッンァィゥェォャュョ" and "ーー" not in text:
            return text
    return None


def rank(priority):
    if not priority:
        return 100
    number = min((int(tag[2:]) for tag in priority if re.fullmatch(r"nf\d+", tag)), default=75)
    if {"news1", "ichi1", "spec1", "gai1"} & set(priority):
        return min(number, 20)
    return number


def entries(file):
    with gzip.open(file, "rb") as stream:
        root = None
        for event, elem in ET.iterparse(stream, events=("start", "end")):
            if root is None:
                root = elem
            if event == "end" and elem.tag == "entry":
                yield elem
                root.remove(elem)


def get_forms(entry):
    forms = entry.findall("./k_ele")
    if forms:
        return [(spelling(form.findtext("keb")), rank([p.text for p in form.findall("ke_pri")]))
                for form in forms if not form.findall("ke_inf")]
    return [(spelling(form.findtext("reb")), rank([p.text for p in form.findall("re_pri")]))
            for form in entry.findall("./r_ele") if not form.findall("re_inf")]


def stable_key(word):
    return hashlib.blake2b(word.encode(), digest_size=8).digest()


def build(cache):
    groups = defaultdict(dict)
    excluded = set()
    sources = []
    for name, filename in FILES.items():
        path = cache / filename
        with gzip.open(path, "rb") as stream:
            head = stream.read(90_000).decode("utf-8", errors="replace")
        date = re.search(r"created:\s*(\d{4}-\d{2}-\d{2})", head)
        if not date:
            raise ValueError(f"Missing release date in {filename}")
        sources.append({"name": name, "date": date[1],
                        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                        "url": BASE_URL + filename})
        for entry in entries(path):
            forms = [(word, priority) for word, priority in get_forms(entry) if word]
            if not forms:
                continue
            excluded.update(word for word, _ in forms)
            if name == "JMnedict":
                types = {x.text for x in entry.findall("./trans/name_type")}
                if "place name" in types:
                    topic = "地名"
                elif "full name of a particular person" in types or "surname" in types:
                    topic = "人名"
                else:
                    continue
            else:
                senses = entry.findall("sense")
                if not senses or all({m.text for m in s.findall("misc")} & OLD for s in senses):
                    continue
                fields = {x.text for x in entry.findall("./sense/field")}
                if fields & TECH:
                    topic = "IT 与科技"
                elif fields & NEWS:
                    topic = "新闻与经济"
                elif fields & SCIENCE:
                    topic = "科学与动植物"
                else:
                    topic = "扩展外来语"
            for word, priority in forms:
                bucket = "常用" if topic == "扩展外来语" and priority < 45 else topic
                groups[bucket][word] = min(priority, groups[bucket].get(word, 100))

    words = set()
    counts = Counter()
    for topic, maximum in TARGETS.items():
        candidates = sorted(groups[topic], key=lambda word: (groups[topic][word], stable_key(word)))
        selected = [word for word in candidates if word not in words][:maximum]
        words.update(selected)
        counts[topic] = len(selected)
    if len(words) < 4000 or any(not counts[topic] for topic in TARGETS):
        raise ValueError(f"Unexpected corpus size or coverage: {len(words)} entries, {dict(counts)}")
    print(f"{len(words)} training entries, {len(excluded)} spellings excluded from novel words")
    print(dict(counts))
    return {"words": sorted(words), "excluded": sorted(excluded - words),
            "counts": dict(counts), "updated": min(source["date"] for source in sources),
            "sources": sources}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, help="Read a previously verified pair of gzip archives")
    parser.add_argument("--output", type=Path, default=Path("public/lexicon.json"))
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        cache = args.cache or Path(tmp)
        if not args.cache:
            for filename in FILES.values():
                subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                                "--retry", "2", "--max-time", "90", BASE_URL + filename,
                                "--output", str(cache / filename)], check=True)
        result = build(cache)
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
