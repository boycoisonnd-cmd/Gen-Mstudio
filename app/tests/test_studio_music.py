"""Real per-video soundtrack and output-folder behavior through public HTTP."""
import io
import json
from pathlib import Path
import subprocess
import time
import wave

import numpy as np
from starlette.testclient import TestClient

from gen_mstudio.media import MediaService
from gen_mstudio.server import create_app


class ControlledVideo:
    def __init__(self, repo, paths, emit):
        self.repo, self.paths = repo, paths
        self.media = MediaService(paths)
        self.open_browsers, self.held_accounts, self.busy_ops = [], [], {}
    async def start(self): pass
    async def close(self): await self.media.close()
    async def generate(self, account, prompt, kind, refs, ratio, count, output_dir, cancel):
        output = output_dir/f'controlled-{time.time_ns()}.mp4'
        await self.media.command([self.media.ffmpeg,'-v','error','-y','-f','lavfi','-i','color=c=blue:s=192x128:r=12:d=1',
            '-f','lavfi','-i','sine=frequency=440:sample_rate=16000:duration=1','-shortest',
            '-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-c:a','aac',str(output)],cancel=cancel)
        self.repo.insert('gen_log', {'account_id':account,'kind':'video','n':1,'ts':time.time()})
        return [{**await self.media.probe(output),'path':str(output),'kind':'video'}]


def test_uploaded_music_preview_loop_replacement_and_flat_project_output(tmp_path):
    samples = .2*np.sin(2*np.pi*880*np.arange(3200)/16000)
    wav = io.BytesIO()
    with wave.open(wav,'wb') as audio:
        audio.setparams((1,2,16000,0,'NONE','not compressed'))
        audio.writeframes((samples*32767).astype('<i2').tobytes())
    app = create_app(tmp_path/'data',testing=True,providers_factory=ControlledVideo)
    with TestClient(app) as client:
        client.headers['X-Muse-Request']='1'
        client.get('/')
        upload = client.post('/api/studio/music?name=own.wav',content=wav.getvalue()).json()
        assert upload['ok']
        music = upload['data']
        assert client.get(music['studio_music_url']).content == wav.getvalue()
        saved = client.put('/api/settings',json={'studio_music_keep_audio':False,'studio_music_volume':.7,'subfolder_by_project':False})
        assert saved.status_code == 200
        client.post('/api/accounts',json={'name':'Controlled local video'})
        project = client.get('/api/state').json()['data']['projects'][0]
        response = client.post('/api/tasks/bulk',json={'project_id':project['id'],'type':'video','run':True,'items':[{'prompt':'controlled'}]})
        task_id = response.json()['data'][0]['id']
        deadline = time.monotonic()+5
        while time.monotonic()<deadline:
            task = next(row for row in client.get('/api/tasks').json()['data'] if row['id']==task_id)
            if task['status'] in {'done','error'}: break
            time.sleep(.02)
        assert task['status']=='done', task.get('error')
        output = task['outputs'][0]
        assert Path(output['path']).parent == tmp_path/'data/output/Studio/Video'
        assert output['soundtrack']['keep_audio'] is False
        raw = subprocess.check_output([app.state.services.providers.media.ffmpeg,'-v','error','-i',output['path'],
            '-vn','-ac','1','-ar','16000','-f','f32le','-'],timeout=10)
        decoded = np.frombuffer(raw,dtype='<f4')
        assert np.sqrt(np.mean(decoded[-5000:]**2)) > .04  # Short music really looped to the end.
        spectrum = abs(np.fft.rfft(decoded[:16000]))
        assert spectrum[875:886].max() > spectrum[435:446].max()*15  # Original440Hz audio was removed.
        ledger = json.loads(Path(output['generation_policy']['ledger']).read_text())
        assert ledger['attempts'][ledger['winner']]['outputs'][0]['path'] == output['path']
