"""Builds public/bcn.html (the Barcelona + València family trip) from public/spain.html.

    python3 tools/bcn/make.py

spain.html stays the source for everything the two trips share (sync, photos, packing, games, the family page).
This script swaps in the two-city content (data.js), lays the days out from each family's own dates (build.js),
and replaces the functions that were written around the Gate 1 tour (fns.js). Every replacement asserts that it
matched, so if spain.html changes underneath it the script stops and says where."""
import re,io,os
D=os.path.dirname(os.path.abspath(__file__))+'/'
R=os.path.join(D,'..','..','public')+'/'
s=io.open(R+'spain.html',encoding='utf-8').read()
data=io.open(D+'data.js',encoding='utf-8').read()
build=io.open(D+'build.js',encoding='utf-8').read()
F={}
for part in io.open(D+'fns.js',encoding='utf-8').read().split('//@@')[1:]:
    k,_,v=part.partition('\n');F[k.strip()]=v
def rep(a,b,n=1):
    global s
    c=s.count(a)
    assert c==n,(c,a[:90])
    s=s.replace(a,b)
def span(a,b,new,inc_end=False):
    """replace from the start of marker a up to (not including) marker b"""
    global s
    i=s.index(a);assert s.count(a)==1,(s.count(a),a[:60])
    j=s.index(b,i+len(a))
    if inc_end:j+=len(b)
    s=s[:i]+new+s[j:]
def line_of(prefix):
    """the whole line that starts with prefix (must be unique)"""
    i=s.index('\n'+prefix);assert s.count('\n'+prefix)==1,(s.count('\n'+prefix),prefix)
    j=s.index('\n',i+1);return s[i+1:j]

# ---------- head ----------
rep('<link rel="manifest" href="/spain.webmanifest">\n','')
rep('<meta name="apple-mobile-web-app-title" content="España">','<meta name="apple-mobile-web-app-title" content="Navidad">')
rep('<title>España 2026 · Trip Planner</title>','<title>Navidad juntos · Barcelona + València</title>')
rep('content="Our Spain trip, Nov 22 – Dec 2: day-by-day planner, open-time ideas, and packing lists."','content="A family Christmas in Barcelona and Valencia: day-by-day plans, ideas, packing lists and photos."')
rep('content="España 2026 · Trip Planner"','content="Navidad juntos · Barcelona + València"',2)
rep('<meta property="og:description" content="Madrid · Córdoba · Seville · Granada · Valencia · Barcelona. Day-by-day planner and packing lists.">','<meta property="og:description" content="A family Christmas in Barcelona and Valencia. Day-by-day plans, packing lists and photos.">')
rep('<meta name="twitter:description" content="Madrid · Córdoba · Seville · Granada · Valencia · Barcelona.">','<meta name="twitter:description" content="A family Christmas in Barcelona and Valencia.">')
rep('https://hometeam-osws.onrender.com/spain-og.png','https://tripjuntos.app/bcn-og.png',2)

# ---------- css ----------
rep('.tenant .mine,.tenant #tabs [data-t=pack]{display:none!important}','.tenant .mine{display:none!important}')
rep('</style>\n</head>','/* this trip has no tour group: no tour album, no tour story */\n#tacard,[data-tour],#lbtour,label:has(#phtour){display:none!important}\n.tip.hol{border-left-color:var(--gold,#f5b942)}\n#sheet select,#sheet input[type=date]{width:100%}\n#map{margin-bottom:12px}#map svg{display:block;border-radius:14px;overflow:hidden;background:rgba(6,14,30,.35)}\n</style>\n</head>')

