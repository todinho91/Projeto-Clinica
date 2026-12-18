const test = require('node:test');
const assert = require('node:assert/strict');
const { calendarTimeZoneName, calendarTimeRange } = require('../../../js/vitalis-client');
const { utcToLocal } = require('../support/clinic-time');

test('nomes de fuso preservam o identificador e possuem alternativa para outras zonas', () => {
    assert.equal(calendarTimeZoneName('America/Sao_Paulo'), 'Brasília');
    assert.equal(calendarTimeZoneName('America/Manaus'), 'Manaus');
    assert.equal(calendarTimeZoneName('America/Rio_Branco'), 'Rio Branco');
    assert.ok(calendarTimeZoneName('Europe/Lisbon'));
    assert.equal(calendarTimeZoneName('Zona/Invalida'), 'Zona/Invalida');
    assert.equal(calendarTimeZoneName(''), 'Fuso não informado');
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
