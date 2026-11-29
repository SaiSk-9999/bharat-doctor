import test from 'node:test';
import assert from 'node:assert/strict';
import {chapters,phaseAt,achieved,canAdvance} from '../public/js/relay-model.js';
test('Human Relay is a single ordered, five-stage journey',()=>{
 assert.deepEqual(chapters.map(c=>c.id),['patient','desk','doctor','owner','aftercare']);
 assert.deepEqual([0,.20,.47,.72,1].map(phaseAt),[0,1,2,3,3]);
});
test('Human Relay cannot reveal the next role before displayed value and dwell',()=>{
 const base={done:true,shownAt:100,now:851,progress:.88,busy:false,visible:true};
 assert.equal(canAdvance(base),true);
 for(const change of [{done:false},{shownAt:null},{now:849},{progress:.87},{busy:true},{visible:false}])assert.equal(canAdvance({...base,...change}),false);
});
test('live value depends on actual fictional clinic state, not position',()=>{
 const state={stage:'patient',achievement:{booked:false,coordinated:false,delay:false,approved:false,aftercare:false}};
 assert.equal(achieved('patient',state),false);
 state.achievement.booked=true;assert.equal(achieved('patient',state),true);
 state.achievement.coordinated=true;assert.equal(achieved('desk',state),false);
 state.achievement.delay=true;assert.equal(achieved('desk',state),true);
 assert.equal(achieved('doctor',state),false);state.achievement.approved=true;
 assert.equal(achieved('doctor',state),true);
 assert.equal(achieved('owner',state),false);assert.equal(achieved('owner',state,true),true);
 state.achievement.aftercare=true;
 assert.equal(achieved('aftercare',state),false);
 assert.equal(achieved('aftercare',state,false,true),true);
});
