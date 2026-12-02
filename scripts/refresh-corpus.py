#!/usr/bin/env python3
"""Build the offline word list from EDRDG's compressed XML releases."""
import argparse
import gzip
import hashlib
import json
import os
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
LANG = "{http://www.w3.org/XML/1998/namespace}lang"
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


def add_details(details, meanings, origins):
    for meaning in meanings:
        if meaning and meaning not in details["meanings"]:
            details["meanings"].append(meaning)
    for origin in origins:
        if origin not in details["origins"]:
            details["origins"].append(origin)


def glosses(nodes):
    return list(dict.fromkeys(
        node.text.strip() for node in nodes
        if node.get(LANG, "eng") == "eng" and node.text and node.text.strip()
    ))


def word_senses(entry, senses, word):
    # Match spelling- and reading-restricted senses to this particular form.
    written = bool(entry.findall("k_ele"))
    readings = {
        reading.findtext("reb") for reading in entry.findall("r_ele")
        if (not written and spelling(reading.findtext("reb")) == word)
        or (written and (not reading.findall("re_restr")
                         or any(spelling(part.text) == word for part in reading.findall("re_restr"))))
    }
    for sense in senses:
        spellings = sense.findall("stagk")
        restricted_readings = sense.findall("stagr")
        if spellings and not any(spelling(part.text) == word for part in spellings):
            continue
        if restricted_readings and not any(part.text in readings for part in restricted_readings):
            continue
        yield sense


def word_origin(node):
    origin = {"language": node.get(LANG, "eng")}
    if node.text and node.text.strip():
        origin["word"] = node.text.strip()
    if node.get("ls_type") == "part":
        origin["partial"] = True
    if node.get("ls_wasei") == "y":
        origin["wasei"] = True
    return origin


def build(cache):
    groups = defaultdict(dict)
    details_by_group = defaultdict(dict)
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
                details = details_by_group[bucket].setdefault(word, {"meanings": [], "origins": []})
                if name == "JMnedict":
                    translations = (glosses(trans.findall("trans_det")) for trans in entry.findall("trans")
                                    if any(part.text in ({"place name"} if topic == "地名"
                                           else {"full name of a particular person", "surname"})
                                           for part in trans.findall("name_type")))
                    add_details(details, translations, [])
                else:
                    relevant = list(word_senses(entry, senses, word))
                    add_details(details, (glosses(sense.findall("gloss")) for sense in relevant),
                                (word_origin(node) for sense in relevant for node in sense.findall("lsource")))

    words = set()
    counts = Counter()
    details = {}
    for topic, maximum in TARGETS.items():
        candidates = sorted(groups[topic], key=lambda word: (groups[topic][word], stable_key(word)))
        selected = [word for word in candidates if word not in words][:maximum]
        words.update(selected)
        for word in selected:
            entry = details_by_group[topic][word]
            details[word] = {"category": topic, **{key: value for key, value in entry.items() if value}}
        counts[topic] = len(selected)
    if len(words) < 4000 or any(not counts[topic] for topic in TARGETS):
        raise ValueError(f"Unexpected corpus size or coverage: {len(words)} entries, {dict(counts)}")
    print(f"{len(words)} training entries, {len(excluded)} spellings excluded from novel words")
    print(dict(counts))
    return {"words": sorted(words), "excluded": sorted(excluded - words),
            "counts": dict(counts), "details": dict(sorted(details.items())), "updated": min(source["date"] for source in sources),
            "sources": sources}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, help="Read a previously verified pair of gzip archives")
    parser.add_argument("--output", type=Path, default=Path("public/lexicon.json"))
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        cache = args.cache or Path(tmp)
        if not args.cache:
            try:
                for filename in FILES.values():
                    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                                    "--retry", "2", "--connect-timeout", "12", "--max-time", "90",
                                    BASE_URL + filename, "--output", str(cache / filename)], check=True)
            except subprocess.CalledProcessError:
                is_site_release = os.environ.get("GITHUB_EVENT_NAME") in {"push", "workflow_dispatch"}
                if not is_site_release or not args.output.is_file():
                    raise
                print("::warning::EDRDG download failed. Using the checked-in corpus snapshot for this release.")
                return
        result = build(cache)
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
