const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_SIZE = 12 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'data.suryaprabhanews.com') return servePublicAsset(request, env, url);
    if (request.method === 'GET' && url.pathname === '/') return htmlResponse(UPLOAD_PAGE);
    if (request.method === 'POST' && url.pathname === '/api/publish') return publishIssue(request, env, url);
    return new Response('Not found', { status: 404 });
  }
};

async function servePublicAsset(request, env, url) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
  const key = url.pathname === '/latest.json' ? 'latest.json' : url.pathname.replace(/^\//, '');
  if (!key || key.includes('..')) return new Response('Not found', { status: 404 });
  const object = await env.EPAPER_BUCKET.get(key);
  if (!object) return new Response('Not found', { status: 404, headers: corsHeaders() });
  const headers = new Headers(corsHeaders());
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Cache-Control', key === 'latest.json' ? 'no-store' : 'public, max-age=31536000, immutable');
  return new Response(request.method === 'HEAD' ? null : object.body, { headers });
}

async function publishIssue(request, env, url) {
  let form;
  try { form = await request.formData(); } catch { return json({ error: 'Upload could not be read.' }, 400); }
  const date = String(form.get('date') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: 'Please select a valid issue date.' }, 400);
  const hotspotMap = parseHotspots(form.get('hotspots'));
  const pages = [];
  for (let number = 1; number <= 8; number++) {
    const file = form.get(`page${number}`);
    if (!(file instanceof File)) return json({ error: `Page ${number} is missing.` }, 400);
    if (!ALLOWED_TYPES.has(file.type) || !file.size || file.size > MAX_FILE_SIZE) return json({ error: `Page ${number} must be a JPG, PNG, or WebP image smaller than 12 MB.` }, 400);
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const key = `issues/${date}/page${number}.${extension}`;
    await env.EPAPER_BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
    pages.push({
      number: ['१','२','३','४','५','६','७','८'][number - 1],
      label: ['मुखपृष्ठ','संमिश्र','जिल्हा','संपादकीय','संभाजीनगर','जालना','संमिश्र','शेवटचे पान'][number - 1],
      image: `https://${url.hostname.replace('admin.', 'data.')}/${key}`,
      hotspots: hotspotMap[number] || []
    });
  }
  const issue = { date, title: 'दैनिक सूर्यप्रभा', edition: String(form.get('edition') || ''), pages };
  const previous = await env.EPAPER_BUCKET.get('latest.json');
  let existingIssues = [];
  if (previous) { try { existingIssues = (await previous.json()).issues || []; } catch {} }
  const cutoff = new Date(); cutoff.setUTCDate(cutoff.getUTCDate() - 30);
  const cutoffDate = cutoff.toISOString().slice(0, 10);
  const issues = [issue, ...existingIssues.filter(old => old.date !== date && old.date >= cutoffDate)].slice(0, 31);
  const removedIssues = existingIssues.filter(old => !issues.some(kept => kept.date === old.date));
  for (const old of removedIssues) {
    const keys = (old.pages || []).map(page => new URL(page.image).pathname.slice(1));
    if (keys.length) await env.EPAPER_BUCKET.delete(keys);
  }
  const sameDay = existingIssues.find(old => old.date === date);
  if (sameDay) {
    const currentKeys = new Set(pages.map(page => new URL(page.image).pathname.slice(1)));
    const stale = (sameDay.pages || []).map(page => new URL(page.image).pathname.slice(1)).filter(key => !currentKeys.has(key));
    if (stale.length) await env.EPAPER_BUCKET.delete(stale);
  }
  await env.EPAPER_BUCKET.put('latest.json', JSON.stringify({ issues }), { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  return json({ ok: true, issue });
}

function parseHotspots(value) {
  if (!value) return {};
  try {
    const raw = JSON.parse(String(value)), clean = {};
    for (let page = 1; page <= 8; page++) {
      clean[page] = (Array.isArray(raw[page]) ? raw[page] : []).slice(0, 40).flatMap(area => {
        const x = Number(area.x), y = Number(area.y), width = Number(area.width), height = Number(area.height);
        if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) return [];
        return [{ x, y, width, height }];
      });
    }
    return clean;
  } catch { return {}; }
}

function corsHeaders() { return { 'Access-Control-Allow-Origin': 'https://suryaprabhanews.com', 'Vary': 'Origin' }; }
function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } }); }
function htmlResponse(body) { return new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }); }

