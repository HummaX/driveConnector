"""Local-only UI demo. No production backend, credentials, or mutations."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
TITLES = ['Coastlines — A field journal', 'Above the clouds', 'The quiet forest', 'Architecture in motion', 'Nightfall in the city', 'Across the highlands', 'Life beneath the surface', 'The long way home']
VIDEOS = [dict(video_id=f'demo-{i}', title=t, status='REMOTE_ONLY' if i in (2, 6) else 'LOCAL_READY', source='GDRIVE' if i % 2 else 'DIRECT', poster_url=f'/poster/{i}.svg', duration_seconds=420+i*173, file_size_bytes=(i+1)*384000000, created_at='2026-11-16T00:00:00Z', audio_tracks=[], subtitle_tracks=[], renditions={}) for i,t in enumerate(TITLES)]
METRICS = dict(cpu=dict(percent=18, cores=8), ram=dict(used_gb=6.4,total_gb=32,percent=20),disk=dict(used_gb=62,total_gb=400,free_gb=338,percent=16),network=dict(input_mb_s=0,output_mb_s=0,total_received_mb=0,total_sent_mb=0),server=dict(status='Sample data — not connected',os='Ubuntu · Demo',uptime_seconds=86400),pipeline=dict(total_files=8,local_files=6,cloud_files=2,in_queue=0,in_processing=0),throughput=dict(live_download_speed_mb_s=0,live_stream_speed_mb_s=0))
BOOT = '''<script>
localStorage.setItem('drive_auth_token','local-preview-only');
localStorage.setItem('drive_auth_user',JSON.stringify({username:'Demo',role:'admin'}));
window.WebSocket=class {static OPEN=1;readyState=0;send(){}close(){}};
const previewFetch=window.fetch.bind(window);
window.fetch=(url,options={})=>{if(String(url).startsWith('/api/') && options.method && options.method!=='GET')return Promise.resolve(new Response(JSON.stringify({detail:'Read-only demo; action disabled'}),{status:403,headers:{'Content-Type':'application/json'}}));return previewFetch(url,options)};
document.addEventListener('DOMContentLoaded',()=>{const label=document.createElement('div');label.textContent='UI preview · Sample library and metrics · No server connected';label.style.cssText='position:fixed;bottom:12px;left:50%;transform:translateX(-50%);padding:8px 16px;background:#20374a;color:#edf3f5;border:1px solid #87c6cf;border-radius:8px;z-index:99999;font:13px system-ui;pointer-events:none;white-space:nowrap';document.body.appendChild(label)});
</script>'''
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path=self.path.split('?')[0]
        data={'/api/videos':VIDEOS,'/api/system/metrics':METRICS,'/api/auth/me':{'username':'Demo','role':'admin'}}
        if path in data:
            body=json.dumps(data[path]).encode(); kind='application/json'
        elif path.startswith('/poster/'):
            i=int(path.rsplit('/',1)[1].split('.')[0]); colors=['#375d68','#56647c','#416353','#896a54','#4b5470','#69746b','#315e70','#876b62']; c=colors[i%8]
            body=f'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="{c}"/><circle cx="480" cy="90" r="42" fill="#d1a77e" opacity=".6"/><path d="M0 290L160 125L290 270L420 160L640 320V360H0Z" fill="#152334" opacity=".7"/><path d="M0 330L230 240L390 310L640 230V360H0Z" fill="#20374a"/><text x="28" y="45" fill="#edf3f5" font-family="sans-serif" font-size="14" letter-spacing="3">SAMPLE COLLECTION</text></svg>'.encode(); kind='image/svg+xml'
        elif path in ('/','/index.html'):
            body=(ROOT/'frontend/index.html').read_text(encoding='utf-8').replace('<head>','<head>'+BOOT,1).encode();kind='text/html'
        else:
            self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def do_POST(self):self.send_error(403,'Read-only demo')
HTTPServer(('127.0.0.1',4180),Handler).serve_forever()
