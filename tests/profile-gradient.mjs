import test from 'node:test';
import assert from 'node:assert/strict';
import { gradientColumns, gradientColour, gradientScale } from '../js/profile-gradient.mjs';

const route = (windows,distanceM=1000) => ({status:'supported',distanceM,windows});
const window = (startM,endM,gradePercent) => ({startM,endM,gradePercent});
test('gradient palette: descent, gentle, climbing and saturation are display-only',()=>{
  assert.equal(gradientColour(-12),gradientScale[0].color);
  for (const grade of [-.5,0,.5,2.99]) assert.equal(gradientColour(grade),gradientScale[1].color);
  for (const [grade,index] of [[3,2],[6,3],[10,4],[100,4]])
    assert.equal(gradientColour(grade),gradientScale[index].color);
  for (const grade of [null,undefined,NaN,Infinity,-Infinity,'0'])
    assert.equal(gradientColour(grade),gradientScale[5].color);
  const a = route([window(0,1000,123)]);
  assert.deepEqual(gradientColumns(a,2),[123,123]);
  assert.equal(a.windows[0].gradePercent,123);
});
test('gradient columns weight distance overlap, including uneven final window and endpoints',()=>{
  const a = route([window(0,250,-4),window(250,500,0),window(500,900,12)],900);
  assert.deepEqual(gradientColumns(a,3),[-4*250/300,4,12]);
  assert.ok(Math.abs(gradientColumns(a,1)[0]-(-4*250+12*400)/900)<1e-12);
  assert.equal(gradientColumns(a,3.2).length,4);
  assert.equal(gradientColumns(a,9).at(-1),12);
  assert.deepEqual(gradientColumns(route([window(0,1000,0)]),2),[0,0]);
});
test('gradient columns preserve unknowns instead of fabricating flat grades',()=>{
  for (const a of [null,{},route([]),route([window(0,1000,1)],NaN),
    {...route([window(0,1000,1)]),status:'unsupported'},
    route([window(500,1000,2),window(0,500,1)]),
    route([window(0,600,1),window(500,1000,2)]),
    route([window(0,Infinity,1)]),route([window(0,1001,1)]),route([null])])
    assert.deepEqual(gradientColumns(a,2),[null,null]);
  for (const grade of [undefined,null,NaN,Infinity,'0'])
    assert.deepEqual(gradientColumns(route([window(0,500,grade),window(500,1000,4)]),2),[null,4]);
  assert.deepEqual(gradientColumns(route([window(100,500,1),window(500,1000,4)]),2),[null,4]);
  assert.deepEqual(gradientColumns(route([window(0,500,1),window(600,1000,4)]),2),[1,null]);
  assert.deepEqual(gradientColumns(route([window(0,500,1)]),2),[1,null]);
});
test('gradient work is bounded and ignores raw point density',()=>{
  const a = route([window(0,1000,6)]);
  Object.defineProperty(a,'points',{get(){throw Error('Must not sample raw GPS');}});
  for (const width of [0,-1,NaN,Infinity]) assert.deepEqual(gradientColumns(a,width),[]);
  assert.equal(gradientColumns(a,1000000).length,8192);
});