# ---------- body ----------
rep('<div class="eyebrow">Nov 22 – Dec 2, 2026</div>','<div class="eyebrow" id="eyebrow"></div>')
rep('<h1>España <i>juntos</i></h1>','<h1>Navidad <i>juntos</i></h1>')
rep('<div class="sub">Madrid · Córdoba · Seville · Granada · Valencia · Barcelona</div>','<div class="sub" id="herosub">Barcelona · València</div>')
rep('  <section id="s-trip">\n','''  <section id="s-trip">
    <div class="card oonly" id="cfgcard" style="display:none">
      <span class="tr-eye">Start here</span>
      <h2>When is your trip?</h2>
      <p class="lead">Tell the app the day you land, which city comes first and how many nights you have in each. It lays out every day from that. Until then it shows a sample week.</p>
      <button class="go gold" data-cfg="1">Set our dates</button>
    </div>
''')
span('<div><b>6</b><span>cities</span></div>','</div>\n    <button class="card vonly tr-card"','<div><b>2</b><span>cities</span></div><div><b id="stn"></b><span>nights</span></div>\n        <div><b id="std"></b><span>days</span></div><div><b>1</b><span>train ride</span></div>\n      ')
rep('You are following our trip through Spain, Nov 22 to Dec 2. This page','You are following our Christmas trip to Barcelona and Valencia. This page')
rep('placeholder="Landed in Madrid! Share something with family and friends"','placeholder="We\'ve landed! Share something with family and friends"')
rep("Visitors see the route, today's tour stops, weather, flights, stamps, places you tick off, the game score and these updates. The page doesn't show them your bookings, notes, postcards, packing or hotel names.","Visitors see the route, each day's plan, weather, flights, stamps, places you tick off, the game score and these updates. The page doesn't show them your bookings, notes, postcards, packing or where you're staying.")
rep('<div class="tip">Mornings in Madrid and Granada sit near 40°F while Seville and Valencia afternoons reach the mid 60s. Layers beat one heavy coat.</div>','<div class="tip">Both cities are mild for December: afternoons near 60°F, mornings and evenings in the 40s. Valencia is usually the warmer and sunnier of the two. Layers beat one heavy coat.</div>')
rep('<li><b>3–4 hours of walking</b> on tour days, much of it cobblestone. Broken-in shoes matter more than anything else you pack.</li>','<li><b>Several hours of walking</b> a day, much of it on stone streets. Broken-in shoes matter more than anything else you pack.</li>')
rep('<li><b>Two long coach days</b> (to Valencia and the ride down to Andalusia). Keep snacks, a charger and a layer in the day bag, not the suitcase.</li>','<li><b>Holiday closures.</b> Dec 25, Jan 1 and Jan 6 are public holidays in both cities, and Dec 26 in Barcelona. Each day\'s page says what that means for it.</li>\n        <li><b>Two languages in each city:</b> Catalan in Barcelona, Valencian in Valencia, and Spanish everywhere. "Bon Nadal" is Merry Christmas in both.</li>')
rep('work the Madrid metro, Las Ramblas and around Sagrada Família.','work La Rambla, the Barcelona metro and around Sagrada Família.')
rep('<p class="lead">Five hotel changes on a coach tour: one suitcase each plus a day bag keeps this easy.</p>','<p class="lead">Two bases and one train ride: one suitcase each plus a day bag keeps this easy.</p>')
span('    <div class="card oonly tips">','    <div class="card tenonly">\n      <h2>Your space</h2>','''    <div class="card oonly tips">
      <h2>Practical notes</h2>
      <p class="lead">The things first-time visitors ask about.</p>
      <details open><summary>🎒 Pickpockets and valuables</summary><ul>
        <li>Barcelona is safe, and it is also the pickpocket capital of Spain. Valencia is calmer; the same habits apply.</li>
        <li>Use inside pockets or a zipped bag worn across your chest. Nothing in back pockets, no phone on the café table.</li>
        <li>Don't keep money, cards, passports and phones all in one place. Leave passports in the room safe and carry a photo.</li>
        <li>If strangers crowd you, ask you to sign something or "help" with a stain on your jacket, walk away.</li>
        <li>If something is stolen, report it to the police and keep a copy of the report for insurance.</li>
      </ul></details>
      <details><summary>💶 Money</summary><ul>
        <li>Cards and phone payments work almost everywhere. Keep some coins for markets and restrooms.</li>
        <li>For cash, use a bank ATM with a debit card. Avoid the Euronet machines, which charge high fees.</li>
        <li>If a card machine or ATM asks dollars or euros, choose euros.</li>
        <li>Tipping is light: round up, or leave 5–10% for a sit-down meal you loved.</li>
      </ul></details>
      <details><summary>🍽️ Meal times</summary><ul>
        <li>Lunch runs about 1:30 to 3:30 and dinner starts at 8:30 or later. Kitchens often close in between.</li>
        <li>With hungry children at 6 PM, look for tapas bars, markets and bakeries, which serve all day.</li>
        <li>A weekday menú del día (two courses, bread and a drink) is the best-value meal of the day.</li>
      </ul></details>
      <details><summary>🚇 Getting around</summary><ul>
        <li>Barcelona: the metro covers everything. A T-casual card holds 10 rides for one person; children under 4 ride free.</li>
        <li>Valencia: the old town is walkable, and buses, trams and the metro reach the beach and the City of Arts and Sciences.</li>
        <li>Taxis are metered and fair in both cities, and often the easy choice for a family.</li>
      </ul></details>
      <details><summary>🚻 Bathrooms</summary><ul>
        <li>Public bathrooms are rare. Use the one wherever you stop for lunch or a coffee.</li>
      </ul></details>
      <details><summary>🔌 Electricity</summary><ul>
        <li>Spain uses round two-pin plugs (Type C/F) at 230 volts.</li>
        <li>Anything marked "100–240V", which covers most phone and laptop chargers, needs only a plug adapter. Hair tools marked 120V only would need a converter.</li>
      </ul></details>
      <details><summary>🩺 If someone feels unwell</summary><ul>
        <li>Pharmacies (a green cross) give advice for minor things and there is always one open overnight nearby.</li>
        <li>The emergency number is 112.</li>
      </ul></details>
    </div>
''')
rep('<p class="lead">This space is private to your group. Nobody else on the tour sees your photos, notes or updates, except photos you choose to share with the tour group.</p>','''<p class="lead">This space is private to your family. Nobody else sees your photos, notes or bookings. The family page shows only what you choose to share.</p>
      <div class="lab">Trip dates</div>
      <p class="lead" style="margin:0 0 8px" id="cfgline"></p>
      <button class="go" data-cfg="1" style="margin:0 0 8px">Change dates or where we're staying</button>''')
