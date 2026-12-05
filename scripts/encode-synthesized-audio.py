#!/usr/bin/env python3
"""Import generated WAVs as fixed Ogg assets with honest encoding provenance.

Run with an external tooling environment containing soundfile==0.13.1. This is an
asset-build tool, never a game/runtime dependency. Existing human recordings are
protected; existing generated files are only reused when hashes match.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('generated_directory', type=Path, help='Directory containing WAVs and synthetic-metadata.json')
    args = parser.parse_args()
    import soundfile as sf
    import numpy as np

    if sf.__version__ != '0.13.1':
        raise ValueError('Use pinned soundfile==0.13.1 in an external tooling environment')
    output = ROOT / 'public' / 'audio'
    source = args.generated_directory
    records = json.loads((source / 'synthetic-metadata.json').read_text())
    if len({item['word'] for item in records}) != len(records):
        raise ValueError('Duplicate generated word IDs')
    current = json.loads((output / 'sources.json').read_text())
    protected = {item['word'] for item in current if item.get('downloadVerified') and not item.get('synthetic')}
    provenance = output / 'synthetic-metadata.json'
    previous = {item['word']: item for item in json.loads(provenance.read_text())} if provenance.exists() else {}
    imported = []
    for record in records:
        word = record['word']
        if word in protected or not word.isascii() or not word.isalpha() or record['file'] != f'audio/{word}.ogg':
            raise ValueError(f'Refusing to overwrite a human recording or accept an unexpected path: {word}')
        wav = source / f'{word}.wav'
        if sha256(wav.read_bytes()).hexdigest() != record['generation']['sourceWavSha256']:
            raise ValueError(f'Generated WAV hash mismatch: {word}')
        target = output / f'{word}.ogg'
        if target.exists():
            old = previous.get(word, {})
            if (old.get('generation', {}).get('sourceWavSha256') != record['generation']['sourceWavSha256'] or
                old.get('encoding', {}).get('sha256') != sha256(target.read_bytes()).hexdigest()):
                raise ValueError(f'Existing asset has different or unknown provenance: {word}')
            imported.append(old)
            continue
        samples, sample_rate = sf.read(wav, dtype='float32')
        if samples.ndim != 1 or sample_rate != 24000 or not np.isfinite(samples).all() or not np.any(samples):
            raise ValueError(f'Invalid generated mono PCM waveform: {word}')
        sf.write(target, samples, sample_rate, format='OGG', subtype='VORBIS', compression_level=0.5)
        decoded, rate = sf.read(target, dtype='float32')
        if len(decoded) != len(samples) or rate != sample_rate or not np.isfinite(decoded).all() or not np.any(decoded):
            raise ValueError(f'Encoded waveform failed decode validation: {word}')
        record['encoding'] = {
            'format': 'Ogg Vorbis', 'library': 'python-soundfile', 'libraryVersion': sf.__version__,
            'backend': 'libsndfile', 'backendVersion': sf.__libsndfile_version__,
            'compressionLevel': 0.5, 'sampleRate': sample_rate, 'channels': 1,
            'sha256': sha256(target.read_bytes()).hexdigest(),
            'decodedFrames': len(decoded), 'decodedFinite': True, 'decodedNonSilent': True,
        }
        imported.append(record)
        # Persist completed work after each file so interrupted imports can resume.
        previous[word] = record
        provenance.write_text(json.dumps(list(previous.values()), ensure_ascii=False, indent=2) + '\n')
    provenance.write_text(json.dumps(imported, ensure_ascii=False, indent=2) + '\n')
    print(f'Imported {len(imported)} generated pronunciations; protected {len(protected)} human recordings.')


if __name__ == '__main__':
    main()
