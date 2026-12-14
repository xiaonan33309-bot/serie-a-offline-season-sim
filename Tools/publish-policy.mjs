// Publish the trained match decision policy from model.json so installed apps can
// download it on open (LeagueStore.checkPolicyUpdate). Writes
//   Models/policy-<version>.json  the engine parameters, nothing else
//   Models/manifest.json          version, path and SHA-256 of that file
// Commit both to main. An app installs a policy only if its version is newer than
// the one it bundles and every parameter is one its engine knows, inside a safe range.
//   node Tools/card-train.mjs --write (or a Colab run), raise processModel.selfPlay.version,
//   then node Tools/publish-policy.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import '../Touchline/Resources/engine.js';
const root=new URL('../',import.meta.url);
const model=JSON.parse(fs.readFileSync(new URL('Touchline/Resources/model.json',root)));
const pm=model.processModel,meta=pm.selfPlay;
if(!meta?.version)throw Error('model.json has no processModel.selfPlay.version: train and version a policy first');
const policy={format:1,version:meta.version,requires:Engine.policyLevel,trainedAt:meta.trainedAt,engine:pm.engine,
  strength:{shotResponse:model.strengthResponse.shotResponse,finishResponse:model.strengthResponse.finishResponse,finishScale:model.strengthResponse.finishScale,
    // Level 8: control of the game by the stronger side.
    ...(Engine.policyLevel>=8&&model.strengthResponse.dominance?{dominance:model.strengthResponse.dominance}:{})},
  // Policy level 4 and up: the play-type tactics tuned together with the network.
  ...(Engine.policyLevel>=4&&model.playTypes?.tactics?{tactics:Object.fromEntries(['parry','blockSpill','boxForward','boxMidfield','lateRuns','outsideShot','receiverDuel','straightRed','highHeader','lowHeader','landingRecovery',
    ...(Engine.policyLevel>=5?['longShotAppetite','boxFree','penaltyBase','freeKickOdds','lateOpen','lateShots']:[]),...(Engine.policyLevel>=7?['overlap','wideInside']:[]),...(Engine.policyLevel>=8?['crossTrait','overlapTrait','insideTrait']:[]),...(Engine.policyLevel>=9?['foulStyle','percentileHabit','percentileFouls']:[])]
    .filter(k=>Number.isFinite(model.playTypes.tactics[k])).map(k=>[k,model.playTypes.tactics[k]]))}:{}),
  // Level 4: the learned network and the defensive block travel with the policy too.
  ...(Engine.policyLevel>=4&&pm.net?{net:pm.net}:{}),
  ...(Engine.policyLevel>=4&&model.defenceModel?.block?{defence:{block:model.defenceModel.block}}:{}),
  ...(Engine.policyLevel>=4&&model.setPieces?{setPieces:{corner:model.setPieces.corner,freeKick:model.setPieces.freeKick}}:{}),
  // Level 5: team-centred player abilities.
  ...(Engine.policyLevel>=5&&model.abilityModel?{ability:{centre:model.abilityModel.centre,...(model.abilityModel.centreSkill!==undefined?{centreSkill:model.abilityModel.centreSkill}:{}),...(model.abilityModel.basis?{basis:model.abilityModel.basis}:{}),skill:model.abilityModel.skill}}:{}),
  // Level 7: what team instructions do (fitted on replayed real matches).
  ...(Engine.policyLevel>=7&&model.instructionEffects?{instructions:Object.fromEntries(Object.entries(model.instructionEffects).filter(([,v])=>typeof v==='number'))}:{}),
  // Level 9: match-day variance, line-up selection, missing regulars, rated line-ups, crowd mood.
  ...(Engine.policyLevel>=9?{
    ...(model.matchVariance?{variance:{tempo:model.matchVariance.tempo,form:model.matchVariance.form}}:{}),
    ...(model.selectionModel?{selection:{share:model.selectionModel.share,load:model.selectionModel.load}}:{}),
    ...(model.availabilityModel?{availability:{own:model.availabilityModel.own,opponent:model.availabilityModel.opponent,centre:model.availabilityModel.centre,cap:model.availabilityModel.cap}}:{}),
    ...(model.lineupModel?{lineup:{k:model.lineupModel.k,cap:model.lineupModel.cap}}:{}),
    ...(model.personality?{mood:{crowdMood:model.personality.crowdMood}}:{})}:{}),
  training:{method:meta.method,sources:meta.sources,lossBefore:meta.lossBefore,lossAfter:meta.lossAfter}};
// The app runs the same check; refuse to publish what it would refuse to install.
if(!Engine.withPolicy({...model,processModel:{...pm,selfPlay:{version:meta.version-1}}},policy))throw Error('policy fails the engine checks');
const body=JSON.stringify(policy,null,1)+'\n',path=`Models/policy-${meta.version}.json`;
fs.mkdirSync(new URL('Models/',root),{recursive:true});
fs.writeFileSync(new URL(path,root),body);
const mURL=new URL('Models/manifest.json',root),previous=fs.existsSync(mURL)?JSON.parse(fs.readFileSync(mURL)):{};
// Player ratings (Tools/build-player-ratings.mjs) share the manifest and are kept.
const manifest={...previous,format:1,version:meta.version,requires:policy.requires,path,sha256:crypto.createHash('sha256').update(body).digest('hex')};
fs.writeFileSync(mURL,JSON.stringify(manifest,null,1)+'\n');
console.log(JSON.stringify(manifest));
