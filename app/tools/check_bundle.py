"""Actual native Mac bundle → HTTP → packaged OpenCV/Sherpa ASR, no AI account."""
import asyncio
import hashlib
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import httpx

from gen_mstudio.config import defaults, paths
from gen_mstudio.storage import Repository


ROOT = Path(__file__).resolve().parents[1]
VERIFY = ROOT.parent / 'verification'
EXE = ROOT / 'dist/Gen-Mstudio.app/Contents/MacOS/Gen-Mstudio'
TEXT = 'Xin chào các bạn. Hôm nay trời rất đẹp. Chúng ta cùng đi học.'
report = {'status': 'running', 'executable': str(EXE), 'ai_accounts': 0}
assert sys.platform == 'darwin' and EXE.is_file()
VERIFY.mkdir(exist_ok=True)
runtime = VERIFY / 'runtime'
runtime.mkdir(exist_ok=True)
try:
    with tempfile.TemporaryDirectory(prefix='native-bundle-', dir=runtime) as temporary:
        directory = Path(temporary)
        doctor = directory/'doctor.json'
        subprocess.run([str(EXE), '--doctor', '--doctor-output', str(doctor)], check=True, timeout=30)
        health = json.loads(doctor.read_text())
        assert health['assets_ready'] and health['speech_model']['available']
        assert all(m['available'] for m in health['quality_models'].values())
        p = paths(directory/'data')
        speech = p['output']/'spoken.aiff'
        subprocess.run(['/usr/bin/say','-v','Linh','-o',str(speech),TEXT], check=True, timeout=30, capture_output=True)
        portrait = p['refs']/'reference.jpg'
        shutil.copy2(ROOT/'tests/fixtures/quality/lena.jpg', portrait)
        movie = p['output']/'reference-with-real-speech.mp4'
        ffmpeg, ffprobe = shutil.which('ffmpeg'), shutil.which('ffprobe')
        subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y','-loop','1','-framerate','12','-i',str(portrait),
            '-i',str(speech),'-shortest','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-c:a','aac',str(movie)], check=True, timeout=30)
        probe = json.loads(subprocess.check_output([ffprobe,'-v','error','-show_format','-of','json',str(movie)],timeout=10))
        duration = float(probe['format']['duration'])
        repo = Repository(p['data'], defaults(p))
        project = repo.projects()[0]['id']
        sid = repo.insert('film_projects', {'project_id': project, 'name': 'Native offline QA', 'status': 'new',
            'settings': {'lang':'vi','voice_check':True,'face_check':True,'outfit_check':False,'auto_fix':False,'speech_provider':'local'},
            'bible': {'characters':[{'id':'actor1','name':'Reference','ref':str(portrait)}]},
            'shots':[{'id':1,'start':0,'end':duration,'characters':['actor1'],'image':str(portrait),'clip':str(movie),
                'lines':[{'speaker':'actor1','text':TEXT}]}], 'cues':[{'id':1,'start':0,'end':duration,'text':TEXT}]})
        repo.close()
        with socket.socket() as listener:
            listener.bind(('127.0.0.1',0))
            port = listener.getsockname()[1]
        log = directory/'native-process.log'
        with log.open('wb') as output:
            process = subprocess.Popen([str(EXE),'--no-ui','--keep-alive','--port',str(port),'--data-dir',str(p['data'])],
                                       stdout=output,stderr=output)
            try:
                instance = p['data']/'instance.json'
                deadline = time.monotonic()+30
                while not instance.exists():
                    if process.poll() is not None:
                        raise RuntimeError('Native server exited during startup')
                    if time.monotonic()>deadline:
                        raise TimeoutError('Native server startup exceeded 30 seconds')
                    time.sleep(.1)
                actual_port = json.loads(instance.read_text())['port']
                with httpx.Client(base_url=f'http://127.0.0.1:{actual_port}', timeout=10, headers={'X-Muse-Request':'1'}) as client:
                    assert client.get('/').status_code == 200
                    assert client.get('/static/app.js').content == (ROOT/'web/app.js').read_bytes()
                    assert not client.get('/api/state').json()['data']['accounts']
                    response = client.post(f'/api/film/{sid}/run',json={'action':'check'})
                    assert response.status_code == 200 and response.json()['ok']
                    deadline = time.monotonic()+45
                    while True:
                        detail = client.get(f'/api/film/{sid}').json()['data']
                        if not detail['busy']:
                            break
                        if time.monotonic()>deadline:
                            raise TimeoutError('Native packaged QA exceeded 45 seconds')
                        time.sleep(.1)
                    shot = detail['shot_list'][0]
                    assert detail['status'] != 'error', detail.get('message')
                    assert shot['face_qa']['status']=='pass', shot.get('face_qa')
                    assert shot['clip_face_qa']['status']=='pass', shot.get('clip_face_qa')
                    assert shot['speech_qa']['status']=='pass' and shot['speech_qa']['match']>=.95, shot.get('speech_qa')
                    report.update(status='pass', doctor=health, startup_and_http=True, frontend_byte_equal=True,
                        face_score=shot['face_qa']['similarity'], clip_face_score=shot['clip_face_qa']['similarity'],
                        speech={k:shot['speech_qa'].get(k) for k in ['status','heard','match','engine']},
                        sample_sha256=hashlib.sha256(movie.read_bytes()).hexdigest(),
                        executable_sha256=hashlib.sha256(EXE.read_bytes()).hexdigest())
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)
                report['process_exited'] = process.poll() is not None
        report['log_tail'] = log.read_text(errors='replace')[-3000:]
except Exception as exc:
    report.update(status='fail', error=str(exc))
    raise
finally:
    (VERIFY/'native-bundle.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print(json.dumps({key:report[key] for key in ['status','process_exited','speech','error'] if key in report},ensure_ascii=False))
