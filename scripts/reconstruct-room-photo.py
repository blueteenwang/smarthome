#!/usr/bin/env python3
"""Optional, offline MoGe-2 visible-surface reconstruction; no household service imports."""
import argparse
import hashlib
import importlib.metadata
import importlib.util
import json
import math
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import time
import warnings

MODEL_SHA256 = '79a16621928c2bf0ed04659218c55c01075e950507f40bb3332fb4c873d3e1dc'
MOGE_COMMIT = '74fbce054ebed49800de42d0ad0e83495065719a'
UTILS_COMMIT = '62f09d58509485564e24d5d9f6aac9ee9ebc0c37'
MODEL_REVISION = '26b477f41595707c5db6770294c0d1721e8ed4ed'
MAX_ASSET_BYTES = 25 * 1024 * 1024
DEPENDENCIES = {'torch':'torch', 'torchvision':'torchvision', 'numpy':'numpy',
                'scipy':'scipy', 'PIL':'pillow', 'cv2':'opencv-python-headless',
                'trimesh':'trimesh', 'huggingface_hub':'huggingface-hub'}


class Failure(Exception):
    pass


def emit(stage, **values):
    print(json.dumps({'stage':stage, **values}, ensure_ascii=False), flush=True)


def file_hash(path):
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda:handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def disable_network():
    for name in ['HF_HUB_OFFLINE','TRANSFORMERS_OFFLINE','HF_HUB_DISABLE_TELEMETRY','DO_NOT_TRACK']:
        os.environ[name] = '1'
    os.environ['PYTORCH_ENABLE_MPS_FALLBACK'] = '1'
    def denied(*args, **kwargs):
        raise Failure('network-disabled')
    socket.socket.connect = denied
    socket.socket.connect_ex = denied
    socket.socket.bind = denied
    socket.create_connection = denied
    socket.getaddrinfo = denied
    # Third-party warnings can contain local absolute paths. Emit no private traceback.
    warnings.showwarning = lambda *args, **kwargs:None