rep('<div class="card mine">\n      <h2>Book before you fly</h2>','<div class="card oonly">\n      <h2>Book before you fly</h2>')
rep('<div class="card mine">\n      <h2>Before we leave the house</h2>','<div class="card oonly">\n      <h2>Before we leave the house</h2>')
span('<div class="foot">Itinerary follows','</div>\n  </section>\n</div>\n\n<div class="psst"','<div class="foot">The plans are suggestions, not bookings. Opening hours change over the holidays, so check the official site for anything you would be sad to miss.')

# ---------- data ----------
span('/* ---------- data ---------- */\n','/* ---------- helpers ---------- */',data)
rep('var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];\n','var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];\n'+build)
# tenant fixes for the Gate 1 tour do not apply
span('  var TENFIX={','}\nvar ME=lsGet("home-team-me");','')
rep('var NAMES=TEN?{a:"Partner 1",b:"Partner 2"}:{a:"Alan",b:"Nat"}','var NAMES={a:"Partner 1",b:"Partner 2"}')

# the sample trip for this page is its own made-up family, and its way out is this trip's sign-up
rep('var DEMO=SID==="demodemo";','var DEMO=SID==="demonada";')
rep('a.href="/join";a.innerHTML="<span>"+esc(tx("Sample trip: Ana and Luis are made up."))','a.href="/join?trip=bv";a.innerHTML="<span>"+esc(tx("Sample trip: this family is made up."))')
# ---------- dates sync ----------
rep('setPeople(j.people);T=j.trip||{};drawAll();','setPeople(j.people);T=j.trip||{};cfgSync();drawAll();')
rep('if(!j.trip){setNet("old");}else{T=j.trip;overlayQ();setNet("ok");publishRem();}','if(!j.trip){setNet("old");}else{T=j.trip;overlayQ();setNet("ok");publishRem();cfgSync();}')
rep('saveSync();announce(m.id,m.data,had);drawAll();','saveSync();announce(m.id,m.data,had);if(m.id==="sp.cfg.t")cfgSync();drawAll();')

