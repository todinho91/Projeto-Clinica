const test = require('node:test');
const assert = require('node:assert/strict');
const { calendarTimeZoneName, calendarTimeRange, calendarTimelineHours, calendarRequestWithTimeout } = require('../../../js/vitalis-client');
const { utcToLocal } = require('../support/clinic-time');

test('nomes de fuso preservam o identificador e possuem alternativa para outras zonas', () => {
    assert.equal(calendarTimeZoneName('America/Sao_Paulo'), 'Brasília');
    assert.equal(calendarTimeZoneName('America/Manaus'), 'Manaus');
    assert.equal(calendarTimeZoneName('America/Rio_Branco'), 'Rio Branco');
    assert.ok(calendarTimeZoneName('Europe/Lisbon'));
    assert.equal(calendarTimeZoneName('Zona/Invalida'), 'Zona/Invalida');
    assert.equal(calendarTimeZoneName(''), 'Fuso não informado');
});

test('linha do tempo inclui horários fora do expediente e término após meia-noite', () => {
    assert.deepEqual(calendarTimelineHours([]), Array.from({ length: 10 }, (_, i) => i + 8));
    const hours = calendarTimelineHours([{ inicio_local: '2032-05-10T05:15', fim_local: '2032-05-11T00:15' }]);
    assert.equal(hours[0], 5);
    assert.equal(hours.at(-1), 23);
});

test('atualização da agenda expira, aborta e rejeita mesmo se a operação ignorar o sinal', async () => {
    let signal;
    await assert.rejects(calendarRequestWithTimeout(s => {
        signal = s; return new Promise(() => {});
    }, { timeoutMs: 15 }), /tempo limite/);
    assert.equal(signal.aborted, true);
    const controller = new AbortController();
    const pending = calendarRequestWithTimeout(() => new Promise(() => {}), { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, /cancelada/);
    assert.equal(await calendarRequestWithTimeout(async () => 42), 42);
});

test('horários convertidos exibem a data de término ao atravessar meia-noite', () => {
    const start = '2032-05-11T02:30:00Z';
    const end = '2032-05-11T03:30:00Z';
    const saoPaulo = [start, end].map(value => utcToLocal(new Date(value), 'America/Sao_Paulo'));
    const manaus = [start, end].map(value => utcToLocal(new Date(value), 'America/Manaus'));
    assert.equal(saoPaulo[0].slice(0, 10), '2032-05-10');
    assert.equal(calendarTimeRange(...saoPaulo), '23:30–00:30 (dia 11/05)');
    assert.equal(calendarTimeRange(...manaus), '22:30–23:30');
    assert.equal(calendarTimeRange('2032-12-31T23:30', '2033-01-01T00:30'), '23:30–00:30 (dia 01/01/2033)');
});