def source_check(path, expected, required):
    result = {'present':False, 'revision':None, 'clean':False}
    if not path or not (path / required).is_file():
        return result
    result['present'] = True
    command = ['git','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(path)]
    try:
        revision = subprocess.run(command+['rev-parse','HEAD'], capture_output=True, text=True, timeout=10, check=True).stdout.strip()
        clean = subprocess.run(command+['diff','--quiet','HEAD','--'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10).returncode == 0
        result.update(revision=revision if len(revision)==40 and all(c in '0123456789abcdef' for c in revision) else None, clean=clean and revision==expected)
    except (OSError, subprocess.SubprocessError):
        pass
    return result


def diagnostics(args):
    dependencies = {}
    for module, distribution in DEPENDENCIES.items():
        present = importlib.util.find_spec(module) is not None
        try:
            version = importlib.metadata.version(distribution) if present else None
        except importlib.metadata.PackageNotFoundError:
            version = 'installed' if present else None
        dependencies[module] = {'present':present, 'version':version}
    model_present = bool(args.model and args.model.is_file())
    model_ok = model_present and args.model.stat().st_size == 140550416 and file_hash(args.model)==MODEL_SHA256
    sources = {
        'moge':source_check(args.moge_source, MOGE_COMMIT, 'moge/model/v2.py'),
        'utils':source_check(args.utils_source, UTILS_COMMIT, 'utils3d_moge/__init__.py'),
    }
    return {'ready':bool(model_ok and all(v['present'] for v in dependencies.values()) and all(v['clean'] for v in sources.values())),
            'python':'.'.join(map(str,sys.version_info[:3])), 'dependencies':dependencies,
            'model':{'present':model_present, 'sha256_ok':bool(model_ok)}, 'sources':sources,
            'network':'disabled', 'cloud_model_calls':0}


def export_asset(path, vertices, faces, uv, texture, fov_y, aspect):
    from moge.utils.io import save_glb
    save_glb(path, vertices, faces, uv, texture)
    data = path.read_bytes()
    size = struct.unpack_from('<I',data,12)[0]
    doc = json.loads(data[20:20+size])
    binary = data[20+size:]
    for material in doc.get('materials',[]):
        material.setdefault('extensions',{})['KHR_materials_unlit'] = {}
        material['doubleSided'] = True
        material['pbrMetallicRoughness'].update(metallicFactor=0.0,roughnessFactor=1.0)
    for key in ['extensionsUsed','extensionsRequired']:
        doc[key] = list(dict.fromkeys(doc.get(key,[])+['KHR_materials_unlit']))
    doc['cameras'] = [{'name':'HomeSense Source View','type':'perspective','perspective':{
        'yfov':fov_y,'aspectRatio':aspect,'znear':0.01,'zfar':1000}}]
    index = len(doc['nodes'])
    doc['nodes'].append({'name':'HomeSense Source View','camera':0})
    doc['scenes'][doc.get('scene',0)]['nodes'].append(index)
    doc.setdefault('extras',{})['homesenseCapture'] = {'version':1,'kind':'single-view-depth','cameraIndex':0,'sourceAspect':aspect}
    encoded = json.dumps(doc,separators=(',',':')).encode('utf8')
    encoded += b' ' * (-len(encoded)%4)
    result = struct.pack('<III',0x46546c67,2,20+len(encoded)+len(binary))+struct.pack('<II',len(encoded),0x4e4f534a)+encoded+binary
    if len(result)>MAX_ASSET_BYTES:
        raise Failure('asset-too-large')
    path.write_bytes(result)
    path.chmod(0o600)


def reconstruct(args):
    total_started = time.perf_counter()
    if not args.image or not args.output or not args.image.is_file():
        raise Failure('image-and-new-output-required')
    if args.output.exists():
        raise Failure('output-already-exists')
    if not args.output.parent.is_dir():
        raise Failure('output-parent-missing')
    state = diagnostics(args)
    if not state['ready']:
        raise Failure('local-runtime-not-ready-use-check')
    sys.path[:0] = [str(args.moge_source.resolve()),str(args.utils_source.resolve())]
    emit('loading')
    import numpy as np
    import torch
    import cv2
    from PIL import Image, ImageOps
    import utils3d_moge as utils3d
    from moge.model.v2 import MoGeModel
    device = args.device
    if device=='auto':
        device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    if device=='mps' and not torch.backends.mps.is_available():
        raise Failure('mps-unavailable')
    with Image.open(args.image) as opened:
        if opened.format not in ['JPEG','PNG','WEBP'] or opened.width*opened.height>16000000:
            raise Failure('unsupported-or-oversized-image')
        image = np.asarray(ImageOps.exif_transpose(opened).convert('RGB'))
    original_height,original_width = image.shape[:2]
    texture = image.copy()
    if max(image.shape[:2])>2048:
        scale = 2048/max(image.shape[:2])
        texture = cv2.resize(texture,(round(original_width*scale),round(original_height*scale)),interpolation=cv2.INTER_AREA)
    if max(image.shape[:2])>args.resize:
        scale = args.resize/max(image.shape[:2])
        image = cv2.resize(image,(round(original_width*scale),round(original_height*scale)),interpolation=cv2.INTER_AREA)
    height,width = image.shape[:2]
    # Creating a fresh private directory is the only persistent side effect before inference.
    args.output.mkdir(mode=0o700,exist_ok=False)
    model = MoGeModel.from_pretrained(str(args.model.resolve())).to(device).eval()
    tensor = torch.tensor(image/255,dtype=torch.float32,device=device).permute(2,0,1)
    emit('estimating-visible-surfaces',device=device)
    started = time.perf_counter()
    with torch.inference_mode():
        predicted = model.infer(tensor,num_tokens=1200,use_fp16=False)
    if device=='mps':
        torch.mps.synchronize()
    inference_seconds = time.perf_counter()-started
    predicted = {key:value.detach().cpu().numpy() for key,value in predicted.items() if torch.is_tensor(value)}
    points,depth = predicted['points'],predicted['depth']
    valid = predicted['mask'].astype(bool) & np.isfinite(points).all(axis=-1) & np.isfinite(depth) & (depth>0)
    scale = min(1,args.mesh_size/max(height,width),math.sqrt(150000/(height*width)))
    mh,mw = round(height*scale),round(width*scale)
    ys = np.rint(np.linspace(0,height-1,mh)).astype(int)
    xs = np.rint(np.linspace(0,width-1,mw)).astype(int)
    grid = np.ix_(ys,xs)
    mesh_mask = valid[grid]
    emit('building-mesh')
    faces,vertices,uv = utils3d.np.build_mesh_from_map(points[grid],utils3d.np.uv_map(height,width)[grid],mask=mesh_mask,tri=True)
    input_triangles = len(faces)
    tri_depth = vertices[:,2][faces]
    jumps = np.ptp(tri_depth,axis=1)/np.maximum(np.min(tri_depth,axis=1),1e-6)
    faces = faces[np.isfinite(jumps) & (jumps<=args.edge_threshold)]
    triangle_uv = uv[faces]
    ab,ac = triangle_uv[:,1]-triangle_uv[:,0],triangle_uv[:,2]-triangle_uv[:,0]
    covered_area = np.abs(ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0]).sum()/2
    full_area = (width-1)/width*(height-1)/height
    vertices = vertices*np.array([1,-1,-1]);uv = uv*np.array([1,-1])+np.array([0,1])
    if not len(faces) or len(faces)>300000 or len(vertices)>1000000 or not np.isfinite(vertices).all() or np.abs(vertices).max()>10000:
        raise Failure('invalid-or-oversized-geometry')
    fx,fy = utils3d.np.intrinsics_to_fov(predicted['intrinsics'])
    if not 1<=float(np.rad2deg(fy))<=170:
        raise Failure('unusable-estimated-camera')
    asset = args.output/'visible-surface.glb'
    export_asset(asset,vertices,faces,uv,texture,float(fy),width/height)
    report = {'status':'complete','kind':'single-view-depth','model':'Ruicheng/moge-2-vits-normal',
        'model_revision':MODEL_REVISION,'model_sha256':MODEL_SHA256,'moge_commit':MOGE_COMMIT,'utils_commit':UTILS_COMMIT,
        'device':device,'inference_seconds':inference_seconds,'total_seconds':time.perf_counter()-total_started,'source_size':[original_width,original_height],
        'inference_size':[width,height],'mesh_size':[mw,mh],'texture_size':[texture.shape[1],texture.shape[0]],
        'vertices':len(vertices),'triangles':len(faces),'fov_x':float(np.rad2deg(fx)),'fov_y':float(np.rad2deg(fy)),
        'valid_fraction':float(valid.mean()),
        'edge_policy':{'method':'triangle-relative-depth-jump','threshold':args.edge_threshold,
        'input_triangles':input_triangles,'rejected_triangles':input_triangles-len(faces),
        'source_view_coverage':float(covered_area/full_area),
        'coverage_method':'source UV triangle area; not novel-view accuracy'},
        'asset_bytes':asset.stat().st_size,'asset_sha256':file_hash(asset),'cloud_model_calls':0,
        'limitations':['visible surfaces from one photograph only','hidden surfaces not reconstructed',
        'camera FOV and metric scale estimated, not surveyed','fisheye distortion may affect geometry','static captured lighting','micro-parallax only; not a panorama or complete room']}
    destination = args.output/'report.json'
    destination.write_text(json.dumps(report,indent=2),encoding='utf8');destination.chmod(0o600)
    emit('complete',vertices=len(vertices),triangles=len(faces),asset_bytes=report['asset_bytes'],inference_seconds=round(inference_seconds,3))


def parser():
    result = argparse.ArgumentParser(description='Optional offline photo visible-surface reconstruction; never a complete-room scan.')
    result.add_argument('--check',action='store_true',help='Check local dependencies and pinned model/source versions; no photo required.')
    for name in ['image','output','model','moge-source','utils-source']:
        result.add_argument('--'+name,type=Path)
    result.add_argument('--device',choices=['auto','mps','cpu'],default='auto')
    result.add_argument('--resize',type=int,default=640)
    result.add_argument('--mesh-size',type=int,default=512)
    result.add_argument('--edge-threshold',type=float,default=0.08)
    return result


def main():
    args = parser().parse_args()
    disable_network()
    try:
        if not 64<=args.resize<=1024 or not 32<=args.mesh_size<=512 or not math.isfinite(args.edge_threshold) or not 0.01<=args.edge_threshold<=0.12:
            raise Failure('invalid-resolution')
        if args.check:
            state = diagnostics(args)
            print(json.dumps(state,ensure_ascii=False),flush=True)
            return 0 if state['ready'] else 2
        reconstruct(args)
        return 0
    except Failure as error:
        print(json.dumps({'status':'failed','code':str(error)},ensure_ascii=False),file=sys.stderr)
        return 2
    except Exception:
        print(json.dumps({'status':'failed','code':'local-reconstruction-failed'},ensure_ascii=False),file=sys.stderr)
        return 1


if __name__=='__main__':
    sys.exit(main())
