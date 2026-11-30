// Called by player-reference.py with provenance and dated, matched public appearances.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';

const root = new URL('../', import.meta.url);
const file = path => fs.readFileSync(new URL(path, root));
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const season = JSON.parse(file('Touchline/Resources/season.json'));
Engine.configure(JSON.parse(file('Touchline/Resources/model.json')));
const clubs = ['INT', 'GEN'].map(id => season.clubs.find(c => c.id === id));
const rosters = clubs.map(c => season.players.filter(p => p.club === c.id && input.after[p.id]));
const byNumber = number => rosters[0].find(p => p.number === number && p.role === 'FW');
const forwards = [byNumber(10), byNumber(94)];
const neutralPassing = Engine.ability({role: 'FW', stats: {minutes: 400}}).pass;
for (const partial of [{completed: 107}, {passes: 137}]) {
  assert.equal(Engine.ability({role: 'FW', stats: {minutes: 400, ...partial}}).pass, neutralPassing);
}
const evidence = forwards.map(p => {
  const slices = [input.before[p.id], input.after[p.id]].map(snapshot => ({
    stats: snapshot.stats, profile: Engine.playerProfile({...p, ...snapshot, availability: 'unknown'}),
  }));
  assert.equal(slices[1].profile.style.shooting, 90 * slices[1].stats.shots / slices[1].stats.minutes);
  assert.equal(slices[1].profile.style.discipline, null);
  const usedPassing = Engine.ability({...p, ...input.after[p.id]}).pass;
  assert.ok(Math.abs(usedPassing - neutralPassing) < 1e-12);
  assert.equal(slices[1].profile.attributes.passing, null);
  assert.equal(slices[1].profile.dynamic.workload, input.after[p.id].recent.workloadMinutes);
  assert.notEqual(slices[0].profile.dynamic.workload, slices[1].profile.dynamic.workload);
  return {id: p.id, name: p.en, role: p.role, passingWithUnknownAttempts: usedPassing,
    beforeRound12: slices[0], afterRound12: slices[1]};
});

// Both managers receive the same historical snapshots, with the same unverified
// availability assumption in this hypothetical local fixture.
const players = rosters.map(team => team.map(p => ({
  ...p, ...input.after[p.id], statsCovered: true, availability: 'available',
})));
const fixture = {id: 'player-evidence-scenario', home: 'INT', away: 'GEN', status: 'scheduled', kickoff: 100000};
const shape = '4-2-3-1';
const common = Engine.lineup(players[0].filter(p => !forwards.some(f => f.id === p.id)), shape);
const seeds = [0xa7041be9, 0xa70462bf, 0xa7046877, 0xa7048809, 0xa704cbb9, 0xa704f08b];
const trials = [];
for (const seed of seeds) {
  for (const [order, starter] of forwards.entries()) {
    const substitute = forwards[1 - order];
    const ids = common.slice();
    ids[10] = starter.id;
    const game = Engine.make({f: fixture, clubs, players, verified: true, now: 99800, controlled: 0, seed,
      drafts: [{shape, ids, bench: [substitute.id]}]});
    const home = game.teams[0];
    assert.ok(home.squad[starter.id].matchStyle);
    assert.equal(home.squad[substitute.id].matchStyle.challenge, 1);
    while (game.phase === 'playing' && game.half === 1) Engine.advance(game, game.start + game.next);
    assert.equal(game.phase, 'break');
    assert.equal(home.squad[substitute.id].played, 0);
    const half = home.squad[starter.id].played;
    const eligible = home.ids.includes(starter.id);
    if (eligible) Engine.tactics(game, 0, 'sub', [{out: starter.id, in: substitute.id}]);
    Engine.advance(game, game.start + 10800);
    assert.equal(game.phase, 'final');
    if (eligible) {
      assert.equal(home.squad[starter.id].played, half);
      assert.ok(home.squad[substitute.id].played > 0);
    }
    trials.push({seed, first: starter.id, second: substitute.id, halfTimeChange: eligible,
      players: forwards.map(p => {
        const s = home.squad[p.id];
        return {id: p.id, shootMultiplier: s.matchStyle.shoot,
          seconds: s.played, shots: s.stats.shots, goals: s.stats.goals};
      })});
  }
}
assert.ok(trials.some(t => t.halfTimeChange));
assert.ok(trials[0].players[0].shootMultiplier > trials[0].players[1].shootMultiplier);

// A separate probe exercises committed fouls using named historical forwards.
// Place each observation into the same isolated starting slot; no historical game is simulated.
const archived = input.historical.map(p => {
  assert.equal(p.sourceRole, 'Forward');
  const original = forwards[0];
  const probePlayers = [players[0].map(row => row.id === original.id ?
    {...row, en: p.en, stats: p.stats, recent: {}} : row), players[1]];
  const game = Engine.make({f: fixture, clubs, players: probePlayers, verified: true, now: 99800, seed: seeds[0]});
  return {...p, disciplinePer90: Engine.playerProfile(p).style.discipline,
    challengeMultiplier: game.teams[0].squad[original.id].matchStyle.challenge};
});
const ranked = [...archived].sort((a, b) => a.disciplinePer90 - b.disciplinePer90);
assert.ok(ranked[0].challengeMultiplier < ranked[1].challengeMultiplier);
const report = {...input.provenance, evidence,
  round12CrossCheck: 'https://www.inter.it/it/match_center/5381/atalanta-inter',
  scenario: {type: 'Matched seed pairs, same centre-forward slot; hypothetical Inter v Genoa. All matched players are considered available for this research fixture. Round 12 snapshots are frozen. Substitute at half time unless the starter has already been dismissed. Small integration probe; observed game totals have large sampling uncertainty.',
    modelSha256: createHash('sha256').update(file('Touchline/Resources/model.json')).digest('hex'), seeds, trials},
  archivedDiscipline: {season: '2017/18 Serie A, regulation time in full starts with no substitution or dismissal. Count Wyscout Foul events inside the two 45-minute halves. This measures observable foul incidence. Historical stats never enter the current-season overlay.',
    source: 'https://figshare.com/articles/dataset/Events/7770599',
    matches: 'https://figshare.com/articles/dataset/Matches/7770422',
    players: 'https://figshare.com/articles/dataset/Players/7765196', examples: archived},
};
fs.writeFileSync(new URL('docs/player-profile-validation.json', root), JSON.stringify(report, null, 2) + '\n');
