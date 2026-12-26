import test from 'node:test';
import assert from 'node:assert/strict';
import { gestureTrack, supportedControls, cleanPose, poseExpression } from '../src/live-parameters.js';
import { createLiveBinding, normalizeLiveBinding, resolveLiveCues, scriptCast } from '../src/live-bindings.js';
import { buildMessages, commitTurn, initialState, makeSave, parseTurn, restoreSave, validateCharacter, validateWorld } from '../src/engine.js';
import { applyHijackStageDirection, openGameTimeline, forkGameTimeline } from '../src/game-session.js';
import { mediaReference } from '../src/game-media.js';

const clips = [
  {File:'idle.motion3.json',name:'idle',group:'Idle'},
  {File:'wave.motion3.json',name:'Wave',group:'Hello'},
  {expression:'Smile',name:'Smile'},
  {expression:'04 脸红',name:'04 脸红'},
  {expression:'水印',name:'水印'},
  {name:'自然待机'}
];
const binding = () => createLiveBinding('local-model-1','本地模型文件',clips);
const path = 'media/sprites/face01.png';
function actor() {
  return validateCharacter({id:'guest',name:'林雨',live2d:binding(),expressions:[
    {id:'original',image:mediaReference('story',path),name:'平常',tags:['面孔']}
  ]});
}

test('model metadata keeps independent idle, action and expression mappings', () => {
  const c=actor();
  assert.equal(c.live2d.rules.length,5);
  assert.equal(c.live2d.rules[4].enabled,false);
  assert.equal(c.live2d.idle,0);
  assert.equal(c.live2d.face,-1);
  const match = line => resolveLiveCues(c,{line});
  assert.equal(match({}).motion,0);
  assert.equal(match({mood:'水印'}).expression,-1);
  assert.deepEqual(match({mood:'羞怯',action:'挥手'}),{id:'local-model-1',motion:1,expression:3});
  assert.equal(match({mood:'Smile'}).expression,2);
  assert.equal(match({action:'Hello'}).motion,1);
  assert.equal(match({text:'她挥手道别。'}).motion,1);
  assert.equal(resolveLiveCues(c,{manualVariantId:'original'}),null);
  c.live2d.rules[3].enabled=false;
  assert.equal(match({mood:'脸红'}).expression,-1);
  c.live2d.rules[2].tags=['惊喜'];
  assert.equal(match({mood:'惊喜'}).expression,2);
  assert.equal(normalizeLiveBinding({...binding(),id:'../unrelated'}),null);
  assert.equal(createLiveBinding('a','test',clips.slice(-1)).rules.length,0);
});

test('original sprite path, explicit original variant and script signals are honoured', () => {
  const c=actor();
  const view={scripted:true,sprite:{src:'key',action:'挥手',expression:'害羞'},path};
  assert.equal(resolveLiveCues(c,view).expression,3);
  assert.equal(resolveLiveCues(c,view).motion,1);
  c.live2d.rules[2].sourceId='original';
  assert.equal(resolveLiveCues(c,view).expression,2);
  assert.equal(resolveLiveCues(c,{...view,path:'a/different.png'}).expression,3);
  assert.equal(resolveLiveCues(c,{...view,scripted:false,line:{mood:'脸红'}}).expression,3);
  assert.equal(resolveLiveCues(c,{...view,active:false,line:{mood:'害羞'}}).expression,2);
});

