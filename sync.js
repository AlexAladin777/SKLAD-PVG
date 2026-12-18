/* Shared arrangement via Supabase (optional). Fill URL and KEY to turn it on. */
(function(){
  const URL_='', KEY='';
  if(!URL_||!KEY)return;
  const H={apikey:KEY,'Content-Type':'application/json'};if(/^eyJ/.test(KEY))H.Authorization='Bearer '+KEY;
  const ep=URL_.replace(/\/$/,'')+'/rest/v1/plan?id=eq.main';
  let get,apply,status,last=0,t=null,busy=false,dirty=false;
  async function pull(){
    if(busy||dirty)return;
    try{const r=await fetch(ep+'&select=data,updated',{headers:H});if(!r.ok)throw 0;const a=await r.json();
      if(a[0]&&a[0].updated>last){last=a[0].updated;if(a[0].data&&a[0].data.zones)apply(a[0].data)}
      else if(!a[0]&&!last){await send(get());return}
      status('· общая расстановка');
    }catch(e){status('· нет связи с общей базой, правки в браузере')}
  }
  async function send(S){
    busy=true;dirty=false;const now=Date.now();
    try{const r=await fetch(URL_.replace(/\/$/,'')+'/rest/v1/plan',{method:'POST',headers:{...H,Prefer:'resolution=merge-duplicates'},body:JSON.stringify({id:'main',data:S,updated:now})});if(!r.ok)throw 0;last=now;status('· сохранено для всех')}
    catch(e){status('· не сохранилось в общей базе, копия в браузере')}
    busy=false;
  }
  window.SYNC={
    start(g,a,s){get=g;apply=a;status=s;status('· подключаюсь…');pull();setInterval(pull,4000)},
    push(S){dirty=true;status&&status('· сохранение…');clearTimeout(t);t=setTimeout(()=>send(get?get():S),700)}
  };
})();
