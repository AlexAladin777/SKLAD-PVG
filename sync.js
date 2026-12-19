/* Shared arrangement via Supabase. Table plan(id text pk, data jsonb, updated bigint).
   Rows: "shared" = warehouse, projects list, passports, plan scales; "p_<projectId>" = that project's zones,
   assignments, positions on plans and labels. Two people editing different projects never overwrite each other. */
(function(){
  const URL_='https://ztzrvzjfsjfkmytyrpof.supabase.co', KEY='sb_publishable_JZblhD2WUAgvufh_f4vDCA_3d6jPpCr';
  if(!URL_||!KEY)return;
  const H={apikey:KEY,'Content-Type':'application/json'};if(/^eyJ/.test(KEY))H.Authorization='Bearer '+KEY;
  const API=URL_.replace(/\/$/,'')+'/rest/v1/plan';
  const PER=['zones','as','pos','labels'];
  let get,apply,status,t=null,busy=false,started=false;
  const seen={},sent={};   // row id -> updated seen from server; row id -> JSON last sent/received
  function zoneHall(S){const m={};for(const z of S.zones||[])m[z.id]=z.hallId;return m}
  function split(S){
    const zh=zoneHall(S),sh={};for(const k in S)if(!PER.includes(k))sh[k]=S[k];
    sh.pos={};const parts={shared:sh};
    for(const h of S.halls||[])parts['p_'+h.id]={zones:[],as:{},pos:{},labels:[]};
    for(const z of S.zones||[]){const p=parts['p_'+z.hallId];if(p)p.zones.push(z)}
    for(const k in S.as||{}){const p=parts['p_'+zh[S.as[k]]];if(p)p.as[k]=S.as[k]}
    for(const k in S.pos||{}){const p=parts['p_'+zh[(S.as||{})[k]]];(p||sh).pos[k]=S.pos[k]}
    for(const l of S.labels||[]){const p=parts['p_'+l.h];if(p)p.labels.push(l)}
    return parts;
  }
  function merge(S,id,d){
    S=JSON.parse(JSON.stringify(S));d=d||{};
    if(id==='shared'){
      const zh=zoneHall(S),keep={};for(const k of PER)keep[k]=S[k];
      const pos={};for(const k in S.pos||{})if(zh[(S.as||{})[k]])pos[k]=S.pos[k];
      const N={...d};for(const k of PER)N[k]=keep[k];N.pos={...pos,...(d.pos||{})};return N;
    }
    const hid=id.slice(2),old=new Set((S.zones||[]).filter(z=>z.hallId===hid).map(z=>z.id));
    S.zones=(S.zones||[]).filter(z=>z.hallId!==hid).concat(d.zones||[]);
    const as={};for(const k in S.as||{})if(!old.has(S.as[k]))as[k]=S.as[k];
    const pos={};for(const k in S.pos||{})if(!old.has((S.as||{})[k]))pos[k]=S.pos[k];
    S.as={...as,...(d.as||{})};S.pos={...pos,...(d.pos||{})};
    S.labels=(S.labels||[]).filter(l=>l.h!==hid).concat(d.labels||[]);
    return S;
  }
  async function req(u,o){const r=await fetch(u,o);if(!r.ok)throw new Error(r.status);return r.status===204?null:r.json()}
  async function pull(){
    if(busy)return;
    try{
      const list=await req(API+'?select=id,updated',{headers:H});
      const cur=split(get());
      if(!started){started=true;
        const ids=new Set(list.map(r=>r.id));
        if(!ids.has('shared')){   // first run: take the old single row if any, otherwise upload this browser's arrangement
          const old=list.find(r=>r.id==='main');
          if(old){const a=await req(API+'?id=eq.main&select=data',{headers:H});if(a[0]&&a[0].data&&a[0].data.zones)apply(a[0].data)}
          await sendAll(true);status('· общая расстановка');return;
        }
      }
      let S=get(),ch=false;
      const order=list.slice().sort((a,b)=>a.id==='shared'?-1:b.id==='shared'?1:0);
      for(const r of order){
        if(r.id==='main'||!(r.updated>(seen[r.id]||0)))continue;
        if(cur[r.id]&&sent[r.id]!==undefined&&JSON.stringify(cur[r.id])!==sent[r.id])continue; // local unsent edits win
        if(r.id!=='shared'&&!(S.halls||[]).some(h=>'p_'+h.id===r.id)&&seen.shared)continue;
        const a=await req(API+'?id=eq.'+encodeURIComponent(r.id)+'&select=data,updated',{headers:H});if(!a[0])continue;
        seen[r.id]=a[0].updated;S=merge(S,r.id,a[0].data);ch=true;
      }
      if(ch){apply(S);const p=split(get());for(const k in p)sent[k]=JSON.stringify(p[k])}
      status('· общая расстановка');
    }catch(e){status('· нет связи с общей базой, правки в браузере')}
  }
  async function sendAll(force){
    busy=true;const parts=split(get()),rows=[],now=Date.now();
    for(const id in parts){const j=JSON.stringify(parts[id]);if(force||sent[id]!==j)rows.push({id,data:parts[id],updated:now,_j:j})}
    try{
      if(rows.length){await req(API,{method:'POST',headers:{...H,Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows.map(({_j,...r})=>r))});
        for(const r of rows){sent[r.id]=r._j;seen[r.id]=now}}
      status('· сохранено для всех');
    }catch(e){status('· не сохранилось в общей базе, копия в браузере')}
    busy=false;
  }
  window.SYNC={
    start(g,a,s){get=g;apply=a;status=s;status('· подключаюсь…');pull();setInterval(pull,4000)},
    push(){status&&status('· сохранение…');clearTimeout(t);t=setTimeout(()=>{if(started)sendAll(false)},700)}
  };
})();
