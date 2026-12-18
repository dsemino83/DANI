const test = require('node:test'); const assert = require('node:assert');
const M = require('../motor.js');
const ap = (n, d) => ({ nombre_completo: n, dni: d, grupo: null });
const base = (o) => Object.assign({ razon_social: 'X SA', cuit_empresa: '30111111118', usos: [{ tipo: 'INDIVIDUAL', descripcion: 'firma' }], apoderados: [], revocaciones: [], alcance: {}, vencimiento: null }, o);
test('revocatoria que solo lista personas no anula el poder entero aunque Complif diga WHOLE_POWER', () => {
  const viejo = base({ fecha_emision: '2013-03-11', deed_number: '105', apoderados: [ap('Juan Perez', '11111111'), ap('Luis Gomez', '22222222'), ap('Carlos Andrade', '7621870')] });
  const rev = base({ fecha_emision: '2017-11-15', deed_number: '557', usos: [{ tipo: '', descripcion: 'Revocatoria de poderes' }], alcance: { revoke: true },
    apoderados: [ap('Carlos Andrade', '7621870')], revocaciones: [{ alcance: 'WHOLE_POWER', deed: '105', fecha: '2013-03-11', agentes: [] }] });
  const r = M.aplicarRevocatorias([viejo, rev], { hoy: new Date('2026-01-01') });
  assert.ok(r.vigentes.includes(viejo));
  assert.deepStrictEqual(viejo.apoderados.map(a => a.dni), ['11111111', '22222222']);
});
test('revocatoria que enumera poderes por fecha no alcanza a un poder de otra fecha', () => {
  const viejo = base({ fecha_emision: '2007-10-30', deed_number: '92', apoderados: [ap('Cristian Fiorito', '30000000')] });
  const rev = base({ fecha_emision: '2013-06-03', deed_number: '75', alcance: { revoke: true }, apoderados: [ap('Oscar Fiorito', '4181209')],
    usos: [{ tipo: 'INDIVIDUAL', descripcion: 'Se revocan los poderes otorgados: con fecha 18/05/1998, con fecha 11/06/1999, con fecha 21/09/2000, con fecha 23/08/2001 y el escritura N° 92 de fecha 08/07/2003' }] });
  const r = M.aplicarRevocatorias([viejo, rev], { hoy: new Date('2026-01-01') });
  assert.ok(r.vigentes.includes(viejo));
});
test('revocatoria sin lista de fechas ni personas sigue anulando los anteriores', () => {
  const viejo = base({ fecha_emision: '2007-10-30', deed_number: '92', apoderados: [ap('A B', '30000000')] });
  const rev = base({ fecha_emision: '2013-06-03', deed_number: '75', alcance: { revoke: true }, apoderados: [ap('C D', '4181209')], usos: [{ tipo: 'INDIVIDUAL', descripcion: 'Revoca todos los poderes anteriores' }] });
  const r = M.aplicarRevocatorias([viejo, rev], { hoy: new Date('2026-01-01') });
  assert.ok(!r.vigentes.includes(viejo));
});
test('"revocan todos los poderes previamente otorgados a X (DNI …)" revoca solo a X', () => {
  const viejo = base({ fecha_emision: '2013-03-11', deed_number: '105', alcance: { complementary: true }, apoderados: [ap('Juan Perez', '11111111'), ap('Luis Gomez', '22222222'), ap('Carlos Fernando Andrade', '7621870')] });
  const rev = base({ fecha_emision: '2017-11-15', deed_number: '557', alcance: { revoke: true, new: false }, apoderados: [],
    usos: [{ tipo: '', descripcion: 'Revocatoria de poderes', limitaciones: 'Se revocan todos los poderes previamente otorgados a: 1) Ricardo Daniel ASTIZ (DNI 8.436.313) mediante escrituras de fechas 10/01/2007 (folio 74), 19/04/2010 (folio 1164); y 2) Carlos Fernando ANDRADE (DNI 7.621.870) mediante escrituras de fechas 20/04/2001 (folio 3998) y 11/03/2013 (folio 385). No se otorgan nuevas facultades.' }] });
  const r = M.aplicarRevocatorias([viejo, rev], { hoy: new Date('2026-01-01') });
  assert.ok(r.vigentes.includes(viejo));
  assert.deepStrictEqual(viejo.apoderados.map(a => a.dni), ['11111111', '22222222']);
});
test('el CUIT de la planilla que no contiene el DNI no se usa en el JSON', () => {
  assert.strictEqual(M.cuitCoincideConDni('20172007288', '27435013'), false);
  assert.strictEqual(M.cuitCoincideConDni('20274350138', '27435013'), true);
  const p = base({ fecha_emision: '2025-08-27', deed_number: '189', usos: [{ tipo: 'INDIVIDUAL', descripcion: 'x', facultades: {} }], otorgante: { nombre_completo: 'Otro Otorgante', dni: '10192539' }, apoderados: [ap('Samuel Maria GRADIN', '27435013')] });
  const cliente = { firmantes: [{ nombre: 'Samuel Maria GRADIN', dni: '27435013', cuit: '20172007288' }] };
  const j = M.jsonPoder(p, cliente, {});
  assert.strictEqual(j.apoderados[0].numero_de_identificacion, 27435013);
});
test('no se sugiere "¿Será…?" entre dos personas con CUIT válido y distinto que comparten nombre de pila y apellido', () => {
  const ap2 = [{ nombre_completo: 'Luis Domingo TRUCCO', numero_de_identificacion: 20003998704, grupos: ['A'] }];
  const unico = { cuit_empresa: '30531490866', razon_social: 'X', apoderados: ap2, estructuras_de_firma: [{ tipo_de_firma: 'INDIVIDUAL', apoderados: [20003998704], facultades: {} }] };
  const filas = M.controlResumen(unico, { firmantes: [{ nombre: 'AGUSTIN LUIS TRUCCO', cuit: '20-28749074-8', dni: '28749074', uso: { grupo: 'B', tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: 'B INDISTINTA', limite: null } }] }, [], {});
  assert.ok(filas.length);
  assert.ok(!/¿Será/.test(JSON.stringify(filas)));
});
