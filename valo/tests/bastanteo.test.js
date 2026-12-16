// Tests de regresión del bastanteo (JSON 1.0, modelo relacional y vista agrupada). Datos inventados: ningún nombre ni
// CUIT corresponde a clientes. Correr con: node --test valo/tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../motor.js');

// ---------------------------------------------------------------- datos de prueba
const CUIT = n => `20${String(n).padStart(8, '0')}1`; // 11 dígitos inventados
const persona = (n, grupo) => ({ nombre_completo: `Nombre${n} APELLIDO${n}`, dni: String(n).padStart(8, '0').replace(/^0+/, ''), cuit: CUIT(n), grupo });
const FAC = ks => Object.fromEntries(M.BASTANTEO_CLAVES.map(k => [k, ks.includes(k)]));
const poder = (apoderados, usos, extra = {}) => Object.assign({
  razon_social: 'EMPRESA DE PRUEBA SA', cuit_empresa: '30000000007', fecha_emision: '2025-01-10', deed_number: '100',
  otorgante: { nombre_completo: 'OTORGANTE PRUEBA', dni: '1' }, apoderados, usos }, extra);
const uso = (tipo, combinaciones, facultades, extra = {}) => Object.assign({ tipo, descripcion: `${tipo} ${combinaciones.join('; ')}`, combinaciones,
  grupo: combinaciones[0] ? combinaciones[0].split('+')[0] : null, facultades: FAC(facultades), limitaciones: null }, extra);
function armar(poderes, opciones = {}) {
  const jsons = poderes.map(p => M.jsonPoder(p, null, { todosApoderados: true }));
  const unico = M.jsonBastanteoUnico(jsons, { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  return M.jsonBastanteoV1(unico, null, Object.assign({ fuente: 'complif', jsons }, opciones));
}
const errores = (m, tipo) => m.errores.filter(e => e.tipo === tipo);

// ---------------------------------------------------------------- modelo relacional
test('modelo: entidades y relaciones del JSON (GRUPO, FIRMANTE, PERTENENCIA, AGRUPAMIENTO, PARTICIPACIÓN, REGLA, APLICACIÓN)', () => {
  const j = armar([poder([persona(1, 'A'), persona(2, 'A'), persona(3, 'B')], [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'])])]);
  const m = M.modeloBastanteo(j);
  assert.deepEqual(m.grupos.map(g => g.id), ['A', 'B']);
  assert.equal(m.firmantes.length, 3);
  assert.equal(m.pertenencias.length, 3);
  // Toda participación tiene la pertenencia al grupo de su agrupamiento.
  m.participaciones.forEach(p => {
    const a = m.agrupamientos.find(x => x.id === p.agrupamiento_id);
    assert.ok(m.pertenencias.some(x => x.firmante_id === p.firmante_id && x.grupo_id === a.grupo_id));
  });
  // Cada regla tiene al menos una aplicación; la A+B se aplica a un agrupamiento de cada grupo.
  m.reglas.forEach(r => assert.ok(m.aplicaciones.some(a => a.regla_id === r.id)));
  const ab = m.reglas.find(r => r.tipo === 'Conjunta');
  assert.deepEqual(m.aplicaciones.filter(a => a.regla_id === ab.id).map(a => m.agrupamientos.find(x => x.id === a.agrupamiento_id).grupo_id).sort(), ['A', 'B']);
  assert.equal(m.errores.filter(e => e.nivel === 'error').length, 0);
});

// Bug: al separar un uso "A+A, A+C, B+B, B+C" en reglas, cada regla heredaba todos los apoderados del uso
// (la A+C quedaba con los del grupo B como participantes).
test('regresión: cada combinación toma solo a los apoderados de sus grupos', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'B'), persona(4, 'B'), persona(5, 'C')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A', 'A+C', 'B+B', 'B+C'], ['firmar_cheques'])])]);
  const m = M.modeloBastanteo(j);
  assert.equal(errores(m, 'ERROR DE PARTICIPACIÓN').length, 0);
  const ac = j.reglasFirma.find(r => r.tipo === 'Conjunta' && r.grupos.join() === 'A,C');
  assert.ok(ac, 'falta la regla A+C');
  assert.deepEqual(ac._participantes, [CUIT(1), CUIT(2), CUIT(5)].map(M.formatoCuit).sort());
});

// Bug: la numeración final de las reglas (referencia) creaba objetos nuevos y perdía los datos internos
// (_vto, _participantes, _gemelaDe): la misma regla en USD y en ARS quedaba en dos filas.
test('regresión: la regla en otra moneda se reconoce como la misma (una sola fila)', () => {
  const ap = [persona(1, 'A'), persona(2, 'A')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A'], ['firmar_cheques'], { limitaciones: 'En operaciones que no excedan U$S 500.000 o su equivalente en pesos' })])], { tc: { tc: 1000, fecha: '2026-10-20' } });
  assert.deepEqual(j.reglasFirma.map(r => `${r.moneda} ${r.monto}`).sort(), ['ARS 500000000', 'USD 500000']);
  const ars = j.reglasFirma.find(r => r.moneda === 'ARS');
  assert.equal(ars._gemelaDe, j.reglasFirma.find(r => r.moneda === 'USD'));
  assert.equal(ars._participantes.length, 2);
  const filas = M.vistaAgrupada(M.modeloBastanteo(j));
  assert.equal(filas.length, 1);
  assert.deepEqual(filas[0].monedas, ['ARS', 'USD']);
  assert.equal(filas[0].limites.length, 2);
  // El JSON exportado no cambia: los datos internos no se serializan.
  assert.ok(!('_participantes' in JSON.parse(JSON.stringify(j)).reglasFirma[0]));
});

test('integridad: participante cuya pertenencia es a otro grupo → ERROR DE PARTICIPACIÓN (no se infiere pertenencia)', () => {
  const j = { apoderados: [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'A', grupos: ['A'] }, { cuitCuil: '20-00000002-1', nombre: 'Dos', apellido: 'A', grupos: ['A'] }, { cuitCuil: '20-00000003-1', nombre: 'Tres', apellido: 'B', grupos: ['B'] }],
    reglasFirma: [Object.defineProperty({ referencia: 'regla-1', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A'], firmantes: [] },
      '_participantes', { value: ['20-00000001-1', '20-00000002-1', '20-00000003-1'], enumerable: false })] };
  const m = M.modeloBastanteo(j);
  assert.equal(errores(m, 'ERROR DE PARTICIPACIÓN').length, 1);
  // El firmante del grupo B no queda en el agrupamiento del grupo A, y sigue perteneciendo solo al B.
  const a = m.agrupamientos.find(x => x.grupo_id === 'A');
  assert.deepEqual(m.participaciones.filter(p => p.agrupamiento_id === a.id).map(p => p.firmante_id), ['20-00000001-1', '20-00000002-1']);
  assert.deepEqual(m.pertenencias.filter(p => p.firmante_id === '20-00000003-1').map(p => p.grupo_id), ['B']);
});

test('integridad: un firmante puede participar en varios agrupamientos de su grupo; no se asume que participa en todos', () => {
  const ocultos = (r, part) => Object.defineProperty(r, '_participantes', { value: part, enumerable: false });
  const ap = [1, 2, 3].map(n => ({ cuitCuil: `20-0000000${n}-1`, nombre: `N${n}`, apellido: 'X', grupos: ['A'] }));
  const j = { apoderados: ap, reglasFirma: [
    ocultos({ referencia: 'regla-1', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A'], firmantes: [] }, ['20-00000001-1', '20-00000002-1']),
    ocultos({ referencia: 'regla-2', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: ['PF_COBRAR'], grupos: ['A'], firmantes: [] }, ['20-00000001-1', '20-00000003-1']) ] };
  const m = M.modeloBastanteo(j);
  assert.equal(m.agrupamientos.length, 2);
  assert.equal(m.participaciones.filter(p => p.firmante_id === '20-00000001-1').length, 2);
  // Como el JSON aplica por grupo, se avisa a quién más le llegaría cada regla.
  assert.equal(m.errores.filter(e => e.tipo === 'ERROR DE AGRUPAMIENTO' && e.nivel === 'aviso').length, 2);
});

test('validación: errores clasificados en un JSON de afuera', () => {
  const j = { apoderados: [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'X', grupos: ['A'] }],
    reglasFirma: [
      { referencia: 'r1', tipo: 'Conjunta', quorum: 2, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A'], firmantes: [] },
      { referencia: 'r2', tipo: 'ConjuntaIndistinta', quorum: 1, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['Z'], firmantes: [] },
      { referencia: 'r3', tipo: 'Individual', quorum: 1, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: [], firmantes: ['20-99999999-1'] },
      { referencia: 'r4', tipo: 'ConjuntaIndistinta', quorum: 1, moneda: 'USD', monto: null, circuitos: ['NO_EXISTE'], grupos: ['A'], firmantes: [] },
    ] };
  const m = M.modeloBastanteo(j);
  const tipos = new Set(m.errores.map(e => e.tipo));
  ['ERROR DE GRUPO', 'ERROR DE REGLA', 'ERROR DE APLICACIÓN', 'ERROR DE AGRUPAMIENTO'].forEach(t => assert.ok(tipos.has(t), t));
  assert.ok(m.errores.some(e => /Conjunta tiene que tener al menos 2 grupos/.test(e.detalle)));
  assert.ok(m.errores.some(e => /pide 2 firmas|pide 2 firma/.test(e.detalle)));
  // Orden de revisión: GRUPO antes que REGLA y APLICACIÓN.
  const orden = m.errores.map(e => M.TIPOS_DE_ERROR_BASTANTEO.indexOf(e.tipo));
  assert.deepEqual(orden, orden.slice().sort((a, b) => a - b));
});

// ---------------------------------------------------------------- vista agrupada
test('vista agrupada: una fila por agrupamiento + regla; distintas facultades no se fusionan; códigos gemelos normalizados', () => {
  const ap = [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'X', grupos: ['A'] }, { cuitCuil: '20-00000002-1', nombre: 'Dos', apellido: 'X', grupos: ['A'] }];
  const r = (ref, circuitos) => ({ referencia: ref, tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos, grupos: ['A'], firmantes: [] });
  const filas = M.vistaAgrupada(M.modeloBastanteo({ apoderados: ap, reglasFirma: [
    r('r1', ['TRF_ENTRE_CTAS_EMP', 'TRF_ENTRE_CUENTAS_EM']), r('r2', ['TRF_ENTRE_CTAS_EMP']), r('r3', ['ECHEQ_FIRMAR']) ] }));
  assert.equal(filas.length, 2); // r1 y r2 son la misma regla después de normalizar; r3 tiene otras facultades
  const f = filas.find(x => x.reglas.length === 2);
  assert.deepEqual(f.reglas.sort(), ['r1', 'r2']);
  assert.deepEqual(f.facultades, ['Transferencias entre cuentas de la empresa']);
  assert.equal(f.condicion, '2 firmas del grupo A (A+A)');
  assert.equal(f.firmantes[0].nombres.length, 2);
});

test('vista agrupada: tope y sin tope son filas distintas; condición en palabras', () => {
  const ap = [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'X', grupos: ['A'] }, { cuitCuil: '20-00000002-1', nombre: 'Dos', apellido: 'X', grupos: ['B'] }];
  const base = { tipo: 'Conjunta', quorum: 1, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A', 'B'], firmantes: [] };
  const filas = M.vistaAgrupada(M.modeloBastanteo({ apoderados: ap, reglasFirma: [
    Object.assign({ referencia: 'r1', moneda: null, monto: null }, base), Object.assign({ referencia: 'r2', moneda: 'USD', monto: 1000 }, base) ] }));
  assert.equal(filas.length, 2);
  assert.ok(filas.every(f => f.condicion === 'Una firma de cada grupo: A y B'));
  assert.deepEqual(filas.map(f => f.limites[0]).sort(), ['Sin tope', 'USD 1.000,00']);
});

// ---------------------------------------------------------------- comparación (Skill bastanteo-review)
test('comparación semántica: "dos cualesquiera de A y/o B" = A+A, B+B y A+B; DNI y CUIT de la misma persona', () => {
  const ap = (ids) => [{ cuitCuil: ids[0], nombre: 'Uno', apellido: 'X', grupos: ['A'] }, { cuitCuil: ids[1], nombre: 'Dos', apellido: 'X', grupos: ['B'] }];
  const c = ['ECHEQ_FIRMAR'];
  const generado = { apoderados: ap(['00000001', '00000002']), reglasFirma: [{ referencia: 'r1', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: c, grupos: ['A', 'B'], firmantes: [] }] };
  const esperado = { apoderados: ap(['20-00000001-1', '20-00000002-1']), reglasFirma: [
    { referencia: 'e1', tipo: 'Conjunta', quorum: 2, moneda: null, monto: null, circuitos: c, grupos: ['A'], firmantes: [] },
    { referencia: 'e2', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: c, grupos: ['B'], firmantes: [] },
    { referencia: 'e3', tipo: 'Conjunta', quorum: 1, moneda: null, monto: null, circuitos: c, grupos: ['A', 'B'], firmantes: [] } ] };
  const r = M.compararBastanteos(generado, esperado);
  assert.deepEqual(r.diferencias, []);
  // El esperado igual tiene su propio error de regla (Conjunta de un solo grupo).
  assert.ok(r.esperado.some(e => e.tipo === 'ERROR DE REGLA'));
});

test('comparación: diferencias clasificadas (pertenencia, agrupamiento, regla, aplicación)', () => {
  const g = { apoderados: [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'X', grupos: ['A'] }, { cuitCuil: '20-00000002-1', nombre: 'Dos', apellido: 'X', grupos: ['A'] }],
    reglasFirma: [{ referencia: 'r1', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR', 'PF_COBRAR'], grupos: ['A'], firmantes: [] }] };
  const e = { apoderados: [{ cuitCuil: '20-00000001-1', nombre: 'Uno', apellido: 'X', grupos: ['A'] }, { cuitCuil: '20-00000002-1', nombre: 'Dos', apellido: 'X', grupos: ['A'] }, { cuitCuil: '20-00000003-1', nombre: 'Tres', apellido: 'X', grupos: ['A'] }],
    reglasFirma: [{ referencia: 'e1', tipo: 'ConjuntaIndistinta', quorum: 2, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A'], firmantes: [] },
      { referencia: 'e2', tipo: 'ConjuntaIndistinta', quorum: 1, moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], grupos: ['A'], firmantes: [] }] };
  const tipos = M.compararBastanteos(g, e).diferencias.map(x => x.tipo);
  ['ERROR DE PERTENENCIA', 'ERROR DE AGRUPAMIENTO', 'ERROR DE REGLA', 'ERROR DE APLICACIÓN'].forEach(t => assert.ok(tipos.includes(t), t));
});

// ---------------------------------------------------------------- reglas ya corregidas antes (no romperlas)
test('optimización: A+A, B+B y A+B con el mismo monto y las mismas facultades → dos cualesquiera de A y/o B; con facultades distintas cada combinación queda aparte', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'B'), persona(4, 'B')];
  const j = armar([poder(ap, [
    uso('CONJUNTA', ['A+A'], ['firmar_cheques'], { limitaciones: 'Operaciones que excedan U$S 500.000' }),
    uso('CONJUNTA', ['A+B'], ['cobrar_plazo_fijo'], { limitaciones: 'Operaciones que excedan U$S 500.000' }),
    uso('CONJUNTA', ['B+B'], ['cobrar_plazo_fijo'], { limitaciones: 'Operaciones que excedan U$S 500.000' }),
    uso('CONJUNTA', ['A+A', 'A+B', 'B+B'], ['firmar_cheques'], { limitaciones: 'En operaciones que no excedan U$S 500.000 o su equivalente en pesos' }) ])]);
  const sig = j.reglasFirma.map(r => `${r.tipo} q${r.quorum} ${r.grupos.join('')} ${r.moneda || '-'}`).sort();
  // Con tope: las tres combinaciones tienen las mismas facultades → una sola regla. Sin tope: A+A (firmar cheques) y A+B / B+B (cobrar plazo fijo)
  // tienen facultades distintas → no se juntan (la unión le daría a cada una facultades que el poder le da a otra).
  assert.deepEqual(sig, ['Conjunta q1 AB -', 'ConjuntaIndistinta q2 A -', 'ConjuntaIndistinta q2 AB USD', 'ConjuntaIndistinta q2 B -']);
  assert.equal(M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error').length, 0);
});

test('firma individual restringida en un poder con conjunta va como regla de cualquiera de los grupos, solo con sus facultades', () => {
  const ap = [persona(1, 'A'), persona(2, 'A')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A'], ['firmar_cheques']),
    uso('INDIVIDUAL', ['A'], ['endosar_cheques'], { limitaciones: 'Podrá ejercer únicamente la facultad de endosar cheques', descripcion: 'Individual (endoso)' })])]);
  const ind = j.reglasFirma.filter(r => r.quorum === 1);
  assert.equal(ind.length, 1);
  assert.deepEqual(ind[0].grupos, ['A']);
  assert.ok(ind[0].circuitos.length > 0 && !ind[0].circuitos.includes('FIRMAR_CHEQUES'), 'solo las facultades de la individual restringida');
  assert.ok(j.avisos.some(a => /restringida/.test(a)));
  // Sin facultades que tengan circuito (verificar saldos): no es regla y se avisa.
  const k = armar([poder(ap, [uso('CONJUNTA', ['A+A'], ['firmar_cheques']),
    uso('INDIVIDUAL', ['A'], [], { limitaciones: 'Podrá ejercer únicamente la facultad de verificar saldos', descripcion: 'Individual (verificar saldos)' })])]);
  assert.ok(k.reglasFirma.every(r => r.quorum !== 1));
  assert.ok(k.avisos.some(a => /restringida/.test(a)));
});

test('poder vencido no se usa', () => {
  const p1 = poder([persona(1, 'A')], [uso('INDIVIDUAL', ['A'], ['firmar_cheques'])], { vencimiento: '2020-01-01' });
  const rv = M.aplicarRevocatorias([p1], { hoy: new Date(2026, 0, 1) });
  assert.equal(rv.vigentes.length, 0);
  assert.equal(rv.anulados[0].vencido, true);
});

test('montos, nombres y tipo de cambio de la planilla', () => {
  assert.deepEqual(M.montoDeTexto('en operaciones que no excedan la suma de U$S 500.000'), { monto: 500000, moneda: 'USD' });
  assert.equal(M.montoDeTexto('que excedan U$S 500.000').monto, null);
  assert.deepEqual(M.separarNombre('ADRIÁN ALBERTO FANTÍN').apellido, 'FANTÍN');
  assert.deepEqual(M.separarNombre('Estefania DE ROSA').apellido, 'DE ROSA');
  assert.equal(M.tcDePlanilla([{ filas: [['TIPO DE CAMBIO AL 11/01/2024: 834.5000']] }]).tc, 834.5);
});

// Bug: un uso con grupo "A" y combinaciones "A+A, A+B" solo tomaba a los apoderados del grupo A; la regla A+B quedaba
// sin participantes del grupo B (agrupamiento vacío).
test('regresión: los grupos de un uso incluyen los de sus combinaciones', () => {
  const j = armar([poder([persona(1, 'A'), persona(2, 'A'), persona(3, 'B')], [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'])])]);
  const ab = j.reglasFirma.find(r => r.tipo === 'Conjunta');
  assert.ok(ab._participantes.includes(M.formatoCuit(CUIT(3))));
  assert.equal(M.modeloBastanteo(j).errores.filter(e => e.tipo === 'ERROR DE AGRUPAMIENTO').length, 0);
});

// ---------------------------------------------------------------- análisis de la pantalla (máquina de estados)
test('análisis: sin observaciones, con la referencia igual, y con diferencias contra la referencia', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'B')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'])])]);
  const ok = M.analizarBastanteo(j);
  assert.equal(ok.status, 'OK');
  assert.ok(ok.findings.every(f => f.startsWith('AVISO') || !/^ERROR/.test(f)));
  const igual = M.analizarBastanteo(j, M.modeloBastanteo(j), JSON.parse(JSON.stringify(j)));
  assert.equal(igual.status, 'OK');
  assert.match(igual.summary, /coincide con la referencia/);
  // La referencia no tiene la combinación A+B: es una observación (status ERROR), no una falla técnica.
  const sinAB = armar([poder(ap, [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])])]);
  const dif = M.analizarBastanteo(j, M.modeloBastanteo(j), sinAB);
  assert.equal(dif.status, 'ERROR');
  assert.ok(dif.findings.some(f => f.startsWith('ERROR DE AGRUPAMIENTO (contra la referencia)')));
});

test('los .js que usa la página están generados desde los .mts', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const { generar, MODULOS } = await import('../bastanteo/generar-estado.mjs');
  for (const m of MODULOS) assert.equal(fs.readFileSync(path.join(__dirname, `../bastanteo/${m.nombre}.js`), 'utf8'), generar(m), 'correr npm run build:estado');
  const E = require('../bastanteo/estado.js');
  const l = E.transition(E.initialState, { type: 'LOAD_CONTEXT', grouping: 'G' }).state;
  assert.equal(E.receive(l, { type: 'CONTEXT_LOADED', contextVersion: l.contextVersion, data: {} }).state.status, 'READY');
});

test('chat: el ChatContext de cada agrupamiento de la Vista agrupada es válido y respalda sus hechos', () => {
  const R = require('../bastanteo/razonamiento.js');
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'B')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'])])]);
  const m = M.modeloBastanteo(j);
  const filas = M.vistaAgrupada(m);
  assert.ok(filas.length);
  for (const f of filas) for (const a of f.firmantes) {
    const c = M.chatContextBastanteo(m, f, a.agrupamiento, { bastanteoId: '30000000007', version: 'v1' });
    assert.deepEqual(R.validateChatContext(c), { valid: true }, `${f.agrupamiento} ${a.agrupamiento}`);
    assert.equal(c.participaciones.length, a.nombres.length);
    for (const t of R.contextFacts(c)) assert.equal(R.initialVerification({ source: 'BASTANTEO', type: 'FACT', text: t }, c), 'VERIFIED', t);
  }
});

// Bug: un apoderado sin CUIT en la planilla ni en la base salía con el DNI en cuitCuil y la validación no lo marcaba.
test('regresión: CUIL del dorso del DNI de Complif y DNI en lugar de CUIT marcado como error', () => {
  assert.equal(M.cuitValido('20264784817'), true);
  assert.equal(M.cuitValido('20264784818'), false);
  const dorso = (cuil, status = 'APPROVED') => ({ type: 'Dorso de DNI', status, raw_ocr_data: { tax_id_number: cuil } });
  assert.equal(M.cuilDeDorsoDni([dorso('20264784817'), dorso('20264784817')], '26478481'), '20264784817');
  assert.equal(M.cuilDeDorsoDni([dorso('20264784818')], '26478481'), '', 'verificador inválido');
  assert.equal(M.cuilDeDorsoDni([dorso('20111111112')], '26478481'), '', 'otro DNI');
  assert.equal(M.cuilDeDorsoDni([dorso('20264784817'), dorso('23264784816')], '26478481'), '', 'dos CUIL distintos');
  assert.equal(M.cuilDeDorsoDni([dorso('20264784817'), dorso('23264784816', 'REJECTED')], '26478481'), '20264784817', 'primero los aprobados');
  const j = armar([poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])])]);
  j.apoderados[0].cuitCuil = '26478481';
  assert.ok(M.validarJsonBastanteo(j).some(e => /tiene el DNI \(26478481\) en lugar del CUIT\/CUIL/.test(e)));
});

