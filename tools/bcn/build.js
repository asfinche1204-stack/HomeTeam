/* ---------- this family's dates: sp.cfg.t {start,first,nb,nv,hb,hv} ----------
   start = the day they land in the first city; first = "b" or "v"; nb / nv = nights in Barcelona / Valencia;
   hb / hv = where they are staying (optional). The page is laid out once, when it loads, so a change of dates
   is saved on this phone and the page reloads with the new plan. */
var CFG0={start:"2026-12-19",first:"b",nb:4,nv:3,hb:"",hv:""};
function cfgClean(c){
  if(!c||typeof c!=="object"||!/^\d{4}-\d\d-\d\d$/.test(c.start||"")||isNaN(Date.parse(c.start+"T00:00:00Z")))return null;
  var nb=Math.round(+c.nb),nv=Math.round(+c.nv);if(!(nb>=1&&nb<=14&&nv>=1&&nv<=14))return null;
  return{start:c.start,first:c.first==="v"?"v":"b",nb:nb,nv:nv,hb:String(c.hb||"").trim().slice(0,60),hv:String(c.hv||"").trim().slice(0,60)};
}
function cfgStr(c){return c?[c.start,c.first,c.nb,c.nv,c.hb,c.hv].join("|"):"";}
var CFG=(function(){var c=null;try{c=JSON.parse(lsGet("bv-cfg")||"null");}catch(e){}return cfgClean(c);})(),CFGSET=!!CFG;if(!CFG)CFG=CFG0;
function addDays(ds,n){var p=ds.split("-");return new Date(Date.UTC(+p[0],+p[1]-1,+p[2]+n)).toISOString().slice(0,10);}
function dowOf(ds){var p=ds.split("-");return["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(Date.UTC(+p[0],+p[1]-1,+p[2])).getUTCDay()];}
var XDAY=0; /* the day number of the train ride: from this day on they are in the second city */
(function(){
  var k1=CFG.first,k2=k1==="b"?"v":"b",C1=CITY[k1],C2=CITY[k2],n1=k1==="b"?CFG.nb:CFG.nv,n2=k1==="b"?CFG.nv:CFG.nb,n=0,i;
  function hol(date,k,dw){var md=date.slice(5),o=[];HOL.forEach(function(h){if(h[0]===md&&h[1].indexOf(k)>-1)o.push(h[2]);});
    if(dw==="Sun")o.push(k==="b"?"Sunday: La Boqueria and the other food markets are closed.":"Sunday: the Mercado Central is closed.");return o.join(" ");}
  function add(k,C,o){n++;var date=addDays(CFG.start,n-1),dw=dowOf(date),home=o.stay==="";
    DAYS.push({n:n,date:date,dow:dw,ck:k,city:C.name,title:o.title,stay:home?"":C.name,hotel:home?"":(k==="b"?CFG.hb:CFG.hv),meals:[],drive:o.drive||"",
      set:o.set.slice(),open:o.open.map(function(x){return x.slice();}),tip:o.tip||"",hol:hol(date,k,dw)});
    MORE[n]=(o.more||[]).map(function(x){return x.slice();});}
  function full(k,C,j){var t=C.days[j];if(t)add(k,C,t);else add(k,C,{title:"A free day in "+C.name,set:["Nothing planned. Go back to what you loved, or to something you starred and missed"],open:C.freeIdeas,more:[],tip:""});}
  add(k1,C1,{title:"Arrive in "+C1.name,set:C1.arrive,open:C1.arriveIdeas,more:C1.arriveMore,tip:C1.arriveTip});
  for(i=0;i<n1-1;i++)full(k1,C1,i);
  XDAY=n+1;
  add(k2,C2,{title:"Train to "+C2.name,drive:"Train · about 3 hours",
    set:["Morning: one last walk and coffee in "+C1.name+", then check out",
         "The direct Euromed train runs between Barcelona Sants and València Joaquín Sorolla in about 3 hours. Be at the station 30 minutes early: bags go through a scanner before the platform",
         "Drop the bags where you're staying in "+C2.name,
         "Evening: a first walk and dinner"],
    open:C2.arriveIdeas,more:C2.arriveMore,tip:"Seats are assigned and there is luggage space at the end of each coach. Bring lunch or snacks for the ride. Fewer trains run on Dec 25 and Jan 1, so book those days early."});
  for(i=0;i<n2-1;i++)full(k2,C2,i);
  add(k2,C2,{title:"Heading home",stay:"",
    set:C2.leave.concat(["Flying home from "+C1.name+" instead? Take a morning train back, and leave at least 4 hours between the train's arrival and the flight"]),
    open:[["Spend the coins","Airport coffee and one last jamón sandwich.","eat"],
          ["Liquids go in the checked bag","Olive oil, wine and anything spreadable won't clear security in a carry-on.","do"],
          ["Turrón for home","Vacuum-packed nougat travels well and is fine in a carry-on.","do"]],
    more:[],tip:"Check in online the day before, and keep the passports in the bag that stays with you."});
  CITIES=[[C1.name,C1.lon,C1.lat,1,"L"],[C2.name,C2.lon,C2.lat,XDAY,"L"]];
  WX=[[C1.name,C1.wx[0],C1.wx[1]],[C2.name,C2.wx[0],C2.wx[1]]];
})();
var NDAYS=DAYS.length,D0=DAYS[0].date,DN=DAYS[NDAYS-1].date;
function mdOf(ds){var p=ds.split("-");return MON[+p[1]-1]+" "+(+p[2]);}
var RANGE=mdOf(D0)+" – "+mdOf(DN)+", "+DN.slice(0,4);
(function(){
  var e=$("eyebrow");if(e)e.textContent=CFGSET?RANGE:"Dates not set yet · sample week shown";
  var s=$("herosub");if(s)s.textContent=CITY[CFG.first].stamp+" · "+CITY[CFG.first==="b"?"v":"b"].stamp;
  if($("stn"))$("stn").textContent=CFG.nb+CFG.nv;if($("std"))$("std").textContent=NDAYS;
  document.title="Navidad juntos · "+CITIES[0][0]+" + "+CITIES[1][0];
})();
