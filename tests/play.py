"""Plays the built game in headless Chrome and checks the acceptance criteria. Run: python3 tests/play.py"""
import sys; sys.path.insert(0, 'tests')
from shot import run
HELP = r"""
window.T = {
  go(n, each){ for(let i=0;i<n;i++){ kb.frame(1/60,false); if(each&&each(i)===true) return i; } return n; },
  key(c,on){ window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code:c})); },
  up(){ for(const c of ['KeyW','KeyA','KeyS','KeyD','Space']) T.key(c,false); },
  kmh(){ return kb.vehicles.physics.speed*3.6; },
  /** Follow a list of points like a careful driver. */
  follow(pts, limit, maxT){ let i=0; const r={time:0,stuck:0,maxOff:0,resets:0,trace:[]}; const p=kb.vehicles.physics; let still=0;
    for(let t=0;t<maxT*60;t++){ const s=Math.max(5,Math.abs(p.speed)*0.55+4); while(i<pts.length-1&&Math.hypot(pts[i].x-p.position.x,pts[i].z-p.position.z)<s) i++; const g=pts[i];
      const want=Math.atan2(g.x-p.position.x,g.z-p.position.z); let d=want-p.heading; d=Math.atan2(Math.sin(d),Math.cos(d));
      let j=i,bend=0,dist=0; while(j<pts.length-2&&dist<8+p.speed*1.6){ const a=Math.atan2(pts[j+1].x-pts[j].x,pts[j+1].z-pts[j].z),b=Math.atan2(pts[j+2].x-pts[j+1].x,pts[j+2].z-pts[j+1].z); bend+=Math.abs(Math.atan2(Math.sin(b-a),Math.cos(b-a))); dist+=Math.hypot(pts[j+1].x-pts[j].x,pts[j+1].z-pts[j].z); j++; }
      const v=Math.min(limit,bend>0.3?8:limit);
      T.key('KeyA',d>0.045);T.key('KeyD',d<-0.045);T.key('KeyW',p.speed<v);T.key('KeyS',p.speed>v+2.5);
      kb.frame(1/60,false); if(kb.state!=='driving') break;
      still=Math.abs(p.speed)<0.5?still+1:0; if(still>240){ r.stuck++; kb.input.press('reset'); still=0; }
      const n=kb.world.roads.nearest(p.position.x,p.position.z,1); if(n) r.maxOff=Math.max(r.maxOff,n.dist-n.edge.spec.half);
      if(i>=pts.length-1&&Math.hypot(g.x-p.position.x,g.z-p.position.z)<9){ r.done=true; break; } r.time=t/60; }
    T.up(); r.left=pts.length-1-i; r.at=[p.position.x|0,p.position.z|0]; return r; },
  lanePts(ids){ const A=kb.activities.route(ids).gates; const out=[]; for(let i=1;i<ids.length;i++){ const e=kb.world.roads.edges.find(k=>(k.def.a===ids[i-1]&&k.def.b===ids[i])||(k.def.b===ids[i-1]&&k.def.a===ids[i])); const f=e.def.a===ids[i-1]; const l=e.lanes.find(k=>k.forward===f)||null; const pp=[]; const off=e.spec.lanes[0]; const L=e.length; for(let s=e.trimA+1;s<L-e.trimB;s+=5){const q=e.offset(s,f?off:-off);pp.push({x:q.x,z:q.z});} if(!f)pp.reverse(); out.push(...pp);} return out; }
};
"""
res = []
def ok(name, cond, info=''):
    res.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name, info)
