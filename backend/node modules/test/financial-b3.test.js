const test = require('node:test');
const assert = require('node:assert/strict');
const sim = require('../../../js/finance-simulation');
test('simulação não aceita divergência, duplicação ou regressão de estado', () => {
    const r = sim.create('synthetic', '1000', 'pix', 100);
    const event = { id:'synthetic', amount:'1000', eventId:'e1', version:2, state:'confirmada' };
    assert.throws(()=>sim.apply(r,{...event,amount:'1001'},200));
    const done = sim.apply(r,event,200);
    assert.equal(done.state,'confirmada');
    assert.deepEqual(sim.apply(done,event,300),done);
    assert.deepEqual(sim.apply(done,{...event,eventId:'old',version:1},300),done);
    assert.throws(()=>sim.apply(done,{...event,eventId:'e2',version:3,state:'cancelada'},300));
    assert.equal(sim.apply(r,event,300100).state,'expirada');
});