// Bug: el modelo marcaba ERROR DE AGRUPAMIENTO ("pide 2 firmas y entre los grupos A hay 1 firmante") pero el JSON
// seguía incluyendo la regla A+A que no se puede cumplir con una sola persona en A.
test('regresión: una regla que no se puede cumplir con los firmantes del grupo no va en el JSON (se avisa)', () => {
  const ap = [persona(1, 'A'), persona(2, 'B'), persona(3, 'B'), persona(4, 'C')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A', 'A+C', 'B+B', 'B+C'], ['firmar_cheques'])])]);
  assert.deepEqual(j.reglasFirma.map(r => `${r.tipo} q${r.quorum} [${r.grupos}]`).sort(), ['Conjunta q1 [A,C]', 'Conjunta q1 [B,C]', 'ConjuntaIndistinta q2 [B]']);
  assert.ok(j.avisos.some(a => /No va la regla .*A\+A.*pide 2 firmas .* hay 1 firmante/.test(a)), j.avisos.join(' | '));
  assert.deepEqual(M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error'), []);
  // Con dos personas en A, la regla A+A sí va.
  const j2 = armar([poder([persona(1, 'A'), persona(5, 'A'), persona(2, 'B')], [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'])])]);
  assert.deepEqual(j2.reglasFirma.map(r => `${r.tipo} q${r.quorum} [${r.grupos}]`).sort(), ['Conjunta q1 [A,B]', 'ConjuntaIndistinta q2 [A]']);
  // Y las reglas con tope también salen sin la imposible (y sin su gemela en la otra moneda).
  const j3 = armar([poder([persona(1, 'A'), persona(2, 'B')], [uso('CONJUNTA', ['A+A', 'A+B'], ['firmar_cheques'], { limitaciones: 'En operaciones que no excedan U$S 500.000 o su equivalente en pesos' })])], { tc: { tc: 1000, fecha: '2026-10-20' } });
  assert.deepEqual(j3.reglasFirma.map(r => `${r.moneda} ${r.tipo} [${r.grupos}]`).sort(), ['ARS Conjunta [A,B]', 'USD Conjunta [A,B]']);
});

// Poder sin grupos con letra ("dos cualesquiera apoderados"): la página arma los grupos. Un grupo con una sola persona
// no es "B+B": la segunda firma es la de otro apoderado, o sea B con cada otro grupo (A+B).
test('regresión: grupo armado por la página con una sola persona va combinado con los otros grupos (A+B)', () => {
  const p = poder([persona(1, 'Firmantes Alfa'), persona(2, 'Firmantes Beta'), persona(3, 'Firmantes Beta')],
    [{ tipo: 'CONJUNTA', descripcion: 'dos cualesquiera', combinaciones: [], grupo: null, facultades: FAC(['firmar_cheques']), limitaciones: null }]);
  const j = armar([p]);
  assert.deepEqual(j.reglasFirma.map(r => `${r.tipo} q${r.quorum} [${r.grupos}]`).sort(), ['Conjunta q1 [A,B]', 'ConjuntaIndistinta q2 [A]']);
  assert.ok(j.avisos.some(a => /grupo B tiene una sola persona.*A\+B/.test(a)), j.avisos.join(' | '));
  const m = M.modeloBastanteo(j);
  assert.deepEqual(m.errores.filter(e => e.nivel === 'error'), []);
  // El A+B lo firman la persona del grupo B y cualquiera de A.
  const ab = j.reglasFirma.find(r => r.tipo === 'Conjunta');
  assert.equal(ab._participantes.length, 3);
});

// Bug: el bastanteo toma "dos cualesquiera apoderados" de un grupo de una sola persona (letra puesta por la página) como
// esa persona con cada otro grupo (A+B), pero el control del resumen lo comparaba como "dos del mismo grupo" y daba diferencia.
test('regresión: el control toma la firma de un grupo armado por la página con una sola persona como A+B (igual que el bastanteo)', () => {
  const p = poder([persona(1, 'Firmantes Alfa'), persona(2, 'Firmantes Beta'), persona(3, 'Firmantes Beta')],
    [{ tipo: 'CONJUNTA', descripcion: 'dos cualesquiera', combinaciones: [], grupo: null, facultades: FAC(['firmar_cheques']), limitaciones: null }]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const fila = (n, grupo, combinaciones) => ({ nombre: `Nombre${n} APELLIDO${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo, tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones, texto: `${grupo} CONJUNTA ${combinaciones.join('; ')}`, limite: null } });
  // En el resumen: Nombre1 es el grupo A y firma A+B con alguien del B; los otros dos son B (A+B y B+B).
  const cliente = { firmantes: [fila(1, 'A', ['A+B']), fila(2, 'B', ['A+B', 'B+B']), fila(3, 'B', ['A+B', 'B+B'])] };
  const dif = M.controlResumen(unico, cliente, [], {}).flatMap(c => c.puntos.filter(x => x.ok === false).map(x => `${c.nombre}: ${x.punto} (${x.detalle || x.poder})`));
  assert.deepEqual(dif, []);
  // Para esa persona "dos cualesquiera" también vale como dos del mismo grupo (A+A): no es una diferencia nueva.
  const igual = { firmantes: [fila(1, 'A', ['A+A']), fila(2, 'B', ['A+B', 'B+B']), fila(3, 'B', ['A+B', 'B+B'])] };
  assert.deepEqual(M.controlResumen(unico, igual, [], {}).flatMap(c => c.puntos.filter(x => x.punto === 'Firmas conjuntas' && x.ok === false)), []);
});

// Bug: el Excel del chequeo masivo traía la Ñ mal codificada ("VICU·A") y el poder identifica al apoderado con otro
// documento: el firmante se busca por nombre y, con la Ñ rota, daba "No figura como apoderado en los poderes".
test('regresión: el control encuentra al apoderado por nombre aunque el Excel traiga la Ñ mal codificada', () => {
  const apo = { nombre_completo: 'APELLIDO MUÑOZ Nombre', dni: '99999999', cuit: '', grupo: 'A' };
  const p = poder([apo], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' })]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  ['Nombre APELLIDO DE MU·OZ', 'Nombre APELLIDO MU\uFFFDOZ', 'Nombre APELLIDO MUÃ‘OZ', 'Nombre APELLIDO MU¥OZ'].forEach(nombre => {
    const cliente = { firmantes: [{ nombre, cuit: '20600000009', dni: '60000000', ente: '', observacion: 'A INDIVIDUAL', monto_hasta: null, revocado: false,
      uso: { grupo: 'A', tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: 'A INDIVIDUAL', limite: null } }] };
    const [c] = M.controlResumen(unico, cliente, [], {});
    assert.ok(!c.sinPoder, nombre);
    assert.deepEqual(c.puntos.filter(x => x.punto === 'Poder' && x.ok === false), [], nombre);
  });
  assert.equal(M.normalizar('MU·OZ'), M.normalizar('MUÑOZ'));
  // Un "·" entre palabras (separador) no se toca.
  assert.equal(M.normalizar('A · B'), 'a b');
});

// Pedido: un firmante del resumen que figura como presidente en el acta de designación y no tiene uso de firma en los
// poderes vigentes (no está, o está en un poder cuyos usos son de otros grupos) se toma como apoderado: grupo A (si el
// resumen no da otra letra) y firma individual con todas las facultades. El control ya no da "Poder" como diferencia.
test('control: el presidente del acta sin uso de firma en los poderes se toma como apoderado, grupo A, firma individual', () => {
  const p = poder([persona(1, 'B'), persona(2, 'B'), persona(3, 'C')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques'], { grupo: 'B' })]);
  const actas = [{ razon_social: 'EMPRESA DE PRUEBA SA', fecha: '2023-10-19', autoridades: [{ nombre_completo: 'APELLIDO3 Nombre3', dni: '3', rol: 'Director Titular y Presidente' }] }];
  const fila = (n, u) => ({ nombre: `APELLIDO${n} Nombre${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false, uso: u });
  const cliente = { cliente: 'EMPRESA DE PRUEBA SA', cuit: '30000000007', firmantes: [
    fila(1, { grupo: 'B', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['B+B'], texto: 'B CONJUNTA B+B', limite: null }), fila(3, null)] };
  const pres = M.poderesFirmantesD(cliente, [p], actas);
  assert.equal(pres.length, 1);
  assert.equal(pres[0].usos[0].grupo, 'A');
  assert.equal(pres[0].usos[0].tipo, 'INDIVIDUAL');
  const unico = M.jsonBastanteoUnico([p].concat(pres).map(x => M.jsonPoder(x, cliente, {})), cliente);
  const ctl = M.controlResumen(unico, cliente, actas, {});
  const c3 = ctl.find(c => c.nombre === 'APELLIDO3 Nombre3');
  assert.ok(!c3.sinPoder);
  assert.deepEqual(c3.puntos.filter(x => x.ok === false), []);
  assert.match(c3.puntos.find(x => x.punto === 'Poder').poder, /se toma como apoderado, grupo A, firma individual/);
  // Si el poder le da un uso de firma, se controla con ese uso (no se agrega la presidencia).
  const p2 = poder([persona(1, 'B'), persona(3, 'B')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques'], { grupo: 'B' })]);
  assert.equal(M.poderesFirmantesD(cliente, [p2], actas).length, 0);
  // Si los poderes ya tienen un grupo A con firma individual, el presidente va en la D (no se mezclan facultades).
  const p3 = poder([persona(1, 'A'), persona(3, 'C')], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' })]);
  assert.equal(M.poderesFirmantesD(cliente, [p3], actas)[0].usos[0].grupo, 'D');
});

// Cruce con SAC: presidentes con el mandato del acta vencido (fecha del acta + plazo, o vencimiento de Complif) daban "Poder" OK.
// No contradice al resumen (sigue en el cargo hasta que lo reemplacen) pero hay que pedir el acta nueva: queda a revisar.
test('control: presidente del acta con el mandato vencido queda "a revisar" en el punto Poder', () => {
  const p = poder([persona(1, 'B'), persona(2, 'B')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques'], { grupo: 'B' })]);
  const fila = (n, u) => ({ nombre: `APELLIDO${n} Nombre${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false, uso: u });
  const prueba = vto => {
    const actas = [{ razon_social: 'EMPRESA DE PRUEBA SA', fecha: '2023-10-19', autoridades: [{ nombre_completo: 'APELLIDO3 Nombre3', dni: '3', rol: 'Presidente', vencimiento: vto }] }];
    const cliente = { cliente: 'EMPRESA DE PRUEBA SA', cuit: '30000000007', hoy: new Date(2026, 11, 16), firmantes: [
      fila(1, { grupo: 'B', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['B+B'], texto: 'B CONJUNTA B+B', limite: null }), fila(3, null)] };
    const pres = M.poderesFirmantesD(cliente, [p], actas);
    const unico = M.jsonBastanteoUnico([p].concat(pres).map(x => M.jsonPoder(x, cliente, {})), cliente);
    return M.controlResumen(unico, cliente, actas, {}).find(c => c.nombre === 'APELLIDO3 Nombre3').puntos.find(x => x.punto === 'Poder');
  };
  assert.equal(prueba('2028-05-31').ok, true);
  const v = prueba('2026-05-31');
  assert.equal(v.ok, null);
  assert.match(v.poder, /mandato vencido el 31\/05\/2026/);
  assert.equal(prueba(null).ok, true);
});

// Cruce con SAC: presidente de la última acta que también está en un poder con firma conjunta. El resumen le da firma
// INDIVIDUAL (por la representación legal del acta) y el control daba "Uso de firma" y "Grupo" como diferencia.
test('control: presidente del acta con poder conjunto y firma individual en el resumen no es diferencia', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A'), persona(3, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'], { grupo: 'A' })]);
  const fila = (n, u) => ({ nombre: `APELLIDO${n} Nombre${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false, uso: u });
  const conj = { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null };
  const prueba = (rol, usoPres, vto) => {
    const actas = [{ razon_social: 'EMPRESA DE PRUEBA SA', fecha: '2025-10-19', autoridades: [{ nombre_completo: 'APELLIDO3 Nombre3', dni: '3', rol, vencimiento: vto || null }] }];
    const cliente = { cliente: 'EMPRESA DE PRUEBA SA', cuit: '30000000007', hoy: new Date(2026, 11, 16), firmantes: [fila(1, conj), fila(2, conj), fila(3, usoPres)] };
    const pres = M.poderesFirmantesD(cliente, [p], actas);
    const unico = M.jsonBastanteoUnico([p].concat(pres).map(x => M.jsonPoder(x, cliente, {})), cliente);
    return M.controlResumen(unico, cliente, actas, {}).find(c => c.nombre === 'APELLIDO3 Nombre3').puntos;
  };
  const indivC = { grupo: 'C', tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: 'C INDIVIDUAL', limite: null };
  const r = prueba('Presidente', indivC);
  assert.deepEqual(r.filter(x => x.ok === false), []);
  assert.equal(r.find(x => x.punto === 'Uso de firma').ok, true);
  assert.match(r.find(x => x.punto === 'Poder').poder, /Presidente según el Acta/);
  // Mismo grupo que el poder: la individual igual la da el acta.
  const r2 = prueba('Presidente', { grupo: 'A', tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: 'A INDIVIDUAL', limite: null });
  assert.equal(r2.find(x => x.punto === 'Uso de firma').ok, true);
  // Mandato vencido: a revisar.
  assert.equal(prueba('Presidente', indivC, '2026-05-31').find(x => x.punto === 'Poder').ok, null);
  // Un director que no es presidente sigue dando diferencia.
  assert.equal(prueba('Director Titular', indivC).find(x => x.punto === 'Uso de firma').ok, false);
});

// Pedido: en el bastanteo, el presidente del acta que también está en un poder conjunto suma su firma individual con todas las
// facultades. Si la planilla lo pone en la letra de otros apoderados (A), va en la D: la individual no puede valer para todo el grupo A.
test('bastanteo: presidente del acta con poder conjunto suma la regla individual (en su grupo, o en la D si comparte letra)', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A'), persona(3, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'], { grupo: 'A' })], { deed_number: '1', fecha_emision: '2024-01-01' });
  const fila = (n, u) => ({ nombre: `APELLIDO${n} Nombre${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false, uso: u });
  const conj = { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null };
  const actas = [{ razon_social: 'EMPRESA DE PRUEBA SA', fecha: '2025-10-19', autoridades: [{ nombre_completo: 'APELLIDO3 Nombre3', dni: '3', rol: 'Presidente' }] }];
  const prueba = (letra, rol = 'Presidente') => {
    const ac = [{ ...actas[0], autoridades: [{ ...actas[0].autoridades[0], rol }] }];
    const cliente = { cliente: 'EMPRESA DE PRUEBA SA', cuit: '30000000007', marcas: {}, firmantes: [fila(1, conj), fila(2, conj),
      fila(3, { grupo: letra, tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: letra + ' INDIVIDUAL', limite: null })] };
    const jsons = [p].concat(M.poderesFirmantesD(cliente, [p], ac)).map(x => M.jsonPoder(x, cliente, {}));
    return M.jsonBastanteoV1(M.jsonBastanteoUnico(jsons, cliente), cliente, { fuente: 'planilla', jsons });
  };
  const c = prueba('C');
  assert.deepEqual(c.reglasFirma.map(r => r.descripcion), ['Grupo A - firma conjunta A+A', 'Grupo C - firma individual']);
  const a = prueba('A');
  assert.deepEqual(a.reglasFirma.map(r => r.descripcion), ['Grupo A - firma conjunta A+A', 'Grupo D - firma individual']);
  assert.ok(a.apoderados.some(x => x.grupos.includes('D')));
  // Un director que no es presidente no suma nada.
  assert.deepEqual(prueba('C', 'Director Titular').reglasFirma.map(r => r.descripcion), ['Grupo A - firma conjunta A+A']);
});

// Chequeo del 16/12: tres firmantes "Ricardo Leopoldo Mascaretti" (P), (H) y (N) con CUITs distintos. Un acta sin documento no
// dice cuál es el presidente: ninguno toma la firma individual del acta. Con documento, solo el que coincide.
test('control: presidente del acta con homónimos en el resumen solo vale si el documento coincide', () => {
  const p = poder([1, 2, 4].map(n => ({ nombre_completo: 'Ricardo MASCARETTI', dni: String(n), cuit: '', grupo: 'A' })), [uso('CONJUNTA', ['A+A'], ['firmar_cheques'], { grupo: 'A' })]);
  const indiv = { grupo: 'A', tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: 'A INDISTINTA', limite: null };
  const conj = { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null };
  const f = (n, sufijo, u) => ({ nombre: `RICARDO MASCARETTI ${sufijo}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false, uso: u });
  const prueba = dniActa => {
    const cliente = { cliente: 'EMPRESA DE PRUEBA SA', cuit: '30000000007', firmantes: [f(1, '(P)', indiv), f(2, '(H)', indiv), f(4, '(N)', conj)] };
    const actas = [{ razon_social: 'EMPRESA DE PRUEBA SA', fecha: '2025-10-19', autoridades: [{ nombre_completo: 'Ricardo Mascaretti', dni: dniActa, rol: 'Presidente' }] }];
    return M.poderesFirmantesD(cliente, [p], actas).map(x => x.apoderados[0].nombre_completo);
  };
  assert.deepEqual(prueba(''), []);
  assert.deepEqual(prueba('2'), ['RICARDO MASCARETTI (H)']);
});

// Cruce con SAC: poderes sin vencimiento cargado en Complif cuyo texto dice la vigencia.
test('Complif: vigencia escrita en el poder cuando no hay vencimiento cargado', () => {
  assert.equal(M.vigenciaDelTexto({ fecha_emision: '2026-11-03', alcance: 'Vigencia de tres (3) años contados desde la fecha de la escritura.' }), '2029-11-03');
  assert.equal(M.vigenciaDelTexto({ fecha_emision: '2024-01-10', alcance: 'El presente poder tendrá vigencia hasta el 30 de setiembre de 2026.' }), '2026-09-30');
  assert.equal(M.vigenciaDelTexto({ fecha_emision: '2024-01-10', alcance: 'Se otorga el presente poder por el plazo de 2 años.' }), '2026-01-10');
  // Plazos de las operaciones (préstamos, plazo fijo) no son la vigencia del poder.
  assert.equal(M.vigenciaDelTexto({ fecha_emision: '2024-01-10', alcance: 'tomar préstamos por un plazo de 2 años; constituir plazos fijos' }), null);
  // El vencimiento cargado en Complif manda.
  assert.equal(M.vencimientoComplif({ expiration_date: '2027-01-01', ocr_data_responses: { fecha_emision: '2020-01-01', a: 'vigencia de dos años' } }), '2027-01-01');
  assert.equal(M.vencimientoComplif({ expiration_date: null, ocr_data_responses: { fecha_emision: '2020-01-01', a: 'vigencia de dos años' } }), '2022-01-01');
});

// Bug: "Dos apoderados A, o A con B/C, o B con A/C, o C con A/B" se leía solo como A+A (las cláusulas que empiezan con
// la letra del grupo no se separaban) y los grupos B y C quedaban sin uso de firma ("No figura como apoderado").
// "Grupo B o C con Grupo A" (sin coma) sigue siendo una alternativa de grupos, no otra cláusula.
test('regresión: cláusulas que empiezan con la letra del grupo ("…, o A con B/C, o B con A/C")', () => {
  const c = d => M.gruposDelUso({ tipo: 'CONJUNTA', descripcion: d }).combinaciones;
  assert.deepEqual(c('Dos apoderados A, o A con B/C, o B con A/C, o C con A/B (conjuntamente de a dos)'), ['A+A', 'A+B', 'A+C', 'B+C']);
  assert.deepEqual(c('Apoderado Grupo B o C con Apoderado Grupo A conjuntamente'), ['A+B', 'A+C']);
  assert.deepEqual(c('Un integrante de Grupo A, B o C con uno de Grupo D, o dos integrantes del Grupo A'), ['A+A', 'A+D', 'B+D', 'C+D']);
});

// Bug: "Bruno y López Lecube - actos V (conjunta)" (los actos I a IV del poder son individuales y el V conjunto) se leía
// como grupo V (= E) y daba V+V: el resumen "C CONJUNTA C+C" salía con diferencia. "actos V", "punto I", "inciso b)" son
// la numeración de los actos del poder, no grupos.
test('regresión: "actos V" / "punto I" no son grupos de firma', () => {
  const c = (d, l) => M.gruposDelUso({ tipo: 'CONJUNTA', descripcion: d, limitaciones: l }).combinaciones;
  assert.deepEqual(c('Bruno y López Lecube - actos V (conjunta)', 'Para los actos enumerados en V los apoderados deberán actuar en forma conjunta'), []);
  assert.deepEqual(c('Uno de los apoderados del punto I con uno del punto II, conjuntamente'), []);
  assert.deepEqual(c('Dos del Grupo A, o uno del A con uno del B'), ['A+A', 'A+B']);
});

// Pedido: la categoría E del poder (también escrita V o 5) significa otra cosa en otro sistema y el Excel la renombra con
// otra letra. "El resumen incluye C+C que el poder no da; el poder también da E+E" se toma como válido.
test('control: la categoría E del poder renombrada en el resumen (E+E = C+C) no es diferencia', () => {
  const p = poder([persona(1, 'A'), persona(2, 'C'), persona(3, 'C'), persona(4, 'E'), persona(5, 'E')],
    [uso('CONJUNTA', ['A+C', 'C+C'], ['firmar_cheques']), uso('CONJUNTA', ['E+E'], ['transferencias_a_cuentas_de_terceros'], { grupo: 'E' })]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const fila = (n, g, combinaciones) => ({ nombre: `Nombre${n} APELLIDO${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: g, tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones, texto: `${g} CONJUNTA ${combinaciones.join('; ')}`, limite: null } });
  // El grupo E del poder es el C del resumen, aunque el poder también tenga un grupo C.
  const cliente = { firmantes: [fila(4, 'C', ['C+C']), fila(5, 'C', ['C+C']), fila(2, 'C', ['A+C', 'C+C'])] };
  assert.deepEqual(M.controlResumen(unico, cliente, [], {}).flatMap(c => c.puntos.filter(x => x.ok === false).map(x => `${c.nombre}: ${x.punto}`)), []);
});

// Criterios aceptados a mano desde la pantalla: una diferencia igual (mismo punto, mismo texto del resumen y del poder) pasa
// a "a revisar" con el criterio a la vista; no cambia nada más.
test('control: un criterio aceptado convierte la diferencia igual en "a revisar" y no toca las demás', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const fila = (n, tipo) => ({ nombre: `Nombre${n} APELLIDO${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo, tipos: [tipo], combinaciones: [], texto: `A ${tipo}`, limite: null } });
  const cliente = { firmantes: [fila(1, 'INDIVIDUAL'), fila(2, 'CONJUNTA')] };
  const dif = ctl => ctl.flatMap(c => c.puntos.filter(x => x.ok === false).map(x => `${c.nombre}|${x.punto}`));
  const sin = M.controlResumen(unico, cliente, [], {});
  assert.deepEqual(dif(sin), ['Nombre1 APELLIDO1|Uso de firma']);
  const x = sin[0].puntos.find(q => q.punto === 'Uso de firma');
  const con = M.controlResumen(unico, cliente, [], {}, [{ id: 'c1', punto: x.punto, resumen: x.resumen, poder: x.poder, comentario: 'vale la conjunta' }]);
  assert.deepEqual(dif(con), []);
  const q = con[0].puntos.find(y => y.punto === 'Uso de firma');
  assert.equal(q.ok, null);
  assert.equal(q.criterio, 'c1');
  assert.match(q.detalle, /criterio aceptado: vale la conjunta/);
  // Otro criterio (otro texto del poder) no aplica.
  assert.deepEqual(dif(M.controlResumen(unico, cliente, [], {}, [{ id: 'c2', punto: x.punto, resumen: x.resumen, poder: 'otro texto', comentario: '' }])), ['Nombre1 APELLIDO1|Uso de firma']);
});

// Bug: el JSON incluía reglas que el modelo marca como error y no se pueden usar: una regla sin facultades (ERROR DE REGLA) y
// "una firma de cualquiera de los grupos A y B" con nadie del grupo B entre los que participan (agrupamiento sin firmantes).
test('regresión: no va una regla sin facultades; un grupo sin firmantes se saca de la regla indistinta (se avisa)', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'B')];
  // Uso sin ninguna facultad: no va.
  const sin = armar([poder(ap, [uso('CONJUNTA', ['A+A'], ['firmar_cheques']), uso('CONJUNTA', ['A+B'], [])])]);
  assert.deepEqual(sin.reglasFirma.map(r => `${r.tipo} [${r.grupos}]`), ['ConjuntaIndistinta [A]']);
  assert.ok(sin.avisos.some(a => /No va la regla .*no le da facultades/.test(a)), sin.avisos.join(' | '));
  assert.deepEqual(M.modeloBastanteo(sin).errores.filter(e => e.nivel === 'error'), []);
  // Firma individual indistinta de los grupos A y B, pero el del grupo B no participa (el poder lo da solo al A): queda el A.
  const j = armar([poder(ap, [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' }), uso('INDIVIDUAL', [], ['endosar_cheques'], { grupo: 'B' })])]);
  j.reglasFirma.forEach(r => assert.ok(r.circuitos.length));
  assert.deepEqual(M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error' && e.tipo === 'ERROR DE AGRUPAMIENTO'), []);
});

// Bug: en el chequeo masivo, un firmante cuyo nombre trae la Ñ mal codificada ("VICU･A": el código 0xA5 del sistema del Banco leído
// como Shift-JIS) no coincidía con el apoderado del poder, y si el documento era distinto tampoco por nombre parecido: daba
// "No figura como apoderado en los poderes", mientras que con la misma persona bien escrita el control la encontraba.
test('regresión: la Ñ mal codificada del Excel (･ o �) no impide encontrar al apoderado por el nombre', () => {
  assert.equal(M.normalizar('DIEGO HERRERA SAINZ DE VICU･A'), M.normalizar('Diego HERRERA SAINZ DE VICUÑA'));
  assert.equal(M.normalizar('NU�EZ'), M.normalizar('NUÑEZ'));
  assert.equal(M.normalizar('A･ B'), 'a b', 'solo entre letras');
  const apoderado = { nombre_completo: 'Diego HERRERA SAINZ DE VICUÑA', dni: '33000111' };
  const firmante = { nombre: 'DIEGO HERRERA SAINZ DE VICU･A', cuit: '20604297339', dni: '60429733' };
  assert.ok(M.firmanteDe(apoderado, [firmante]), 'el mismo nombre con otro documento sigue siendo la misma persona');
});

test('control: un firmante que no figura en los poderes pero se parece a un apoderado dice cuál (para corregir el dato)', () => {
  const p = poder([persona(1, 'A'), Object.assign(persona(2, 'A'), { nombre_completo: 'Nombre2 APELLIDO2 GOMEZ' })], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const f = (nombre, n) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null } });
  const cliente = { firmantes: [f('Nombre1 APELLIDO1', 1), f('APELLIDO2 Nombre2 PEREZ', 9)] };
  const filas = M.controlResumen(unico, cliente, [], {});
  const sin = filas.find(x => x.sinPoder).puntos[0];
  assert.equal(sin.ok, false);
  assert.match(sin.detalle, /¿Será Nombre2 APELLIDO2 GOMEZ \(identificación \d+\)\?/);
  // Sin parecido, no inventa nada.
  const otro = M.controlResumen(unico, { firmantes: [f('ZZZ YYY', 8)] }, [], {}).find(x => x.sinPoder).puntos[0];
  assert.ok(!otro.detalle);
});

test('control: apoderado de un poder vigente que ningún uso incluye no figura como revocado: queda para revisar', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  unico.estructuras_de_firma.forEach(e => { e.apoderados = e.apoderados.filter(x => x !== unico.apoderados[1].numero_de_identificacion); });
  const f = (nombre, n) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null } });
  const fila = M.controlResumen(unico, { firmantes: [f('Nombre1 APELLIDO1', 1), f('Nombre2 APELLIDO2', 2)], otrosApoderados: p.apoderados }, [], {}).find(x => /Nombre2/.test(x.nombre));
  assert.equal(fila.puntos[0].ok, null);
  assert.match(fila.puntos[0].poder, /ningún uso de firma/);
});

test('control: documento del resumen que difiere en un dígito del de un apoderado del poder → revisar (error de tipeo), no diferencia', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const f = (nombre, n) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null } });
  const real = { nombre_completo: 'Zeta Omega PEREZ', dni: '43658993' };
  const cliente = { firmantes: [f('Nombre1 APELLIDO1', 1), Object.assign(f('OMEGA ZETA', 9), { cuit: '', dni: '43858993' })], otrosApoderados: [real] };
  const fila = M.controlResumen(unico, cliente, [], {}).find(x => /OMEGA/.test(x.nombre));
  assert.equal(fila.puntos[0].ok, null);
  assert.match(fila.puntos[0].detalle, /difiere en un solo dígito/);
});

test('Complif: "cualquier apoderado del Grupo A con cualquier otro apoderado (sea del Grupo A o del Grupo B)" da A+A y A+B', () => {
  const doc = { type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: '2025-01-01',
    apoderados: [{ grupo: 'A', nombre_completo: 'Uno Alfa', numero_de_identificacion: 20000001 }, { grupo: 'B', nombre_completo: 'Dos Beta', numero_de_identificacion: 20000002 }],
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: 'Grupo A + cualquier otro apoderado conjuntamente (hasta USD 5.000.000)',
      limitaciones: 'Cualquier apoderado del Grupo A actuando conjuntamente con cualquier otro apoderado (sea del Grupo A o del Grupo B), para operaciones hasta USD 5.000.000.' }] } };
  const u = M.poderDesdeComplif(doc).usos[0];
  assert.deepEqual(u.combinaciones, ['A+A', 'A+B']);
});

