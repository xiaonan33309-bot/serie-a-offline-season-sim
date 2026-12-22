// Runs one film at a time for the app: play(clip), stop(). Messages back: ready, started, ended, failed.
import {MatchFilm} from './film.js';

const post=message=>window.webkit?.messageHandlers.film.postMessage(message);
const width=720,height=Math.round(width*438/660),canvas=document.querySelector('canvas');
let film,playing=0;

window.film={
  play(clip){
    const token=++playing;
    try{
      film.cast(clip);film.render(0);
      let last=performance.now(),time=0,slow=0;
      post('started');
      const frame=now=>{
        if(token!==playing)return;
        const passed=now-last;last=now;
        // A phone that cannot keep up gets a smaller picture, never a slower film.
        slow=passed>42?slow+1:Math.max(0,slow-1);
        if(slow>12){slow=0;film.shrink()}
        time+=Math.min(passed,120)/1000;
        if(time>=film.length){playing++;post('ended');return}
        film.render(time);requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }catch(error){playing++;post('failed')}
  },
  stop(){playing++}
};
try{film=await new MatchFilm(canvas,{width,height,ratio:1.5,quality:.6}).load();post('ready')}
catch(error){post('failed')}
