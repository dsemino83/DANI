const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../motor.js');

const fila = (o) => Object.assign({ 'Fiduciante': 'ACME SA', 'Fideicomiso': 'ACME 1', 'Serie': '1', 'FideicomisoId': '100', 'Nro crédito': 10, 'Cuota': 1, 'CUIT deudor': '20111111112',
  'Vencimiento': '2026-12-31T00:00:00', 'Estado Id': '0', 'Estado': 'Normal', 'Saldo capital': 100, 'Saldo de deuda': 120 }, o);

test('cuotas en días no hábiles: día de la semana y motivo (Sábado, Domingo o Feriado)', () => {
  assert.equal(M.filaNoHabil(fila({ Vencimiento: '2026-12-26T00:00:00' }))['Día'], 'Sábado');
  assert.equal(M.filaNoHabil(fila({ Vencimiento: '2026-12-27T00:00:00' }))['Día'], 'Domingo');
  const fer = M.filaNoHabil(fila({ Vencimiento: '2026-12-25T00:00:00' }));
  assert.equal(fer['Día'], 'Feriado');
  assert.equal(fer['Día de la semana'], 'Viernes');
  assert.equal(fer['Vencimiento'], '2026-12-25');
  assert.equal(M.filaNoHabil(fila({ Vencimiento: 'x' })), null);
});

test('cuotas en días no hábiles: una hoja por fiduciante y resumen', () => {
  const r = M.armarCuotasNoHabiles([
    { fiduciante: 'ZETA / SA: [1]', filas: [fila({ Fiduciante: 'ZETA', Vencimiento: '2026-12-26T00:00:00', 'Saldo capital': 50 })] },
    { fiduciante: 'ACME SA', filas: [fila({ 'Nro crédito': 2, Vencimiento: '2027-01-02T00:00:00' }), fila({ 'Nro crédito': 1, Vencimiento: '2026-12-25T00:00:00' }), fila({ 'Nro crédito': 1, Cuota: 2, Vencimiento: '2026-12-25T00:00:00' })] },
    { fiduciante: 'VACIO', filas: [] },
  ]);
  assert.deepEqual(r.hojas.map(h => h.nombre), ['ACME SA', 'ZETA SA 1']);
  assert.ok(r.hojas.every(h => h.nombre.length <= 31 && !/[\\\/?*\[\]:]/.test(h.nombre)));
  assert.deepEqual(r.hojas[0].filas.map(f => f['Día']), ['Feriado', 'Feriado', 'Sábado']);
  assert.deepEqual(r.hojas[0].filas.map(f => f['Nro crédito']), [1, 1, 2]);
  assert.equal(r.resumen.length, 2);
  assert.deepEqual([r.resumen[0]['Cuotas'], r.resumen[0]['Créditos'], r.resumen[0]['Feriado'], r.resumen[0]['Sábado']], [3, 2, 2, 1]);
  assert.ok(r.hojas[0].encabezados.includes('Día de la semana') && r.hojas[0].encabezados.includes('Saldo capital'));
});

test('cuotas en días no hábiles: la consulta pide por fecha y excluye pagas y bajas', () => {
  const d = M.daxCuotasNoHabiles({ fiduciante: 'A "B" SA', fechas: ['2027-03-20', '2027-03-21'] });
  assert.ok(/"Paga Parcial"/.test(d) && /"baja"/.test(d));
  assert.ok(d.includes('"A ""B"" SA"'));
  assert.ok(/IN \{ DATE \( 2027, 3, 20 \), DATE \( 2027, 3, 21 \) \}/.test(d));
  assert.ok(!/DiaEsHabil/.test(d));
  assert.throws(() => M.daxCuotasNoHabiles({ fiduciante: 'X' }));
  assert.ok(/ElPeriodo = DATE \( 2026, 11, 30 \)/.test(M.daxCuotasNoHabiles({ periodo: '2026-11-30', fechas: ['2027-03-20'] })));
});

test('feriados de Argentina: fijos, Pascua y trasladables', () => {
  const f27 = M.feriadosArgentina(2027), f26 = M.feriadosArgentina(2026);
  ['2027-01-01', '2027-02-08', '2027-02-09', '2027-03-24', '2027-03-26', '2027-04-02', '2027-05-25', '2027-06-21', '2027-08-16', '2027-10-11', '2027-12-08'].forEach(x => assert.ok(f27.includes(x), x));
  ['2026-02-16', '2026-04-03', '2026-06-15', '2026-08-17', '2026-10-12', '2026-11-23'].forEach(x => assert.ok(f26.includes(x), x));
});

test('cuotas en días no hábiles: el plan usa sábados, domingos, feriados propios y del modelo, y arma grupos', () => {
  const conteos = [
    { Ente: 'A', CuotaFechaVencimientoId: '2027-03-20T00:00:00', xCuotas: 4000 },   // sábado
    { Ente: 'A', CuotaFechaVencimientoId: '2027-03-21T00:00:00', xCuotas: 4000 },   // domingo
    { Ente: 'A', CuotaFechaVencimientoId: '2027-03-22T00:00:00', xCuotas: 50 },     // lunes hábil
    { Ente: 'A', CuotaFechaVencimientoId: '2027-03-24T00:00:00', xCuotas: 7 },      // feriado
    { Ente: 'A', CuotaFechaVencimientoId: '2026-11-06T00:00:00', xCuotas: 3 },      // puente del modelo
    { Ente: 'A', CuotaFechaVencimientoId: '2026-11-09T00:00:00', xCuotas: 9 },      // excluida
    { Ente: 'B', CuotaFechaVencimientoId: '2027-03-23T00:00:00', xCuotas: 5 },      // martes hábil
  ];
  const plan = M.planCuotasNoHabiles(conteos, { maxFilas: 5000, excluir: ['2026-11-09'], feriadosExtra: ['2026-11-06', '2026-11-09'] });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].fiduciante, 'A');
  assert.equal(plan[0].cuotas, 3 + 4000 + 4000 + 7);
  assert.deepEqual(plan[0].grupos, [['2026-11-06', '2027-03-20'], ['2027-03-21', '2027-03-24']]);
  assert.deepEqual(M.planCuotasNoHabiles([]), []);
});
