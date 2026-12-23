'use strict';
// Carta de cesión (Anexo I) a partir de los archivos de cesión Cuotas y Créditos. Datos inventados.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../motor.js');

const CUOTAS = 'CUOTAS,ALTA,3,2,198,1111,30000000007,3000.50,3000.50,0,,,\n1,8,30500003193,17000001,1,2027/01/15,1000.25,1,1000.25,1000.25,0,,\n1,8,33999242109,14000001,1,2027/01/15,1500.00,1,1500.00,1500.00,0,,\n11,8,30500012516,93000001,1,2027/01/20,500.25,1,500.25,500.25,0,,\n';
const CREDITOS = 'CAP,TD,CAPADESC,INTADESC,,,,,,,,,,,,,,\nCREDITOS,ALTA,1,3,202701,2,2,198,1111,30000000007,3000.50,31.89,3000.50,0,,,,\n17000001,8,30500003193,Banco Uno,1000.25,1,0,0,1000.25,150127,150127,150127,1,1000.25,1,1000.25,1000.25,0\n';

test('cesión: lee los archivos de Cuotas y Créditos (totales, tasa, secuencia y fechas de cobro)', () => {
  const r = M.leerArchivosCesion(CUOTAS, CREDITOS);
  assert.deepEqual(r.errores, []);
  assert.equal(r.total, 3000.5);
  assert.equal(r.tasa, 28);
  assert.equal(r.secuencia, 2);
  assert.deepEqual(r.fechasPago.map(f => f.monto), [2500.25, 500.25]);
});

test('cesión: avisa si el total de la cabecera no coincide con el detalle', () => {
  const r = M.leerArchivosCesion(CUOTAS.replace('3000.50,3000.50', '9999.00,9999.00'), CREDITOS);
  assert.ok(r.errores.some(e => /no coincide con la suma del detalle/.test(e)));
});

test('cesión: la carta sigue el modelo del Anexo I, nombra los dos archivos por mail y no trae el punto f', () => {
  const r = M.leerArchivosCesion(CUOTAS, CREDITOS);
  const texto = M.textoCartaCesion(M.cartaCesion({ cedente: 'Empresa Cedente S.R.L.', alias: 'Cedente', fechaCarta: '2026-11-16', fechaPropuesta: '2026-11-10', fechaAceptacion: '2026-11-12',
    secuencia: r.secuencia, archivoCreditos: 'creditos_lote2', archivoCuotas: 'cuotas_lote2', total: r.total, tasa: r.tasa, contraprestacion: null, fechasPago: r.fechasPago }));
  assert.match(texto, /Ciudad de Buenos Aires, 16 de noviembre de 2026/);
  assert.match(texto, /Solicitud de Cesión de Créditos por Cupones N° 2/);
  assert.match(texto, /Empresa Cedente S\.R\.L\. \(“Cedente” o el “Cedente”\)|Empresa Cedente S\.R\.L\. \(“Cedente”/);
  assert.match(texto, /remitida por el Cedente al Banco en fecha 10 de noviembre del 2026, y aceptada por el Banco en fecha 12 de noviembre del 2026/);
  assert.match(texto, /archivos enviados vía mail denominados “creditos_lote2” y “cuotas_lote2”/);
  assert.match(texto, /por la suma de \$ 3\.000,50\./);
  assert.match(texto, /tasa de descuento de 28% TNA/);
  assert.match(texto, /\$ 2\.500,25 – Fecha 15 de enero del 2027/);
  assert.match(texto, /\$ 500,25 – Fecha 20 de enero del 2027/);
  assert.match(texto, /TOTAL \$ 3\.000,50/);
  assert.match(texto, /la suma de \$ \[●\] \(pesos argentinos \[●\]\)/);
  assert.ok(!/Autorizaci[oó]n/.test(texto), 'el punto f se eliminó');
});

test('cesión: con la contraprestación cargada la escribe en números y letras', () => {
  const texto = M.textoCartaCesion(M.cartaCesion({ cedente: 'X SA', fechaCarta: '2026-11-16', secuencia: 1, total: 100, tasa: 28.5, contraprestacion: 1234.5, fechasPago: [{ serial: 46372, monto: 100 }] }));
  assert.match(texto, /tasa de descuento de 28,5% TNA/);
  assert.match(texto, /la suma de \$ 1\.234,50 \(pesos argentinos mil doscientos treinta y cuatro con 50\/100\)/);
});

test('cesión: el Word (.docx) es un ZIP válido con el texto de la carta', () => {
  const parrafos = M.cartaCesion({ cedente: 'Empresa & Cía <SA>', fechaCarta: '2026-11-16', secuencia: 1, total: 100, tasa: 28, fechasPago: [{ serial: 46372, monto: 100 }] });
  const zip = M.docxSimple(parrafos);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4B);
  const texto = Buffer.from(zip).toString('latin1');
  ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml'].forEach(n => assert.ok(texto.includes(n), n));
  assert.ok(Buffer.from(zip).toString('utf8').includes('Empresa &amp; Cía &lt;SA&gt;'), 'escapa los caracteres de XML');
  // CRC32 conocido ("123456789" = CBF43926)
  assert.equal(M.crc32(Buffer.from('123456789')), 0xCBF43926);
});

