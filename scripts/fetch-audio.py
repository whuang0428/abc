#!/usr/bin/env python3
"""Fetch the game's fixed, openly licensed pronunciation recordings.

Uses curl's verified TLS connection (no Python packages or disabled TLS checks).
Downloads only originals declared by Wikimedia Commons, verifies their container,
and writes a source/attribution manifest. No runtime speech service is needed.
"""

from email.utils import parsedate_to_datetime
from hashlib import sha256
from html import unescape
import argparse
import io
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import time
from urllib.parse import urlencode, urlsplit
import wave

ROOT = Path(__file__).resolve().parents[1]
WORDS = """cat dog rabbit fish duck cow pig sheep horse panda apple banana pear grape peach mango lemon strawberry watermelon pineapple red blue yellow green pink orange purple brown black white
bread rice egg milk water juice cake cheese soup noodles
head eye ear nose mouth hand arm leg foot hair
shirt coat dress skirt hat shoe sock pants sweater glove
book pen pencil bag desk chair ruler glue paper crayon
bed door window table lamp sofa clock cup key phone
car bus bike train plane boat ship truck taxi van
sun moon star cloud rain snow tree flower leaf river
one two three four five six seven eight nine ten
eat drink run walk jump sit sleep read write swim""".split()
OVERRIDES = {
    "lemon": "LL-Q1860 (eng)-Simplificationalizer-lemon.wav",
    "pink": "LL-Q1860 (eng)-Grendelkhan-pink.wav",
    "orange": "LL-Q1860 (eng)-Aquild-orange.wav",
    "black": "En-Black.ogg",
}


def get(url: str) -> bytes:
    cooldown = Path(tempfile.gettempdir()) / f"word-garden-audio-{sha256(str(ROOT).encode()).hexdigest()[:12]}.json"
    if cooldown.exists():
        retry_at = json.loads(cooldown.read_text())["retryAt"]
        if time.time() < retry_at:
            raise RuntimeError(f"Wikimedia rate limit: wait at least {int(retry_at - time.time()) + 1} seconds before rerunning.")
    with tempfile.TemporaryDirectory(prefix="word-garden-audio-") as temporary:
        headers = Path(temporary) / "headers"
        body = Path(temporary) / "body"
        result = subprocess.run([
            "curl", "--location", "--silent", "--show-error", "--max-time", "45",
            "--user-agent", "WordGardenAssetFetcher/2.0 (https://github.com/whuang0428/abc; educational game asset sync)",
            "--dump-header", str(headers), "--output", str(body),
            "--write-out", "%{http_code}", url,
        ], capture_output=True)
        header_text = headers.read_text(errors="replace") if headers.exists() else ""
        status = result.stdout.decode(errors="replace").strip()
        if status == "429" or re.search(r"HTTP/[^ ]+ 429", header_text):
            diagnostics = Path(tempfile.gettempdir()) / f"word-garden-audio-rate-limit-{int(time.time())}"
            diagnostics.with_suffix(".headers").write_text(header_text)
            if body.exists():
                diagnostics.with_suffix(".body").write_bytes(body.read_bytes())
            print(f"Rate-limit response preserved: {diagnostics}.headers", flush=True)
            for name, value in re.findall(r"(?im)^(retry-after|(?:x-)?ratelimit[\w-]*):\s*([^\r\n]+)", header_text):
                print(f"{name}: {value}", flush=True)
            retry = re.search(r"(?im)^retry-after:\s*([^\r\n]+)", header_text)
            seconds = 600
            if retry:
                value = retry.group(1).strip()
                if value.isdigit():
                    seconds = int(value)
                else:
                    try:
                        seconds = max(0, int(parsedate_to_datetime(value).timestamp() - time.time()) + 1)
                    except (ValueError, TypeError, OverflowError):
                        pass
            cooldown.write_text(json.dumps({"retryAt": time.time() + seconds}))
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


