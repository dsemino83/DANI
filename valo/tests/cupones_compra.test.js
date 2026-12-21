const test = require('node:test'); const assert = require('node:assert');
const M = require('../motor.js');
const enc = ['Fondo', 'Moneda', 'Descripción', 'Banco', 'Vencimiento', 'Fecha', 'Importe Nominal', 'Importe Actual', 'Compra', 'Compra', 'Tasa'];
test('cupones: se excluyen las filas con la fecha igual a la fecha de compra', () => {
  const filas = [enc,
    ['MELIFCIC', 'ARS', 'x', 'BANCO A', '15/12/2026', '01/12/2026', 100, 90, '01/12/2026', 30.1, 30.1],
    ['MELIFCIC', 'ARS', 'x', 'BANCO A', '15/01/2027', '01/12/2026', 200, 180, '30/11/2026', 30.2, 30.2],
    ['MELIFCIC', 'ARS', 'x', 'BANCO B', '15/02/2027', new Date(2026, 11, 1), 50, 40, new Date(2026, 11, 1), 31, 31]];
  const r = M.leerReporteCupones(filas, 'MELIFCIC');
  assert.strictEqual(r.excluidos, 2);
  assert.strictEqual(r.cheques, 1);
  assert.strictEqual(r.total, 180);
  assert.deepStrictEqual(r.grupos.map(g => g.banco), ['BANCO A']);
});
test('cupones: sin columna de fecha de compra no se excluye nada', () => {
  const filas = [['Fondo', 'Moneda', 'Descripción', 'Banco', 'Vencimiento', 'Fecha', 'Importe Nominal', 'Importe Actual'],
    ['MELIFCIC', 'ARS', 'x', 'BANCO A', '15/12/2026', '01/12/2026', 100, 90]];
  const r = M.leerReporteCupones(filas, 'MELIFCIC');
  assert.strictEqual(r.cheques, 1); assert.strictEqual(r.excluidos, 0);
});
test('cupones: encabezado de dos filas (Compra / Fecha Concertación)', () => {
  const filas = [['Reporte', null], ['Fondo', 'Moneda', 'Cheque', 'Cheque', 'Cheque', 'Fecha', 'Moneda Cheque', 'Moneda Cheque', 'Compra', 'Compra', 'Tasa'],
    ['Nombre', 'Descripción', 'Descripción', 'Banco', 'Fecha de Vencimiento', null, 'Importe Nominal', 'Importe Actual', 'Fecha Concertación', 'Tasa de Descuento', null],
    ['MELIFCIC', 'Pesos', 'X', 'BANCO A', '15/12/2026', '01/12/2026', 100, 90, '01/12/2026', 30.1, 30.1],
    ['MELIFCIC', 'Pesos', 'Y', 'BANCO A', '15/12/2026', '01/12/2026', 200, 180, '12/06/2026', 30.1, 30.1]];
  const r = M.leerReporteCupones(filas, 'MELIFCIC');
  assert.strictEqual(r.excluidos, 1); assert.strictEqual(r.total, 180);
});
