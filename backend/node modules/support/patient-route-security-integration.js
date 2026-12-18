const assert = require('node:assert/strict');
async function verifyPatientRoutes({db,auth,practiceId,ownerId,professionalId,specialtyId,locationId,date,secretaryId,otherProfessionalId}) {
    const app = require('../server');
    const server = app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+server.address().port+'/api';
    async function user(email) {
        const [r]=await db.execute("INSERT INTO usuarios (nome,email,senha_hash,status,motivo_bloqueio) VALUES (?,?,?,'ativo','nenhum')",
            ['Pessoa Sintética',email,'synthetic-fixture-hash']); return Number(r.insertId);
    }
    async function link(clinic,userId,role) {
        await db.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel,status) VALUES (?,?,?,'ativo')",[clinic,userId,role]);
        const [[r]]=await db.execute('SELECT sessao_versao FROM clinica_usuarios WHERE clinica_id=? AND usuario_id=?',[clinic,userId]);
        return auth.clinicToken(userId,clinic,Number(r.sessao_versao));
    }
    async function token(clinic,userId) {
        const [[r]]=await db.execute('SELECT sessao_versao FROM clinica_usuarios WHERE clinica_id=? AND usuario_id=?',[clinic,userId]);
        return auth.clinicToken(userId,clinic,Number(r.sessao_versao));
    }
    async function request(t,path,method='GET',body) {
        const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},
            ...(body?{body:JSON.stringify(body)}:{})});
        return {status:r.status,body:await r.json()};
    }
    try {
        const [clinic]=await db.execute("INSERT INTO clinicas (nome,slug) VALUES ('Clínica Institucional Sintética','institucional-56r')");
        const institution=Number(clinic.insertId);
        await link(institution,ownerId,'profissional');
        const [pro]=await db.execute(`INSERT INTO profissionais
            (clinica_id,usuario_id,nome_exibicao,tipo_profissional,conselho_tipo,conselho_numero)
            VALUES (?,?,'Titular Sintético','Medicina','CRM','000555')`,[institution,ownerId]);
        const [spec]=await db.execute("INSERT INTO especialidades (clinica_id,nome) VALUES (?,'Especialidade Sintética')",[institution]);
        await db.execute('INSERT INTO profissional_especialidades (clinica_id,profissional_id,especialidade_id) VALUES (?,?,?)',
            [institution,pro.insertId,spec.insertId]);
        for(let day=0;day<7;day++) await db.execute(`INSERT INTO disponibilidades_profissional
            (clinica_id,profissional_id,dia_semana,tipo,inicio_local,fim_local)
            VALUES (?,?,?,'atendimento','08:00','18:00')`,[institution,pro.insertId,day]);
        const patient1=await user('paciente1.56r@example.test'), patient2=await user('paciente2.56r@example.test');
        const admin=await user('admin.56r@example.test');
        const secretaryUser=await user('secretaria-ativa.56r@example.test');
        for (const context of [
            {id:practiceId,professional:professionalId,specialty:specialtyId,location:locationId},
            {id:institution,professional:Number(pro.insertId),specialty:Number(spec.insertId)}
        ]) {
            const a=await link(context.id,patient1,'paciente'), b=await link(context.id,patient2,'paciente');
            const [pa]=await db.execute("INSERT INTO pacientes (clinica_id,usuario_id,nome) VALUES (?,?,'Paciente A')",[context.id,patient1]);
            const [pb]=await db.execute("INSERT INTO pacientes (clinica_id,usuario_id,nome) VALUES (?,?,'Paciente B')",[context.id,patient2]);
            const administrator=await link(context.id,admin,'administrador');
            const secretary=await link(context.id,secretaryUser,'secretaria');
            const owner=await token(context.id,ownerId);
            for (const t of [a,b]) {
                assert.equal((await request(t,'/consultas/contexto')).status,200);
                assert.equal((await request(t,'/pacientes/gestao')).status,403);
                assert.equal((await request(t,'/clinica/configuracoes')).status,403);
                const query=new URLSearchParams({profissional_id:context.professional,especialidade_id:context.specialty,
                    data:date,duracao_minutos:30,...(context.location?{consultorio_local_id:context.location}:{})});
                assert.equal((await request(t,'/consultas/horarios?'+query)).status,200);
            }
            assert.equal((await request(secretary,'/consultas/contexto')).status,200);
            assert.equal((await request(administrator,'/clinica/configuracoes')).status,context.location?403:200);
            assert.equal((await request(owner,'/especialidades/gestao')).status,context.location?200:403);
            if (context.location) {
                const [extra]=await db.execute("INSERT INTO clinica_usuarios (clinica_id,usuario_id,papel,status) VALUES (?,?,'profissional','ativo')",
                    [practiceId,otherProfessionalId]);
                assert.ok(extra.insertId);
                assert.equal((await request(await token(practiceId,otherProfessionalId),'/especialidades/gestao')).status,403);
            }
            const booking=await request(a,'/consultas','POST',{paciente_id:Number(pb.insertId),
                profissional_id:context.professional,especialidade_id:context.specialty,
                ...(context.location?{consultorio_local_id:context.location}:{}),
                inicio_local:date+'T11:00',duracao_minutos:30});
            assert.equal(booking.status,201);
            const [[saved]]=await db.execute('SELECT paciente_id FROM consultas WHERE clinica_id=? AND id=?',[context.id,booking.body.id]);
            assert.equal(Number(saved.paciente_id),Number(pa.insertId));
            assert.equal((await request(b,'/consultas/'+booking.body.id,'DELETE',{versao:1})).status,404);
            assert.equal((await request(a,'/consultas/'+booking.body.id,'DELETE',{versao:1})).status,200);
        }
    } finally { await new Promise(resolve=>server.close(resolve)); }
}
module.exports={verifyPatientRoutes};