test('cesión: los datos de un lote recién generado (generarCuotas) alimentan la carta', () => {
  const f = (y, m, d) => M.aFechaSerial(`${y}-${m}-${d}`);
  const reporte = [
    { COD_BANCO: 17, NOMBRE_BANCO: 'Banco Uno', FECHA_VENCIMIENTO: f(2027, 1, 15), MONTO: 1000.25 },
    { COD_BANCO: 17, NOMBRE_BANCO: 'Banco Uno', FECHA_VENCIMIENTO: f(2027, 1, 15), MONTO: 500 },
    { COD_BANCO: 14, NOMBRE_BANCO: 'Banco Dos', FECHA_VENCIMIENTO: f(2027, 1, 20), MONTO: 250.5 },
  ];
  const bancos = [{ codigo: 17, nombre: 'Banco Uno', cuit: '30500003193', sucursal: 1, codCredito: '17' }, { codigo: 14, nombre: 'Banco Dos', cuit: '33999242109', sucursal: 1, codCredito: '14' }];
  const params = { tipoAccion: 'Alta', secuencia: 3, lote: 3, periodo: 202701, tasa: 30, negocio: '1111', cedente: '30000000007' };
  const cuotas = M.generarCuotas(reporte, bancos, params, new Date(2026, 10, 16));
  const d = M.datosCartaDesdeLote(cuotas, params);
  assert.equal(d.total, 1750.75);
  assert.deepEqual(d.fechasPago.map(x => x.monto), [1500.25, 250.5]);
  const texto = M.textoCartaCesion(M.cartaCesion(Object.assign({ cedente: 'Empresa SA', fechaCarta: '2026-11-16', archivoCreditos: 'creditos_lote3', archivoCuotas: 'cuotas_lote3' }, d)));
  assert.match(texto, /Cupones N° 3/);
  assert.match(texto, /\$ 1\.500,25 – Fecha 15 de enero del 2027/);
  assert.match(texto, /TOTAL \$ 1\.750,75/);
  assert.match(texto, /tasa de descuento de 30% TNA/);
});

