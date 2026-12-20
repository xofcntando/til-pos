fetch('/pricing.json').then(r=>r.json()).then(function(c){
  var e=function(s){var d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML};
  var sym=c.currency_symbol||'$', ct=c.contact||{};
  var link=function(plan){
    var msg=encodeURIComponent('Hi, I am interested in Ntando Till ('+plan+').');
    if(ct.whatsapp)return 'https://wa.me/'+String(ct.whatsapp).replace(/\D/g,'')+'?text='+msg;
    if(ct.email)return 'mailto:'+ct.email+'?subject='+encodeURIComponent('Ntando Till - '+plan)+'&body='+msg;
    return '/';
  };
  document.getElementById('plans').innerHTML=(c.plans||[]).map(function(p){
    var price=p.price==null?'<div class="price">'+e(p.price_label||'Custom')+'</div>':'<div class="price">'+e(sym)+e(p.price)+' <small>'+e(c.period||'')+'</small></div>';
    return '<div class="plan'+(p.highlight?' hl':'')+'"><h2>'+e(p.name)+'</h2><div class="tag">'+e(p.tagline)+'</div>'+price+
      '<ul>'+(p.features||[]).map(function(f){return '<li>'+e(f)+'</li>'}).join('')+'</ul>'+
      '<a class="btn'+(p.highlight?'':' alt')+'" href="'+link(p.name)+'">'+((ct.whatsapp||ct.email)?(p.price==null?'Talk to us':'Get '+e(p.name)):'Try the demo')+'</a></div>';
  }).join('');
  document.getElementById('setup').textContent=c.setup_note||'';
  document.getElementById('faq').innerHTML=(c.faq||[]).map(function(q){return '<details><summary>'+e(q[0])+'</summary><p>'+e(q[1])+'</p></details>'}).join('');
  var parts=[];
  if(ct.whatsapp)parts.push('<a class="btn alt" href="'+link('demo')+'">WhatsApp us</a>');
  if(ct.email)parts.push('<a class="btn alt" href="mailto:'+e(ct.email)+'">Email sales</a>');
  if(ct.phone)parts.push('<a class="btn alt" href="tel:'+e(ct.phone)+'">Call '+e(ct.phone)+'</a>');
  document.getElementById('contact').innerHTML=parts.join(' ');
});