def synthetic_record(record: dict, output: Path) -> dict:
    """Refresh actual file checks while preserving honest generation provenance."""
    word = record["word"]
    file = record["file"]
    extension = Path(file).suffix.lower()
    if extension not in {".ogg", ".wav"} or file != f"audio/{word}{extension}":
        raise ValueError(f"Unexpected generated audio path: {word}")
    generation = record["generation"]
    required = {"model", "revision", "modelFile", "modelSha256", "voice", "voiceFile",
                "voiceSha256", "locale", "runtime", "text", "phonemes", "speed",
                "sampleRate", "generatedAt", "inputMode", "sourceWavSha256"}
    if not required.issubset(generation) or any(generation[k] in (None, "") for k in required):
        raise ValueError(f"Incomplete synthesis provenance: {word}")
    if generation["locale"] != "en-US" or generation["text"] != word:
        raise ValueError(f"Incorrect synthesis language/text: {word}")
    if generation["model"] != "onnx-community/Kokoro-82M-v1.0-ONNX":
        raise ValueError(f"Review a new model's licensing before using it: {generation['model']}")
    if not re.fullmatch(r"[a-f0-9]{40}", generation["revision"]):
        raise ValueError(f"Expected a pinned model revision: {word}")
    for key in ("modelSha256", "voiceSha256", "sourceWavSha256"):
        if not re.fullmatch(r"[a-f0-9]{64}", generation[key]):
            raise ValueError(f"Expected a real {key}: {word}")
    data = (output / Path(file).name).read_bytes()
    seconds = duration(data, extension)
    if not 0.15 <= seconds <= 8:
        raise ValueError(f"Unexpected generated pronunciation duration: {word}: {seconds}")
    result = {
        "word": word, "file": file, "synthetic": True, "sourceKind": "local-synthesis",
        "source": f"https://huggingface.co/{generation['model']}",
        "author": "Local synthesis with Kokoro-82M (hexgrad; ONNX Community conversion)",
        "license": "Apache-2.0 (model)",
        "licenseUrl": "https://www.apache.org/licenses/LICENSE-2.0",
        "modelLicenseUrl": f"https://huggingface.co/{generation['model']}",
        "outputUsage": "Locally generated for this project. Apache-2.0 applies to model weights; no CC0 or Commons license is claimed for the generated output.",
        "description": f"Fixed American English synthesized pronunciation of {word}; no runtime TTS service is used.",
        "bytes": len(data), "durationSeconds": seconds, "sha256": sha256(data).hexdigest(),
        "fileVerified": True, "downloadVerified": False,
        "listeningReview": record.get("listeningReview", "pending; synthesis phoneme and container checks do not verify pronunciation by listening"),
        "generation": generation,
        "modifications": "Locally synthesized and encoded as a fixed audio asset; see generation/encoding metadata.",
        "pronunciationReference": f"https://en.wiktionary.org/wiki/{word}#Pronunciation",
    }
    for key in ("encoding", "waveformCheck", "pronunciationVerification", "sampleListeningReview"):
        if key in record:
            result[key] = record[key]
    if word == "read":
        phonemes = generation["phonemes"]
        if "i" not in phonemes or "ɛ" in phonemes:
            raise ValueError("read synthesis must explicitly use present-tense /ɹid/ phonemes")
        result["pronunciationEvidence"] = {
            "source": "https://en.wiktionary.org/wiki/read#Pronunciation",
            "ipa": "/ɹid/",
            "note": f"read (present tense) explicitly supplied to synthesis as {phonemes}; this records generation input, not a claim of completed listening review.",
        }
    print(f"{word}: {len(data)} bytes, {seconds}s, local synthesis (model Apache-2.0)", flush=True)
    return result


