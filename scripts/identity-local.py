"""Optional on-device feature extraction. No network or original-media retention."""
import json
import io
import hashlib
import os
import sys
import wave


def signature(directory, names):
    digest = hashlib.sha256()
    for name in names:
        with open(os.path.join(directory, name), 'rb') as model:
            while True:
                chunk = model.read(1024 * 1024)
                if not chunk:
                    break
                digest.update(chunk)
    return digest.hexdigest()


def face(filename, directory):
    import cv2
    if filename == '-':
        import numpy as np
        raw = sys.stdin.buffer.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError('oversized_input')
        image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    else:
        image = cv2.imread(filename)
    if image is None:
        raise ValueError('image')
    height, width = image.shape[:2]
    if max(width, height) > 1600:
        image = cv2.resize(image, (round(width * 1600 / max(width, height)), round(height * 1600 / max(width, height))))
    detector = cv2.FaceDetectorYN.create(os.path.join(directory, 'face_detection_yunet.onnx'), '', (image.shape[1], image.shape[0]), .9)
    _, faces = detector.detect(image)
    count = 0 if faces is None else len(faces)
    if count != 1:
        return {'kind': 'face', 'count': count}
    if min(faces[0][2:4]) < 60:
        raise ValueError('face_too_small')
    recognizer = cv2.FaceRecognizerSF.create(os.path.join(directory, 'face_recognition_sface.onnx'), '')
    vector = recognizer.feature(recognizer.alignCrop(image, faces[0])).flatten().tolist()
    return {'kind': 'face', 'count': 1, 'engine': 'opencv-sface:' + signature(directory, ['face_detection_yunet.onnx', 'face_recognition_sface.onnx']), 'vector': vector}


def voice(filename, directory):
    import numpy as np
    import sherpa_onnx
    if filename == '-':
        raw = sys.stdin.buffer.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError('oversized_input')
        filename = io.BytesIO(raw)
    with wave.open(filename, 'rb') as wav:
        if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getframerate() != 16000:
            raise ValueError('requires_mono_pcm16_16000')
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    duration = len(samples) / 16000
    if not 3 <= duration <= 30 or np.sqrt(np.mean(samples ** 2)) < .005:
        raise ValueError('speech_duration_or_level')
    config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=os.path.join(directory, 'speaker.onnx'), num_threads=2, provider='cpu')
    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
    stream = extractor.create_stream()
    stream.accept_waveform(sample_rate=16000, waveform=samples)
    stream.input_finished()
    if not extractor.is_ready(stream):
        raise ValueError('speech_not_ready')
    vector = np.asarray(extractor.compute(stream)).flatten().tolist()
    return {'kind': 'voice', 'duration': duration, 'engine': 'wespeaker:' + signature(directory, ['speaker.onnx']), 'vector': vector}


if __name__ == '__main__':
    try:
        kind, filename, directory = sys.argv[1:]
        result = face(filename, directory) if kind == 'face' else voice(filename, directory)
        print(json.dumps(result, allow_nan=False))
    except Exception:
        print(json.dumps({'error': 'local_feature_extraction_failed'}), file=sys.stderr)
        sys.exit(1)
