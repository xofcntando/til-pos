const $=(i)=>document.getElementById(i),f=(n)=>'$'+(Number(n)||0).toFixed(2);
async function load(){try{const r=await fetch('/api/ops/live',{credentials:'same-origin'});
if(r.status===401||r.status===403){$('err').innerHTML='Sign in at <a href="/backoffice">/backoffice</a> as manager or admin, then come back.';return}
const d=await r.json();$('err').textContent='';$('tot').textContent=f(d.total);$('cnt').textContent=d.orders+' sales today · '+d.date;
$('upd').textContent='updated '+new Date(d.updated).toLocaleTimeString('en-GB');
$('g').innerHTML=d.premises.sort((a,b)=>b.sales-a.sales).map(p=>{const mins=p.last_sale?Math.round((Date.now()-new Date(p.last_sale))/60000):null;
const st=p.open_shifts?(mins!==null&&mins>45?'<span class="warn">open, quiet '+mins+' min</span>':'<span class="ok">trading</span>'):'<span class="sub">closed</span>';
return `<div class="card"><b>${p.name.replace(/</g,'&lt;')}</b> <span class="sub">${st}</span><div class="n">${f(p.sales)}</div>
<div class="sub">${p.orders} sales · last hour ${f(p.last_hour)}${p.voids?` · <span class="bad">${p.voids} void${p.voids>1?'s':''}</span>`:''}</div></div>`}).join('')}catch(e){$('err').textContent='Offline - retrying...'}}
load();setInterval(load,30000);
