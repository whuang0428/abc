#!/usr/bin/env python3
"""Offline, repeatable checks for every word picture and recording.

Verifies curriculum coverage, source attribution, original container structure,
Ogg page CRCs, WAV frame lengths, duration, byte size and SHA-256. This deliberately
does not claim pronunciation/listening quality or real-device speaker output.
"""
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import io
import json
from pathlib import Path
import struct
from urllib.parse import urlsplit
import wave
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
spec = spec_from_file_location('fixed_audio', ROOT / 'scripts' / 'fetch-audio.py')
fetch = module_from_spec(spec)
spec.loader.exec_module(fetch)
ALLOWED_LICENSES = {'CC0', 'Public domain', 'CC BY-SA 3.0', 'CC BY-SA 4.0', 'CC BY 4.0'}
# These exact pre-existing Commons originals declare RIFF four bytes too short.
# Their data chunks are complete. Preserve the approved original bytes.
RIFF_SIZE_QUIRKS = {'c7d6bf68ecd645d48674b49bf5be6f97f2cc9f4ea3a06860959865b449e14a7d': 'lemon', '85f6e6063c864827f17153f5702f003831cd1e9bc84e90c96638c494d30a7d6e': 'pink', 'd214597a89ae1aa384e5d4da9c86bca738e27a7e2cefe4f0653231a9926bbe58': 'orange'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


CRC_TABLE = []
for number in range(256):
    value = number << 24
    for _ in range(8):
        value = ((value << 1) ^ (0x04C11DB7 if value & 0x80000000 else 0)) & 0xFFFFFFFF
    CRC_TABLE.append(value)


def ogg_crc(data):
    crc = 0
    for byte in data:
        crc = ((crc << 8) ^ CRC_TABLE[((crc >> 24) & 0xFF) ^ byte]) & 0xFFFFFFFF
    return crc


def verify_container(data, extension):
    seconds = fetch.duration(data, extension)
    require(0.15 <= seconds <= 8, f'Unexpected clip duration: {seconds}')
    if extension == '.wav':
        with wave.open(io.BytesIO(data), 'rb') as recording:
            require(recording.getcomptype() == 'NONE', 'Expected original PCM WAV')
            require(recording.getnchannels() in (1, 2), 'Unexpected WAV channel count')
            frame_bytes = recording.getnframes() * recording.getnchannels() * recording.getsampwidth()
        declared_size = struct.unpack_from('<I', data, 4)[0]
        quirk = sha256(data).hexdigest() in RIFF_SIZE_QUIRKS
        require(declared_size == len(data) - (12 if quirk else 8), 'Unexpected RIFF size mismatch')
        offset = 12
        found_data = False
        while offset + 8 <= len(data):
            kind = data[offset:offset + 4]
            length = struct.unpack_from('<I', data, offset + 4)[0]
            require(offset + 8 + length <= len(data), 'Truncated WAV chunk')
            if kind == b'data':
                require(length == frame_bytes, 'WAV frame count does not match data chunk')
                found_data = True
            offset += 8 + length + length % 2
        require(found_data and offset == len(data), 'Incomplete WAV data/chunk padding')
    else:
        offset = 0
        serial = None
        sequence = 0
        while offset < len(data):
            require(offset + 27 <= len(data), 'Truncated Ogg page header')
            require(data[offset:offset + 4] == b'OggS' and data[offset + 4] == 0, 'Unsupported Ogg page header')
            flags = data[offset + 5]
            require(flags & ~7 == 0, 'Invalid Ogg page flags')
            page_serial, page_number, checksum = struct.unpack_from('<III', data, offset + 14)
            if serial is None:
                serial = page_serial
                require(bool(flags & 2), 'Ogg recording must begin with BOS')
            require(page_serial == serial and page_number == sequence, 'Out-of-order or chained Ogg stream')
            segment_count = data[offset + 26]
            require(offset + 27 + segment_count <= len(data), 'Truncated Ogg lacing table')
            length = 27 + segment_count + sum(data[offset + 27:offset + 27 + segment_count])
            require(offset + length <= len(data), 'Truncated Ogg page body')
            page = bytearray(data[offset:offset + length])
            page[22:26] = b'\0' * 4
            require(ogg_crc(page) == checksum, f'Ogg CRC mismatch on page {sequence}')
            offset += length
            sequence += 1
        require(bool(flags & 4), 'Ogg recording must end with EOS')
        require(b'\x03vorbis' in data and b'\x05vorbis' in data, 'Missing Vorbis comment/setup headers')
    return seconds


def main():
    public = ROOT / 'public'
    manifest = json.loads((public / 'audio' / 'sources.json').read_text())
    metadata = json.loads((public / 'audio' / 'source-metadata.json').read_text())['sources']
    expected = set(fetch.WORDS)
    require(len(fetch.WORDS) == len(expected) == 120, 'Expected 120 unique curriculum IDs')
    require(len(manifest) == 120 and {item['word'] for item in manifest} == expected, 'Attribution must cover exactly 120 unique words')
    require(set(metadata) == expected, 'Original source metadata must cover all 120 words')
    word_pictures = public / 'assets' / 'words'
    require({path.stem for path in word_pictures.glob('*.svg')} == expected, 'Word pictures must match the curriculum exactly')
    total_bytes = 0
    for item in manifest:
        word = item['word']
        if item.get('synthetic') is True:
            generation = item['generation']
            require(item['sourceKind'] == 'local-synthesis', f'{word}: missing synthetic source kind')
            require(item['license'] == 'Apache-2.0 (model)' and item['outputUsage'].strip(), f'{word}: distinguish model license from generated output')
            require(item['source'] == f"https://huggingface.co/{generation['model']}", f'{word}: incorrect synthesis source')
            require(item['downloadVerified'] is False, f'{word}: synthesized audio is not an original download')
            require(generation['locale'] == 'en-US' and generation['text'] == word, f'{word}: incorrect generation locale/text')
            require(bool(generation['phonemes']) and generation['inputMode'] in ('phonemes', 'explicit-phonemes'), f'{word}: missing explicit synthesis phonemes')
            require(len(generation['revision']) == 40 and all(c in '0123456789abcdef' for c in generation['revision']), f'{word}: unpinned model revision')
            for key in ['modelSha256', 'voiceSha256', 'sourceWavSha256']:
                require(len(generation[key]) == 64 and all(c in '0123456789abcdef' for c in generation[key]), f'{word}: missing real generation hashes')
            require(bool(generation['voice']) and bool(generation['runtime']), f'{word}: incomplete voice/runtime provenance')
            extension = Path(item['file']).suffix.lower()
        else:
            source = metadata[word]
            info = source['imageinfo'][0]
            ext = info['extmetadata']
            require(item['originalTitle'] == source['title'], f'{word}: source title mismatch')
            require(item['source'] == info['descriptionurl'], f'{word}: source attribution mismatch')
            require(item['license'] == ext['LicenseShortName']['value'] and item['license'] in ALLOWED_LICENSES, f'{word}: unsupported or mismatched license')
            require(urlsplit(item['source']).hostname == 'commons.wikimedia.org', f'{word}: unexpected source host')
            require(item['download'] == info['url'].split('?', 1)[0] and urlsplit(item['download']).hostname == 'upload.wikimedia.org', f'{word}: unexpected original URL')
            require(item['downloadVerified'] is True, f'{word}: original download not verified')
            extension = Path(urlsplit(item['download']).path).suffix.lower()
        require(bool(item['author'].strip()) and urlsplit(item['licenseUrl']).scheme == 'https', f'{word}: missing author/license URL')
        require(extension in ('.ogg', '.wav'), f'{word}: unsupported format')
        require(item['file'] == f'audio/{word}{extension}', f'{word}: unexpected local path')
        data = (public / item['file']).read_bytes()
        require(item['fileVerified'] is True, f'{word}: audio file not verified')
        require(len(data) == item['bytes'], f'{word}: byte size mismatch')
        require(sha256(data).hexdigest() == item['sha256'], f'{word}: SHA-256 mismatch')
        seconds = verify_container(data, extension)
        require(seconds == item['durationSeconds'], f'{word}: duration metadata mismatch')
        total_bytes += len(data)
        svg = ET.parse(word_pictures / f'{word}.svg').getroot()
        require(svg.attrib.get('viewBox') == '0 0 64 64', f'{word}: unexpected picture bounds')
        require(svg.attrib.get('shape-rendering') == 'crispEdges', f'{word}: pixel rendering missing')
        require(all(node.tag.rsplit('}', 1)[-1] in ('svg', 'title', 'rect', 'polygon') for node in svg.iter()), f'{word}: external/active/unsupported image content')
        require(all(not attribute.rsplit('}', 1)[-1].lower().startswith('on') and attribute.rsplit('}', 1)[-1] not in ('href', 'src') for node in svg.iter() for attribute in node.attrib), f'{word}: active/external image attribute')
    for tool in ['mower', 'shovel']:
        ET.parse(public / 'assets' / f'{tool}.svg')
    read = next(item for item in manifest if item['word'] == 'read')
    require(read['pronunciationEvidence']['ipa'] == '/ɹid/' and 'present' in read['pronunciationEvidence']['note'].lower(), 'Missing read present-tense evidence')
    if read.get('synthetic'):
        require('i' in read['generation']['phonemes'] and 'ɛ' not in read['generation']['phonemes'], 'Incorrect read synthesis phonemes')
    print(json.dumps({'words': 120, 'pictures': 120, 'audioFiles': 120, 'humanRecordings': sum(not item.get('synthetic', False) for item in manifest), 'synthesized': sum(bool(item.get('synthetic')) for item in manifest), 'audioBytes': total_bytes, 'verification': 'source, license, container, CRC/frame length, duration, SHA-256', 'knownOriginalContainerQuirks': 'lemon/pink/orange: original RIFF total-size field is 4 bytes short; full PCM data and exact source hashes retained', 'listeningAndRealDeviceOutput': 'not verified by this check'}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