# ---------- functions ----------
span('function tick(){','/* ---------- map ---------- */',F['tick'])
span('/* ---------- map ---------- */','/* live forecast from Open-Meteo',F['map'])
rep(line_of('var WXC='),'var WXC=CITIES.map(function(c){return[c[2],c[1]];});')
rep(line_of('var WXD='),'var WXD=DAYS.map(function(d){return[d.date,d.n>=XDAY?1:0];});')
rep('lsGet("spain26-wx")','lsGet("bv-wx-"+CFG.first)');rep('lsSet("spain26-wx",','lsSet("bv-wx-"+CFG.first,')
rep('"Typical late-November highs and lows (°F).','"Typical late-December highs and lows (°F).')
# day page
rep('''(d.hotel?" · "+esc(d.hotel):"")+'</div></div></div><div class="tags">';''','''(d.hotel?" · "+esc(d.hotel):"")+'</div></div></div>'+(d.hol?'<div class="tip hol">'+esc(d.hol)+"</div>":"")+'<div class="tags">';''')
rep('''h+='<div class="lab">Set by the tour</div><ul class="tl">\'''','''h+='<div class="lab">The plan</div><ul class="tl">\'''')
rep('''<button id="next"'+(d.n===11?" disabled":"")''','''<button id="next"'+(d.n===NDAYS?" disabled":"")''')
rep('''data-vd="'+(d.n+1)+'"'+(d.n===11?" disabled":"")''','''data-vd="'+(d.n+1)+'"'+(d.n===NDAYS?" disabled":"")''')
rep('function vdGo(n,scroll){if(n<1||n>11)return;','function vdGo(n,scroll){if(n<1||n>NDAYS)return;')
rep('if(!UI.day||UI.day<1||UI.day>11){var td=DAYS.filter(function(x){return x.date===TODAY;})[0];UI.day=td?td.n:2;}','if(!UI.day||UI.day<1||UI.day>NDAYS){var td=DAYS.filter(function(x){return x.date===TODAY;})[0];UI.day=td?td.n:1;}')
# today
rep('pre=TODAY<"2026-11-22";','pre=TODAY<D0;')
rep('" of 11</small><h2>"','" of "+NDAYS+"</small><h2>"')
rep('''if(TODAY>="2026-12-01")h+='<button class="go gold" data-recap="1">''','''if(TODAY>=DAYS[NDAYS-2].date)h+='<button class="go gold" data-recap="1">''')
rep('''if(d&&wxFor(d.date))h+=\'<div class="dmeta" style="margin-top:4px">\'''','''if(d&&d.hol)h+='<div class="tip hol">'+esc(d.hol)+"</div>";\n  if(d&&wxFor(d.date))h+=\'<div class="dmeta" style="margin-top:4px">\'''')
# stamps, postcards, splash
rep(line_of('var STAMPS='),'var STAMPS=[[CITY[CFG.first].stamp,D0],[CITY[CFG.first==="b"?"v":"b"].stamp,DAYS[XDAY-1].date]];')
rep(line_of('var QS='),'''var QS=(function(){var o={pre:"What are you most looking forward to?"},pool=["Your first impression of Spain, in five words.","Best thing you ate today?","What stopped you in your tracks today?","Funniest moment of the trip so far?","A moment from today you want to remember in ten years.","What surprised you most about Christmas in Spain?","Which place would you come back to?","Favorite day so far, and why?","Barcelona or Valencia? Defend your answer."];
  DAYS.forEach(function(d,i){o[d.n]=d.date.slice(5)==="12-25"?"It's Christmas. What are you thankful for this year?":d.n===NDAYS?"Where are we going next?":pool[i%pool.length];});return o;})();''')