test('original → model JSON → stage directions → save and restore keeps the exact cue table', () => {
  const state=initialState();
  const nodes = [
    {id:'n1',speaker:'林雨',text:'你好。',mood:'害羞',action:'挥手',nextNodeId:'n2'},
    {id:'n2',speaker:'林雨',text:'你好呀。',nextNodeId:null}
  ].map(n=>({...n,choices:[],flagsSet:{},flagsDelta:{}}));
  const game = {id:'test-live',manifest:{title:'测试',entryNodeId:'n1',assets:{},initialFlags:{},mediaCatalog:{},endings:[]},
    graph:{entryNodeId:'n1',nodes},timelines:[],exploredNodeIds:[],replayHistory:[],
    replay:{nodeId:'n1',path:['n1'],flags:{},stack:[],stage:{sprites:[]}},
    lore:{world:validateWorld({...state.world,name:'测试',id:'test-live-world'}),characters:[actor()],subworlds:[]}};
  state.games[game.id]=game;
  openGameTimeline(state,game);
  assert.equal(state.story.line.action,'挥手');
  assert.equal(state.story.line.mood,'害羞');
  forkGameTimeline(state,game,{id:'branch',name:'问好',instruction:'问好',nodeId:'n1'});
  const prompt=JSON.stringify(buildMessages(state,'早上好'));
  assert.match(prompt,/availableExpressions/);
  assert.match(prompt,/微笑/);
  assert.match(prompt,/挥手/);
  assert.doesNotMatch(prompt,/local-model-1|本地模型文件|水印|sourceId/);
  const turn=parseTurn('{"speaker":"林雨","text":"早。","mood":"脸红","action":"挥手","present":["林雨"]}');
  commitTurn(state,turn,'早上好');
  applyHijackStageDirection(state,game,turn,'早上好');
  assert.equal(state.story.sourceStage.sprites.length,1);
  const snapshot=makeSave(state,'测试');
  state.characters[0].live2d.rules[3].name='已修改';
  restoreSave(state,snapshot);
  const character = state.characters.find(c => c.name === '林雨');
  assert.equal(character.live2d.rules[3].name,'脸红');
  const cue = resolveLiveCues(character,{sprite:state.story.sourceStage.sprites[0],active:false});
  assert.equal(cue.expression,3);
  assert.equal(cue.motion,1);
});

test('a card can drive an unillustrated script without overriding a hide, an authored exit or the player', () => {
  const c=actor(), story={mode:'script',sourceStage:{sprites:[]},line:{speaker:c.name}};
  const game={graph:{nodes:[{id:'1',speaker:c.name}]}};
  assert.equal(scriptCast(story,game,[c])[0].characterKey,c.name);
  assert.deepEqual(story.sourceStage.sprites,[]);
  assert.deepEqual(scriptCast(story,game,[{name:c.name}]),[]);
  for (const direction of [{sprites:[]},{sprite:{characterKey:c.name,hide:true}},{sprites:[{characterKey:'other'}]}]) {
    assert.deepEqual(scriptCast(story,{graph:{nodes:[{},direction]}},[c]),[]);
  }
  story.line.isPlayer=true;
  assert.deepEqual(scriptCast(story,game,[c]),[]);
  story.sourceStage.sprites=[{characterKey:'other'}];
  assert.equal(scriptCast(story,game,[c]),story.sourceStage.sprites);
});

test('models without authored toggles get only supported axes and per-model gesture ranges', () => {
  const params=[
    {id:'PARAM_ANGLE_Y',min:-22,max:25,default:2},
    {id:'ParamEyeLOpen',min:0,max:1.4,default:1},
    {id:'ParamEyeROpen',min:0,max:1.4,default:1},
    {id:'ParamMouthForm',min:-2,max:1,default:0},
    {id:'ParamCheek',min:0,max:0,default:0}
  ];
  const controls=supportedControls(params);
  assert.deepEqual(controls,['smile','eyes','nod']);
  const profile=createLiveBinding('moc','参数模型',[],controls);
  const card={live2d:profile};
  const cue=resolveLiveCues(card,{line:{mood:'微笑',action:'点头'}});
  assert.equal(cue.gesture,'nod');
  assert.ok(cue.pose.smile>0);
  const gesture=gestureTrack(params,cue.gesture);
  assert.equal(gesture.Curves[0].Id,'PARAM_ANGLE_Y');
  assert.equal(gesture.Curves[0].Segments.at(-1),2);
  assert.equal(gesture.Curves[0].Segments.length,gesture.Meta.TotalSegmentCount*7+2);
  assert.equal(gestureTrack(params,'turn'),null);
  const pose=cleanPose({smile:-12,nod:NaN,eyes:2,cheek:1,tilt:1},controls);
  assert.deepEqual(pose,{smile:-1,eyes:1});
  assert.deepEqual(poseExpression(params,pose).parameters.map(x=>x.value),[-2,1.4,1.4]);
  profile.rules.push({kind:'expression',index:4300,pose:{smile:.65},name:'安慰'});
  const normalized=normalizeLiveBinding(JSON.parse(JSON.stringify(profile)));
  assert.deepEqual(resolveLiveCues({live2d:normalized},{line:{mood:'安慰'}}).pose,{smile:.65});
  assert.equal(createLiveBinding('moc','原始动作',clips,controls).rules.length,5);
});