def cached_original(word: str, title: str, info: dict, cache: Path, delay: float) -> bytes:
    """Cache a verified Commons response; never reuse a game file as an original."""
    original_url = info["url"].split("?", 1)[0]
    if urlsplit(original_url).hostname != "upload.wikimedia.org":
        raise ValueError(f"Unexpected original file host for {word}")
    extension = Path(urlsplit(original_url).path).suffix.lower()
    if extension not in {".ogg", ".wav"}:
        raise ValueError(f"Unsupported original audio format for {word}: {extension}")
    audio = cache / f"{word}{extension}"
    receipt_path = cache / f"{word}{extension}.json"
    expected = {"word": word, "originalTitle": title, "download": original_url,
                "source": info["descriptionurl"]}
    if receipt_path.exists():
        receipt = json.loads(receipt_path.read_text())
        if any(receipt.get(key) != value for key, value in expected.items()):
            raise ValueError(f"Cached source changed for {word}; use a new --replacement-cache directory")
        data = audio.read_bytes()
        if receipt.get("sha256") != sha256(data).hexdigest() or receipt.get("bytes") != len(data):
            raise ValueError(f"Cached original failed SHA-256 verification: {word}")
        print(f"Using cached original: {word}", flush=True)
    else:
        time.sleep(delay)
        data = get(original_url)
        seconds = duration(data, extension)
        if not 0.15 <= seconds <= 8:
            raise ValueError(f"Unexpected pronunciation duration for {word}: {seconds}")
        cache.mkdir(parents=True, exist_ok=True)
        temporary = audio.with_suffix(audio.suffix + ".part")
        temporary.write_bytes(data)
        temporary.replace(audio)
        receipt = {**expected, "sha256": sha256(data).hexdigest(), "bytes": len(data),
                   "durationSeconds": seconds, "fetchedAt": int(time.time())}
        temporary = receipt_path.with_suffix(receipt_path.suffix + ".part")
        temporary.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n")
        temporary.replace(receipt_path)
        print(f"Cached original: {word} ({len(data)} bytes)", flush=True)
    seconds = duration(data, extension)
    if not 0.15 <= seconds <= 8 or receipt.get("durationSeconds") != seconds:
        raise ValueError(f"Cached original has invalid duration: {word}")
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata-only", action="store_true", help="Regenerate attribution from cached metadata; do not download missing recordings.")
    parser.add_argument("--refresh-metadata", action="store_true", help="Refresh the selected Commons source metadata before downloading.")
    parser.add_argument("--download-delay", type=float, default=15, help="Seconds between new audio downloads (default: 15).")
    parser.add_argument("--replace-synthetic", action="store_true", help="Replace every synthesized asset with its cached Commons source selection, staging all downloads before changing the game files.")
    parser.add_argument("--replacement-cache", type=Path, default=Path("/private/tmp" if Path("/private/tmp").is_dir() else tempfile.gettempdir()) / f"word-garden-original-audio-{sha256(str(ROOT).encode()).hexdigest()[:12]}", help="Persistent original-audio download cache with URL/SHA-256 receipts (used by --replace-synthetic).")
    args = parser.parse_args()
    if not math.isfinite(args.download_delay) or args.download_delay < 0:
        parser.error("--download-delay must be finite and non-negative")
    if args.replace_synthetic and (args.metadata_only or args.refresh_metadata):
        parser.error("--replace-synthetic uses cached source metadata and cannot be combined with --metadata-only or --refresh-metadata")
    titles = {word: "File:" + OVERRIDES.get(word, f"En-us-{word}.ogg") for word in WORDS}
    output = ROOT / "public" / "audio"
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "sources.json"
    previous = json.loads(manifest_path.read_text()) if manifest_path.exists() else []
    synthetic = {item["word"]: item for item in previous if item.get("synthetic") is True}
    synthesis_path = output / "synthetic-metadata.json"
    if synthesis_path.exists():
        for item in json.loads(synthesis_path.read_text()):
            if item.get("synthetic") is not True or item["word"] not in WORDS:
                raise ValueError("Invalid synthesis provenance record")
            protected = next((old for old in previous if old["word"] == item["word"] and old.get("downloadVerified") and not old.get("synthetic")), None)
            if protected:
                raise ValueError(f"Refusing to replace an existing original recording: {item['word']}")
            synthetic[item["word"]] = item
    # Snapshot the published files before lengthy downloads. A concurrent edit
    # must stop replacement rather than silently overwriting someone else's work.
    snapshot = {}
    if args.replace_synthetic:
        if set(synthetic) - {record["word"] for record in previous}:
            raise ValueError("Replacement requires every synthesized asset in sources.json")
        for path in (manifest_path, synthesis_path):
            snapshot[path] = sha256(path.read_bytes()).hexdigest() if path.exists() else None
        for record in previous:
            path = ROOT / "public" / record["file"]
            if path.parent != output or path.stem != record["word"]:
                raise ValueError(f"Unexpected existing audio path: {record['word']}")
            digest = sha256(path.read_bytes()).hexdigest()
            if digest != record["sha256"]:
                raise ValueError(f"Existing audio differs from its manifest: {record['word']}")
            snapshot[path] = digest
        if args.replacement_cache.resolve().is_relative_to((ROOT / "public").resolve()):
            parser.error("--replacement-cache must be outside public so incomplete downloads are not published")
    metadata_path = output / "source-metadata.json"
    selected = json.loads(metadata_path.read_text())["sources"] if metadata_path.exists() else {}
    missing = [word for word, title in titles.items()
               if word not in synthetic and (args.refresh_metadata or selected.get(word, {}).get("title") != title)]
    if args.replace_synthetic:
        missing_sources = [word for word, title in titles.items()
                           if selected.get(word, {}).get("title") != title
                           or not selected.get(word, {}).get("imageinfo")]
        if missing_sources:
            raise ValueError(f"Replacement requires cached Commons metadata for: {', '.join(missing_sources)}")
        snapshot[metadata_path] = sha256(metadata_path.read_bytes()).hexdigest()
    # Anonymous Commons queries accept at most 50 titles; leave room and persist
    # each successful batch so a later rate limit never discards downloaded work.
    for start in range(0, len(missing), 45):
        batch = missing[start:start + 45]
        query = urlencode({"action": "query", "format": "json", "prop": "imageinfo",
                           "iiprop": "url|extmetadata", "titles": "|".join(titles[w] for w in batch)})
        response = json.loads(get("https://commons.wikimedia.org/w/api.php?" + query))
        if "error" in response:
            raise ValueError(f"Commons metadata error: {response['error']}")
        received = {page["title"]: page for page in response["query"]["pages"].values()}
        for word in batch:
            page = received.get(titles[word])
            if not page or not page.get("imageinfo"):
                raise ValueError(f"No original recording found for {word}: {titles[word]}")
            selected[word] = page
        metadata_path.write_text(json.dumps({"sources": selected}, ensure_ascii=False, indent=2) + "\n")
        if start + 45 < len(missing):
            time.sleep(5)
    pages = {page["title"]: page for page in selected.values()}

    def download(word: str) -> dict:
        if word in synthetic and not args.replace_synthetic:
            return synthetic_record(synthetic[word], output)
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
        if args.replace_synthetic and word in synthetic:
            if synthetic[word]["file"] != f"audio/{local_file}":
                raise ValueError(f"Replacement would change the course audio path: {word}")
            data = cached_original(word, title, info, args.replacement_cache, args.download_delay)
        elif existing.exists():
            data = existing.read_bytes()
        elif args.metadata_only:
            data = None
        else:
            time.sleep(args.download_delay)
            data = get(original_url)
        seconds = duration(data, extension) if data is not None else None
        if seconds is not None and not 0.15 <= seconds <= 8:
            raise ValueError(f"Unexpected pronunciation duration for {word}: {seconds}")
        if data is not None and not existing.exists() and not args.replace_synthetic:
            (output / local_file).write_bytes(data)
        artist = plain(meta.get("Artist", {}).get("value", ""))
        if word == "fish":
            artist = "Dvortygirl (recorded 13 August 2005; source page text)"
        record = {
            "word": word, "file": f"audio/{local_file}", "originalTitle": title,
            "synthetic": False, "sourceKind": "human-recording",
            "source": info["descriptionurl"], "download": original_url,
            "author": artist, "license": license_name,
            "licenseUrl": meta.get("LicenseUrl", {}).get("value", "https://commons.wikimedia.org/wiki/Commons:Public_domain").replace("http://creativecommons.org/", "https://creativecommons.org/", 1),
            "description": plain(meta.get("ImageDescription", {}).get("value", "")),
            "bytes": len(data) if data is not None else None, "durationSeconds": seconds,
            "sha256": sha256(data).hexdigest() if data is not None else None,
            "fileVerified": data is not None, "downloadVerified": data is not None,
            "listeningReview": "pending; container and provenance checks do not verify pronunciation",
            "modifications": "None; original audio bytes retained, local filename changed.",
            "pronunciationReference": f"https://en.wiktionary.org/wiki/{word}#Pronunciation",
        }
        if data is not None and extension == ".wav" and struct.unpack_from("<I", data, 4)[0] != len(data) - 8:
            record["containerNote"] = "Original Commons RIFF total-size field is four bytes short; the complete PCM data chunk and original bytes are retained. See check-content-assets.py for exact source-hash exceptions."
        if word == "read":
            record["pronunciationEvidence"] = {
                "source": "https://en.wiktionary.org/wiki/File:en-us-read.ogg",
                "note": "Upload history dated 2005-09-18 explicitly identifies read (present).",
                "ipa": "/ɹid/",
            }
        print(f"{word}: {len(data) if data is not None else 'not downloaded'} bytes, {seconds}s, {license_name}", flush=True)
        return record

    manifest = [download(word) for word in WORDS]
    if args.replace_synthetic:
        replacements = {}
        for record in manifest:
            if record["word"] in synthetic:
                target = ROOT / "public" / record["file"]
                data = (args.replacement_cache / target.name).read_bytes()
                if sha256(data).hexdigest() != record["sha256"]:
                    raise ValueError(f"Cached audio changed during download: {record['word']}")
                replacements[target] = data
        for path, digest in snapshot.items():
            current = sha256(path.read_bytes()).hexdigest() if path.exists() else None
            if current != digest:
                raise ValueError(f"File changed during download; no replacements applied: {path}")
        # All downloads and records are now validated. Keep the previous assets
        # and manifests in the cache as well as in Git for recovery.
        backup = args.replacement_cache / "replaced-synthesis"
        backup.mkdir(parents=True, exist_ok=True)
        for path in (manifest_path, synthesis_path):
            if path.exists():
                target = backup / f"{sha256(path.read_bytes()).hexdigest()}-{path.name}"
                if not target.exists():
                    target.write_bytes(path.read_bytes())
        for target, data in replacements.items():
            if target.exists():
                old = target.read_bytes()
                saved = backup / f"{sha256(old).hexdigest()}-{target.name}"
                if not saved.exists():
                    saved.write_bytes(old)
            temporary = target.with_suffix(target.suffix + ".part")
            temporary.write_bytes(data)
            temporary.replace(target)
        synthesis_path.write_text("[]\n")
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    has_synthesis = any(record.get("synthetic") for record in manifest)
    introduction = ([
        "本游戏混合使用开放许可真人录音与本地预生成的固定美式合成发音；浏览器内不运行语音合成模型，也不调用实时语音服务。",
        "合成音频由本项目使用 Kokoro-82M 本地生成，并明确标为 synthetic。Apache-2.0 是模型权重许可，不把它冒称为 Commons 录音许可，也不替输出另作 CC0 承诺。模型、精确版本、声音、输入音素、生成及编码信息见逐词清单。",
    ] if has_synthesis else [
        "本游戏全部单词发音使用开放许可真人录音，作为固定音频随网站托管；不使用合成发音或实时语音服务。",
    ])
    rows = ["# 素材来源与许可", "", "## 单词发音", "",
            *introduction,
            "真人录音来自 Wikimedia Commons，保留原始音频字节，仅改变本地文件名；未裁剪或变声，每个文件继续使用其原始许可。",
            "机器核查包括：来源与许可元数据、音频容器、时长及 SHA-256；这不等同于已完成逐词人工听审。",
            "完整下载地址、文件名、校验值和时长见 `audio/sources.json`。",
            "原有 lemon、pink、orange 的 Commons WAV 总长度头比实际文件少 4 字节，PCM 数据块完整；保持原始字节，校验脚本按三个固定 SHA-256 明确记录例外。", "",
            "| 单词 | 作者 | 来源 | 许可 |", "| --- | --- | --- | --- |"]
    for record in manifest:
        author = record["author"].replace("|", "\\|")
        label = "Kokoro fixed synthesis" if record.get("synthetic") else record["originalTitle"]
        rows.append(f'| {record["word"]} | {author} | [{label}]({record["source"]}) | [{record["license"]}]({record["licenseUrl"]}) |')
    rows += ["", "## 音标", "",
             "词条使用美式英语宽式 IPA；对照各词 Wiktionary 的英语发音段落与所选录音。",
             "lemon 的录音标注为 New Jersey；orange 采用 Aquild 的 Pacific Northwest 录音及 /ˈoɹəndʒ/ 读法；black 的录音在 Wiktionary 标注为 US。",
             "pink 使用 Grendelkhan 的英语录音，独立地区口音核验仍需听审；其 /pɪŋk/ 是通行的英美宽式标音。",
             ("read 使用现在时 /ɹid/；合成音频以显式输入音素固定读法，记录在 generation.phonemes。"
              if next(record for record in manifest if record["word"] == "read").get("synthetic") else
              "read 使用现在时 /ɹid/；所选真人录音上传历史明确标注 read (present)。此前合成样例的试听结论不适用于替换后的真人文件。"),
             ("真人录音的美式口音依据来源元数据；合成部分采用模型标注为美式的声线，并保留输入音素。逐词发音与真实设备播放仍需听审。"
              if has_synthesis else "真人录音的美式口音依据来源元数据；逐词发音与真实设备播放仍需听审。"),
             "音标用于辅助展示，不声称儿童已掌握音标。", "",
             "## 原创图像", "", "单词像素插图与图鉴成长标志由本项目绘制。V3.0 的森林、植物、僵尸、道具与主题装饰由 OpenAI 图像工具根据本项目原创概念图生成，按游戏尺寸打包为 WebP。", ""]
    (ROOT / "public" / "ASSET-LICENSES.md").write_text("\n".join(rows))
    print(f"Verified {sum(r['fileVerified'] for r in manifest)}/{len(manifest)} audio files ({sum(bool(r.get('synthetic')) for r in manifest)} synthesized), {sum(r['bytes'] or 0 for r in manifest)} total bytes.")


if __name__ == "__main__":
    main()
