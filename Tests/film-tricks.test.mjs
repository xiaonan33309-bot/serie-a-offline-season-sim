import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../Touchline/'+file,import.meta.url),'utf8');

test('the replay shows the trick the match named, not always a stepover',()=>{
  const film=read('Resources/Film/film.js'),engine=read('Resources/engine.js');
  // The app sends the trick inside the event (MatchFilm.swift encodes `event`, there is no `clip.trick`).
  assert.match(film,/TRICKS\[e\.trick\]/);assert.doesNotMatch(film,/clip\.trick/);
  const own=engine.slice(engine.indexOf('function trickOf('),engine.indexOf('function trickOf(')+2500);
  for(const name of ['stepover','roulette','elastico','rainbow']){
    assert.ok(new RegExp(`[{, ]${name}:`).test(own),`engine names ${name}`);assert.match(film,new RegExp(`^  ${name}:\\{me:`,'m'));
  }
});
