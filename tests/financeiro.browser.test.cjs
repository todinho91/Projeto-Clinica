const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const playwright = process.env.VITALIS_PLAYWRIGHT_MODULE;

test('financeiro sintético em Chromium desktop e móvel', { skip: !playwright, timeout: 120000 }, async () => {
    const { chromium } = require(playwright);
    const root = path.resolve(__dirname,'..');
    const assets = process.env.VITALIS_BROWSER_ASSETS;
    const server = http.createServer(async (req,res)=>{
        try {
            let p = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
            let file = path.resolve(root,'.'+p);
            if (!file.startsWith(root+path.sep)) throw Error();
            const data = await fs.readFile(file);
            res.setHeader('Content-Type', file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');
            res.end(data);
        } catch { res.writeHead(404).end(); }
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
    const url='http://127.0.0.1:'+server.address().port;
    const output=process.env.FINANCE_SCREENSHOTS || path.join(require('node:os').tmpdir(),'vitalis-finance-shots');
    await fs.mkdir(output,{recursive:true});
    try {
        for(const viewport of [{width:1366,height:900},{width:390,height:844}]){
            const page=await browser.newPage({viewport,locale:'pt-BR'});
            page.on('pageerror',e=>console.error('PAGE ERROR',e.message));
            await page.addInitScript(()=>{
                sessionStorage.setItem('vitalis.identityToken','synthetic');
                sessionStorage.setItem('vitalis.clinicToken','synthetic');
                sessionStorage.setItem('vitalis.activeClinic',JSON.stringify({id:1,papel:'profissional',tipo_contexto:'consultorio',titular:true}));
            });
            await page.route('https://cdn.jsdelivr.net/**',async route=>{
                const u=route.request().url();
                const file=u.includes('bootstrap-icons')?'bootstrap-icons/font/bootstrap-icons.min.css':'bootstrap/dist/css/bootstrap.min.css';
                if(!assets)return route.abort();
                await route.fulfill({path:path.join(assets,file),contentType:'text/css'});
            });
            let obligations=[],moves=[],sequence=0,executions=[],failOnce=true; const prepared=new Map();
            const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
            await page.route('http://localhost:3000/api/financeiro/v1/**',async route=>{
                const req=route.request(),u=new URL(req.url()),p=u.pathname.split('/v1')[1];
                const json=data=>route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(data)});
                if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
                if(p==='/capacidade')return json({autorizado:true,ambiente:'sintetico',fuso:'America/Sao_Paulo'});
                if(p==='/locais')return json({locais:[{id:'1',nome:'Sala sintética'}]});
                if(p==='/consultas')return json({consultas:[],proximo_apos:null});
                if(p==='/resumo')return json({corte:String(sequence),competencia_e_caixa:{receitas_previstas:'10000',despesas_previstas:'0',a_receber:'10000',a_pagar:'0',vencidas:'0',receitas_recebidas:'0',despesas_pagas:'0'},saldo_periodo:'0',receitas_por_meio:{}});
                if(p==='/obrigacoes')return json({corte:String(sequence),obrigacoes:obligations.filter(o=>o.natureza===u.searchParams.get('natureza')),proximo_apos:null});
                if(p==='/movimentos')return json({corte:String(sequence),movimentos:moves,proximo_apos:null});
                if(p.endsWith('/historico'))return json({corte:String(sequence),eventos:[],proximo_apos:null});
                if(p==='/recuperacao')return json({operacoes:[],proximo_apos:null});
                if(p==='/recuperacao/preparar'){
                    const data=req.postDataJSON(); prepared.set(data.id,data); return json({id:data.id});
                }
                const detail=/^\/recuperacao\/([^/]+)$/.exec(p);
                if(detail){
                    const data=prepared.get(detail[1]);
                    return json({id:detail[1],tipo:data.tipo,resumo:data.dados,estado:'confirmada',
                        expira_em:new Date().toISOString(),resultado:{eventos:[]}});
                }
                const match=/^\/recuperacao\/([^/]+)\/(retomar|encerrar|confirmar-leitura)$/.exec(p);
                if(match){
                    const [,id,action]=match, data=prepared.get(id);
                    if(action==='encerrar'||action==='confirmar-leitura')return json({estado:'encerrada'});
                    executions.push({key:id,body:data});
                    if(failOnce){failOnce=false;return route.abort('failed');}
                    const d=data.dados;sequence++;
                    if(data.tipo==='criar'){
                        const oid=String(obligations.length+1);
                        obligations.push({...d,id:oid,versao:1,estado:'aberta',pago_centavos:'0',saldo_centavos:d.valor_centavos});
                    } else if(data.tipo==='baixar'){
                        const o=obligations.find(o=>o.id===d.id);
                        if(BigInt(d.valor_centavos)>BigInt(o.saldo_centavos))
                            return route.fulfill({status:409,headers,contentType:'application/json',body:JSON.stringify({error:'SALDO_INSUFICIENTE'})});
                        o.versao++;o.estado='parcial';o.pago_centavos=String(BigInt(o.pago_centavos)+BigInt(d.valor_centavos));
                        o.saldo_centavos=String(BigInt(o.valor_centavos)-BigInt(o.pago_centavos));
                        moves.push({id:String(moves.length+1),tipo:'baixa',direcao:'entrada',valor_centavos:d.valor_centavos,meio:d.meio,modalidade_cartao:d.modalidade_cartao,data_local:'2026-12-29'});
                    }
                    return json({id});
                }
                return route.fulfill({status:404,headers,body:'{}'});
            });
            await page.goto(url+'/financeiro.html');
            try { await page.getByText('Receitas previstas',{exact:false}).waitFor({timeout:8000}); } catch(e) { console.error('PAGE BODY',await page.locator('body').innerText()); throw e; }
            await page.screenshot({path:path.join(output,'financeiro-visao-'+viewport.width+'.png'),fullPage:true});
            await page.getByRole('button',{name:'Contas a receber'}).click();
            await page.getByRole('button',{name:'Nova receita'}).click();
            await page.getByLabel('Descrição',{exact:true}).fill('Receita sintética');
            await page.getByLabel('Valor em reais').fill('100,00');
            await page.getByRole('button',{name:'Confirmar'}).click();
            await page.getByRole('button',{name:'Repetir mesma operação'}).click();
            await page.getByRole('button',{name:'Reconhecer registro'}).click();
            await page.getByText('Receita sintética',{exact:true}).waitFor();
            assert.equal(executions[0].key,executions[1].key);
            assert.deepEqual(executions[0].body,executions[1].body);
            await page.getByRole('button',{name:'Registrar baixa'}).click();
            await page.getByLabel('Valor em reais').fill('200,00');
            await page.getByRole('button',{name:'Confirmar'}).click();
            await page.getByText(/excede o saldo disponível/).waitFor();
            await page.getByLabel('Valor em reais').fill('25,00');
            await page.getByLabel('Meio',{exact:true}).selectOption('credito');
            await page.getByRole('button',{name:'Confirmar'}).click();
            await page.getByRole('button',{name:'Reconhecer registro'}).click();
            await page.locator('article').getByText('Parcial',{exact:true}).waitFor();
            assert.equal(executions.at(-1).body.dados.modalidade_cartao,'credito');
            await page.getByRole('button',{name:'Registrar baixa'}).click();
            await page.getByLabel('Valor em reais').fill('25,00');
            await page.getByLabel('Meio',{exact:true}).selectOption('debito');
            await page.getByRole('button',{name:'Confirmar'}).click();
            await page.getByRole('button',{name:'Reconhecer registro'}).click();
            await page.getByRole('dialog').waitFor({state:'hidden'});
            assert.equal(executions.at(-1).body.dados.modalidade_cartao,'debito');
            await page.getByRole('button',{name:'Registrar baixa'}).click();
            await page.getByLabel('Valor em reais').fill('10,00');
            await page.getByLabel('Meio',{exact:true}).selectOption('pix');
            await page.getByRole('button',{name:'Confirmar'}).click();
            await page.getByRole('button',{name:'Reconhecer registro'}).click();
            await page.getByRole('dialog').waitFor({state:'hidden'});
            assert.equal(executions.at(-1).body.dados.meio,'pix');
            await page.getByRole('button',{name:'Relatórios básicos'}).click();
            await page.getByText('Movimentações do período').waitFor();
            await page.screenshot({path:path.join(output,'financeiro-contas-'+viewport.width+'.png'),fullPage:true});
            await page.getByRole('button',{name:'Cobranças'}).click();
            await page.locator('#finance-content').getByLabel('Valor em reais').fill('10,00');
            await page.getByRole('button',{name:'Simular',exact:true}).click();
            await page.getByRole('button',{name:'Simular confirmada'}).click();
            assert.equal(await page.getByText(/confirmada/).count()>0,true);
            await page.close();
        }
        const denied=await browser.newPage();
        await denied.goto(url+'/financeiro.html');
        await denied.getByText('Selecione um consultório autorizado.').waitFor();
        assert.equal(await denied.locator('#finance-workspace').isVisible(),false);
        await denied.close();
    } finally {await browser.close();await new Promise(r=>server.close(r));}
});
