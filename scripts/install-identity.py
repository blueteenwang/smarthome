"""Install optional CPU identity models locally; no household data is sent."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import urllib.request
import venv

MODELS = {
    'face_detection_yunet.onnx': 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx',
    'face_recognition_sface.onnx': 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx',
    'speaker.onnx': 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_zh_cnceleb_resnet34.onnx',
}


def install(directory):
    if not (3, 10) <= sys.version_info[:2] < (3, 14):
        raise SystemExit("Use Python 3.10–3.13 for the optional local identity components.")
    directory.mkdir(parents=True, exist_ok=True)
    env = directory / 'identity-env'
    venv.EnvBuilder(with_pip=True, clear=True).create(env)
    python = env / 'bin' / 'python'
    if not python.exists():
        python = env / 'Scripts' / 'python.exe'
    subprocess.run([str(python), '-m', 'pip', 'install', 'numpy<3', 'opencv-python-headless>=4.10,<5', 'sherpa-onnx>=1.12,<2'], check=True)
    models = directory / 'identity-models'
    models.mkdir(exist_ok=True)
    manifest = []
    for name, url in MODELS.items():
        target = models / name
        temporary = models / (name + '.part')
        request = urllib.request.Request(url, headers={'User-Agent': 'HomeSense-local-identity'})
        with urllib.request.urlopen(request, timeout=120) as response, temporary.open('wb') as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
        if temporary.stat().st_size < 100000:
            raise ValueError('model_download_incomplete')
        temporary.replace(target)
        manifest.append({'file': name, 'source': url, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()})
        print('Downloaded ' + name, flush=True)
    (models / 'manifest.json').write_text(json.dumps(manifest, indent=2))
    print('Local identity components installed. No enrollment has been performed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--data-dir', required=True)
    install(Path(parser.parse_args().data_dir).expanduser().resolve())
