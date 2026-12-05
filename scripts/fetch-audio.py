#!/usr/bin/env python3
"""Fetch the game's fixed, openly licensed pronunciation recordings.

Uses curl's verified TLS connection (no Python packages or disabled TLS checks).
Downloads only originals declared by Wikimedia Commons, verifies their container,
and writes a source/attribution manifest. No runtime speech service is needed.
"""

from hashlib import sha256
from html import unescape
import argparse
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import time
from urllib.parse import urlencode, urlsplit
import wave

ROOT = Path(__file__).resolve().parents[1]
WORDS = "cat dog rabbit fish duck cow pig sheep horse panda apple banana pear grape peach mango lemon strawberry watermelon pineapple red blue yellow green pink orange purple brown black white".split()
OVERRIDES = {
    "lemon": "LL-Q1860 (eng)-Simplificationalizer-lemon.wav",
    "pink": "LL-Q1860 (eng)-Grendelkhan-pink.wav",
    "orange": "LL-Q1860 (eng)-Aquild-orange.wav",
    "black": "En-Black.ogg",
}


def get(url: str) -> bytes:
    with tempfile.TemporaryDirectory(prefix="word-garden-audio-") as temporary:
        headers = Path(temporary) / "headers"
        body = Path(temporary) / "body"
        result = subprocess.run([
            "curl", "--location", "--silent", "--show-error", "--max-time", "45",
            "--dump-header", str(headers), "--output", str(body),
            "--write-out", "%{http_code}", url,
        ], capture_output=True)
        header_text = headers.read_text(errors="replace") if headers.exists() else ""
        status = result.stdout.decode(errors="replace").strip()
        if status == "429" or re.search(r"HTTP/[^ ]+ 429", header_text):
            retry = re.search(r"(?im)^retry-after:\s*(\d+)", header_text)
            seconds = retry.group(1) if retry else "600"
            raise RuntimeError(f"Wikimedia rate limit: wait at least {seconds} seconds before rerunning. Existing audio is cached; no immediate retry is performed.")
        if result.returncode or status != "200":
            raise RuntimeError(f"Download failed (HTTP {status}, curl {result.returncode}): {url}")
        return body.read_bytes()


def plain(value: str) -> str:
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", value)).split())


