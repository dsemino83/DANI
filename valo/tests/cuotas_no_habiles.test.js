const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../motor.js');

const fila = (o) => Object.assign({ 'Fiduciante': 'ACME SA', 'Fideicomiso': 'ACME 1', 'Serie': '1', 'FideicomisoId': '100', 'Nro crédito': 10, 'Cuota': 1, 'CUIT deudor': '20111111112',
  'Vencimiento': '2026-12-31T00:00:00', 'Día hábil (modelo)': 'NO', 'Estado Id': '0', 'Estado': 'Normal', 'Saldo capital': 100, 'Saldo de deuda': 120 }, o);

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

test('cuotas en días no hábiles: la consulta excluye pagas y bajas y filtra el calendario del modelo', () => {
  const d = M.daxCuotasNoHabiles({ fiduciante: 'A "B" SA' });
  assert.ok(/DiaEsHabil\] = "NO"/.test(d) && /"Paga Parcial"/.test(d) && /"baja"/.test(d));
  assert.ok(d.includes('"A ""B"" SA"'));
  assert.ok(!/ElPeriodo = DATE/.test(d));
  assert.ok(/ElPeriodo = DATE \( 2026, 11, 30 \)/.test(M.daxCuotasNoHabiles({ periodo: '2026-11-30' })));
  assert.ok(/Fiduciante'\[Ente\]/.test(M.daxFiduciantesNoHabiles()));
});

test('cuotas en días no hábiles: fechas excluidas', () => {
  const d = M.daxCuotasNoHabiles({ excluir: ['2026-11-09', '2026-11-10', 'x'] });
  assert.ok(/NOT \( 'fctFideicomisoCuotaSaldo'\[CuotaFechaVencimientoId\] IN \{ DATE \( 2026, 11, 9 \), DATE \( 2026, 11, 10 \) \} \)/.test(d));
  assert.ok(!/ IN \{/.test(M.daxFiduciantesNoHabiles()));
});