const UPLOAD_PAGE = String.raw`<!doctype html>
<html lang="mr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>दैनिक सूर्यप्रभा — अंक प्रकाशित करा</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf7f4;color:#211;font-family:system-ui,'Noto Sans Devanagari',sans-serif}.box{max-width:860px;margin:48px auto;padding:28px;background:#fff;border:1px solid #eadbd3;border-radius:16px;box-shadow:0 10px 30px #4001}h1{color:#bd161c;margin:0 0 6px}p{color:#655;line-height:1.6}.row{display:grid;grid-template-columns:1fr 1fr;gap:16px}label{display:block;font-weight:700;margin:16px 0 6px}input{width:100%;padding:11px;border:1px solid #cdbeb6;border-radius:8px;font:inherit}button{background:#bd161c;color:#fff;border:0;border-radius:8px;padding:11px 16px;font-weight:800;font:inherit;cursor:pointer}.publish{margin-top:24px}.secondary{background:#fff;color:#a30f15;border:1px solid #d99}.note{font-size:13px;background:#fff4e9;padding:12px;border-radius:8px;margin-top:15px}.marker-list{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-top:14px}.marker-item{border:1px solid #eadbd3;border-radius:8px;padding:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px}.marker-item small{color:#766}#status{margin-top:18px;font-weight:700}.modal{position:fixed;inset:0;background:#1f1111b8;z-index:10;padding:18px;display:flex;align-items:center;justify-content:center}.modal[hidden]{display:none}.editor{background:#fff;border-radius:14px;width:min(1000px,100%);max-height:94vh;overflow:auto;padding:20px}.editor h2{margin:0 0 6px;color:#bd161c}.editor-grid{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:18px}.canvas{position:relative;line-height:0;background:#eee;overflow:hidden;touch-action:none}.canvas img{width:100%;height:auto;display:block;user-select:none}.area{position:absolute;border:2px solid #c71920;background:#c7192025;cursor:pointer;line-height:1}.area span{position:absolute;left:0;top:0;transform:translateY(-100%);background:#bd161c;color:#fff;padding:3px 5px;font-size:11px;white-space:nowrap}.area button{position:absolute;right:-8px;top:-8px;width:20px;height:20px;padding:0;border-radius:50%;font-size:14px}.editor-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}.editor-side{font-size:13px;color:#655}.editor-side h3{color:#211;margin-top:0}.editor-side ul{padding-left:18px}.editor-side li{margin-bottom:7px}@media(max-width:650px){.box{margin:0;border-radius:0}.row,.editor-grid,.marker-list{grid-template-columns:1fr}.editor{padding:15px}}</style>
<main class="box"><h1>आजचा अंक प्रकाशित करा</h1><p>८ पाने क्रमाने निवडा. प्रकाशित केल्यानंतर वाचकांना नवीन अंक दिसेल.</p><form id="form"><div class="row"><div><label>अंकाची तारीख</label><input name="date" type="date" required></div><div><label>वर्ष / अंक (ऐच्छिक)</label><input name="edition" placeholder="वर्ष १७ · अंक ८८"></div></div><div class="note">JPG, PNG किंवा WebP वापरा. प्रत्येक फाइल जास्तीत जास्त 12 MB असावी.</div><div class="row" id="files"></div><div class="note"><strong>बातमी विभाग (ऐच्छिक):</strong> कोणत्याही पानातील महत्त्वाची बातमी निवडून तिच्यावर चौकोन काढा. वाचक त्या भागावर क्लिक केल्यावर त्याचा मोठा भाग उघडेल.</div><div class="marker-list" id="markers"></div><button class="publish">अंक प्रकाशित करा</button><div id="status" role="status"></div></form></main>
<div class="modal" id="modal" hidden><div class="editor"><h2 id="editorTitle">बातमी विभाग निवडा</h2><p>बातमीभोवती माऊस किंवा बोटाने चौकोन काढा. चौकोन पूर्ण झाल्यावर तो विभाग जतन होईल.</p><div class="editor-grid"><div class="canvas" id="canvas"><img id="editorImage" alt="निवडलेले पान"></div><aside class="editor-side"><h3>निवडलेले विभाग</h3><ul id="areaList"></ul><p>लाल चौकोनावर × निवडून तो विभाग काढून टाकता येईल.</p></aside></div><div class="editor-actions"><button type="button" class="secondary" id="closeEditor">पूर्ण झाले</button></div></div></div>
<script>
const form=document.getElementById('form'),files=document.getElementById('files'),markers=document.getElementById('markers'),status=document.getElementById('status');
const modal=document.getElementById('modal'),canvas=document.getElementById('canvas'),image=document.getElementById('editorImage'),areaList=document.getElementById('areaList');
const hotspots={};let editingPage=0,dragStart=null,draft=null;
form.date.value=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
for(let i=1;i<=8;i++){const label=document.createElement('label');label.innerHTML='पान '+i+'<input type="file" name="page'+i+'" accept="image/jpeg,image/png,image/webp" required>';label.querySelector('input').addEventListener('change',renderMarkers);files.append(label)}
function renderMarkers(){markers.innerHTML='';for(let i=1;i<=8;i++){const file=form.elements['page'+i].files[0],count=(hotspots[i]||[]).length,item=document.createElement('div');item.className='marker-item';item.innerHTML='<span>पान '+i+'<br><small>'+(file?(count+' विभाग निवडले'):'फाइल निवडा')+'</small></span>';const button=document.createElement('button');button.type='button';button.textContent='भाग निवडा';button.disabled=!file;button.onclick=()=>openEditor(i);item.append(button);markers.append(item)}}
function openEditor(page){const file=form.elements['page'+page].files[0];if(!file)return;editingPage=page;document.getElementById('editorTitle').textContent='पान '+page+' — बातमी विभाग निवडा';image.onload=()=>{modal.hidden=false;renderAreas()};image.src=URL.createObjectURL(file)}
function point(event){const rect=canvas.getBoundingClientRect(),source=event.touches?event.touches[0]:event;return{x:Math.max(0,Math.min(1,(source.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(source.clientY-rect.top)/rect.height))}}
function renderAreas(){canvas.querySelectorAll('.area').forEach(area=>area.remove());areaList.innerHTML='';(hotspots[editingPage]||[]).forEach((area,index)=>{const element=document.createElement('div');element.className='area';Object.assign(element.style,{left:(area.x*100)+'%',top:(area.y*100)+'%',width:(area.width*100)+'%',height:(area.height*100)+'%'});element.innerHTML='<span>विभाग '+(index+1)+'</span><button type="button" aria-label="काढून टाका">×</button>';element.querySelector('button').onclick=event=>{event.stopPropagation();hotspots[editingPage].splice(index,1);renderAreas()};canvas.append(element);const item=document.createElement('li');item.textContent='विभाग '+(index+1);areaList.append(item)})}
function begin(event){if(event.target.closest('.area'))return;dragStart=point(event);draft=document.createElement('div');draft.className='area';canvas.append(draft);event.preventDefault()}
function move(event){if(!dragStart||!draft)return;const end=point(event),x=Math.min(dragStart.x,end.x),y=Math.min(dragStart.y,end.y),width=Math.abs(dragStart.x-end.x),height=Math.abs(dragStart.y-end.y);Object.assign(draft.style,{left:(x*100)+'%',top:(y*100)+'%',width:(width*100)+'%',height:(height*100)+'%'});event.preventDefault()}
function finish(event){if(!dragStart||!draft)return;const end=point(event),x=Math.min(dragStart.x,end.x),y=Math.min(dragStart.y,end.y),width=Math.abs(dragStart.x-end.x),height=Math.abs(dragStart.y-end.y);draft.remove();dragStart=null;draft=null;if(width<.03||height<.03)return;(hotspots[editingPage]||(hotspots[editingPage]=[])).push({x,y,width,height});renderAreas()}
canvas.addEventListener('pointerdown',begin);window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);document.getElementById('closeEditor').onclick=()=>{modal.hidden=true;renderMarkers()};
form.onsubmit=async event=>{event.preventDefault();if(!confirm('निवडलेली ८ पाने प्रकाशित करायची आहेत का?'))return;status.textContent='अपलोड होत आहे… कृपया पान बंद करू नका.';const body=new FormData(form);body.set('hotspots',JSON.stringify(hotspots));const response=await fetch('/api/publish',{method:'POST',body}),data=await response.json();status.textContent=data.ok?'अंक यशस्वीपणे प्रकाशित झाला.':'त्रुटी: '+(data.error||'पुन्हा प्रयत्न करा.')};
</script></html>`;
