const $=(i)=>document.getElementById(i);$('d').value=new Date().toLocaleDateString('en-CA');
fetch('/api/ops/status').then(r=>r.json()).then(s=>{$('st').textContent=s.error?s.error:`Backups kept: ${s.backups.length} | Last nightly run: ${s.last_nightly||'never'} | Email ${s.email_configured?'configured':'NOT configured'} | Runs at ${s.report_hour}:00 ${s.tz}`});
$('bk').onclick=()=>{location.href='/api/ops/backup'};
$('view').onclick=async()=>{const r=await fetch('/api/ops/report?date='+$('d').value);$('rep').hidden=false;$('rep').innerHTML=r.ok?await r.text():'Sign in as admin/manager first';};
$('send').onclick=async()=>{const r=await fetch('/api/ops/report/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({date:$('d').value})});const j=await r.json();$('msg').textContent=j.sent?'Sent.':(j.reason||j.error||'Failed');};