rep('pc.forEach(function(x){if(x[0][0]===11)return;','pc.forEach(function(x){if(x[0][0]===NDAYS)return;')
rep('var nx=pc.filter(function(x){return x[0][0]===11;})[0];','var nx=pc.filter(function(x){return x[0][0]===NDAYS;})[0];')
rep(line_of('var SPL='),'''var SPL={};SPL[D0]=[STAMPS[0][0],CFG.first==="b"?"Gaudí, the sea and the Christmas lights.":"Paella's home town, dressed for Christmas.","#1d4ed8,#f5b942"];SPL[STAMPS[1][1]]=[STAMPS[1][0],CFG.first==="b"?"Paella's home town, dressed for Christmas.":"Gaudí, the sea and the Christmas lights.","#b45309,#2563a8"];SPL[DN]=["Hasta pronto","Thank you, España.","#0d2040,#e8765c"];''')
rep('(TODAY==="2026-11-22"||TODAY==="2026-12-02"?"":"Bienvenidos a")','(TODAY===DN?"":"Bienvenidos a")')
rep('" of 11 · tap to begin"','" of "+NDAYS+" · tap to begin"')
rep('if(TODAY==="2026-12-02")playRecap();','if(TODAY===DN)playRecap();')
# recap
rep('"<small>Nov 22 – Dec 2, 2026</small><h1>España<br><i>juntos</i></h1><p>"','"<small>"+esc(RANGE)+"</small><h1>Navidad<br><i>juntos</i></h1><p>"')
rep('num(6,"cities")+num(1000,"miles by coach, roughly")+num(tv,"visits with the tour")','num(2,"cities")+num(NDAYS,"days")')
# flights of the owners
rep(line_of('var FLX='),'var FLX=[];')
# stock photos: only the two cities, in this trip's order, with nothing marked as a tour visit
rep('/* one photo for each stop on the way, in the order of WAYS */','SITES=(function(){function f(x){return[x[0],x[1],x[2],[],(x[4]||[]).map(function(y){return y.slice(0,3);})];}var b=f(SITES[5]),v=f(SITES[4]);return CFG.first==="b"?[b,v]:[v,b];})();\n/* one photo for each stop on the way, in the order of WAYS */')
rep(line_of('function cityReached(ci)'),'function cityReached(ci){return CFGSET&&TODAY>=DAYS[STOPS[ci][1][0]-1].date;}')
rep('function trOpen(){','function trOpen(){return; /* no tour story on this trip */')
# photos by place
rep(line_of('function phCity(d)')+'\n','')
span('var PLACES=[','function phGroups(list)',F['places'])
# family page "right now"
span('function drawNow(){','/* ---------- updates for family',F['now'])
# maps
span('var STOPS=[','function hotelsOf(si)',F['stops'])
rep('''(GRP?"Saved: "+cnt.a+" of 6":esc(NAMES.a)+"'s phone: "+cnt.a+' of 6 · '+esc(NAMES.b)+"'s phone: "+cnt.b+" of 6")''','''(GRP?"Saved: "+cnt.a+" of 2":esc(NAMES.a)+"'s phone: "+cnt.a+' of 2 · '+esc(NAMES.b)+"'s phone: "+cnt.b+" of 2")''')
rep('Pin the coach meeting point, a café you liked, anywhere.','Pin your front door, a café you liked, anywhere.')
rep('placeholder="Name it: coach stop, café, viewpoint"','placeholder="Name it: front door, café, viewpoint"')
rep('''(hotelsOf(i).length>1?"One of these two":"Hotel")''','"Where you\'re staying"')
# packing for everyone, including groups of 1, 3 or 4
rep('''$("who").innerHTML=[["a",NAMES.a],["b",NAMES.b],["shared","Shared"]].map(''','''$("who").innerHTML=packTabs().map(''')
rep('function drawPack(){\n  var l=UI.who;','function drawPack(){\n  var l=UI.who;if(l!=="shared"&&packTabs().every(function(w){return w[0]!==l;}))l=UI.who=packTabs()[0][0];')
rep('["a","b","shared"].forEach(function(l){lists(l)','["a","b","p0","p1","p2","p3","shared"].forEach(function(l){lists(l)')
rep('if(VIS||TABS.indexOf(t)<0||(TEN&&t==="pack"))t="trip";','if(VIS||TABS.indexOf(t)<0)t="trip";')
rep('/* ---------- boot ---------- */',F['runtime']+'/* ---------- boot ---------- */')
left=[m for m in re.finditer(r'2026-1[12]-\d\d|Gate 1',s)]
io.open(R+'bcn.html','w',encoding='utf-8').write(s)
print('written',len(s),'leftover date/tour literals:',len(left))