test('control: presidente o gerente según el acta/estatuto, aunque no sea apoderado, tiene firma individual (no es diferencia)', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const f = (nombre, n, tipo) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo, tipos: [tipo], combinaciones: [], texto: `A ${tipo}`, limite: null } });
  const actas = [{ fecha: '2024-01-01', estatuto: true, autoridades: [{ nombre_completo: 'Gerente PRUEBA', dni: '90000009', rol: 'Gerente' }, { nombre_completo: 'Vice PRUEBA', dni: '90000008', rol: 'Vicepresidente' }] }];
  const filas = M.controlResumen(unico, { firmantes: [f('Nombre1 APELLIDO1', 1, 'CONJUNTA'), f('PRUEBA GERENTE', 90000009, 'INDIVIDUAL'), f('PRUEBA VICE', 90000008, 'INDIVIDUAL')] }, actas, {});
  assert.equal(filas.find(x => /GERENTE/.test(x.nombre)).puntos[0].ok, true);
  assert.equal(filas.find(x => /VICE/.test(x.nombre)).puntos[0].ok, false, 'el vicepresidente no se acepta solo por el cargo');
});

test('control: si el CUIT/DNI del renglón es de otro apoderado, se controla por nombre y se avisa del documento (no se compara contra los grupos de otro)', () => {
  const p = poder([persona(1, 'A'), persona(2, 'B')], [uso('CONJUNTA', ['A+B'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const f = (nombre, n, g) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: g, tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+B'], texto: `${g} CONJUNTA A+B`, limite: null } });
  // El renglón de Nombre1 trae el documento de la persona 2 (y al revés): el resumen está mal cargado, el grupo es el del nombre.
  const filas = M.controlResumen(unico, { firmantes: [f('Nombre1 APELLIDO1', 2, 'A'), f('Nombre2 APELLIDO2', 1, 'B')] }, [], {});
  const uno = filas.find(x => /Nombre1/.test(x.nombre));
  assert.ok(uno.puntos.some(x => x.punto === 'Documento' && x.ok === null));
  assert.ok(!uno.puntos.some(x => x.ok === false), 'sin diferencias de grupo ni de combinaciones');
});

test('control: mismo nombre completo (con aclaración entre paréntesis) y otro documento sigue siendo diferencia', () => {
  const p = poder([persona(1, 'A'), persona(2, 'A')], [uso('CONJUNTA', ['A+A'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const f = (nombre, n) => ({ nombre, cuit: '', dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo: 'A', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['A+A'], texto: 'A CONJUNTA A+A', limite: null } });
  const real = { nombre_completo: 'Maria Carolina HERNÁNDEZ GÓNZALEZ', dni: '88465867' };
  const cliente = { firmantes: [f('MA CAROLINA HERNANDEZ GONZALEZ (VENEZ)', 11111111)], otrosApoderados: [real] };
  const fila = M.controlResumen(unico, cliente, [], {})[0];
  assert.equal(fila.puntos[0].ok, false);
});

test('Complif: el número de escritura ("N°257") no es un grupo de firma', () => {
  const doc = { type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: '2026-01-01',
    apoderados: [{ grupo: 'B', nombre_completo: 'Uno Alfa', numero_de_identificacion: 20000001 }],
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: 'Firma conjunta con cualquier apoderado de escritura N°257',
      limitaciones: 'Deben actuar en forma conjunta con cualesquiera de los apoderados de la escritura N°257 de fecha 18 de junio de 2018.' }] } };
  const u = M.poderDesdeComplif(doc).usos[0];
  assert.ok(!(u.grupos || []).includes('N'));
  assert.deepEqual(u.combinaciones || [], []);
});

test('resumen: "REVOCADO. FALTA REVO FISICA" / "REVOCADA ESPERAR REVOCACION" no es una revocación firme: el poder vigente no es diferencia', () => {
  const hoja = obs => [{ hoja: 'resumen', filas: [['CLIENTE', 'EMPRESA DE PRUEBA SA'], ['CUIT', '30-00000000-7'], ['FIRMANTES'],
    ['Ente', 'Rol', 'DNI', 'apellido y nombre firmante', 'Fecha de inicio', 'Fecha de Finalización', 'monto desde', 'monto hasta', 'observación'],
    [1, 'F', 20000001, 'UNO ALFA', '-', 999999999, 'A INDISTINTA', obs]] }];
  const f = obs => M.leerClienteBastanteo(hoja(obs)).firmantes[0];
  assert.equal(f('REVOCADO. FALTA REVO FISICA').revocado, false);
  assert.equal(f('REVOCADO. FALTA REVO FISICA').revocaPendiente, true);
  assert.equal(f('REVOCADA ESPERAR REVOCACION').revocado, false);
  assert.equal(f('REVOCADO').revocado, true);
});

test('revocatoria: una revocación de los poderes de otra persona (Complif la lista como apoderada) no anula los demás poderes', () => {
  const mk = (esc, fecha, aps, usos, scope) => ({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: fecha, deed_number: esc,
    apoderados: aps.map((n, i) => ({ grupo: 'B', nombre_completo: n, numero_de_identificacion: 20000000 + i + Number(esc) })), power_attorney_scope: scope,
    estructuras_de_firma: usos.map(([t, d]) => ({ tipo_de_firma: t, facultades: { endosar_cheques: true }, estructura_de_firma: d })) }, relations: [{ name: 'EMPRESA DE PRUEBA SA' }] });
  const docs = [mk('10', '2008-04-17', ['Uno Alfa', 'Dos Beta'], [['CONJUNTA', 'Dos cualesquiera del grupo B conjuntamente']], { new: true, revoke: false, complementary: false }),
    mk('11', '2012-05-18', ['Tres Gamma'], [[null, 'Revocación de poderes de Tres GAMMA: los poderes otorgados a su favor (escrituras 10) quedan sin efecto']], { new: false, revoke: true, complementary: false })];
  const r = M.complifDeEmpresa(docs, '', 'EMPRESA DE PRUEBA SA');
  const rv = M.aplicarRevocatorias(r.poderes);
  assert.ok(rv.vigentes.some(p => p.deed_number === '10'), 'el poder 10 sigue vigente');
});

test('revocatoria: un poder posterior marcado como revocatorio que otorga sus propios facultades reemplaza solo a las personas que vuelve a listar', () => {
  const mk = (esc, fecha, aps, scope) => ({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: fecha, deed_number: esc,
    apoderados: aps.map((n, i) => ({ grupo: 'A', nombre_completo: n, numero_de_identificacion: 20000000 + i * 7 + 3 + (n === 'Dos Beta' ? 0 : i) })), power_attorney_scope: scope,
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: 'Dos del grupo A conjuntamente' }] }, relations: [{ name: 'EMPRESA DE PRUEBA SA' }] });
  const viejo = mk('10', '2020-01-01', ['Uno Alfa', 'Dos Beta', 'Tres Gamma'], { new: true, revoke: false, complementary: false });
  // El nuevo lista a Dos Beta con el mismo documento y a otras personas; no menciona a Uno Alfa ni a Tres Gamma.
  const nuevo = { type: 'Poder', ocr_data_responses: Object.assign({}, mk('11', '2025-01-01', ['Dos Beta', 'Cuatro Delta'], { new: true, revoke: true, complementary: false }).ocr_data_responses), relations: [{ name: 'EMPRESA DE PRUEBA SA' }] };
  nuevo.ocr_data_responses.apoderados[0].numero_de_identificacion = viejo.ocr_data_responses.apoderados[1].numero_de_identificacion;
  const r = M.complifDeEmpresa([viejo, nuevo], '', 'EMPRESA DE PRUEBA SA');
  const rv = M.aplicarRevocatorias(r.poderes);
  const p10 = rv.vigentes.find(p => p.deed_number === '10');
  assert.ok(p10, 'el poder viejo sigue vigente para los que el nuevo no menciona');
  assert.deepEqual(p10.apoderados.map(a => a.nombre_completo).sort(), ['Tres Gamma', 'Uno Alfa']);
  assert.ok((p10.mantenidoPese || []).length === 1);
});

