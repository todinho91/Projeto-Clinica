const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('../services/financeiro/recovery-crypto');
test('recuperação cifrada autentica conteúdo e escopo',()=>{
    const key='sintetica'.repeat(8), scope=['1','2','uuid'], value={body:{valor_centavos:'100'}};
    const sealed=crypto.seal(value,key,scope);
    assert.deepEqual(crypto.open(sealed,key,scope),value);
    assert.throws(()=>crypto.open(sealed,key,['2','2','uuid']),e=>e.status===503);
    assert.throws(()=>crypto.open(sealed,'outra'.repeat(8),scope),e=>e.status===503);
    const parts=sealed.split('.');parts[1]=Buffer.alloc(16).toString('base64url');
    assert.throws(()=>crypto.open(parts.join('.'),key,scope),e=>e.status===503);
});
