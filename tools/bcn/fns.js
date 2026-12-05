//@@tick
function tick(){
  /* counts down to the first flight if they added one, otherwise to the morning they arrive */
  var now=Date.now(),c=$("count"),n=$("now"),fs=flights(),p=D0.split("-"),land=new Date(+p[0],+p[1]-1,+p[2]).getTime(),fl=fs.length&&fs[0].d>now&&fs[0].d<land+864e5?fs[0].d:0;
  function boxes(ms){var d=Math.floor(ms/864e5),h=Math.floor(ms%864e5/36e5),m=Math.floor(ms%36e5/6e4);c.innerHTML="<div><b>"+d+"</b><span>days</span></div><div><b>"+h+"</b><span>hours</span></div><div><b>"+m+"</b><span>min</span></div>";}
  if(!CFGSET){c.innerHTML="";n.textContent="Set your dates to start the countdown";}
  else if(fl){boxes(fl-now);n.textContent="until wheels up";}
  else if(TODAY<D0){boxes(land-now);n.textContent="until "+CITIES[0][0];}
  else if(TODAY<=DN){var t=dayToday();c.innerHTML="";n.textContent=t?"Day "+t.n+" of "+NDAYS+" · "+t.title:"¡Buen viaje!";}
  else{c.innerHTML="";n.textContent="Bienvenidos a casa.";}
}
//@@map
/* ---------- map: the east coast, two cities and the train between them ---------- */
function curStop(){if(TODAY<D0)return -1;if(TODAY>DN)return 2;var d=dayToday();return d&&d.n>=XDAY?1:0;}
var MAPKEY="";function mapKey(){return curStop()+"|"+TODAY;}
function drawMap(){
  function P(lon,lat){return[((lon+1.9)*66).toFixed(1),((42.75-lat)*72).toFixed(1)];}
  var coast=[[3.17,42.75],[3.17,42.43],[3.32,42.32],[3.2,41.9],[2.8,41.68],[2.2,41.35],[1.6,41.18],[1.25,41.1],[0.87,40.86],[0.9,40.7],[0.6,40.55],[0.4,40.35],[0.0,39.97],[-0.2,39.65],[-0.32,39.45],[-0.22,39.18],[-0.15,38.99],[0.12,38.84],[0.23,38.73],[-0.05,38.53],[-0.4,38.4]];
  /* the land runs off the top, left and bottom of the picture, so the only edge that shows is the coast */
  var top=P(coast[0][0],coast[0][1]),end=P(coast[coast.length-1][0],coast[coast.length-1][1]);
  var land="M-30 -30 L"+top[0]+" -30 "+coast.map(function(p){var q=P(p[0],p[1]);return"L"+q[0]+" "+q[1];}).join(" ")+" L"+end[0]+" 340 L-30 340Z";
  /* the railway: one smooth curve that stays inland, clear of the coastline between the two cities */
  var bend=[[1.0,41.55],[-0.35,40.6]];if(CFG.first==="v")bend.reverse();
  var pts=CITIES.map(function(c){return P(c[1],c[2]);}),c=curStop();MAPKEY=mapKey();
  var b1=P(bend[0][0],bend[0][1]),b2=P(bend[1][0],bend[1][1]);
  var line="M"+pts[0][0]+" "+pts[0][1]+" C"+b1[0]+" "+b1[1]+" "+b2[0]+" "+b2[1]+" "+pts[1][0]+" "+pts[1][1];
  var h='<svg viewBox="0 0 380 310" role="img" aria-label="Map of the route between Barcelona and Valencia"><path class="land" d="'+land+'"/><path class="'+(c>=1?"route":"todo")+'" d="'+line+'"/>';
  CITIES.forEach(function(ci,i){
    var q=pts[i],here=i===c;
    h+='<g class="pin'+(here?" cur":i<c?" been":"")+'" data-day="'+ci[3]+'" tabindex="0" role="button" aria-label="'+ci[0]+'"><circle class="h" cx="'+q[0]+'" cy="'+q[1]+'" r="5" style="animation-delay:'+(i*.4)+'s"/><circle class="c" cx="'+q[0]+'" cy="'+q[1]+'" r="5"/>'+
       '<text class="n" x="'+(+q[0]+13)+'" y="'+(+q[1]-3)+'" text-anchor="start">'+(here?"WE ARE HERE":"STOP "+(i+1))+'</text><text x="'+(+q[0]+13)+'" y="'+(+q[1]+9)+'" text-anchor="start">'+ci[0]+"</text></g>";
  });
  var TRAIN='<circle r="9"/><text y="4" text-anchor="middle">🚆</text>';
  if(c<0)h+='<g class="coach"><animateMotion dur="9s" repeatCount="indefinite" keyPoints="0;0;1;1" keyTimes="0;.15;.85;1" calcMode="linear" path="'+line+'"/>'+TRAIN+"</g>";
  else{var at=pts[Math.min(c,1)];var bcn=CITIES[Math.min(c,1)][0]==="Barcelona";h+='<g class="coach" transform="translate('+(+at[0]-(bcn?3:20))+","+(+at[1]-(bcn?21:5))+')">'+TRAIN+"</g>";}   /* beside the pin on the land side: clear of the pin, its label and the railway */
  $("map").innerHTML=h+"</svg>";
  if(!drawMap.on){drawMap.on=1;setInterval(function(){if(mapKey()!==MAPKEY)drawMap();},60000);}else return;
  $("map").addEventListener("click",function(e){var g=e.target.closest(".pin");if(!g)return;if(VIS){vdGo(+g.getAttribute("data-day"),true);return;}UI.day=+g.getAttribute("data-day");saveUI();go("days");});
}
//@@places
function phCity(d){return DAYS[d-1].city;}
var PLACES=["On the way",CITIES[0][0],CITIES[1][0],"Heading home"];
function pcity(m){return m.city||phCity(m.day);}
function tdN(before,after){var td=dayToday();return td?td.n:(TODAY>DN?after:before);}
function placeDays(c){if(c==="On the way")return[1];if(c==="Heading home")return[NDAYS];var o=[];DAYS.forEach(function(d){if(d.city===c)o.push(d.n);});return o;}
function placeDay(c){var ds=placeDays(c),n=tdN(1,NDAYS),best=ds[0];ds.forEach(function(x){if(x<=n)best=x;});return best;}
function placeNow(){var td=dayToday();if(!td)return TODAY>DN?CITIES[1][0]:"On the way";return phCity(td.n);}
function placePast(c){var n=tdN(0,NDAYS+1),ds=placeDays(c);return c!==placeNow()&&ds[ds.length-1]<n;}
function placeReached(c){return placeDays(c)[0]<=tdN(0,NDAYS);}
//@@now
function drawNow(){
  var el=$("nowes");if(!el)return;var now=Date.now(),sp=new Date(now+36e5),h=sp.getUTCHours()+sp.getUTCMinutes()/60,ds=sp.toISOString().slice(0,10);
  var clock=(sp.getUTCHours()%12||12)+":"+("0"+sp.getUTCMinutes()).slice(-2)+" "+(sp.getUTCHours()<12?"AM":"PM"),diff=1+new Date().getTimezoneOffset()/60;
  var fs=flights(),air=fs.filter(function(f){return now>=f.d&&now<f.a;})[0],st,ic="📍";
  if(air){ic="✈️";var lm=Math.round((air.a-now)/6e4);st="In the air on "+air.n+" from "+air.f+" to "+air.t+". About "+(lm<60?lm+" minutes":Math.floor(lm/60)+"h "+("0"+lm%60).slice(-2)+"m")+" until they land.";}
  else if(!CFGSET){el.innerHTML='<div class="dmeta">They haven\'t set their dates yet.</div>';return;}
  else if(ds<D0){st=fs.length&&now<fs[0].d?"Still at home. Their first flight leaves in "+rel(fs[0].d-now)+".":"Still at home. The trip starts "+nice(D0)+".";ic="🏠";}
  else if(ds>DN){st="Home again.";ic="🏠";}
  else{
    var d=DAYS.filter(function(x){return x.date===ds;})[0];if(!d){el.innerHTML="";return;}
    var city=d.city;
    if(h<7){st="Asleep, probably. It's the middle of the night in "+city+".";ic="🌙";}
    else if(d.n===NDAYS){st="Last day: packing up and heading home from "+city+".";ic="🧳";}
    else if(d.n===1&&h<14){st="Arriving and settling into "+city+".";ic="🛬";}
    else if(h<9.5){st="Breakfast in "+city+".";ic="☕";}
    else if(d.drive&&h<15){st="On the way to "+city+" by train, or about to be.";ic="🚆";}
    else if(h<13.5){st="Out for the morning. Today's plan: "+d.title+".";ic="🗺️";}
    else if(h<16){st="Lunchtime. Spain eats late, so probably at a table somewhere in "+city+".";ic="🍽️";}
    else if(h<20){st="Free time, exploring "+city+".";ic="🚶";}
    else if(h<23.5){st="Dinner time. In Spain it starts around 9.";ic="🍷";}
    else{st="Winding down for the night in "+city+".";ic="🌙";}
  }
  var w=wxFor(ds);
  el.innerHTML='<div class="nwt"><b>'+clock+'</b><span>in Spain · '+["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][sp.getUTCDay()]+(diff?" · "+Math.abs(diff)+(Math.abs(diff)===1?" hour ":" hours ")+(diff>0?"ahead of":"behind")+" you":" · same time as you")+'</span></div><div class="nws"><i>'+ic+"</i><p>"+esc(st)+"</p></div>"+(w&&ds>=D0&&ds<=DN?'<div class="dmeta">'+esc(w.city)+" today: "+wxLine(ds)+"</div>":"")+'<div class="dmeta" style="margin-top:6px">A best guess from their plan.</div>';
}
//@@stops
var STOPS=[[CITIES[0][0],[],1],[CITIES[1][0],[],XDAY]];DAYS.forEach(function(d){STOPS[d.n>=XDAY?1:0][1].push(d.n);});
var MPL={},HGEO={};
function mq(t){t=String(t).replace(/\s+(at|by)\s+(golden hour|night|dusk|sunset)$/i,"");var m=/^.*?\b(?:at|in)\s+([A-ZÁÉÍÓÚÑ].*)$/.exec(t);return m?m[1]:t;}
function gmq(q){return"https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(q);}
function gmll(a,b){return"https://www.google.com/maps/search/?api=1&query="+a.toFixed(6)+"%2C"+b.toFixed(6);}
function stopNow(){
  /* which city they're in today; before the trip it's the first one, after it nothing */
  if(TODAY<D0)return 0;if(TODAY>DN)return -1;
  var d=dayToday();return d?(d.n>=XDAY?1:0):-1;
}
//@@runtime
/* ---------- trip dates: set once by the family, synced to every phone and to the family page ---------- */
function packTabs(){return GRP?PEOPLE.map(function(n,i){return["p"+i,n];}).concat([["shared","Shared"]]):[["a",NAMES.a],["b",NAMES.b],["shared","Shared"]];}
function cfgSync(){
  var c=cfgClean(T["sp.cfg.t"]);if(!c||cfgStr(c)===(CFGSET?cfgStr(CFG):""))return;
  lsSet("bv-cfg",JSON.stringify(c));
  /* reload into the new plan, but only if this phone really kept it, so a phone that can't store anything never loops */
  var back=null;try{back=cfgClean(JSON.parse(lsGet("bv-cfg")||"null"));}catch(e){}
  if(cfgStr(back)===cfgStr(c)&&!cfgSync.done){cfgSync.done=1;setTimeout(function(){location.reload();},VIS?0:700);}
}
function cfgSheet(){
  if(!need())return;
  function opt(v,cur,l){return'<option value="'+v+'"'+(String(v)===String(cur)?" selected":"")+">"+l+"</option>";}
  var nn="";for(var i=1;i<=10;i++)nn+=i+",";nn=nn.split(",").filter(Boolean);
  sheet("<h2>Your trip dates</h2><p class=\"lead\">The app lays out a day-by-day plan from these. You can change them later.</p>"+
    '<div class="lab">The day you land in Spain</div><input type="date" id="cfstart" value="'+esc(CFG.start)+'">'+
    '<div class="lab">Which city first?</div><select id="cffirst">'+opt("b",CFG.first,"Barcelona first, then Valencia")+opt("v",CFG.first,"Valencia first, then Barcelona")+"</select>"+
    '<div class="lab">Nights in Barcelona</div><select id="cfnb">'+nn.map(function(x){return opt(x,CFG.nb,x);}).join("")+"</select>"+
    '<div class="lab">Nights in Valencia</div><select id="cfnv">'+nn.map(function(x){return opt(x,CFG.nv,x);}).join("")+"</select>"+
    '<div class="lab">Where you\'re staying in Barcelona (optional)</div><input type="text" id="cfhb" maxlength="60" placeholder="Hotel or apartment name" value="'+esc(CFG.hb)+'">'+
    '<div class="lab">Where you\'re staying in Valencia (optional)</div><input type="text" id="cfhv" maxlength="60" placeholder="Hotel or apartment name" value="'+esc(CFG.hv)+'">'+
    '<div class="err" id="cferr"></div><button class="go gold" id="cfsave">Save the dates</button>'+
    (CFGSET?'<div class="dmeta" style="margin-top:8px">If you change the number of nights, stars, notes and photos stay with their day number, so check them afterwards.</div>':"")+
    '<div class="dmeta" style="margin-top:6px">Where you\'re staying is only shown to your own group, never on the family page.</div>');
}
function drawCfg(){
  var c=$("cfgcard");if(c)c.style.display=!VIS&&!CFGSET&&NET!=="lock"?"block":"none";
  var l=$("cfgline");if(l)l.textContent=CFGSET?RANGE+" · "+CITIES[0][0]+" "+(CFG.first==="b"?CFG.nb:CFG.nv)+" nights, "+CITIES[1][0]+" "+(CFG.first==="b"?CFG.nv:CFG.nb)+" nights":"Not set yet.";
}
document.addEventListener("click",function(e){
  if(e.target.closest&&e.target.closest("[data-cfg]")){cfgSheet();return;}
  if(e.target.id==="cfsave"){
    var c=cfgClean({start:$("cfstart").value,first:$("cffirst").value,nb:$("cfnb").value,nv:$("cfnv").value,hb:$("cfhb").value,hv:$("cfhv").value});
    if(!c){$("cferr").textContent="Pick the day you land.";return;}
    put("sp.cfg.t",Object.assign({by:BY(),at:Date.now()},c));closeSheet();toast("Saved. Laying out your days…");cfgSync();
  }
});
(function(){var all=drawAll;drawAll=function(){all();drawCfg();};})();