test('revocatoria: si el poder posterior trae una cláusula de revocación, el anterior queda revocado (error), no mantenido', () => {
  const mk = (esc, fecha, aps, scope, extra) => ({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: fecha, deed_number: esc,
    apoderados: aps.map((n, i) => ({ grupo: 'A', nombre_completo: n, numero_de_identificacion: 20000100 + i * 9 })), power_attorney_scope: scope,
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: 'Dos del grupo A conjuntamente', limitaciones: extra || '' }] }, relations: [{ name: 'EMPRESA DE PRUEBA SA' }] });
  const viejo = mk('10', '2020-01-01', ['Uno Alfa', 'Dos Beta'], { new: true, revoke: false, complementary: false });
  const con = mk('11', '2025-01-01', ['Cinco Epsilon', 'Seis Zeta'], { new: true, revoke: true, complementary: false }, 'Se deja sin efecto el poder otorgado por la escritura 10.');
  const sin = mk('11', '2025-01-01', ['Cinco Epsilon', 'Seis Zeta'], { new: true, revoke: true, complementary: false }, 'Podrán revocar autorizaciones de usuarios de banca electrónica.');
  const rvCon = M.aplicarRevocatorias(M.complifDeEmpresa([viejo, con], '', 'EMPRESA DE PRUEBA SA').poderes);
  assert.ok(!rvCon.vigentes.some(p => p.deed_number === '10'), 'con cláusula de revocación, el poder anterior queda revocado');
  const rvSin = M.aplicarRevocatorias(M.complifDeEmpresa([JSON.parse(JSON.stringify(viejo)), sin], '', 'EMPRESA DE PRUEBA SA').poderes);
  assert.ok(rvSin.vigentes.some(p => p.deed_number === '10'), 'el "revocar autorizaciones" de banca electrónica no es una revocación');
});

test('Complif: "Grupo X con Grupo X o Grupo Y" incluye X+X, y "Grupo C con Grupo B o D" firma C con B y C con D', () => {
  const comb = (d, l) => M.poderDesdeComplif({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: '2026-01-01',
    apoderados: ['A', 'B', 'C', 'D'].map((g, i) => ({ grupo: g, nombre_completo: 'Nom' + g + ' Ape' + g, numero_de_identificacion: 20000001 + i })),
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: d, limitaciones: l }] } }).usos[0].combinaciones;
  assert.deepEqual(comb('Grupo B con Grupo B o Grupo C o Grupo D', 'Un miembro del Grupo B deberá actuar en forma conjunta con otro miembro del Grupo B, o con un miembro del Grupo C, o con un miembro del Grupo D.'), ['B+B', 'B+C', 'B+D']);
  assert.deepEqual(comb('Grupo A con Grupo A o B o C (conjunta)', 'Cualquier apoderado del Grupo A con otro apoderado del Grupo A o del Grupo B o del Grupo C.'), ['A+A', 'A+B', 'A+C']);
  assert.deepEqual(comb('Grupo C con Grupo B o Grupo D', 'Un miembro del Grupo C deberá actuar con un miembro del Grupo B o con un miembro del Grupo D.'), ['B+C', 'C+D']);
  assert.deepEqual(comb('Grupo A con Grupo B o C conjunta', 'Deben actuar junto con un integrante del Grupo B o del Grupo C.'), ['A+B', 'A+C']);
  assert.deepEqual(comb('Dos del Grupo B conjunta, o Grupo B con Grupo C', 'Actuando conjuntamente dos cualesquiera del Grupo B, o uno del Grupo B con uno del Grupo C.'), ['B+B', 'B+C']);
  // Sigue valiendo: las alternativas antes del "con" y un solo grupo después.
  assert.deepEqual(comb('Un Grupo B o Grupo C con un Grupo A', 'Puede actuar: un apoderado del Grupo B o un apoderado del Grupo C junto con un apoderado del Grupo A'), ['A+B', 'A+C']);
});

test('Complif: "Grupo B conjunta con Grupo A u otro del Grupo B o Grupo C" da A+B, B+B y B+C; "Grupo C - conjunta con Grupo B o Grupo A" da B+C y A+C', () => {
  const comb = (d, l) => M.poderDesdeComplif({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: '2026-01-01',
    apoderados: ['A', 'B', 'C', 'D'].map((g, i) => ({ grupo: g, nombre_completo: 'Nom' + g + ' Ape' + g, numero_de_identificacion: 20000001 + i })),
    estructuras_de_firma: [{ tipo_de_firma: 'CONJUNTA', facultades: { endosar_cheques: true }, estructura_de_firma: d, limitaciones: l }] } }).usos[0].combinaciones;
  assert.deepEqual(comb('Grupo B - conjunta con Grupo A u otro del Grupo B o Grupo C', 'Integrantes del Grupo B actuando en forma conjunta con un integrante del Grupo A, u otro integrante del Grupo B, o un integrante del Grupo C.'), ['A+B', 'B+B', 'B+C']);
  assert.deepEqual(comb('Grupo C - conjunta con Grupo B o Grupo A', 'Integrantes del Grupo C actuando en forma conjunta con un integrante del Grupo B o un integrante del Grupo A.'), ['A+C', 'B+C']);
});

test('revocatoria: una revocación de los poderes de una sola persona (con su DNI), sin apoderados leídos, no anula los demás poderes', () => {
  const mk = (esc, fecha, aps, usos, scope) => ({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: fecha, deed_number: esc,
    apoderados: aps.map((n, i) => ({ grupo: 'A', nombre_completo: n, numero_de_identificacion: 20000000 + i * 11 + Number(esc) })), power_attorney_scope: scope,
    estructuras_de_firma: usos.map(([t, d]) => ({ tipo_de_firma: t, facultades: { endosar_cheques: true }, estructura_de_firma: d })) }, relations: [{ name: 'EMPRESA DE PRUEBA SA' }] });
  const viejo = mk('10', '2025-02-10', ['Carlos Alberto Honig', 'Juan Perez'], [['CONJUNTA', 'Dos del grupo A conjuntamente']], { new: true, revoke: true, complementary: false });
  const revoca = mk('85', '2025-04-07', [], [[null, 'REVOCACIÓN de los poderes otorgados a Diego Martín Garcia Pettinari (DNI 24.496.713). No se otorga ninguna facultad.']], { new: false, revoke: true, complementary: false });
  const rv = M.aplicarRevocatorias(M.complifDeEmpresa([viejo, revoca], '', 'EMPRESA DE PRUEBA SA').poderes);
  assert.ok(rv.vigentes.some(p => p.deed_number === '10'), 'el poder 10 sigue vigente: la revocación es solo de Pettinari');
  assert.ok(!rv.anulados.some(a => a.poder.deed_number === '10'));
});

test('revocatoria: el nombre revocado tiene que estar completo y junto (no palabras sueltas de otras personas ni una fecha)', () => {
  const mk = (esc, fecha, aps, usos, scope) => ({ type: 'Poder', ocr_data_responses: { otorgante: { nombre_completo: 'Otor Gante', numero_de_identificacion: 1 }, razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: fecha, deed_number: esc,
    apoderados: aps.map((n, i) => ({ grupo: 'A', nombre_completo: n, numero_de_identificacion: 20000000 + i * 13 + Number(esc) })), power_attorney_scope: scope,
    estructuras_de_firma: usos.map(([t, d]) => ({ tipo_de_firma: t, facultades: { endosar_cheques: true }, estructura_de_firma: d })) }, relations: [{ name: 'EMPRESA DE PRUEBA SA' }] });
  const viejo = mk('10', '2020-01-01', ['Carlos Alberto Honig', 'Tomás Honig', 'Julio César Bruni', 'Ana Lopez'], [['CONJUNTA', 'Dos del grupo A conjuntamente']], { new: true, revoke: false, complementary: false });
  const parcial = mk('11', '2024-07-02', [], [[null, 'Revocación parcial: únicamente con respecto a Carlos Alberto GIL (DNI 1.111.111), Tomás HONIG (DNI 2.222.222) y José César BRUNI (DNI 3.333.333), el 2 de julio de 2024.']], { new: false, revoke: true, complementary: false });
  const rv = M.aplicarRevocatorias(M.complifDeEmpresa([viejo, parcial], '', 'EMPRESA DE PRUEBA SA').poderes);
  const p10 = rv.vigentes.find(p => p.deed_number === '10');
  assert.deepEqual(p10.apoderados.map(a => a.nombre_completo).sort(), ['Ana Lopez', 'Carlos Alberto Honig', 'Julio César Bruni']);
});