test('cesión: precio neto de impuestos replica el modelo de desembolso (TNA 29,5%, liquidación 22/10/2026)', () => {
  // Valores del modelo "VA Precio Cesión": 41 vencimientos, total 379.627.812,28.
  const vtos = [['2026-10-26', 24920379.24], ['2026-10-27', 4343142.86], ['2026-10-28', 11419467.75], ['2026-10-29', 5819725.66], ['2026-10-30', 18222496.2],
    ['2026-11-02', 5623202.62], ['2026-11-03', 3936163.65], ['2026-11-04', 11472111.15], ['2026-11-05', 5675462.95], ['2026-11-11', 36697660.72],
    ['2026-11-12', 4412091.21], ['2026-11-13', 18243475.97], ['2026-11-16', 5466585.84], ['2026-11-17', 6927776.9], ['2026-11-18', 9469866.91],
    ['2026-11-19', 5228918.89], ['2026-11-24', 15224523.81], ['2026-11-25', 4755136.74], ['2026-11-26', 6298341.83], ['2026-11-27', 6469856.77],
    ['2026-11-30', 7557422.65], ['2026-12-01', 11788212.2], ['2026-12-02', 8273566.96], ['2026-12-03', 8359925.82], ['2026-12-04', 10695173.46],
    ['2026-12-09', 19123167.81], ['2026-12-10', 6052994.53], ['2026-12-11', 7662654.32], ['2026-12-14', 7845603.35], ['2026-12-15', 10798147.62],
    ['2026-12-16', 3939760.56], ['2026-12-17', 5896064.49], ['2026-12-18', 5173365.65], ['2026-12-21', 9339733.52], ['2026-12-22', 10795556.7],
    ['2026-12-23', 6143594.53], ['2026-12-24', 6622280.56], ['2026-12-28', 9515791.97], ['2026-12-29', 3814452.28], ['2026-12-30', 3504999.27],
    ['2026-12-31', 6098956.36]].map(([fecha, monto]) => ({ fecha, monto }));
  const r = M.precioCesionNeto(vtos, { tasa: 29.5, liquidacion: '2026-10-22' });
  assert.equal(r.tea, 0.3384);
  assert.equal(r.total, 379627812.28);
  assert.equal(r.precio, 369654925.06);
  assert.equal(r.intereses, 9972887.22);
  assert.equal(r.sellos, 415261.58);
  assert.equal(r.neto, 367943188.14);
  assert.equal(M.precioCesionNeto(vtos, { tasa: null, liquidacion: '2026-10-22' }), null);
});

test('padrón de IIBB: indexa el TXT por bytes, busca por CUIT y valida la vigencia', () => {
  const lineas = ['27102026;01112026;30112026;30000000007;D;S;N;3,00;2,50;00;00;EMPRESA UNO SA',
    '27102026;01112026;30112026;20111111112;C;S;N;0,00;0,00;00;00;',
    '27102026;01112026;30112026;30999999991;D;S;N;10,5;1,00;00;00;PRUEBA Ñ SRL', // fuera de orden a propósito
    '27102026;01112026;30112026;30500000003;D;S;N;1,50;1,50;00;00;OTRA SA',
    'línea rota', '27102026;01112026;30112026;123;D;S;N;1,00;1,00;00;00;CUIT CORTO'];
  const bytes = new Uint8Array(Buffer.from(lineas.join('\r\n') + '\r\n', 'latin1'));
  const ind = M.indexarPadronAlicuotas(bytes);
  assert.equal(ind.filas, 4);
  assert.equal(ind.omitidas, 2);
  assert.deepEqual([ind.publicacion, ind.desde, ind.hasta], ['2026-10-27', '2026-11-01', '2026-11-30']);
  assert.equal(M.buscarEnPadron(ind, '30-00000000-7').percepcion, 3);
  assert.equal(M.buscarEnPadron(ind, '30000000007').retencion, 2.5);
  assert.equal(M.buscarEnPadron(ind, '30999999991').percepcion, 10.5);
  assert.equal(M.buscarEnPadron(ind, '20111111112').percepcion, 0);
  assert.equal(M.buscarEnPadron(ind, '30111111111'), null);
  assert.equal(M.alicuotaPercepcionIIBB(ind, '30000000007', '2026-11-15').estado, 'ok');
  assert.equal(M.alicuotaPercepcionIIBB(ind, '30000000007', '2026-12-15').estado, 'fuera-de-vigencia');
  assert.equal(M.alicuotaPercepcionIIBB(ind, '30111111111', '2026-11-15').estado, 'no-figura');
  assert.equal(M.alicuotaPercepcionIIBB(ind, '', '2026-11-15').estado, 'sin-cuit');
  assert.equal(M.alicuotaPercepcionIIBB(null, '30000000007', '2026-11-15').estado, 'sin-padron');
});

test('cesión: la percepción de IIBB del desembolso usa la alícuota del padrón', () => {
  const pagos = [{ fecha: '2026-12-16', monto: 1000000 }];
  const con1 = M.precioCesionNeto(pagos, { tasa: 28, liquidacion: '2026-11-13', iibbPct: 0.01 });
  const con3 = M.precioCesionNeto(pagos, { tasa: 28, liquidacion: '2026-11-13', iibbPct: 0.03 });
  assert.ok(con3.iibb > con1.iibb && Math.abs(con3.iibb - con1.intereses * 0.03) < 0.01);
  assert.ok(con3.neto < con1.neto);
});

