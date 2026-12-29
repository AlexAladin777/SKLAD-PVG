/* Shared arrangement via Supabase. Table plan(id text pk, data jsonb, updated bigint).
   Rows: "shared" = warehouse, projects list, passports, plan scales; "p_<projectId>" = that project's zones,
   assignments, positions on plans and labels. Two people editing different projects never overwrite each other. */
(function(){
  const URL_='https://ztzrvzjfsjfkmytyrpof.supabase.co', KEY='sb_publishable_JZblhD2WUAgvufh_f4vDCA_3d6jPpCr';
  if(!URL_||!KEY)return;
  const H={apikey:KEY,'Content-Type':'application/json'};if(/^eyJ/.test(KEY))H.Authorization='Bearer '+KEY;
  const API=URL_.replace(/\/$/,'')+'/rest/v1/plan';
  const PER=['zones','as','pos','labels'];
  let get,apply,status,t=null,busy=false,started=false,ready=false;
  // change log: every browser writes only its own row "log_<device>", so entries of different people never collide
  let DEV='';try{DEV=localStorage.getItem('eq-dev')||'';if(!DEV){DEV=Date.now().toString(36)+Math.random().toString(36).slice(2,7);localStorage.setItem('eq-dev',DEV)}}catch(e){DEV=Math.random().toString(36).slice(2)}
  const MYLOG='log_'+DEV;
  const seen={},sent={};   // row id -> updated seen from server; row id -> JSON last sent/received
  function zoneHall(S){const m={};for(const z of S.zones||[])m[z.id]=z.hallId;return m}
  function split(S){
    const zh=zoneHall(S),sh={};for(const k in S)if(!PER.includes(k)&&k!=='log'&&k!=='logR')sh[k]=S[k];
    sh.pos={};const parts={shared:sh};if((S.log||[]).length)parts[MYLOG]={items:S.log};
    for(const h of S.halls||[])parts['p_'+h.id]={zones:[],as:{},pos:{},labels:[]};
    for(const z of S.zones||[]){const p=parts['p_'+z.hallId];if(p)p.zones.push(z)}
    for(const k in S.as||{}){const p=parts['p_'+zh[S.as[k]]];if(p)p.as[k]=S.as[k]}
    for(const k in S.pos||{}){const p=parts['p_'+zh[(S.as||{})[k]]];(p||sh).pos[k]=S.pos[k]}
    for(const l of S.labels||[]){const p=parts['p_'+l.h];if(p)p.labels.push(l)}
    return parts;
  }
  function merge(S,id,d){
    S=JSON.parse(JSON.stringify(S));d=d||{};
    if(id===MYLOG){if((d.items||[]).length>(S.log||[]).length)S.log=d.items;return S}
    if(id.startsWith('log_')){S.logR={...(S.logR||{}),[id]:d.items||[]};return S}
    if(id==='shared'){
      const zh=zoneHall(S),keep={};for(const k of PER)keep[k]=S[k];
      const pos={};for(const k in S.pos||{})if(zh[(S.as||{})[k]])pos[k]=S.pos[k];
      const N={...d,log:S.log,logR:S.logR};for(const k of PER)N[k]=keep[k];N.pos={...pos,...(d.pos||{})};return N;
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
          ready=true;await sendAll();status('· общая расстановка');return;
        }
      }
      const order=list.slice().sort((a,b)=>a.id==='shared'?-1:b.id==='shared'?1:0);
      for(const r of order){
        if(r.id==='main'||!(r.updated>(seen[r.id]||0)))continue;
        if(cur[r.id]&&sent[r.id]!==undefined&&JSON.stringify(cur[r.id])!==sent[r.id])continue; // local unsent edits win
        if(r.id!=='shared'&&!r.id.startsWith('log_')&&!(get().halls||[]).some(h=>'p_'+h.id===r.id)&&seen.shared)continue;
        const a=await req(API+'?id=eq.'+encodeURIComponent(r.id)+'&select=data,updated',{headers:H});if(!a[0])continue;
        if(busy)return;
        {const now=split(get())[r.id];if(now&&sent[r.id]!==undefined&&JSON.stringify(now)!==sent[r.id])continue}
        seen[r.id]=a[0].updated;apply(merge(get(),r.id,a[0].data));{const p=split(get())[r.id];if(p)sent[r.id]=JSON.stringify(p)}
      }
      if(!ready){ready=true;clearTimeout(t);t=setTimeout(()=>sendAll(),300)}
      status('· общая расстановка');
    }catch(e){status('· нет связи с общей базой, правки в браузере')}
  }
  // three-way merge: what changed locally since the last sync (base -> mine) is applied on top of the server's copy
  function patch(A,B,T){
    const df=(x,y)=>JSON.stringify(x)!==JSON.stringify(y),ob=x=>x&&typeof x==='object'&&!Array.isArray(x),ls=x=>Array.isArray(x)&&x.every(i=>i&&i.id);
    T=JSON.parse(JSON.stringify(T||{}));
    for(const k of new Set([...Object.keys(A),...Object.keys(B)])){
      if(!df(A[k],B[k]))continue;
      if(ob(A[k])&&ob(B[k])&&ob(T[k])){for(const q of new Set([...Object.keys(A[k]),...Object.keys(B[k])]))if(df(A[k][q],B[k][q])){if(q in B[k])T[k][q]=B[k][q];else delete T[k][q]}}
      else if(ls(A[k])&&ls(B[k])&&ls(T[k])){
        const a=new Map(A[k].map(x=>[x.id,x])),b=new Map(B[k].map(x=>[x.id,x]));
        T[k]=T[k].filter(x=>!(a.has(x.id)&&!b.has(x.id))).map(x=>a.has(x.id)&&b.has(x.id)&&df(a.get(x.id),b.get(x.id))?b.get(x.id):x);
        B[k].forEach((x,n)=>{if(!a.has(x.id)&&!T[k].some(y=>y.id===x.id))T[k].splice(Math.min(n,T[k].length),0,x)});
      }else if(k in B)T[k]=B[k];else delete T[k];
    }
    return T;
  }
  async function sendRow(id,mine){
    const e=encodeURIComponent(id),J={...H,Prefer:'return=representation'};
    for(let n=0;n<6;n++){
      const srv=(await req(API+'?id=eq.'+e+'&select=data,updated',{headers:H}))[0];
      const now=Math.max(Date.now(),((srv&&srv.updated)||0)+1);
      if(!srv){await req(API,{method:'POST',headers:{...H,Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{id,data:mine,updated:now}])});return{data:mine,updated:now,merged:false}}
      const foreign=srv.updated!==seen[id]&&id!==MYLOG&&sent[id]!==undefined;
      const data=foreign?patch(JSON.parse(sent[id]),mine,srv.data):mine;
      // written only if nobody saved in between, otherwise merge again
      const r=await req(API+'?id=eq.'+e+'&updated=eq.'+srv.updated+'&select=updated',{method:'PATCH',headers:J,body:JSON.stringify({data,updated:now})});
      if(r&&r.length)return{data,updated:now,merged:foreign};
      await new Promise(r=>setTimeout(r,80+Math.random()*200));
    }
    throw new Error('busy');
  }
  async function sendAll(){
    if(busy){clearTimeout(t);t=setTimeout(()=>sendAll(),300);return}
    busy=true;let again=false;
    try{
      const parts=split(get());
      for(const id in parts){
        const j=JSON.stringify(parts[id]);if(sent[id]===j)continue;
        const r=await sendRow(id,parts[id]);
        // edits made while the request was running stay on top
        const cur=split(get())[id],cj=cur&&JSON.stringify(cur);
        seen[id]=r.updated;
        if(r.merged){const d=cj!==j&&cur?patch(parts[id],cur,r.data):r.data;apply(merge(get(),id,d));if(cj!==j)again=true;
          sent[id]=cj!==j?JSON.stringify(r.data):JSON.stringify(split(get())[id])}
        else{sent[id]=j;if(cj!==j)again=true}
      }
      status('· сохранено для всех');
    }catch(e){status('· не сохранилось в общей базе, копия в браузере');again=true}
    busy=false;if(again){clearTimeout(t);t=setTimeout(()=>sendAll(),1500)}
  }
  window.SYNC={
    start(g,a,s){get=g;apply=a;status=s;status('· подключаюсь…');pull();setInterval(pull,4000)},
    push(){status&&status('· сохранение…');clearTimeout(t);t=setTimeout(()=>{if(ready)sendAll()},700)}
  };
})();