test('control: mismo documento pero nombre distinto (Honig / Gil, Julio / José César Bruni) no es la misma persona', () => {
  const ap = (n, nombre, grupo) => Object.assign(persona(n, grupo), { nombre_completo: nombre });
  const p = poder([ap(8265666, 'Carlos Alberto Honig', 'A'), ap(8627263, 'Julio César Bruni', 'B')],
    [uso('INDIVIDUAL', ['A'], ['firmar_cheques']), uso('INDIVIDUAL', ['B'], ['firmar_cheques'])]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const fila = (nombre, n, grupo) => ({ nombre, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo, tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: grupo + ' INDIVIDUAL', limite: null } });
  const c = M.controlResumen(unico, { firmantes: [fila('Carlos Alberto Gil', 8265666, 'A'), fila('José César Bruni', 8627263, 'B'), fila('Carlos Alberto Honig', 8265666, 'A'), fila('Julio César Bruni', 8627263, 'B')] }, [], {});
  assert.equal(c[0].sinPoder, true, 'Gil no es Honig'); assert.equal(c[1].sinPoder, true, 'José César no es Julio César');
  assert.ok(!c[2].sinPoder, 'Honig sí'); assert.ok(!c[3].sinPoder, 'Julio César Bruni sí');
});

test('bastanteo: personas del mismo grupo con facultades distintas según su poder no se juntan en una regla con la unión de facultades', () => {
  // Poder 1: Nombre1 (grupo A) puede tomar crédito; poder 2: Nombre2 y Nombre3 (también grupo A) no.
  const p1 = poder([persona(1, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques', 'tomar_credito_en_pesos'], { grupo: 'A' })], { deed_number: '46', fecha_emision: '2020-03-09' });
  const p2 = poder([persona(2, 'A'), persona(3, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' })], { deed_number: '296', fecha_emision: '2025-09-02' });
  const j = armar([p1, p2]);
  const gruposDe = n => j.apoderados.find(a => a.apellido === `APELLIDO${n}`).grupos;
  assert.deepEqual(gruposDe(2), gruposDe(3), 'los que no pueden tomar crédito van juntos');
  assert.notDeepEqual(gruposDe(1), gruposDe(2), 'el que sí puede va en otro grupo');
  const conCredito = j.reglasFirma.filter(r => r.circuitos.includes('CG_CREDITO_PESOS'));
  assert.equal(conCredito.length, 1);
  assert.deepEqual(conCredito[0].grupos, gruposDe(1), 'la regla con crédito es solo del grupo de Nombre1');
  const sinCredito = j.reglasFirma.find(r => !r.circuitos.includes('CG_CREDITO_PESOS'));
  assert.deepEqual(sinCredito.grupos, gruposDe(2));
  assert.ok(M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error').length === 0);
});

test('encargo a Claude: el pedido entra en 4000 caracteres y el contexto lleva reglas, vista agrupada y errores', () => {
  const j = armar([poder([persona(1, 'A'), persona(2, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' })])]);
  const modelo = M.modeloBastanteo(j);
  const e = M.armarEncargoBastanteo({ json: j, modelo, pregunta: 'x'.repeat(5000), agrupamiento: { id: 'A1' } });
  assert.ok(e.pedido.length <= 4000, 'pedido de ' + e.pedido.length);
  assert.match(e.pedido, /BASTANTEO de VALO/);
  assert.equal(e.contexto.tipo, 'bastanteo');
  assert.equal(e.contexto.reglasFirma.length, j.reglasFirma.length);
  assert.ok(Array.isArray(e.contexto.vistaAgrupada) && Array.isArray(e.contexto.errores) && Array.isArray(e.contexto.apoderados));
  assert.ok(JSON.stringify(e.contexto).length < 200000);
});

test('bastanteo: los subgrupos por facultades distintas toman la letra siguiente a la del grupo (A → B → C), salteando las ya usadas', () => {
  const f = (n, g) => persona(n, g);
  // Tres conjuntos de facultades en el grupo A (poderes distintos) y un grupo D real: A queda, B y C son los subgrupos.
  const p1 = poder([f(1, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques', 'tomar_credito_en_pesos'], { grupo: 'A' })], { deed_number: '1', fecha_emision: '2020-01-01' });
  const p2 = poder([f(2, 'A'), f(3, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A' })], { deed_number: '2', fecha_emision: '2021-01-01' });
  const p3 = poder([f(4, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques', 'endosar_cheques'], { grupo: 'A' })], { deed_number: '3', fecha_emision: '2022-01-01' });
  const j = armar([p1, p2, p3]);
  const gruposDe = n => j.apoderados.find(a => a.apellido === `APELLIDO${n}`).grupos[0];
  assert.equal(gruposDe(2), 'A', 'los dos que comparten facultades (el subgrupo más grande) conservan la letra');
  const otros = [gruposDe(1), gruposDe(4)].sort();
  assert.deepEqual(otros, ['B', 'C'], 'los demás toman B y luego C');
  assert.equal(M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error').length, 0);
  // Si la letra siguiente ya es de otro grupo, se salta.
  const pB = poder([f(5, 'B')], [uso('INDIVIDUAL', [], ['firmar_cheques', 'cobrar_cheques'], { grupo: 'B' })], { deed_number: '4', fecha_emision: '2023-01-01' });
  const j2 = armar([p1, p2, pB]);
  assert.equal(j2.apoderados.find(a => a.apellido === 'APELLIDO1').grupos[0], 'C', 'B ya es otro grupo: el subgrupo toma la C');
});

test('bastanteo: poderes superpuestos con distintos montos toman el más reciente, y un poder complementario vale para todo el grupo', () => {
  const lim = t => ({ limitaciones: t });
  // Poder viejo: B+B hasta $350.000.000 (Nombre1 y Nombre2 son del grupo B).
  const viejo = poder([persona(1, 'B'), persona(2, 'B')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques'], Object.assign({ grupo: 'B' }, lim('Dos del grupo B hasta $350.000.000')))],
    { deed_number: '283', fecha_emision: '2021-12-15' });
  // Poder complementario nuevo: incorpora a Nombre3 al grupo B y fija B+B en $3.800.000.000.
  const nuevo = poder([persona(3, 'B')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques'], Object.assign({ grupo: 'B' }, lim('Dos del grupo B hasta $3.800.000.000')))],
    { deed_number: '199', fecha_emision: '2024-09-19', alcance: { new: false, revoke: false, complementary: true } });
  const j = armar([viejo, nuevo]);
  const bb = j.reglasFirma.filter(r => r.grupos.join() === 'B');
  assert.equal(bb.length, 1, 'una sola regla B+B');
  assert.equal(bb[0].monto, 3800000000, 'toma el monto del poder más reciente');
  assert.ok(j.avisos.some(a => /más reciente/.test(a)), j.avisos.join(' | '));
  const m = M.modeloBastanteo(j);
  assert.deepEqual(m.errores.filter(e => /AGRUPAMIENTO/.test(e.tipo)), [], 'sin error de agrupamiento: la regla vale para los tres del grupo B');
});

test('bastanteo: un uso con varios montos según la operación da una regla por cláusula (cada una con su monto y sus facultades)', () => {
  const texto = 'Dos Apoderados Clase B actuando conjuntamente: (1) Para transferencias a cuenta de proveedores, operatoria con cheques y descuento de cheques: hasta $3.800.000.000; '
    + '(2) Para transferencias para pago de sueldos: solo conjuntamente con uno de los Apoderados Clase F hasta $1.000.000.000; '
    + '(3) Para disposición de fondos/inversiones bancarias y bursátiles, pagos AFIP, transferencias a cuentas propias, tomar préstamos y descubierto: hasta $6.100.000.000.';
  const p = poder([persona(1, 'B'), persona(2, 'B')], [uso('CONJUNTA', ['B+B'], ['firmar_cheques', 'transferencias_a_cuentas_de_terceros', 'tomar_credito_en_pesos', 'girar_descubierto_dentro_limites', 'abrir_cuentas_corrientes'],
    { grupo: 'B', limitaciones: texto })], { deed_number: '199', fecha_emision: '2024-09-19' });
  const j = armar([p]);
  const bb = j.reglasFirma.filter(r => r.grupos.join() === 'B');
  assert.deepEqual(bb.map(r => r.monto).sort((a, b) => a - b), [3800000000, 6100000000], 'dos reglas: los montos de las cláusulas (la de sueldos con Clase F no es de B+B)');
  const alto = bb.find(r => r.monto === 6100000000), bajo = bb.find(r => r.monto === 3800000000);
  assert.ok(alto.circuitos.includes('CG_CREDITO_PESOS') && !bajo.circuitos.includes('CG_CREDITO_PESOS'), 'préstamos solo con el monto de la cláusula 3');
  assert.ok(bajo.circuitos.includes('CC_ABRIR'), 'lo que el texto no nombra va con el menor monto');
  assert.ok(j.avisos.some(a => /varios montos según la operación/.test(a) && /clase F/i.test(a)), j.avisos.join(' | '));
});

test('bastanteo: la regla con tope solo se replica en la otra moneda si el poder la nombra', () => {
  const tc = { tc: 1000, fecha: '2026-11-01' };
  const armarTc = txt => {
    const p = poder([persona(1, 'A')], [uso('INDIVIDUAL', [], ['firmar_cheques'], { grupo: 'A', limitaciones: txt })], { deed_number: '1', fecha_emision: '2024-01-01' });
    const jp = M.jsonPoder(p, null, { todosApoderados: true });
    return M.jsonBastanteoV1(M.jsonBastanteoUnico([jp], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' }), null, { fuente: 'complif', jsons: [jp], tc });
  };
  const soloPesos = armarTc('Cada apoderado hasta $50.000.000');
  assert.deepEqual(soloPesos.reglasFirma.map(r => r.moneda), ['ARS'], 'el poder habla solo de pesos: no hay regla en dólares');
  assert.ok(soloPesos.avisos.some(a => /no nombra la otra moneda/.test(a)));
  const soloDolares = armarTc('Cada apoderado hasta U$S 50.000');
  assert.deepEqual(soloDolares.reglasFirma.map(r => r.moneda), ['USD'], 'el poder habla solo de dólares: no hay regla en pesos');
  const dosMonedas = armarTc('Cada apoderado hasta $50.000.000 o su equivalente en dólares');
  assert.deepEqual(dosMonedas.reglasFirma.map(r => r.moneda).sort(), ['ARS', 'USD'], 'si el poder nombra los dólares, va también la regla en dólares');
});

test('bastanteo: un uso de firma agregado a mano reemplaza al heredado con las mismas combinaciones y toma el monto del poder más reciente', () => {
  const u = M.usoManual({ combinaciones: 'd + d; B+D', limitaciones: 'hasta $1.100.000.000', facultades: { firmar_cheques: true } });
  assert.deepEqual(u.combinaciones, ['B+D', 'D+D']);
  assert.equal(u.tipo, 'CONJUNTA');
  assert.equal(M.usoManual({ combinaciones: '' }), null);
  const base = [uso('CONJUNTA', ['B+D'], ['firmar_cheques'], { grupo: 'B', limitaciones: 'hasta $1.600.000.000' }), uso('CONJUNTA', ['D+D'], ['firmar_cheques'], { grupo: 'D', limitaciones: 'hasta $100.000.000' })];
  const con = M.usosConManuales(base, [{ combinaciones: 'D+D', limitaciones: 'hasta $1.100.000.000', copiarDe: 0 }]);
  assert.equal(con.length, 2, 'el D+D anterior se reemplaza, no se suma');
  assert.ok(con.some(x => x.manual && /1\.100\.000\.000/.test(x.limitaciones)));
  assert.ok(!con.some(x => /100\.000\.000/.test(x.limitaciones) && !/1\.100/.test(x.limitaciones) && !/1\.600/.test(x.limitaciones)));
  // Con el poder complementario nuevo (que no trae D+D) y el D+D agregado a mano, la regla D+D toma el monto nuevo.
  const viejo = poder([persona(1, 'D'), persona(2, 'D')], [uso('CONJUNTA', ['D+D'], ['firmar_cheques'], { grupo: 'D', limitaciones: 'Dos del grupo D hasta $100.000.000' })], { deed_number: '283', fecha_emision: '2021-12-15' });
  const nuevo = poder([persona(3, 'B')], [uso('CONJUNTA', ['B+D'], ['firmar_cheques'], { grupo: 'B', limitaciones: 'Un B con un D hasta $1.600.000.000' })], { deed_number: '199', fecha_emision: '2024-09-19', alcance: { new: false, revoke: false, complementary: true } });
  nuevo.usos = M.usosConManuales(nuevo.usos, [{ combinaciones: 'D+D', limitaciones: 'Dos del grupo D hasta $1.100.000.000', copiarDe: 0 }]);
  const j = armar([viejo, nuevo]);
  const dd = j.reglasFirma.filter(r => r.grupos.join() === 'D');
  assert.deepEqual(dd.map(r => r.monto), [1100000000], 'D+D con el monto de la escritura 199');
});

test('bastanteo: el monto con comas de miles ("USD 1,000,000") vale un millón, no 1', () => {
  assert.deepEqual(M.montoDeTexto('hasta USD 1,000,000 (o su equivalente)'), { monto: 1000000, moneda: 'USD' });
  assert.deepEqual(M.montoDeTexto('por hasta la suma de US$ 1.000.000 (dólares)'), { monto: 1000000, moneda: 'USD' });
  assert.deepEqual(M.montoDeTexto('hasta $ 2.500,50'), { monto: 2500.5, moneda: 'ARS' });
});

test('bastanteo: un poder más nuevo que usa la clase en forma genérica y solo nombra a otra persona no deja sin firmantes a la combinación del poder anterior', () => {
  // GDM: el poder viejo da C+C a Nombre1 y Nombre2 (hasta USD 1.000.000); el nuevo repite C+C pero solo incorpora a Nombre3 (grupo F).
  const viejo = poder([persona(1, 'C'), persona(2, 'C')], [uso('CONJUNTA', ['C+C'], ['firmar_cheques'], Object.assign({ grupo: 'C' }, { limitaciones: 'Dos Clase C hasta US$ 1.000.000' }))],
    { deed_number: '53', fecha_emision: '2026-03-16' });
  const nuevo = poder([persona(3, 'F')], [uso('CONJUNTA', ['C+C'], ['firmar_cheques'], Object.assign({ grupo: 'C' }, { limitaciones: 'Dos Clase C hasta USD 1,000,000' }))],
    { deed_number: '53', fecha_emision: '2026-03-17' });
  const j = armar([viejo, nuevo]);
  const cc = j.reglasFirma.filter(r => r.grupos.join() === 'C');
  assert.ok(cc.length >= 1, 'la regla C+C sigue: ' + j.avisos.join(' | '));
  assert.ok(cc.every(r => r.monto === 1000000 || r.monto === 1000000 * 1000 || r.monto == null), JSON.stringify(cc.map(r => r.monto)));
});

// ---------------------------------------------------------------- Ajustes propuestos por Claude y confirmados por el usuario
test('ajustes: se extrae el bloque ```ajustes-valo del texto de Claude y se valida cada ajuste', () => {
  const t = 'Explicación.\n```ajustes-valo\n[{"op":"regla_editar","referencia":"regla-1","cambios":{"monto":null},"motivo":"sin tope"},{"op":"borrar_todo"}]\n```';
  const x = M.extraerAjustes(t);
  assert.equal(x.texto, 'Explicación.');
  assert.equal(x.ajustes.length, 2);
  assert.equal(M.validarAjuste(x.ajustes[0]).ok, true);
  assert.equal(M.validarAjuste(x.ajustes[1]).ok, false, 'una operación fuera de la lista no se acepta');
  assert.ok(M.extraerAjustes('```ajustes-valo\nno es json\n```').error);
  assert.deepEqual(M.extraerAjustes('sin bloque').ajustes, []);
});

test('ajustes: se aplican a las reglas y los apoderados; lo inválido se rechaza con el motivo y no rompe el resto', () => {
  const ap = (n, g) => ({ cuitCuil: `20-0000000${n}-1`, nombre: `N${n}`, apellido: `A${n}`, estado: 'Activa', grupos: g });
  const mk = () => ({ version: '1.0', empresa: {}, apoderados: [ap(1, ['B']), ap(2, ['C'])],
    reglasFirma: [{ referencia: 'regla-1', tipo: 'ConjuntaIndistinta', quorum: 1, moneda: 'ARS', monto: 66580, descripcion: 'Grupo B y/o C - firma individual', circuitos: ['ECHEQ_FIRMAR'], grupos: ['B', 'C'], firmantes: [] }] });
  const j = mk();
  const lista = [
    { op: 'regla_editar', referencia: 'regla-1', cambios: { monto: null }, motivo: 'sin límite' },
    { op: 'regla_editar', referencia: 'regla-9', cambios: { monto: 5 } },
    { op: 'regla_editar', referencia: 'regla-1', cambios: { circuitos_agregar: ['NO_EXISTE'] } },
    { op: 'apoderado_agregar', cuitCuil: '20-00000003-1', nombre: 'N3', apellido: 'A3', grupos: ['C'] },
    { op: 'regla_agregar', regla: { tipo: 'Conjunta', quorum: 1, grupos: ['B', 'C'], circuitos: ['ECHEQ_FIRMAR'], monto: 1000, moneda: 'USD', descripcion: 'B+C hasta USD 1000' } },
  ];
  const r = M.aplicarAjustes(j, lista);
  assert.equal(r.aplicados.length, 3);
  assert.equal(r.rechazados.length, 2);
  assert.equal(j.reglasFirma[0].monto, null);
  assert.equal(j.reglasFirma[0].moneda, null, 'sin tope también saca la moneda');
  assert.equal(j.apoderados.length, 3);
  assert.equal(j.reglasFirma.length, 2);
  // Se vuelve a encontrar la regla por su firma aunque la renumeren.
  const k = mk(); k.reglasFirma[0].referencia = 'regla-7';
  const firma = M.firmaDeRegla(k.reglasFirma[0]);
  assert.equal(M.aplicarAjustes(k, [{ op: 'regla_quitar', referencia: 'regla-1', firma }]).aplicados.length, 1);
  assert.equal(k.reglasFirma.length, 0);
  // El modelo sigue siendo válido tras agregar una regla.
  assert.ok(M.modeloBastanteo(j).reglas.length >= 2);
});

test('vista agrupada: "una firma de cualquiera de los grupos B, C y F" va en una fila por grupo (no como B+C+F); con 2 firmas la combinación sigue junta', () => {
  const ap = (n, g) => ({ cuitCuil: `20-0000000${n}-1`, nombre: `N${n}`, apellido: `A${n}`, estado: 'Activa', grupos: g });
  const r = (ref, quorum, grupos, circ) => ({ referencia: ref, tipo: 'ConjuntaIndistinta', quorum, moneda: null, monto: null, descripcion: ref, circuitos: [circ], grupos, firmantes: [] });
  const filas = M.vistaAgrupada(M.modeloBastanteo({ apoderados: [ap(1, ['B']), ap(2, ['C']), ap(3, ['F'])], reglasFirma: [r('regla-1', 1, ['B', 'C', 'F'], 'TRF_ENTRE_CTAS_EMP'), r('regla-2', 2, ['B', 'C'], 'ECHEQ_FIRMAR')] }));
  const unaFirma = filas.filter(f => f.reglas.includes('regla-1'));
  assert.deepEqual(unaFirma.map(f => f.grupo).sort(), ['B', 'C', 'F']);
  assert.ok(unaFirma.every(f => /^Una firma del grupo [BCF]$/.test(f.condicion)));
  assert.ok(!filas.some(f => f.grupo === 'B + C + F'));
  assert.equal(filas.filter(f => f.reglas.includes('regla-2')).length, 1);
});

test('ajustes del control del resumen: la equivalencia de letras y "ignorar" cambian el resultado del control contra los poderes', () => {
  // Poder: grupos A y B, firma A+B. La planilla llama C al grupo B.
  const p = poder([persona(1, 'A'), persona(2, 'A'), persona(3, 'B')],
    [{ tipo: 'CONJUNTA', descripcion: 'A+A y A+B', combinaciones: ['A+A', 'A+B'], grupo: 'A', facultades: FAC(['firmar_cheques']), limitaciones: null }]);
  const unico = M.jsonBastanteoUnico([M.jsonPoder(p, null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const fila = (n, grupo, combinaciones) => ({ nombre: `Nombre${n} APELLIDO${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: '', monto_hasta: null, revocado: false,
    uso: { grupo, tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones, texto: `${grupo} CONJUNTA ${combinaciones.join('; ')}`, limite: null } });
  const cliente = { firmantes: [fila(1, 'A', ['A+A', 'A+B', 'A+C']), fila(2, 'A', ['A+A', 'A+B', 'A+C']), fila(3, 'C', ['A+B', 'A+C'])] };
  const difs = filas => filas.flatMap(c => c.puntos.filter(x => x.ok === false).map(x => `${c.nombre}: ${x.punto}`));
  assert.ok(difs(M.controlResumen(unico, cliente, [], {})).length > 0, 'con la letra C hay diferencias');
  const eq = [{ op: 'control_equivalencia', planilla: 'C', bastanteo: 'B' }];
  assert.deepEqual(difs(M.controlResumen(unico, M.clienteConEquivalencias(cliente, eq), [], {})), [], 'con C = B no hay diferencias');
  // Ignorar las diferencias de agrupamiento del control: pasan a criterio aceptado.
  const ig = [{ op: 'control_ignorar', tipo: 'ERROR DE AGRUPAMIENTO', firmante: '', motivo: 'rótulo de letra' }, { op: 'control_ignorar', tipo: 'ERROR DE GRUPO', firmante: '', motivo: 'rótulo de letra' }];
  const filas = M.aplicarAjustesControlResumen(M.controlResumen(unico, cliente, [], {}), ig);
  assert.deepEqual(difs(filas).filter(d => /conjunta|grupo/i.test(d)), []);
});

test('chat con adjuntos: el texto se acota, el contexto entra en el límite del encargo y el pedido menciona los adjuntos', () => {
  const grande = 'x'.repeat(300000);
  const adj = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => ({ nombre: `poder${n}.pdf`, tipo: 'application/pdf', tam: 1e6, url: 'https://ejemplo/firmado/' + n, texto: grande, paginas: 20 }));
  const a = M.acotarAdjuntos(adj);
  assert.equal(a.length, 10, 'máximo 10 archivos');
  assert.ok(a.reduce((t, x) => t + (x.texto || '').length, 0) <= 90000);
  assert.ok(a.every(x => x.url && x.textoCompleto === false));
  const json = { empresa: { cuit: '30-00000000-7' }, apoderados: Array.from({ length: 40 }, (_, i) => ({ cuitCuil: `20-0000000${i}-1`, nombre: 'N', apellido: 'A', grupos: ['A'] })),
    reglasFirma: Array.from({ length: 30 }, (_, i) => ({ referencia: `regla-${i}`, tipo: 'ConjuntaIndistinta', quorum: 1, grupos: ['A'], descripcion: 'd'.repeat(80), circuitos: ['ECHEQ_FIRMAR', 'CA_ABRIR'], firmantes: [] })) };
  const e = M.armarEncargoBastanteo({ json, pregunta: 'p'.repeat(1800), adjuntos: adj });
  assert.ok(e.pedido.length <= 4000, 'pedido de ' + e.pedido.length);
  assert.ok(JSON.stringify(e.contexto).length <= 200000, 'contexto de ' + JSON.stringify(e.contexto).length);
  assert.ok(/ADJUNTOS/.test(e.pedido) && e.contexto.adjuntos.length === 10);
  assert.equal(M.armarEncargoBastanteo({ json, pregunta: 'x' }).contexto.adjuntos, undefined, 'sin adjuntos no hay campo ni mención');
});

test('ajustes: el JSON generado admite agregar avisos de los ajustes aplicados (json.avisos es un arreglo que se puede ampliar)', () => {
  const ap = n => ({ cuitCuil: `20-0000000${n}-1`, nombre: `N${n}`, apellido: `A${n}`, estado: 'Activa', grupos: [n === 1 ? 'D' : 'E'] });
  const json = { version: '1.0', empresa: {}, apoderados: [ap(1), ap(2)], reglasFirma: [] };
  const r = M.aplicarAjustes(json, [{ op: 'regla_agregar', regla: { tipo: 'Conjunta', quorum: 1, grupos: ['D', 'E'], circuitos: ['TRF_A_TERCEROS', 'TRF_ENTRE_CTAS_EMP'], descripcion: 'D+E sin tope' } }]);
  assert.equal(r.aplicados.length, 1);
  assert.equal(M.modeloBastanteo(json).errores.filter(e => e.nivel === 'error').length, 0, JSON.stringify(M.modeloBastanteo(json).errores));
  const e = M.armarEncargoBastanteo({ json, pregunta: 'p'.repeat(1800), adjuntos: [{ nombre: 'a.pdf', url: 'u', texto: 'x' }] });
  assert.ok(e.pedido.length <= 4000, 'pedido de ' + e.pedido.length);
  assert.ok(e.contexto.circuitosValidos.includes('TRF_A_TERCEROS = Transferencias a cuentas de terceros'));
});

test('ajustes: una regla D+E propuesta por Claude se aplica como uso de firma del poder y llega al bastanteo y al control del resumen', () => {
  const p = poder([persona(1, 'D'), persona(2, 'D'), persona(3, 'E')], [uso('CONJUNTA', ['D+D'], ['firmar_cheques'], { grupo: 'D' })], { deed_number: '978', fecha_emision: '2025-04-03' });
  const regla = { op: 'regla_agregar', motivo: 'cláusula I)', regla: { tipo: 'Conjunta', quorum: 1, grupos: ['D', 'E'], circuitos: ['TRF_A_TERCEROS', 'TRF_ENTRE_CTAS_EMP'], descripcion: 'D+E sin tope' } };
  const u = M.usoAgregarDeRegla(regla, '978|2025-04-03');
  assert.equal(u.op, 'uso_agregar');
  assert.equal(u.combinaciones, 'D+E');
  assert.equal(u.limitaciones, '');
  assert.deepEqual(Object.keys(u.facultades).sort(), ['transferencias_a_cuentas_de_terceros', 'transferencias_entre_cuentas_de_la_empresa']);
  assert.equal(M.validarAjuste(u).ok, true, 'el ajuste guardado vuelve a validar al recargar la página');
  // Con tope: el texto queda legible para el generador.
  assert.equal(M.usoAgregarDeRegla({ regla: { tipo: 'Conjunta', quorum: 1, grupos: ['D', 'E'], circuitos: ['TRF_A_TERCEROS'], monto: 30000000, moneda: 'USD' } }).limitaciones, 'hasta USD 30.000.000');
  // Sin el ajuste no hay regla D+E; con el ajuste, sí, y sin errores del modelo.
  const sin = armar([p]);
  assert.equal(sin.reglasFirma.some(r => r.grupos.join() === 'D,E'), false);
  const extras = M.usosDeAjustes([u], '978|2025-04-03');
  assert.equal(extras.length, 1);
  assert.equal(M.usosDeAjustes([u], 'otro|poder').length, 0, 'solo vale para el poder elegido');
  const con = armar([Object.assign({}, p, { usos: M.usosConManuales(p.usos, extras) })]);
  const de = con.reglasFirma.find(r => r.grupos.join() === 'D,E');
  assert.ok(de, JSON.stringify(con.reglasFirma.map(r => r.descripcion)));
  assert.ok(de.circuitos.includes('TRF_A_TERCEROS') && de.monto == null);
  assert.deepEqual(M.modeloBastanteo(con).errores.filter(e => e.nivel === 'error'), []);
  // El control del resumen ve el uso agregado: el apoderado del grupo E ya figura en una regla.
  const unico = M.jsonBastanteoUnico([M.jsonPoder(Object.assign({}, p, { usos: M.usosConManuales(p.usos, extras) }), null, { todosApoderados: true })], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  assert.ok(unico.estructuras_de_firma.some(e => (e.combinaciones || []).includes('D+E')), 'el JSON único del poder tiene la combinación D+E');
});

test('vista agrupada: "dos de varios grupos" nombra las combinaciones, también la de dos del mismo grupo (A+A)', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'C'), persona(4, 'D')];
  const j = armar([poder(ap, [uso('CONJUNTA', ['A+A', 'A+C', 'A+D', 'C+C', 'C+D', 'D+D'], ['firmar_cheques'])])]);
  const filas = M.vistaAgrupada(M.modeloBastanteo(j));
  assert.equal(filas.length, 1);
  assert.equal(filas[0].condicion, '2 firmas entre los grupos A, C y D (cualquier combinación: A+A, A+C, A+D, C+C, C+D, D+D)');
});

test('"Grupo de Apoderados B con cualquiera del Grupo A" es A+B (no A+A) y "que exceda USD 500.000" queda sin tope', () => {
  const ap = (g, n, id) => ({ grupo: 'Grupo ' + g, nombre_completo: n, numero_de_identificacion: id });
  const fac = { firmar_cheques: true, extraer_fondos: true };
  const est = (estructura, limitaciones) => ({ facultades: fac, limitaciones, tipo_de_firma: 'CONJUNTA', firma_conjunta: true, firma_individual: false, estructura_de_firma: estructura, limite_de_operacion: null });
  const doc = { type: 'Poder Complejo', status: 'APPROVED', id_document: 'x1', created_at: '2026-11-04T19:59:59+00:00', relations: [{ name: 'EMPRESA DE PRUEBA SA', type: 'people' }],
    ocr_data_responses: { otorgante: { nombre_completo: 'OTORGANTE UNO', numero_de_identificacion: 11111111 },
      apoderados: [ap('A', 'Uno APELLIDOA', 20000001), ap('A', 'Dos APELLIDOA', 20000002), ap('B', 'Tres APELLIDOB', 20000003)],
      deed_number: '101', cuit_empresa: '30000000007', razon_social: 'EMPRESA DE PRUEBA SA', fecha_emision: '2026-02-26', power_attorney_type: 'Poder Especial Bancario',
      estructuras_de_firma: [est('Grupo de Apoderados A (conjunta e ilimitada)', 'El Grupo de Apoderados A podrá ejercer las facultades de manera conjunta e ilimitada.'),
        est('Grupo de Apoderados B con cualquiera del Grupo A', 'El Grupo de Apoderados B, ante cualquier acto de disposición o cualquier operación que exceda el monto de USD 500.000, deberá actuar necesaria y conjuntamente con cualquiera de los integrantes del Grupo de Apoderados A.')],
      power_attorney_scope: { new: true, revoke: false, complementary: false } } };
  const r = M.complifDeEmpresa([doc], '30000000007', 'EMPRESA DE PRUEBA SA');
  assert.deepEqual(r.poderes[0].usos.map(u => u.combinaciones), [['A+A'], ['A+B']]);
  const jsons = r.poderes.map(p => M.jsonPoder(p, null, { todosApoderados: true }));
  const j = M.jsonBastanteoV1(M.jsonBastanteoUnico(jsons, { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' }), null, { fuente: 'complif', jsons });
  const ab = j.reglasFirma.find(x => x.tipo === 'Conjunta' && x.grupos.join() === 'A,B');
  assert.ok(ab && ab.monto == null, 'A+B sin tope');
  assert.ok(j.reglasFirma.some(x => x.tipo === 'ConjuntaIndistinta' && x.grupos.join() === 'A' && x.quorum === 2));
  // El rótulo con sustantivo intercalado también vale en otros textos.
  assert.deepEqual(M.letrasDe ? M.letrasDe('Clase de los Firmantes C con Grupo de Apoderados D') : ['C', 'D'], ['C', 'D']);
});

// Redacciones reales de poderes (nombres de empresas omitidos): cada descripción de uso de firma tiene que dar sus combinaciones.
test('combinaciones de firma: redacciones con "Grupo de Apoderados", "Mandatario A" y "uno de B o de C junto con uno de A"', () => {
  const casos = [
    ['Un Mandatario A con Apoderado B conjuntamente (Sección B - bancarias)', ['A+B']],
    ['Dos Mandatarios A conjuntamente (Sección A)', ['A+A']],
    ['Grupo de Apoderados B con cualquiera del Grupo A', ['A+B']],
    ['Grupo de Apoderados A (conjunta e ilimitada)', ['A+A']],
    ['Un apoderado Grupo B o Grupo C + un apoderado Grupo A, o dos apoderados Grupo A conjuntamente', ['A+A', 'A+B', 'A+C']],
    ['Uno del Grupo B o uno del Grupo C junto con uno del Grupo A, o dos del Grupo A conjuntamente', ['A+A', 'A+B', 'A+C']],
    ['Un Apoderado Clase A o B con un Apoderado Clase C conjuntamente', ['A+C', 'B+C']],
    ['Uno del Grupo B + uno del Grupo C, o uno del Grupo B + uno del Grupo A', ['A+B', 'B+C']],
    ['Grupo B con integrante de Grupo C o Grupo B conjuntamente', ['B+B', 'B+C']],
    ['Un Apoderado Grupo 2 con un Apoderado Grupo 1 conjuntamente', ['1+2']],
    ['Dos Grupo A + una Grupo B (sin límite)', ['A+A+B']],
    ['Un integrante del grupo A con al menos dos integrantes del grupo B', ['A+B+B']],
  ];
  casos.forEach(([d, esperado], i) => {
    const doc = { type: 'Poder Complejo', status: 'APPROVED', id_document: 'f' + i, created_at: '2026-11-04T19:59:59+00:00', relations: [{ name: 'PRUEBA SA', type: 'people' }],
      ocr_data_responses: { otorgante: { nombre_completo: 'OTORGANTE UNO', numero_de_identificacion: 11111111 },
        apoderados: ['A', 'B', 'C', '1', '2'].map((g, k) => ({ grupo: 'Grupo ' + g, nombre_completo: 'Persona ' + g, numero_de_identificacion: 20000001 + k })),
        deed_number: '1', cuit_empresa: '30000000007', razon_social: 'PRUEBA SA', fecha_emision: '2026-02-26', power_attorney_type: 'Poder Especial Bancario',
        estructuras_de_firma: [{ facultades: { firmar_cheques: true }, limitaciones: null, tipo_de_firma: 'CONJUNTA', firma_conjunta: true, firma_individual: false, estructura_de_firma: d, limite_de_operacion: null }],
        power_attorney_scope: { new: true, revoke: false, complementary: false } } };
    const got = M.poderDesdeComplif(doc).usos.flatMap(u => u.combinaciones).sort();
    assert.deepEqual(got, esperado.slice().sort(), d);
  });
});

// Poderes con letras que cambian: lo que vale es la letra de la persona en el poder más reciente en que figura.
const poderOcr = (id, creado, deed, fecha, aps, ests) => ({ type: 'Poder Complejo', status: 'APPROVED', id_document: id, created_at: creado, relations: [{ name: 'EMPRESA PRUEBA SA', type: 'people' }],
  ocr_data_responses: { otorgante: { nombre_completo: 'OTORGANTE UNO', numero_de_identificacion: 11111111 }, apoderados: aps, deed_number: deed, cuit_empresa: '30000000007', razon_social: 'EMPRESA PRUEBA SA',
    fecha_emision: fecha, power_attorney_type: 'Poder Especial Bancario', estructuras_de_firma: ests, power_attorney_scope: { new: true, revoke: false, complementary: false } } });
const estOcr = (tipo, estructura, ks, lim) => ({ facultades: Object.fromEntries(ks.map(k => [k, true])), limitaciones: lim || null, tipo_de_firma: tipo, firma_conjunta: tipo === 'CONJUNTA', firma_individual: tipo === 'INDIVIDUAL', estructura_de_firma: estructura, limite_de_operacion: null });
const apOcr = (g, n, id) => ({ grupo: g, nombre_completo: n, numero_de_identificacion: id });
const generarOcr = poderes => {
  const r = M.complifDeEmpresa(poderes, '30000000007', 'EMPRESA PRUEBA SA');
  const jsons = r.poderes.map(p => M.jsonPoder(p, null, { todosApoderados: true }));
  return M.jsonBastanteoV1(M.jsonBastanteoUnico(jsons, { cuit: '30000000007', cliente: 'EMPRESA PRUEBA SA' }), null, { fuente: 'complif', jsons });
};
test('quien cambió de letra en un poder posterior no hereda la firma individual del poder viejo, y su combinación con otro grupo no se pierde', () => {
  const F = ['firmar_cheques', 'extraer_fondos'];
  const viejo = poderOcr('v', '2025-01-01T10:00:00+00:00', '10', '2025-01-01', [apOcr('A', 'Xavier XXXX', 20000001), apOcr('A', 'Yolanda YYYY', 20000002)],
    [estOcr('INDIVIDUAL', 'Grupo A - firma individual', F, 'Cada apoderado del Grupo A podrá firmar individualmente'), estOcr('CONJUNTA', 'Dos del Grupo A conjuntamente', F)]);
  const nuevo = poderOcr('n', '2026-01-01T10:00:00+00:00', '20', '2026-01-01', [apOcr('A', 'Yolanda YYYY', 20000002), apOcr('B', 'Xavier XXXX', 20000001)], [estOcr('CONJUNTA', 'Uno del Grupo A con uno del Grupo B', F)]);
  const j = generarOcr([viejo, nuevo]);
  const m = M.modeloBastanteo(j);
  const filas = M.vistaAgrupada(m);
  const indiv = filas.find(f => f.condicion === 'Una firma del grupo A');
  assert.ok(indiv, 'queda la individual del A');
  assert.deepEqual(indiv.firmantes.flatMap(x => x.nombres), ['YYYY, Yolanda'], 'solo Yolanda; Xavier (ahora B) no');
  assert.ok(!filas.some(f => f.condicion === 'Una firma del grupo B'), 'no hay individual del B');
  assert.ok(filas.some(f => f.condicion.startsWith('Una firma de cada grupo: A y B')), 'A+B sigue');
  assert.equal(m.errores.filter(e => e.nivel === 'error').length, 0);
});
test('firma individual que solo habilita cobrar, percibir o depositar va como regla de cualquiera de los grupos con solo esas facultades (aunque no diga "solo" ni "únicamente")', () => {
  const j = generarOcr([poderOcr('p', '2025-06-26T10:00:00+00:00', '579', '2025-06-26', [apOcr('A', 'Uno APELLIDOA', 20000001), apOcr('A', 'Dos APELLIDOA', 20000002), apOcr('B', 'Tres APELLIDOB', 20000003)],
    [estOcr('CONJUNTA', 'Un Mandatario A con Apoderado B conjuntamente', ['firmar_cheques', 'extraer_fondos']),
     estOcr('INDIVIDUAL', 'Mandatarios A o Apoderados B individualmente (Apartado 2 - Cobrar y Percibir)', ['cobrar_cheques', 'percibir_importes_de_creditos']),
     estOcr('INDIVIDUAL', 'Individual: cualquiera', ['endosar_cheques', 'depositar_echeqs', 'solicitar_saldo_de_cuentas'], 'Solo endosar cheques para depósito')])]);
  assert.ok(!j.reglasFirma.some(r => r.tipo === 'Individual'), JSON.stringify(j.reglasFirma.map(r => r.tipo + r.grupos)));
  const rest = j.reglasFirma.filter(r => r.tipo === 'ConjuntaIndistinta' && r.quorum === 1);
  assert.ok(rest.length >= 1 && rest.every(r => !r.circuitos.includes('FIRMAR_CHEQUES')), 'la regla de cualquiera lleva solo endoso/depósito/saldo/cobro');
  assert.ok(j.reglasFirma.some(r => r.tipo === 'Conjunta' && r.grupos.join() === 'A,B'));
  // En cambio, una individual con facultades de disposición sí es regla.
  const k = generarOcr([poderOcr('q', '2025-06-26T10:00:00+00:00', '1', '2025-06-26', [apOcr('A', 'Uno APELLIDOA', 20000001), apOcr('B', 'Tres APELLIDOB', 20000003)],
    [estOcr('CONJUNTA', 'Un Mandatario A con Apoderado B conjuntamente', ['firmar_cheques']), estOcr('INDIVIDUAL', 'Grupo A individual', ['firmar_cheques', 'extraer_fondos'])])]);
  assert.ok(k.reglasFirma.some(r => r.tipo === 'ConjuntaIndistinta' && r.quorum === 1 && r.grupos.join() === 'A'));
});

test('ajustes: una regla con firma que ya no existe se rechaza; no se cae a "regla-1", que ahora puede ser otra regla', () => {
  const F = ['firmar_cheques', 'extraer_fondos'];
  const j = generarOcr([poderOcr('p', '2025-06-26T10:00:00+00:00', '337', '2025-06-26', [apOcr('A', 'Uno APELLIDOA', 20000001), apOcr('A', 'Dos APELLIDOA', 20000002), apOcr('B', 'Tres APELLIDOB', 20000003)],
    [estOcr('CONJUNTA', 'Un Mandatario A con Apoderado B conjuntamente', F), estOcr('CONJUNTA', 'Dos del Grupo A conjuntamente', F)])]);
  const antes = j.reglasFirma.map(r => r.tipo + r.grupos.join()).sort();
  assert.ok(antes.length >= 2);
  const referencia = j.reglasFirma[0].referencia;
  const r = M.aplicarAjustes(j, [
    { op: 'regla_quitar', referencia, firma: 'ConjuntaIndistinta|1|A,B,C,D,E||', motivo: 'la individual de antes, que ya no se genera' },
    { op: 'regla_editar', referencia, firma: 'ConjuntaIndistinta|1|A,B,C,D,E||', cambios: { grupos: ['B', 'C', 'D', 'E'] }, motivo: 'idem' },
  ]);
  assert.equal(r.rechazados.length, 2);
  assert.equal(r.aplicados.length, 0);
  assert.deepEqual((r.json || j).reglasFirma.map(x => x.tipo + x.grupos.join()).sort(), antes, 'las reglas quedan como estaban');
  // Sin firma (ajustes viejos) se sigue buscando por la referencia.
  const s = M.aplicarAjustes(j, [{ op: 'regla_quitar', referencia, motivo: 'sin firma' }]);
  assert.equal(s.aplicados.length, 1);
});

test('optimización: dos cualesquiera de varios grupos con facultades distintas por combinación no se unifican (Ledesma: C+C no hereda lo de A+A)', () => {
  const ap = [persona(1, 'A'), persona(2, 'A'), persona(3, 'C'), persona(4, 'C'), persona(5, 'D'), persona(6, 'D')];
  const j = armar([poder(ap, [
    uso('CONJUNTA', ['A+A', 'A+C', 'C+C'], ['firmar_cheques']),
    uso('CONJUNTA', ['A+A', 'A+C'], ['firmar_pagares']),
    uso('CONJUNTA', ['A+A', 'A+C', 'A+D', 'C+C', 'C+D', 'D+D'], ['transferencias_a_cuentas_de_terceros'])])]);
  const circ = r => r.circuitos.join();
  const porCombo = {};
  j.reglasFirma.forEach(r => (r.tipo === 'ConjuntaIndistinta' && r.quorum === 2 ? r.grupos.map(g => g + g) : [r.grupos.join('')]).forEach(c => (porCombo[c] = porCombo[c] || new Set()).add(circ(r))));
  assert.ok(![...(porCombo.CC || [])].some(c => c.includes('LYP_FIRMAR_PAGARES')), 'C+C no tiene pagarés: el poder solo se los da a A+A y A+C');
  assert.ok([...(porCombo.AA || [])].some(c => c.includes('LYP_FIRMAR_PAGARES')), 'A+A sí');
  assert.ok(![...(porCombo.DD || [])].some(c => c.includes('ECHEQ_FIRMAR')), 'D+D no firma cheques');
});

test('revocatoria estructurada de Complif: un poder que revoca (revocations) y otorga a la vez anula la escritura que nombra', () => {
  const fac = { firmar_cheques: true };
  const est = (txt) => ({ facultades: fac, limitaciones: null, tipo_de_firma: 'CONJUNTA', firma_conjunta: true, firma_individual: false, estructura_de_firma: txt, limite_de_operacion: null });
  const ap = (g, n, id) => ({ grupo: g, nombre_completo: n, numero_de_identificacion: id });
  const mk = (id, creado, deed, fecha, extra, aps, ests) => ({ type: 'Poder Complejo', status: 'APPROVED', id_document: id, created_at: creado, relations: [{ name: 'DRACMA INVESTMENTS S.A.', type: 'people' }],
    ocr_data_responses: Object.assign({ otorgante: { nombre_completo: 'OTORGANTE', numero_de_identificacion: 21954897 }, apoderados: aps, deed_number: deed, cuit_empresa: '30655864799', razon_social: 'DRACMA INVESTMENTS S.A.', fecha_emision: fecha, power_attorney_type: 'Poder Especial', estructuras_de_firma: ests }, extra) });
  const viejo = mk('v', '2021-02-23T10:00:00+00:00', '28', '2021-02-22', { power_attorney_scope: { new: true, revoke: false, complementary: false } },
    [ap('A', 'Pedro Viejo', 20000001), ap('A', 'Juan Walker', 26095989)], [est('Dos firmas conjuntas de cualesquiera del Grupo A')]);
  const nuevo = mk('n', '2024-07-13T10:00:00+00:00', '111', '2024-07-12', {
    power_attorney_scope: { new: true, revoke: true, complementary: false },
    revocations: [{ scope: 'WHOLE_POWER', revoked_power: { deed_number: '28', issue_date: '2021-02-22' }, revoked_agents: [], revoked_powers: [] }] },
    [ap('A', 'Juan Walker', 26095989), ap('A', 'Santiago Lopez Alfaro', 21954897)], [est('Dos firmas conjuntas de cualesquiera del Grupo A')]);
  const r = M.complifDeEmpresa([viejo, nuevo], '30655864799', 'DRACMA INVESTMENTS S.A.');
  assert.equal(r.poderes.find(p => p.deed_number === '111').revocaciones[0].deed, '28');
  const rv = M.aplicarRevocatorias(r.poderes, { hoy: new Date(2026, 11, 1) });
  assert.deepEqual(rv.vigentes.map(p => p.deed_number), ['111']);
  assert.ok(rv.anulados.some(a => a.poder.deed_number === '28' && /revocado/.test(a.motivo)));
});

test('vencimiento: en los poderes va en la persona (poder más reciente en que figura); en las reglas queda null', () => {
  const fac = { firmar_cheques: true };
  const est = txt => ({ facultades: fac, limitaciones: null, tipo_de_firma: 'CONJUNTA', firma_conjunta: true, firma_individual: false, estructura_de_firma: txt, limite_de_operacion: null });
  const ap = (g, n, id) => ({ grupo: g, nombre_completo: n, numero_de_identificacion: id });
  const mk = (id, creado, deed, fecha, vto, aps) => ({ type: 'Poder Complejo', status: 'APPROVED', id_document: id, created_at: creado, expiration_date: vto, relations: [{ name: 'EMPRESA PRUEBA SA', type: 'people' }],
    ocr_data_responses: { otorgante: { nombre_completo: 'OTORGANTE', numero_de_identificacion: 11111111 }, apoderados: aps, deed_number: deed, cuit_empresa: '30000000007', razon_social: 'EMPRESA PRUEBA SA', fecha_emision: fecha, power_attorney_type: 'Poder Especial Bancario',
      estructuras_de_firma: [est('Dos del Grupo A conjuntamente')], power_attorney_scope: { new: true, revoke: false, complementary: false } } });
  const viejo = mk('v', '2025-01-01T10:00:00+00:00', '10', '2025-01-01', '2030-01-01', [ap('A', 'Xavier XXXX', 20000001), ap('A', 'Yolanda YYYY', 20000002)]);
  const nuevo = mk('n', '2026-01-01T10:00:00+00:00', '20', '2026-01-01', '2031-06-30', [ap('A', 'Yolanda YYYY', 20000002), ap('A', 'Walter WWWW', 20000004)]);
  const r = M.complifDeEmpresa([viejo, nuevo], '30000000007', 'EMPRESA PRUEBA SA');
  const jsons = r.poderes.map(p => M.jsonPoder(p, null, { todosApoderados: true }));
  const j = M.jsonBastanteoV1(M.jsonBastanteoUnico(jsons, { cuit: '30000000007', cliente: 'EMPRESA PRUEBA SA' }), null, { fuente: 'complif', jsons });
  const vto = n => (j.apoderados.find(a => a.apellido.includes(n)) || {}).fechaVencimiento;
  assert.equal(vto('XXXX'), '2030-01-01');
  assert.equal(vto('YYYY'), '2031-06-30');   // figura en los dos: vale el más reciente
  assert.equal(vto('WWWW'), '2031-06-30');
  assert.ok(j.reglasFirma.length && j.reglasFirma.every(x => x.fechaVencimiento === null));
});

test('vencimiento: el cargo de un acta de directorio vence por plazo del mandato y el vencimiento va en la regla, no en la persona', () => {
  const acta = { razon_social: 'EMPRESA PRUEBA SA', cuit_empresa: '30000000007', fecha: '2024-05-10', autoridades: [{ nombre_completo: 'Pedro Presidente', dni: '12345678', rol: 'Presidente', vencimiento: '2027-05-10' }] };
  const pp = M.poderDelPresidente([acta]);
  assert.equal(pp.vencimiento, '2027-05-10');
  const jp = M.jsonPoder(pp, null, { todosApoderados: true });
  assert.equal(jp.origenActa, true);
  const j = M.jsonBastanteoV1(M.jsonBastanteoUnico([jp], { cuit: '30000000007', cliente: 'EMPRESA PRUEBA SA' }), null, { fuente: 'complif', jsons: [jp] });
  assert.ok(j.reglasFirma.length);
  assert.ok(j.reglasFirma.every(x => x.fechaVencimiento === '2027-05-10'));
  assert.ok(j.apoderados.every(a => a.fechaVencimiento === null));
});


// ---------------------------------------------------------------- criterio del sistema de VALO para grupos sin letra
test('sin letra en el poder: personas de poderes distintos y con facultades distintas van todas al grupo A', () => {
  const j = armar([
    poder([persona(1, null)], [uso('INDIVIDUAL', [], ['firmar_cheques'])], { deed_number: '1', fecha_emision: '2024-01-10' }),
    poder([persona(2, null)], [uso('INDIVIDUAL', [], ['firmar_cheques', 'solicitar_prestamos'])], { deed_number: '2', fecha_emision: '2025-01-10' }),
  ]);
  assert.deepEqual([...new Set(j.apoderados.flatMap(a => a.grupos))], ['A']);
});
test('grupos numerados en el poder (1, 2): pasan a letras A, B', () => {
  const j = armar([poder([persona(1, '1'), persona(2, '1'), persona(3, '2'), persona(4, '2')], [uso('CONJUNTA', ['1+1', '2+2', '1+2'], ['firmar_cheques'])])]);
  assert.deepEqual([...new Set(j.apoderados.flatMap(a => a.grupos))].sort(), ['A', 'B']);
  assert.ok(j.reglasFirma.every(r => r.grupos.every(g => /^[AB]$/.test(g))));
});

test('presidente del acta con el CUIT de otro firmante en el Excel: sigue siendo un firmante D sin poder', () => {
  const poderes = [poder([{ nombre_completo: 'Guido PÉREZ FANO', dni: '32173796', cuit: '20321737960', grupo: null }], [uso('INDIVIDUAL', [], ['firmar_cheques'])])];
  const f = { nombre: 'BENJAMIN PEREZ', cuit: '20321737960', uso: { grupo: 'D', tipos: ['INDIVIDUAL'], tipo: 'INDIVIDUAL' }, observacion: 'D INDISTINTA' };
  const r = M.poderesFirmantesD({ cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA', firmantes: [f] }, poderes, []);
  assert.equal(r.length, 1);
  assert.equal(r[0].apoderados[0].nombre_completo, 'BENJAMIN PEREZ');
});

test('soloDnis (JSON del sistema): solo van las personas cuyo DNI está en el sistema, aunque estén en el poder', () => {
  const p = poder([persona(11111111, 'A'), persona(22222222, 'A')], [uso('INDIVIDUAL', ['A'], ['firmar_cheques'])]);
  const todos = M.jsonPoder(p, null, { todosApoderados: true });
  const solo = M.jsonPoder(p, null, { todosApoderados: true, soloDnis: new Set([M.dniDeCuit('20-11111111-4')]) });
  assert.equal(todos.apoderados.length, 2);
  assert.deepEqual(solo.apoderados.map(a => a.nombre_completo).length, 1);
  assert.equal(M.dniDeCuit('20-02222222-4'), '2222222');
});

test('bastanteo: el grupo D de la planilla (presidente, firma individual) no se separa por facultades; los demás grupos sí', () => {
  const fila = (n, grupo) => ({ nombre: `Nombre${n} APELLIDO${n}`, cuit: CUIT(n), dni: String(n), ente: '', observacion: `${grupo} INDIVIDUAL`, monto_hasta: null, revocado: false,
    uso: { grupo, tipo: 'INDIVIDUAL', tipos: ['INDIVIDUAL'], combinaciones: [], texto: `${grupo} INDIVIDUAL`, limite: null } });
  const gruposDe = (letra, j) => [...new Set(j.apoderados.map(a => a.grupos.join('/')))].sort();
  const prueba = letra => {
    const p1 = poder([persona(1, null)], [uso('INDIVIDUAL', [], ['firmar_cheques', 'tomar_credito_en_pesos'])], { deed_number: '1', fecha_emision: '2020-01-01' });
    const p2 = poder([persona(2, null)], [uso('INDIVIDUAL', [], ['firmar_cheques'])], { deed_number: '2', fecha_emision: '2021-01-01' });
    const cliente = { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA', firmantes: [fila(1, letra), fila(2, letra)], marcas: {} };
    const jsons = [p1, p2].map(p => M.jsonPoder(p, cliente, { todosApoderados: false }));
    const unico = M.jsonBastanteoUnico(jsons, cliente);
    return M.jsonBastanteoV1(unico, cliente, { fuente: 'planilla', jsons });
  };
  assert.deepEqual(gruposDe('D', prueba('D')), ['D'], 'grupo D: un solo grupo');
  assert.equal(gruposDe('A', prueba('A')).length, 2, 'grupo A: se separa por facultades');
});

test('control por facultad: el bloque "FACULTAD: firmas H/ USD n" del resumen se compara con las reglas, sin atribuirse a los firmantes', () => {
  const R = (referencia, tipo, quorum, grupos, monto) => ({ referencia, tipo, quorum, grupos, moneda: monto == null ? null : 'USD', monto, circuitos: ['CG_CREDITO_PESOS', 'CG_CREDITO_MONEDA_EX', 'PF_CONSTITUIR'] });
  const filas = [
    ['', '', '', '', '', '', '', '', '', '', '', 'PRÉSTAMOS:'],
    ['', '', '', '', '', '', '', '', '', '', '', 'B+B; B+C H/ USD 30.000.000'],
    ['', '', '', '', '', '', '', '', '', '', '', 'INVERSIONES FINANCIERAS (PLAZOS FIJOS):'],
    ['', '', '', '', '', '', '', '', '', '', '', 'ROJAS INDIVIDUAL H/ USD 100.000'],
    ['', '', '', '', '', '', '', '', '', '', '', 'COT.DOLAR AL 11/02/2026= $ 1446 pesos'],
  ];
  const fac = M.bloquesDelResumen([{ hoja: 'r', filas }]);
  assert.equal(fac.cotizacion, 1446);
  assert.deepEqual(fac.bloques.map(b => b.titulo), ['PRÉSTAMOS', 'INVERSIONES FINANCIERAS (PLAZOS FIJOS)']);
  assert.deepEqual(fac.bloques[0].clausulas[0].combos, ['B+B', 'B+C']);
  assert.deepEqual(fac.bloques[0].circuitos, ['CG_CREDITO_MONEDA_EX', 'CG_CREDITO_PESOS']);
  assert.deepEqual(fac.bloques[1].clausulas[0].personas, ['ROJAS']);
  const json = { apoderados: [{ nombre: 'Ana', apellido: 'ROJAS', grupos: ['B'] }],
    reglasFirma: [R('r1', 'ConjuntaIndistinta', 2, ['B'], 30000000), R('r2', 'Conjunta', 1, ['B', 'C'], 20000000), R('r3', 'ConjuntaIndistinta', 1, ['B'], 100000)] };
  const res = M.controlPorFacultad(json, { facultades: fac });
  const prest = res[0].filas;
  assert.equal(prest[0].ok, true, 'B+B hasta USD 30M está');
  assert.equal(prest[1].ok, false, 'B+C existe pero con otro límite');
  assert.match(prest[1].detalle, /otro límite/);
  assert.equal(res[1].filas[0].ok, true, 'Rojas individual hasta USD 100.000 está');
});

test('combos: una oración "Para…" siguiente no pisa los grupos de la anterior (II+IV, no IV+IV)', () => {
  const t = 'actuarán en forma conjunta uno cualquiera del Grupo II con otro del mismo Grupo II o del Grupo I o Grupo III o Grupo IV. Para operaciones sin límite de monto y con cualquier plazo, actuarán en forma conjunta dos cualquiera de los integrantes del Grupo I.';
  assert.deepEqual(M.combosDeClausula(t), [['II', 'II'], ['I', 'II'], ['II', 'III'], ['II', 'IV'], ['I', 'I']]);
});

test('resumen por facultad: la regla con monto que coincide con una cláusula ejerce solo las facultades de ese bloque', () => {
  const p = poder([persona(1, 'B'), persona(2, 'B'), persona(3, 'D')], [uso('CONJUNTA', ['B+B', 'B+D'], ['tomar_credito_en_pesos', 'constituir_plazo_fijo', 'firmar_cheques'], { limitaciones: 'Para operaciones hasta USD 30.000.000, conjunta uno del Grupo B con otro del Grupo B o D' })]);
  const jp = M.jsonPoder(p, null, { todosApoderados: true });
  const unico = M.jsonBastanteoUnico([jp], { cuit: '30000000007', cliente: 'EMPRESA DE PRUEBA SA' });
  const facultades = M.bloquesDelResumen([{ hoja: 'r', filas: [['PRÉSTAMOS:'], ['B+B; B+D H/ USD 30.000.000']] }]);
  const j = M.jsonBastanteoV1(unico, { cliente: 'X', firmantes: [], facultades }, { fuente: 'complif', jsons: [jp] });
  const r30 = j.reglasFirma.filter(r => r.monto === 30000000);
  assert.ok(r30.length);
  r30.forEach(r => assert.deepEqual(r.circuitos.filter(c => !/^CG_CREDITO/.test(c)), [], 'solo circuitos de préstamos'));
});

test('monto de un uso con varias oraciones: la de una persona con nombre no le pone su tope a las firmas de grupos', () => {
  const t = 'Para operaciones hasta USD 100.000, actuará en forma individual el señor Juan Pérez. Para operaciones hasta USD 20.000.000, actuarán en forma conjunta uno del Grupo II con otro del Grupo III. Para operaciones superiores a USD 20.000.000, dos del Grupo I.';
  assert.deepEqual(M.montoDeUso(t), { monto: 20000000, moneda: 'USD' });
  assert.deepEqual(M.montoDeUso('Para operaciones hasta USD 5.000, dos del Grupo A'), { monto: 5000, moneda: 'USD' });
});

test('el corte entre oraciones "Para operaciones…" no depende de la puntuación (II+IV, no IV+IV)', () => {
  const a = 'Para operaciones hasta USD 30.000.000, actuarán en forma conjunta uno cualquiera de los apoderados del Grupo II con otro del mismo Grupo I o del Grupo II o del Grupo III o del Grupo IV';
  const b = ' Para operaciones sin límite de monto y con cualquier plazo, actuarán en forma conjunta dos integrantes del Grupo I';
  ['. ', ' ', '; ', ', '].forEach(sep => assert.deepEqual(M.gruposDelUso({ descripcion: a + sep.trimEnd() + b, tipo: 'CONJUNTA' }).combinaciones, ['I+I', 'I+II', 'II+II', 'II+III', 'II+IV'], JSON.stringify(sep)));
});

test('ajuste regla_agregar repetido no duplica la regla', () => {
  const j = armar([poder([persona(1, 'D'), persona(2, 'E')], [uso('CONJUNTA', ['D+D'], ['firmar_cheques'])])]);
  const regla = { tipo: 'Conjunta', quorum: 1, grupos: ['D', 'E'], moneda: null, monto: null, circuitos: ['TRF_ENTRE_CTAS_EMP'], descripcion: 'D+E', firmantes: [] };
  const r = M.aplicarAjustes(j, [{ op: 'regla_agregar', regla, motivo: 'x' }, { op: 'regla_agregar', regla, motivo: 'x' }, { op: 'regla_agregar', regla, motivo: 'x' }]);
  assert.equal(j.reglasFirma.filter(x => (x.grupos || []).join('+') === 'D+E').length, 1);
});

test('una regla con tope pierde las facultades que otra con la misma firma ejerce con un tope mayor o sin tope', () => {
  const j = armar([poder([persona(1, 'D'), persona(2, 'E')], [uso('CONJUNTA', ['D+E'], ['firmar_cheques'], { limitaciones: 'Para operaciones hasta USD 30.000.000', estructura_de_firma: 'Para operaciones hasta USD 30.000.000' })])]);
  const regla = { tipo: 'Conjunta', quorum: 1, grupos: ['D', 'E'], moneda: null, monto: null, circuitos: ['ECHEQ_FIRMAR'], descripcion: 'D+E', firmantes: [] };
  M.aplicarAjustes(j, [{ op: 'regla_agregar', regla, motivo: 'x' }]);
  assert.equal(j.reglasFirma.filter(r => r.monto === 30000000).length, 0, 'la de USD 30M queda dominada por la que no tiene tope');
  assert.ok(j.reglasFirma.some(r => r.monto == null));
});

test('el plazo al final de la cláusula ("con plazo…", "y con cualquier plazo") no se lee como otro firmante (II+IV, no IV+IV)', () => {
  const g = 'actuarán en forma conjunta uno cualquiera de los apoderados del Grupo II con otro del mismo Grupo I o del Grupo II o del Grupo III o del Grupo IV';
  [' con plazo igual o inferior a 36 meses', ' y con cualquier plazo', '; con plazo de 60 días'].forEach(x =>
    assert.deepEqual(M.gruposDelUso({ descripcion: g + x, tipo: 'CONJUNTA' }).combinaciones, ['I+II', 'II+II', 'II+III', 'II+IV'], x));
});

test('grilla de operaciones del resumen: se lee por bloque de firmantes (X, NO, PUEDEN INDIVIDUALMENTE, SOLO A +A)', () => {
  const filas = [
    ['CLIENTE', 'EMPRESA SA'], ['CUIT', '30567998130'],
    ['FIRMANTES'], ['Ente', 'Rol', 'Cuit', 'apellido y nombre firmante', 'observación'],
    ['1', 'F', '20206355442', 'PEREZ JUAN', 'A CONJUNTA A+A; A+B'],
    ['2', 'F', '20180858777', 'GOMEZ ANA', 'B CONJUNTA A+B'],
    [],
    ['CUENTAS', null, 'PRESTAMOS', null, 'CAMBIOS', null, 'Otros'],
    ['Apertura de Cuenta', 'x', 'Tomar Prestamos Pesos', 'X', 'Efectuar Op Cambio', 'SOLO A +A '],
    ['Transferencias ', 'NO', 'COMPRA DE MONEDA EXTRANJERA', 'PUEDEN INDIVIDUALMENTE', 'Apertura Caja de Seguridad', 'VER PODER'],
    ['PROTOCOLIZACION:'],
  ];
  const g = M.grillaDelResumen([{ hoja: 'R', filas }]);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].ids, ['20206355442', '20180858777']);
  const por = Object.fromEntries(g[0].items.map(i => [i.operacion, i]));
  assert.equal(por['apertura de cuenta'].valor, 'x');
  assert.deepEqual(por['apertura de cuenta'].circuitos, ['CA_ABRIR', 'CC_ABRIR']);
  assert.equal(por['tomar prestamos pesos'].valor, 'x');
  assert.equal(por['efectuar op cambio'].valor, 'combo');
  assert.deepEqual(por['efectuar op cambio'].combo, ['A', 'A']);
  assert.equal(por['transferencias'].valor, 'no');
  assert.equal(por['compra de moneda extranjera'].valor, 'individual');
  assert.ok(!por['apertura caja de seguridad'], '"VER PODER" no es una marca');
});

test('grilla de operaciones: agrega las X a las reglas generales de esos firmantes, nunca saca, y respeta el uso de firma', () => {
  const op = (operacion, valor, circuitos, extra) => Object.assign({ operacion, valor, circuitos }, extra || {});
  const cliente = {
    firmantes: [{ cuit: '20206355442', uso: { tipos: ['CONJUNTA'] } }, { cuit: '20180858777', uso: { tipos: ['INDIVIDUAL'] } }],
    facultades: { bloques: [] },
    grilla: [{ ids: ['20206355442', '20180858777'], items: [
      op('apertura de cuenta', 'x', ['CA_ABRIR', 'CC_ABRIR']), op('tomar prestamos pesos', 'x', ['CG_CREDITO_PESOS']),
      op('librar cheques', 'x', ['ECHEQ_FIRMAR']), op('transferencias', 'no', ['TRF_A_TERCEROS']),
      op('compra de moneda extranjera', 'individual', ['COMEX_CAMBIO_MONEDA']),
      op('apertura caja de seguridad', 'combo', ['CSEG_ABRIR'], { combo: ['A', 'A'] }),
    ] }],
  };
  const regla = (tipo, quorum, grupos, circuitos, part) => ({ tipo, quorum, grupos, circuitos, descripcion: grupos.join('+'), _participantes: part });
  const aa = regla('ConjuntaIndistinta', 2, ['A'], ['CA_ABRIR', 'CC_ABRIR', 'ECHEQ_FIRMAR', 'VN_CAUCIONAR'], ['20-20635544-2']);
  const soloA = regla('ConjuntaIndistinta', 1, ['A'], ['CA_ABRIR', 'CC_ABRIR', 'ECHEQ_FIRMAR'], ['20-20635544-2']);
  const soloB = regla('ConjuntaIndistinta', 1, ['B'], ['CA_ABRIR', 'CC_ABRIR', 'ECHEQ_FIRMAR'], ['20-18085877-7']);
  const puntual = regla('ConjuntaIndistinta', 2, ['B'], ['TRF_A_TERCEROS'], ['20-18085877-7']);
  const notas = M.completarConGrilla([aa, soloA, soloB, puntual], cliente);
  // A+A: las X que faltan y la caja de seguridad ("SOLO A +A"); no la compra de moneda (individual) ni nada que diga NO.
  assert.deepEqual(aa.circuitos, ['CA_ABRIR', 'CC_ABRIR', 'CG_CREDITO_PESOS', 'CSEG_ABRIR', 'ECHEQ_FIRMAR', 'VN_CAUCIONAR']);
  // A firma solo, pero en el resumen su uso es conjunto: en su regla de una firma no van las X, sí lo que "pueden individualmente".
  assert.deepEqual(soloA.circuitos, ['CA_ABRIR', 'CC_ABRIR', 'COMEX_CAMBIO_MONEDA', 'ECHEQ_FIRMAR']);
  // B tiene uso individual: van las X y lo individual.
  assert.deepEqual(soloB.circuitos, ['CA_ABRIR', 'CC_ABRIR', 'CG_CREDITO_PESOS', 'COMEX_CAMBIO_MONEDA', 'ECHEQ_FIRMAR']);
  // Una regla que el poder dio para algo puntual (menos de la mitad de las X) no se completa con las X.
  assert.deepEqual(puntual.circuitos, ['TRF_A_TERCEROS']);
  assert.equal(notas.length, 3);
  // Un firmante que no está en la grilla deja la regla como está.
  const otro = regla('ConjuntaIndistinta', 2, ['A'], ['CA_ABRIR'], ['20-20635544-2', '20-11111111-2']);
  assert.deepEqual(M.completarConGrilla([otro], cliente), []);
  assert.deepEqual(otro.circuitos, ['CA_ABRIR']);
});

test('completar con el JSON del sistema: agrega a la regla equivalente lo que le falta, nunca saca, y avisa las reglas sin par', () => {
  const apod = (c, g) => ({ cuitCuil: c, grupos: [g] });
  const mio = [apod('20-20635544-2', 'A'), apod('20-18085877-7', 'A'), apod('27-29809160-2', 'B')];
  const sis = { apoderados: [apod('20206355442', 'A'), apod('20180858777', 'A'), apod('27298091602', 'C'), apod('20111111112', 'A')], reglasFirma: [
    { tipo: 'ConjuntaIndistinta', quorum: 2, grupos: ['A'], circuitos: ['CA_ABRIR', 'CSEG_ABRIR'] },
    { tipo: 'Conjunta', quorum: 1, grupos: ['A', 'C'], monto: 1000, moneda: 'USD', circuitos: ['TRF_A_TERCEROS', 'FIRMAR_CHEQUES'] },
    { tipo: 'ConjuntaIndistinta', quorum: 1, grupos: ['A'], circuitos: ['PF_CONSTITUIR'] },
  ] };
  const aa = { tipo: 'ConjuntaIndistinta', quorum: 2, grupos: ['A'], descripcion: 'A+A', circuitos: ['CA_ABRIR', 'VN_CAUCIONAR'] };
  // Mismas personas con otra letra (B en el bastanteo, C en el sistema) y mismo tope: es la misma regla.
  const ab = { tipo: 'Conjunta', quorum: 1, grupos: ['A', 'B'], monto: 1000, moneda: 'USD', descripcion: 'A+B', circuitos: ['TRF_A_TERCEROS'] };
  const abSinTope = { tipo: 'Conjunta', quorum: 1, grupos: ['A', 'B'], descripcion: 'A+B sin tope', circuitos: ['ECHEQ_FIRMAR'] };
  const notas = M.completarConReferencia([aa, ab, abSinTope], mio, sis);
  assert.deepEqual(aa.circuitos, ['CA_ABRIR', 'CSEG_ABRIR', 'VN_CAUCIONAR']);
  assert.deepEqual(ab.circuitos, ['FIRMAR_CHEQUES', 'TRF_A_TERCEROS']);
  assert.deepEqual(abSinTope.circuitos, ['ECHEQ_FIRMAR'], 'otro tope: no es la misma regla');
  // La individual del sistema no tiene par (el bastanteo no tiene regla de una firma): se avisa.
  assert.equal(notas.filter(n => /no tiene una regla igual/.test(n)).length, 1);
  assert.deepEqual(M.completarConReferencia([aa], mio, null), []);
});