test('cesión: la tasa del archivo de Créditos va en TEA (28% TNA = 31,89% TEA) y la carta la lee de vuelta como TNA', () => {
  assert.equal(M.tnaATea(28), 31.89);
  assert.equal(M.tnaATea(29.5), 33.84);
  for (const t of [0, 5, 12.5, 28, 28.5, 33.33, 45.75, 60, 80]) assert.equal(M.teaATna(M.tnaATea(t)), t, 'ida y vuelta de ' + t);
  const f = (y, m, d) => M.aFechaSerial(`${y}-${m}-${d}`);
  const reporte = [{ COD_BANCO: 17, NOMBRE_BANCO: 'Banco Uno', FECHA_VENCIMIENTO: f(2027, 1, 15), MONTO: 1000 }];
  const bancos = [{ codigo: 17, nombre: 'Banco Uno', cuit: '30500003193', sucursal: 1, codCredito: '17' }];
  const params = { tipoAccion: 'Alta', secuencia: 1, lote: 1, periodo: 202701, tasa: 28, negocio: '1111', cedente: '30000000007' };
  const cuotas = M.generarCuotas(reporte, bancos, params, new Date(2026, 10, 16));
  assert.equal(M.generarCreditos(cuotas, bancos, params).encabezado.tasa, 31.89);
});