def f(pg):
    e = pg.evaluate; e(HELP)
    ok('menu is first screen', e("kb.state==='menu' && kb.ui.screen==='menu'"))
    pg.click('#menu [data-a=free]'); ok('free drive options open', e("kb.ui.screen==='free'"))
    pg.click('#free [data-a=go]'); ok('free drive starts', e("kb.state==='driving'"))
    # controls
    e("kb.traffic.population=0;kb.people.population=0;kb.traffic.populate(0,0);kb.vehicles.place(kb.world.roads.safePose(20,110,Math.PI));T.go(60)")
    e("T.key('KeyW',true);T.go(150)"); v = e("T.kmh()"); ok('W accelerates', v > 50, f'{v:.0f} km/h')
    e("T.key('KeyW',false);T.key('KeyA',true);T.go(30)"); ok('A steers left', e("kb.vehicles.physics.steerAngle") > 0.02); e("T.key('KeyA',false)")
    e("T.key('KeyD',true);T.go(40)"); ok('D steers right', e("kb.vehicles.physics.steerAngle") < -0.02); e("T.key('KeyD',false)")
    e("T.key('KeyS',true);T.go(140)"); ok('S brakes', abs(e("T.kmh()")) < 25, e("T.kmh().toFixed(0)")); e("T.go(120)"); ok('S then reverses', e("T.kmh()") < -5, e("T.kmh().toFixed(0)")); e("T.up();T.go(100)")
    e("T.key('Space',true);T.go(3)"); ok('Space is the handbrake', e("kb.vehicles.physics.handbrake")); e("T.up()")
    seen = e("(()=>{const a=[kb.cam.mode];for(let i=0;i<3;i++){T.key('KeyC',true);T.key('KeyC',false);kb.frame(1/60,false);a.push(kb.cam.mode)}return a})()"); ok('C cycles three cameras', len(set(seen)) == 3 and seen[0] == seen[3], seen)
    ok('F toggles headlights', e("(()=>{const a=kb.vehicles.headlights;T.key('KeyF',true);T.key('KeyF',false);kb.frame(1/60,false);return a!==kb.vehicles.headlights})()"))
    ok('E leaves the car', e("(()=>{T.key('Space',true);T.go(200);T.up();T.key('KeyE',true);T.key('KeyE',false);kb.frame(1/60,false);return kb.walker.active})()"))
    d = e("(()=>{T.go(30);const a={...kb.walker.pose};T.key('KeyW',true);T.go(90);T.up();const b=kb.walker.pose;return [Math.hypot(a.x-b.x,a.z-b.z),b.y]})()"); ok('walking works', d[0] > 1.5 and -0.1 < d[1] < 0.4, d)
    ok('E gets back in', e("(()=>{kb.walker.spawn(kb.vehicles.pos.x+1.8,0.2,kb.vehicles.pos.z,0);T.go(5);T.key('KeyE',true);T.key('KeyE',false);kb.frame(1/60,false);return !kb.walker.active&&kb.vehicles.physics.engineOn})()"))
    ok('R puts the car back on a road', e("(()=>{kb.vehicles.place({x:-150,y:1,z:110,heading:1});T.go(60);T.key('KeyR',true);T.key('KeyR',false);T.go(60);const p=kb.vehicles.physics.position,n=kb.world.roads.nearest(p.x,p.z);return n.dist<n.edge.spec.half})()"))
    # collisions
    w = e("(()=>{const out=[];const b=kb.world.city.taken.filter(t=>t.hd>9&&t.z<120&&t.z>-120&&t.x>0&&t.x<330);for(const t of b.slice(0,14)){const x=t.x+Math.sin(t.rot)*(t.hd+18),z=t.z+Math.cos(t.rot)*(t.hd+18);kb.vehicles.place({x,y:0.3,z,heading:t.rot+Math.PI});T.key('KeyW',true);T.go(200);T.up();const p=kb.vehicles.physics.position,dx=p.x-t.x,dz=p.z-t.z,lz=dx*Math.sin(t.rot)+dz*Math.cos(t.rot),lx=dx*Math.cos(t.rot)-dz*Math.sin(t.rot);out.push(Math.abs(lx)<t.hw-1.5&&Math.abs(lz)<t.hd-1.5)}return out})()"); ok('buildings are solid at full throttle', not any(w), f'{len(w)} buildings rammed')
    ok('crashing dents the car', e("kb.vehicles.visual.damaged && kb.vehicles.physics.health<1"), e("kb.vehicles.physics.health.toFixed(2)"))
    ok('not stuck after a crash', e("(()=>{const p=kb.vehicles.physics,a=p.position.clone();T.key('KeyS',true);T.go(200);T.up();return a.distanceTo(p.position)>3})()")); e("kb.vehicles.repair()")
    ok('river returns the car', e("(()=>{kb.vehicles.place({x:432,y:1,z:60,heading:0});T.go(240);const p=kb.vehicles.physics.position;return p.y>-1})()"))
    # connected roads: drive a long loop over both bridges, tunnel, overpass and roundabouts
    loops = {'city, bridges, docks': ['C5','C4','C3','D3','E3','F3','G3','I3','I5','G5','F5','E5','D5','C5'], 'suburbs': ['C3','B3','A3','W1','W3','W4','W2','W6','W5','A5','B5','C5'], 'ring road': ['C1','HN','HE','HS','HT','HW','HN'], 'quay': ['C5','C6','Q0','QE']}
    for n, ids in loops.items():
        r = e("(ids)=>{const p=T.lanePts(ids);kb.vehicles.place({x:p[0].x,y:0.05,z:p[0].z,heading:Math.atan2(p[1].x-p[0].x,p[1].z-p[0].z)});kb.vehicles.physics.fuel=60;const h=[];const r=T.follow(p,ids.includes('HN')?34:15,400);r.y=kb.vehicles.physics.position.y;return r}", ids)
        ok(f'drive {n}', r.get('done') and r['stuck'] == 0, {k: r[k] for k in ('time', 'stuck', 'left', 'at', 'maxOff')})
    # traffic
    e("kb.traffic.population=30;kb.people.population=40;kb.vehicles.place({x:95,y:0.2,z:145,heading:0});kb.traffic.populate(90,65);kb.people.populate(90,65)")
    s = e("""(()=>{const R=kb.world.roads,o={cars:0,off:0,overlap:0,red:0,longstuck:0,jump:0,vmax:0,moving:0,samples:0,turns:0,pedIn:0,peds:0,cross:0,ms:0};const last=new Map();const B=kb.world.city.taken.filter(t=>t.hw<40);const t0=performance.now();
      for(let i=0;i<60*240;i++){kb.frame(1/60,false);if(i===7200){kb.vehicles.place({x:-345,y:0.2,z:-90,heading:0})}
        if(i%6===0)for(const c of kb.traffic.cars){if(!c.active){last.delete(c.id);continue}const l=last.get(c.id);if(l&&c.age>0.2&&l[2]<c.age&&Math.hypot(l[0]-c.pos.x,l[1]-c.pos.z)>5)o.jump++;last.set(c.id,[c.pos.x,c.pos.z,c.age])}
        if(i%30)continue;const A=kb.traffic.cars.filter(c=>c.active);o.samples++;o.cars+=A.length;
        for(const c of A){const n=R.nearest(c.pos.x,c.pos.z,1);let node=false;for(const q of R.nodes.values())if(Math.hypot(q.x-c.pos.x,q.z-c.pos.z)<Math.max(...q.arms.map(k=>k.trim))+4)node=true;if(n.dist>n.edge.spec.half&&!node&&c.pos.y<3){o.off++;(o.offAt??=[]).push([c.pos.x|0,c.pos.z|0,c.state,c.kind,+(n.dist-n.edge.spec.half).toFixed(1)])};if(c.stuck>40)o.longstuck++;if(c.v>3)o.moving++;o.vmax=Math.max(o.vmax,c.v);
          for(const d of A)if(d.id>c.id&&Math.hypot(d.pos.x-c.pos.x,d.pos.z-c.pos.z)<1.7){o.overlap++;(o.where??=[]).push([c.pos.x|0,c.pos.z|0,c.state,d.state])}}
        for(const w of kb.people.walkers){if(!w.active)continue;o.peds++;if(w.link.crossing)o.cross++;for(const t of B){const dx=w.pose.x-t.x,dz=w.pose.z-t.z,cs=Math.cos(t.rot),sn=Math.sin(t.rot);if(Math.abs(dx*cs-dz*sn)<t.hw-1.2&&Math.abs(dx*sn+dz*cs)<t.hd-1.2)o.pedIn++}}}
      o.ms=(performance.now()-t0)/14400;o.where=(o.where||[]).slice(0,6);return o})()""")
    print('   traffic', s)
    ok('traffic stays on the road', s['off'] == 0); ok('no traffic teleports', s['jump'] == 0); ok('traffic keeps moving', s['moving'] / max(s['cars'], 1) > 0.4, f"{s['moving'] / max(s['cars'], 1):.0%} moving"); ok('traffic does not overlap', s['overlap'] <= s['cars'] * 0.002, s['overlap']); ok('nobody stuck for long', s['longstuck'] < s['cars'] * 0.01, s['longstuck']); ok('pedestrians stay out of buildings', s['pedIn'] == 0, s['pedIn'])
    # signals
    r = e("""(()=>{let ran=0,entered=0;const prev=new Map();for(let i=0;i<60*90;i++){kb.frame(1/60,false);for(const c of kb.traffic.cars){if(!c.active)continue;const was=prev.get(c.id);if(c.conn&&!was&&c.conn.node.kind==='signal'&&c.age>1&&c.state==='drive'){entered++;if(kb.world.signals.forLane(c.conn.from)==='red'&&c.v>4)ran++}prev.set(c.id,!!c.conn)}}return [ran,entered]})()"""); ok('cars obey red lights', r[1] > 0 and r[0] <= r[1] * 0.06, f'{r[0]} late of {r[1]}')
    # hitting traffic
    h = e("""(()=>{const c=kb.traffic.cars.find(c=>c.active&&c.state==='drive'&&!c.conn&&c.s>25);const a=c.heading;kb.vehicles.place({x:c.pos.x-Math.sin(a)*9,y:c.pos.y,z:c.pos.z-Math.cos(a)*9,heading:a});kb.vehicles.physics.body.setLinvel({x:Math.sin(a)*19,y:0,z:Math.cos(a)*19},true);let hit=false;T.go(120,()=>{hit||=c.state==='hit'});const p=kb.vehicles.physics.position;const st=[];T.go(60*14,()=>{if(st[st.length-1]!==c.state)st.push(c.state)});return {hit,st,y:c.pos.y,up:kb.vehicles.physics.up.y}})()"""); ok('traffic reacts to being hit and recovers', h['hit'] and h['up'] > 0.8, h)
    r = e("""(()=>{const R=kb.world.roads,e=R.edges.find(k=>k.def.a==='D5'&&k.def.b==='E5')??R.edges[0],q=e.offset(e.length*0.55,e.spec.lanes[0]);kb.traffic.population=0;kb.traffic.populate(0,0);kb.vehicles.place({x:q.x,y:0.05,z:q.z,heading:Math.atan2(q.tx,q.tz)});T.go(30);kb.traffic.population=1;const l=e.lanes.find(k=>k.forward),sp=kb.traffic.spots;kb.traffic.spots=sp.filter(k=>k.lane===l&&k.s<20);for(let i=0;i<50&&!kb.traffic.count;i++)kb.traffic.trySpawn(q.x,q.z,5,200,null);kb.traffic.spots=sp;const c=kb.traffic.cars.find(k=>k.active);if(!c)return 'none';let passed=false,hit=false;T.go(60*30,()=>{hit||=c.state==='hit';const d=(c.pos.x-q.x)*q.tx+(c.pos.z-q.z)*q.tz;if(d>12)passed=true;return passed});return {passed,hit}})()"""); ok('traffic goes round a stopped car', r != 'none' and r['passed'] and not r['hit'], r)
    # weather, day
    ok('rain lowers grip', e("(()=>{kb.weather.set('rainy',true);T.go(5);return kb.vehicles.physics.wetness>0.9})()")); ok('weather blends', e("(()=>{kb.weather.set('sunny');T.go(60);const a=kb.weather.rain;T.go(900);return a>0.5&&a<1&&kb.weather.rain===0&&kb.weather.wet>0.5})()"))
    ok('street lights follow the clock', e("(()=>{kb.day.time=23;T.go(5);const a=kb.day.night;kb.day.time=12;T.go(5);return a>0.95&&kb.day.night<0.05})()"))
    # activities
    for a in ['park1', 'docks', 'grand']:
        r = e("""(id)=>{const a=kb.activities.list.find(k=>k.id===id);kb.traffic.population=0;kb.traffic.populate(0,0);kb.startActivity(a);kb.resume();const p=kb.vehicles.physics;let n=0;T.go(240);for(const g of (a.bay?[a.bay]:a.gates)){kb.vehicles.place({x:g.x,y:g.y||0.05,z:g.z,heading:g.rot??g.heading});T.go(a.bay?200:4);n++}return {screen:kb.ui.screen,best:kb.save.data.progress.best[id],medal:kb.save.data.progress.medals[id],n}}""", a); ok(f'challenge {a} completes', r['screen'] == 'result', r); e("kb.resume()")
    t = e("(()=>{const k=kb.activities.tokens.find(t=>!t.taken);kb.vehicles.place({x:k.x,y:k.y+0.05,z:k.z,heading:0});T.go(5);const s=kb.world.city.scenic[1];kb.vehicles.place({x:s.x,y:0.05,z:s.z,heading:0});T.go(5);return [kb.save.data.progress.tokens.length,kb.save.data.progress.scenic.length]})()"); ok('kites and places are recorded', t[0] >= 1 and t[1] >= 1, t)
    r = e("(()=>{const f=kb.world.city.fuel[0];kb.vehicles.place({x:f.x,y:0.2,z:f.z,heading:0});kb.vehicles.physics.fuel=5;T.go(180);return kb.vehicles.physics.fuel})()"); ok('petrol station refuels', r > 15, round(r, 1))
    # garage
    e("kb.vehicles.place(kb.home());T.go(60);T.key('KeyG',true);T.key('KeyG',false);kb.frame(1/60,false)"); ok('garage opens at the forecourt', e("kb.state==='garage'"))
    pg.click('#garage [data-v=ridgeback]'); ok('vehicle selection', e("kb.vehicles.spec.id==='ridgeback'")); pg.click('#g-paint [data-c="14264350"], #g-paint button:nth-child(2)'); ok('paint changes the car', e("kb.vehicles.visual.paint.color.getHex()===0xd8501a")); pg.click('#g-whl button:nth-child(3)'); ok('wheels change', e("kb.vehicles.visual.wheelDesign===2"))
    a = e("(()=>{const y0=kb.vehicles.physics.position.y;kb.tune({ride:-1});const y1=kb.vehicles.physics.position.y;kb.tune({ride:1});return [y0,y1,kb.vehicles.physics.position.y]})()"); ok('ride height moves the body', a[1] < a[0] - 0.03 and a[2] > a[0] + 0.03, [round(x, 3) for x in a]); pg.click('#g-eng button:nth-child(4)'); ok('engine stage applies', e("Math.abs(kb.vehicles.physics.engineScale-1.42)<1e-6")); pg.click('#garage [data-a=back]'); ok('garage returns to driving', e("kb.state==='driving'"))
    # menus
    e("T.key('Escape',true);T.key('Escape',false);kb.frame(1/60,false)"); ok('Esc pauses', e("kb.state==='paused'&&kb.ui.screen==='pause'")); fr = e("(()=>{const a=kb.day.time,x=kb.vehicles.pos.x;T.go(60);return kb.day.time===a})()"); ok('pause freezes the world', fr)
    pg.click('#pause [data-a=settings]')
    for tab in ['Graphics', 'Driving', 'Camera', 'World', 'Sound', 'Controls']: pg.click(f'#settings .tabs button:has-text("{tab}")')
    ok('controls are listed', 'Handbrake' in pg.inner_text('#settings .rows')); pg.click('#settings .tabs button:has-text("Driving")'); pg.click('#settings .row:nth-child(1) button:nth-child(2)'); ok('manual gearbox setting applies', e("kb.vehicles.manual")); pg.click('#settings [data-a=back]'); ok('settings return to pause', e("kb.ui.screen==='pause'"))
    pg.click('#pause [data-a=resume]'); ok('resume', e("kb.state==='driving'"))
    ok('manual gears', e("(()=>{T.go(30);T.key('KeyX',true);T.key('KeyX',false);kb.frame(1/60,false);return kb.vehicles.physics.gear===2})()")); e("kb.setting(s=>{s.manual=false})")
    e("T.key('Escape',true);T.key('Escape',false);kb.frame(1/60,false)"); pg.click('#pause [data-a=restart]'); ok('restart returns to the garage', e("kb.state==='driving'&&Math.hypot(kb.vehicles.pos.x-kb.home().x,kb.vehicles.pos.z-kb.home().z)<2"))
    e("T.key('KeyM',true);T.key('KeyM',false);kb.frame(1/60,false)"); pg.mouse.click(300, 300); ok('map sets a route', e("kb.map.route.length>3")); e("T.key('KeyM',true);T.key('KeyM',false);kb.frame(1/60,false)"); ok('map closes', e("kb.state==='driving'"))
    e("T.key('Escape',true);T.key('Escape',false);kb.frame(1/60,false)"); pg.click('#pause [data-a=quit]'); ok('return to main menu', e("kb.state==='menu'")); pg.click('#menu [data-a=play]'); ok('Play resumes the saved drive', e("kb.state==='driving'"))
    # long session
    r = e("""(()=>{const h0=performance.memory?.usedJSHeapSize,g0=kb.renderer.gl.info.memory.geometries;kb.setting(s=>{s.dayLength=3});const t0=performance.now();let bad=0;const L=[['C5','C4','C3','D3','E3','F3','G3','I3','HE','HS','E6','D6','D5','C5'],['C5','B5','A5','W5','W1','A3','B3','C3','C4','C5']];kb.traffic.population=30;for(let k=0;k<4;k++){const p=T.lanePts(L[k%2]);kb.vehicles.place({x:p[0].x,y:0.05,z:p[0].z,heading:Math.atan2(p[1].x-p[0].x,p[1].z-p[0].z)});kb.vehicles.physics.fuel=60;T.follow(p,14,260);if(Number.isNaN(kb.vehicles.pos.x))bad++}return {bad,min:(performance.now()-t0)/60000,heap:[h0/1e6|0,performance.memory?.usedJSHeapSize/1e6|0],geo:[g0,kb.renderer.gl.info.memory.geometries],bodies:kb.physics.world.bodies.len()}})()"""); ok('long mixed session', r['bad'] == 0, r)
if __name__ == '__main__':
    run(f, query='?manual'); print(f'{sum(res)}/{len(res)} passed'); sys.exit(0 if all(res) else 1)
