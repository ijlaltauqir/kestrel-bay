"""Listens to the game's own output: is there sound, and does it follow the engine and the weather?"""
import sys; sys.path.insert(0, 'tests')
from shot import run
import play
def f(pg):
    e = pg.evaluate; e(play.HELP); pg.click('#menu [data-a=free]'); pg.click('#free [data-a=go]'); pg.wait_for_timeout(1500)
    print('context', e("kb.audio.ctx.state"))
    e("window.an=kb.audio.ctx.createAnalyser();an.fftSize=8192;kb.audio.master.connect(an);window.lvl=()=>{const t=new Float32Array(8192),q=new Float32Array(4096);an.getFloatTimeDomainData(t);an.getFloatFrequencyData(q);let s=0;for(const v of t)s+=v*v;let n=0,d=0;q.forEach((v,i)=>{const p=10**(v/10);n+=p*i;d+=p});return [Math.sqrt(s/8192).toFixed(4),Math.round(n/d*kb.audio.ctx.sampleRate/8192)]}")
    def hear(name, js):
        e(js)
        for _ in range(14): e("kb.frame(1/30,false)"); pg.wait_for_timeout(45)
        print(name.ljust(18), 'level, brightness Hz', e("lvl()"))
    e("kb.traffic.population=0;kb.traffic.populate(0,0)")
    hear('idle', "kb.vehicles.place(kb.world.roads.safePose(20,110,3.14))")
    hear('full throttle', "T.key('KeyW',true)"); hear('faster', ""); hear('drift', "T.key('KeyA',true);T.key('Space',true)"); e("T.up()")
    hear('horn', "kb.vehicles.place(kb.world.roads.safePose(20,110,3.14));T.key('KeyH',true)"); e("T.key('KeyH',false)")
    hear('rain', "kb.weather.set('rainy',true)"); hear('paused', "kb.input.press('pause')"); hear('silence', "")
if __name__ == '__main__': run(f)