// ---------------------------------------------------------------- varios archivos en un solo lote
test('lote con varios archivos: se unen las hojas del mismo formato y encabezados; lo que no coincide se avisa', () => {
  const enc = ['COD_BANCO', 'FECHA_VENCIMIENTO', 'MONTO'];
  const fila = (b, m) => [b, 46000, m];
  const arch = (nombre, filas, extra = []) => ({ nombre, crudas: [{ hoja: nombre.replace(/\.csv$/, ''), filas: [enc].concat(filas) }].concat(extra) });
  const a = arch('a.csv', [fila(7, 100), fila(7, 50)]), b = arch('b.csv', [fila(11, 25), fila(11, 5), []]), c = arch('c.csv', [fila(11, 1)]);
  c.crudas[0].filas[0] = ['OTRA', 'COSA', 'X'];   // sin el formato esperado: no se suma
  const r = M.fusionarHojas([a, b, c], h => M.detectarHoja(h.hoja, h.filas));
  assert.equal(r.crudas.length, 1);
  assert.equal(r.crudas[0].filas.length, 1 + 2 + 2, 'encabezado + 2 filas de a + 2 filas de b (la fila vacía no cuenta)');
  assert.deepEqual(r.detalle.map(d => [d.archivo, d.filas]), [['a.csv', 2], ['b.csv', 2], ['c.csv', 0]]);
  // El reporte armado sobre la hoja unida trae las filas de ambos archivos (un solo CSV y una sola carta).
  const det = M.detectarHoja('a', r.crudas[0].filas);
  const rep = M.armarReporte(r.crudas[0].filas, det, {});
  assert.equal(rep.length, 4);
  assert.equal(M.round2(rep.reduce((t, x) => t + x.MONTO, 0)), 180);
  // Encabezados distintos con el mismo formato: no se mezclan y se avisa.
  const d = arch('d.csv', [fila(9, 3)]); d.crudas[0].filas[0] = ['COD_BANCO', 'FECHA_VENCIMIENTO', 'MONTO', 'EXTRA'];
  const r2 = M.fusionarHojas([a, d], h => M.detectarHoja(h.hoja, h.filas));
  assert.equal(r2.crudas[0].filas.length, 3);
  assert.ok(r2.avisos.some(x => /d\.csv|d"/.test(x)), r2.avisos.join(' | '));
});

test('totales del lote: se suman en centavos enteros (sin el error de decimales de miles de filas) y GetNet elige la columna de la cuota', () => {
  // 0,1 + 0,2 repetido: con float se arrastra error; en centavos el total es exacto.
  const filas = Array.from({ length: 300000 }, (_, i) => (i % 2 ? 0.1 : 0.2));
  assert.equal(M.sumaCentavos(filas), 45000);
  // GetNet: el monto de la transacción es cuota × cuotas en cada fila → se suma la cuota.
  const enc = ['idt_transaction_identifier', 'dat_reconciliation_estimated_date', 'vlu_transaction_amount', 'cod_entidad_bancaria', 'num_installment_number', 'vlu_installment_amount'];
  const f = [enc].concat(Array.from({ length: 30 }, (_, i) => [i, 46000, 300, 7, 3, 100]));
  const det = M.detectarHoja('Hoja1', f);
  const c = M.columnaMontoGetnet(f, det, null);
  assert.equal(c.columna, 'vlu_installment_amount');
  assert.equal(c.totalCuota, 3000); assert.equal(c.totalTransaccion, 9000);
  // Si el archivo trae el Bruto de la conciliación, manda el que coincide con él (aunque sea el de la transacción).
  assert.equal(M.columnaMontoGetnet(f, det, 9000).columna, 'vlu_transaction_amount');
  assert.equal(M.columnaMontoGetnet(f, det, 3000).columna, 'vlu_installment_amount');
  // Compras de una sola cuota: ambas columnas son iguales, se mantiene la de siempre.
  const u = [enc].concat(Array.from({ length: 30 }, (_, i) => [i, 46000, 100, 7, 1, 100]));
  assert.equal(M.columnaMontoGetnet(u, M.detectarHoja('Hoja1', u), null).columna, 'vlu_transaction_amount');
});

test('carta sin generar los archivos: los datos salen del reporte y coinciden con los de las cuotas del lote', () => {
  const rep = [[7, 46001, 100.005], [7, 46001, 50.004], [7, 46002, 25], [11, 46001, 10.1], [11, 46003, 0.2], [11, 46003, 0.1], [null, 46001, 99], [7, null, 99]]
    .map(([b, f, m]) => ({ COD_BANCO: b, NOMBRE_BANCO: 'B' + b, MONTO: m, FECHA_VENCIMIENTO: f }));
  const bancos = [{ codigo: 7, sucursal: 1, cuit: '30500000001', nombre: 'A', codCredito: 7 }, { codigo: 11, sucursal: 2, cuit: '30500000002', nombre: 'B', codCredito: 11 }];
  const params = { tipoAccion: 'Alta', secuencia: 5, lote: 5, tasa: 28, negocio: '1', cedente: '30712345678', periodo: '202611' };
  const cuotas = M.generarCuotas(rep, bancos, params, new Date(2026, 10, 26));
  const dl = M.datosCartaDesdeLote(cuotas, { secuencia: 5, tasa: 28 });
  const dr = M.datosCartaDesdeReporte(rep, { secuencia: 5, tasa: 28 });
  assert.deepEqual(dr, dl);
  assert.equal(M.datosCartaDesdeReporte(rep, {}).tasa, null, 'sin tasa queda vacía, no 0');
});

test('carta modelo Getnet: emisores comprendidos = todos los bancos del archivo separados por comas; revolving a elección y por defecto NO', () => {
  const rep = [{ COD_BANCO: 7, NOMBRE_BANCO: 'banco galicia', MONTO: 1 }, { COD_BANCO: 11, NOMBRE_BANCO: 'BANCO NACION', MONTO: 1 }, { COD_BANCO: 7, NOMBRE_BANCO: 'BANCO GALICIA', MONTO: 2 }, { COD_BANCO: 20, NOMBRE_BANCO: '', MONTO: 1 }];
  const e = M.emisoresDeReporte(rep, [{ codigo: 11, nombre: 'Banco de la Nación Argentina' }, { codigo: 20, nombre: 'Santander' }]);
  assert.deepEqual(e, ['Banco de la Nación Argentina', 'banco galicia', 'Santander'], 'sin repetidos, nombre de la tabla si existe, en orden alfabético');
  const d = { modelo: 'getnet', fechaCarta: '2026-11-26', fechaOferta: '2026-03-02', secuencia: 3, total: 10, tasa: 28, fechasPago: [{ serial: 46001, monto: 10 }], emisores: e.join(', '), revolving: 'NO' };
  const txt = M.textoCartaCesion(M.cartaCesion(d));
  assert.ok(txt.includes('Emisores comprendidos — Banco de la Nación Argentina, banco galicia, Santander'), txt);
  assert.ok(txt.includes('Revolving — NO') && txt.includes('de fecha 2 de marzo de 2026'));
  assert.ok(M.textoCartaCesion(M.cartaCesion(Object.assign({}, d, { revolving: 'SI' }))).includes('Revolving — SI'));
  assert.ok(M.textoCartaCesion(M.cartaCesion(Object.assign({}, d, { revolving: '' }))).includes('Revolving — [SI/NO]'));
  // El modelo Anexo I sigue igual.
  assert.ok(M.textoCartaCesion(M.cartaCesion(Object.assign({}, d, { modelo: 'anexo1' }))).startsWith('Anexo I'));
});

test('carta Getnet: tasa con TEA, fecha corta, CBU y firmantes del modelo final', () => {
  const d = { modelo: 'getnet', cedente: 'Getnet Argentina S.A.U.', fechaCarta: '2026-10-22', fechaOferta: '2026-09-22', secuencia: 1, total: 10, tasa: 29.5, contraprestacion: 9, emisores: 'Visa', revolving: 'NO', cbu: '0720000720000003779868', firmantes: 'Ana Pérez, Apoderado', fechasPago: [{ serial: M.aFechaSerial('2026-10-26'), monto: 10 }] };
  const t = M.textoCartaCesion(M.cartaCesion(d));
  assert.ok(t.includes('29,50 % TNA (33,84 % TEA)') && t.includes('Fecha de Cesión — 22/10/2026') && t.includes('CBU 0720000720000003779868'), t);
  assert.ok(t.includes('Total'), t);
});

test('verificación NO COBIS: operación vigente y saldo cargado contra lo que informa la API', () => {
  const consultas = [
    { cliente: 728, http: 200, operaciones: [{ numeroOperacion: 18987, tipoCredito: 'CCASR', saldoCapital: 500000, fechaVencimiento: '30/11/2026' }, { numeroOperacion: 100, tipoCredito: 'OTRO', saldoCapital: 5 }] },
    { cliente: 729, http: 404, operaciones: [] },
    { cliente: 730, http: 500, error: 'boom' },
    { cliente: 731, http: 200, operaciones: [{ numeroOperacion: 7, tipoCredito: 'CCASR', saldoCapital: 100 }, { numeroOperacion: 8, tipoCredito: 'CCASR', saldoCapital: 250.5 }] },
  ];
  const r = M.compararOperacionesApi([
    { cliente: 728, saldo: 500000, numeroOp: 18987 },   // ok con número
    { cliente: 728, saldo: 499999.5, numeroOp: 18987 }, // saldo distinto
    { cliente: 728, saldo: 500000, numeroOp: 555 },     // no vigente
    { cliente: 728, saldo: 500000 },                    // sin número: toma las del tipo CCASR
    { cliente: 729, saldo: 10 },                        // 404: sin operaciones
    { cliente: 730, saldo: 10 },                        // error de la API
    { cliente: 731, saldo: 250.5 },                     // varias: la que coincide
    { cliente: 999, saldo: 1 },                         // no consultado
  ], consultas, 'CCASR');
  assert.deepEqual(r.map(x => x.estado), ['ok', 'saldo_distinto', 'no_vigente', 'ok', 'sin_vigentes', 'error', 'ok', 'sin_consulta']);
  assert.equal(r[1].diferencia, 0.5);
  // saldo cargado en 0: sin operación vigente coincide; con una operación de saldo > 0 no
  const z = M.compararOperacionesApi([{ cliente: 729, saldo: 0 }, { cliente: 728, saldo: 0 }], consultas, 'CCASR');
  assert.deepEqual(z.map(x => x.estado), ['ok', 'saldo_distinto']);
  assert.equal(r[3].operacion, 18987);
  assert.equal(r[6].operacion, 8);
  assert.ok(r[2].detalle.includes('18987'), r[2].detalle);
  // con N° de operación también se controla el producto
  const pd = M.compararOperacionesApi([{ cliente: 728, saldo: 5, numeroOp: 100 }, { cliente: 728, saldo: 500000, numeroOp: 18987 }], consultas, 'CCASR');
  assert.deepEqual(pd.map(x => x.estado), ['producto_distinto', 'ok']);
  assert.ok(pd[0].detalle.includes('OTRO') && pd[0].detalle.includes('CCASR'), pd[0].detalle);
});

test('archivo .cmd de verificación NO COBIS: solo consulta, trae las filas y deja el resultado en la página', () => {
  const cmd = M.cmdVerificarNoCobis({ filas: [{ cliente: 728, banco: "Banco 'X'", saldo: 500000, numeroOp: 18987 }], verifPath: 'verificaciones/abc', supabaseUrl: 'https://x.supabase.co', supabaseKey: 'k', token: 't' });
  assert.ok(cmd.startsWith('<# :') && cmd.includes('/v1/nocobis/operacion?cliente=') && cmd.includes("'verificaciones/abc'") && cmd.includes('"cliente":728'));
  assert.ok(!cmd.includes('/v1/nocobis/ingreso') && !cmd.includes('/v1/nocobis/cancelar') && !/Method Post -Uri \(\$BaseUrl/.test(cmd), 'no ingresa ni cancela');
  assert.ok(cmd.includes('nocobis-credencial.txt'), 'usa la misma clave guardada que el envío');
  assert.ok(cmd.includes('\r\n') && !/[^\r]\n/.test(cmd), 'fin de línea CRLF');
  // una sola operación llega como objeto (PowerShell): se acepta igual
  const r = M.compararOperacionesApi([{ cliente: 1, saldo: 10 }], [{ cliente: 1, http: 200, operaciones: { numeroOperacion: 5, tipoCredito: 'CCASR', saldoCapital: 10 } }], 'CCASR');
  assert.equal(r[0].estado, 'ok');
});

test('cesión: archivos con intereses e IVA (cuota = capital + interés + IVA): el total de la cabecera es el capital y la tasa va en la columna TD', () => {
  const cuotas = 'CUOTAS,ALTA,2,1,198,6129,30691399768,1000.00,500.00,100.00,1400.00,300.00\n' +
    '1,7,20111111112,1,1,2027/01/25,800.00,0.97,500.00,250.00,50.00,700.00,150.00\n' +
    '1,7,20111111112,1,2,2027/02/25,800.00,0.94,500.00,250.00,50.00,700.00,150.00\n';
  const creditos = 'CAP,INTADEV,IVAINT,CAPADESC,INTADESC,TD\r\nCREDITOS,ALTA,1,1,202612,1,1,198,6129,30691399768,1000.00,500.00,100.00,1400.00,300.00,40.75\r\n1,7,20111111112,PEPE,1000.00,2,0,0,800.00,191026,250127,250127,2,1600.00,1,1000.00,1400.00,300.00\r\n';
  const r = M.leerArchivosCesion(cuotas, creditos);
  assert.deepEqual(r.errores, []);
  assert.equal(r.totalCapital, 1000);
  assert.equal(r.total, 1500);
  assert.equal(r.totalIva, 100);
  assert.equal(r.totalConIva, 1600);
  assert.equal(r.tasaTea, 40.75);
  assert.deepEqual(r.fechasPago.map(f => f.monto), [750, 750]);   // sin IVA
});

test('sellos: operacional por defecto (por cuota, TNA) e instrumental (alícuota sobre el precio de la cesión)', () => {
  const pagos = [{ fecha: '2026-12-25', monto: 1000000 }, { fecha: '2027-06-25', monto: 1000000 }];
  const base = { tasa: 40.5, liquidacion: '2026-12-18', iibbPct: 0.06 };
  const op = M.precioCesionNeto(pagos, base);
  assert.equal(op.sellosTipo, 'operacional');
  const opExp = M.precioCesionNeto(pagos, Object.assign({ sellosTipo: 'operacional' }, base));
  assert.equal(op.sellos, opExp.sellos);
  const ins = M.precioCesionNeto(pagos, Object.assign({ sellosTipo: 'instrumental', sellosPct: 0.012 }, base));
  assert.equal(ins.sellosTipo, 'instrumental');
  assert.equal(ins.sellos, Math.round(ins.precio * 0.012 * 100) / 100);
  assert.equal(ins.precio, op.precio);
  assert.equal(ins.neto, Math.round((ins.total - ins.intereses - ins.iva - ins.ivaPerc - ins.sellos - ins.iibb) * 100) / 100);
  assert.notEqual(ins.sellos, op.sellos);
});