def duration(data: bytes, extension: str) -> float:
    if extension == ".wav":
        if not data.startswith(b"RIFF") or data[8:12] != b"WAVE":
            raise ValueError("Expected a RIFF/WAVE audio file")
        with wave.open(io.BytesIO(data), "rb") as audio:
            return round(audio.getnframes() / audio.getframerate(), 3)
    if not data.startswith(b"OggS") or b"\x01vorbis" not in data[:512]:
        raise ValueError("Expected an Ogg Vorbis audio file")
    identification = data.index(b"\x01vorbis")
    rate = struct.unpack_from("<I", data, identification + 12)[0]
    offset = 0
    last_granule = 0
    while offset < len(data):
        if data[offset:offset + 4] != b"OggS":
            raise ValueError("Invalid Ogg page boundary")
        granule = struct.unpack_from("<Q", data, offset + 6)[0]
        segments = data[offset + 26]
        body_length = sum(data[offset + 27:offset + 27 + segments])
        if granule != 0xFFFFFFFFFFFFFFFF:
            last_granule = max(last_granule, granule)
        offset += 27 + segments + body_length
    if offset != len(data) or not rate:
        raise ValueError("Invalid Ogg stream length")
    return round(last_granule / rate, 3)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata-only", action="store_true", help="Regenerate attribution from cached metadata; do not download missing recordings.")
    parser.add_argument("--refresh-metadata", action="store_true", help="Refresh the selected Commons source metadata before downloading.")
    args = parser.parse_args()
    titles = {word: "File:" + OVERRIDES.get(word, f"En-us-{word}.ogg") for word in WORDS}
    output = ROOT / "public" / "audio"
    output.mkdir(parents=True, exist_ok=True)
    metadata_path = output / "source-metadata.json"
    if metadata_path.exists() and not args.refresh_metadata:
        selected = json.loads(metadata_path.read_text())["sources"]
        pages = {page["title"]: page for page in selected.values()}
    else:
        query = urlencode({"action": "query", "format": "json", "prop": "imageinfo",
                           "iiprop": "url|extmetadata", "titles": "|".join(titles.values())})
        response = json.loads(get("https://commons.wikimedia.org/w/api.php?" + query))
        pages = {page["title"]: page for page in response["query"]["pages"].values()}
        metadata_path.write_text(json.dumps({"sources": {w: pages[titles[w]] for w in WORDS}}, ensure_ascii=False, indent=2) + "\n")

    def download(word: str) -> dict:
        title = titles[word]
        page = pages[title]
        if not page.get("imageinfo"):
            raise ValueError(f"No original recording found for {word}: {title}")
        info = page["imageinfo"][0]
        meta = info.get("extmetadata", {})
        license_name = meta.get("LicenseShortName", {}).get("value", "")
        if license_name not in {"CC0", "Public domain", "CC BY-SA 3.0", "CC BY-SA 4.0", "CC BY 4.0"}:
            raise ValueError(f"Review the recording license before use: {word}: {license_name}")
        original_url = info["url"].split("?", 1)[0]
        if urlsplit(original_url).hostname != "upload.wikimedia.org":
            raise ValueError(f"Unexpected original file host for {word}")
        extension = Path(urlsplit(original_url).path).suffix.lower()
        if extension not in {".ogg", ".wav"}:
            raise ValueError(f"Unsupported original audio format for {word}: {extension}")
        local_file = f"{word}{extension}"
        existing = output / local_file
        if existing.exists():
            data = existing.read_bytes()
        elif args.metadata_only:
            data = None
        else:
            time.sleep(5)
            data = get(original_url)
        seconds = duration(data, extension) if data is not None else None
        if seconds is not None and not 0.15 <= seconds <= 8:
            raise ValueError(f"Unexpected pronunciation duration for {word}: {seconds}")
        if data is not None and not existing.exists():
            (output / local_file).write_bytes(data)
        artist = plain(meta.get("Artist", {}).get("value", ""))
        if word == "fish":
            artist = "Dvortygirl (recorded 13 August 2005; source page text)"
        record = {
            "word": word, "file": f"audio/{local_file}", "originalTitle": title,
            "source": info["descriptionurl"], "download": original_url,
            "author": artist, "license": license_name,
            "licenseUrl": meta.get("LicenseUrl", {}).get("value", "https://commons.wikimedia.org/wiki/Commons:Public_domain"),
            "description": plain(meta.get("ImageDescription", {}).get("value", "")),
            "bytes": len(data) if data is not None else None, "durationSeconds": seconds,
            "sha256": sha256(data).hexdigest() if data is not None else None,
            "downloadVerified": data is not None,
            "modifications": "None; original audio bytes retained, local filename changed.",
            "pronunciationReference": f"https://en.wiktionary.org/wiki/{word}#Pronunciation",
        }
        print(f"{word}: {len(data) if data is not None else 'not downloaded'} bytes, {seconds}s, {license_name}", flush=True)
        return record

    manifest = [download(word) for word in WORDS]
    (output / "sources.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    rows = ["# 素材来源与许可", "", "## 单词发音", "",
            "以下录音来自 Wikimedia Commons。保留原始音频字节，仅改变本地文件名；未裁剪或变声。每个文件继续使用其原始许可。",
            "机器核查包括：来源与许可元数据、音频容器、时长及 SHA-256；这不等同于已完成逐词人工听审。",
            "完整下载地址、文件名、校验值和时长见 `audio/sources.json`。", "",
            "| 单词 | 作者 | 来源 | 许可 |", "| --- | --- | --- | --- |"]
    for record in manifest:
        author = record["author"].replace("|", "\\|")
        rows.append(f'| {record["word"]} | {author} | [{record["originalTitle"]}]({record["source"]}) | [{record["license"]}]({record["licenseUrl"]}) |')
    rows += ["", "## 音标", "",
             "词条使用美式英语宽式 IPA；对照各词 Wiktionary 的英语发音段落与所选录音。",
             "lemon 的录音标注为 New Jersey；orange 采用 Aquild 的 Pacific Northwest 录音及 /ˈoɹəndʒ/ 读法；black 的录音在 Wiktionary 标注为 US。",
             "pink 使用 Grendelkhan 的英语录音，独立地区口音核验仍需听审；其 /pɪŋk/ 是通行的英美宽式标音。",
             "音标用于辅助展示，不声称儿童已掌握音标。", "",
             "## 原创图像", "", "游戏像素图像由本项目绘制，未复制植物大战僵尸原作素材。", ""]
    (ROOT / "public" / "ASSET-LICENSES.md").write_text("\n".join(rows))
    print(f"Verified {sum(r['downloadVerified'] for r in manifest)}/{len(manifest)} audio files, {sum(r['bytes'] or 0 for r in manifest)} total bytes.")


if __name__ == "__main__":
    main()
