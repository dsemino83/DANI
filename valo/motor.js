// Motor de cálculo del Conversor GetNet (VALO).
// Replica las fórmulas de las solapas Reporte → Cuotas → Creditos del libro
// "Conversor GetNet.xlsx" y el formato de salida de GenerarCuotas.py y
// GenerarCreditos.py. No depende del navegador: se puede probar con Node.
(function (root) {
  'use strict';

  // Tabla de provincias (Bancos!N:Q): Jurisdicción → Código Sucursal.
  const PROVINCIAS = [
    ['Capital Federal', 1], ['Buenos Aires', 2], ['Catamarca', 3], ['Córdoba', 4],
    ['Corrientes', 5], ['Chaco', 6], ['Chubut', 7], ['Entre Ríos', 8], ['Formosa', 9],
    ['Jujuy', 10], ['La Pampa', 11], ['La Rioja', 12], ['Mendoza', 13], ['Misiones', 14],
    ['Neuquén', 15], ['Río Negro', 16], ['Salta', 17], ['San Juan', 18], ['San Luis', 19],
    ['Santa Cruz', 20], ['Santa Fé', 21], ['Santiago del Estero', 22], ['TDF', 23], ['Tucumán', 24],
  ].map(([nombre, codigo]) => ({ nombre, codigo }));

  // Valores fijos del conversor.
  const FIJOS = { cesionario: 198, motivo: 1, tipoIdentificacion: 8 };

  const COLS_REPORTE = ['ID_LOTE', 'COD_BANCO', 'NOMBRE_BANCO', 'MONTO', 'FECHA_VENCIMIENTO', 'PLAZO', 'TNA', 'TEA', 'CFT'];

  // ---------------------------------------------------------------- utilidades

  // Ñ mal codificada en algunos Excel: "¥" ("VENINI NU¥EZ"), un símbolo suelto entre dos letras ("VICU·A", "VICU�A")
  // o la Ñ en UTF-8 leída como Windows-1252 ("VICUÃ‘A").
  const repararEnie = t => String(t == null ? '' : t).replace(/¥/g, 'Ñ').replace(/Ã‘/g, 'Ñ').replace(/Ã±/g, 'ñ')
    .replace(/(?<=[A-Za-zÁÉÍÓÚáéíóú])[·•∙¤\uFF65\uFFFD](?=[A-Za-zÁÉÍÓÚáéíóú])/g, 'Ñ');
  function normalizar(texto) {
    return repararEnie(texto)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function provinciaPorNombre(nombre) {
    const n = normalizar(nombre);
    if (!n) return null;
    return PROVINCIAS.find(p => normalizar(p.nombre) === n) ||
      (n === 'caba' || n === 'ciudad autonoma de buenos aires' ? PROVINCIAS[0] : null) ||
      (n === 'tierra del fuego' ? PROVINCIAS[22] : null);
  }

  // ROUND(x, 2) de Excel: redondeo decimal "mitad lejos de cero".
  function round2(x) {
    if (!isFinite(x)) return x;
    const s = Math.sign(x);
    return s * Math.round(parseFloat((Math.abs(x) * 100).toPrecision(15))) / 100;
  }

  // str() de Python para los valores que leen los scripts (int / float / str).
  function pyStr(v) {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    return String(v);
  }

  // Número float de pandas (float64): los enteros se escriben con ".0".
  function pyFloat(v) {
    return Number.isInteger(v) ? v.toFixed(1) : String(v);
  }

  // Comillas mínimas, como csv.writer / DataFrame.to_csv.
  function celdaCsv(texto) {
    return /[",\r\n]/.test(texto) ? '"' + texto.replace(/"/g, '""') + '"' : texto;
  }

  function lineaCsv(celdas) {
    return celdas.map(celdaCsv).join(',');
  }

  // Fechas como número de serie de Excel (entero de días).
  const EPOCA = Date.UTC(1899, 11, 30);

  function serialAPartes(serial) {
    const d = new Date(EPOCA + Math.floor(serial) * 86400000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }

  function partesASerial(y, m, d) {
    return Math.round((Date.UTC(y, m - 1, d) - EPOCA) / 86400000);
  }

  const dos = n => String(n).padStart(2, '0');

  function fechaDDMMYY(serial) {
    const p = serialAPartes(serial);
    return dos(p.d) + dos(p.m) + dos(p.y % 100);
  }

  function fechaYYYYMMDD(serial) {
    const p = serialAPartes(serial);
    return p.y + '/' + dos(p.m) + '/' + dos(p.d);
  }

  function fechaLegible(serial) {
    const p = serialAPartes(serial);
    return dos(p.d) + '/' + dos(p.m) + '/' + p.y;
  }

  function hoyDDMMYY(fecha) {
    const f = fecha || new Date();
    return dos(f.getDate()) + dos(f.getMonth() + 1) + dos(f.getFullYear() % 100);
  }

  // Convierte lo que venga en la celda (serie, Date, texto) a serie entera.
  function aFechaSerial(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v)) return Math.floor(v);
    if (v instanceof Date && !isNaN(v)) return partesASerial(v.getFullYear(), v.getMonth() + 1, v.getDate());
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return partesASerial(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      let y = +m[3];
      if (y < 100) y += 2000;
      return partesASerial(y, +m[2], +m[1]);
    }
    if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(parseFloat(s));
    return null;
  }

  // Convierte montos: número, "779880.0", "1.234.567,89", "1,234,567.89".
  function aNumero(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = String(v).trim().replace(/\s|\$/g, '');
    if (!s) return null;
    const coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
    if (coma > -1 && punto > -1) {
      s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (coma > -1) {
      s = /,\d{3}$/.test(s) && s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
    }
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  // Equivalencias fijas nombre de banco → código, como las usa GetNet (entidad_bancaria / cod_entidad_bancaria).
  // Mandan sobre la búsqueda en las tablas (p. ej. HSBC → 7, Galicia, por la fusión).
  const ALIAS_BANCOS = [
    ['BANCO SANTANDER RIO S.A.', 72], ['BANCO MACRO S.A.', 285], ['BANCO DE LA PROVINCIA DE BUENOS AIRES', 14],
    ['BANCO DE LA NACION ARGENTINA', 11], ['BANCO DE GALICIA Y BUENOS AIRES S.A.', 7], ['BANCO BBVA ARGENTINA S A', 17],
    ['BANCO BBVA ARGENTINA S.A.', 17], ['BANCO DE LA CIUDAD DE BUENOS AIRES', 29], ['BANCO DE LA PROVINCIA DE CORDO', 20],
    ['INDUSTRIAL AND COMMERCIAL BANK OF CHINA (ARGENTINA) S.A.', 15], ['HSBC Bank Argentina S.A.', 7],
    ['BANCO PROVINCIA DEL NEUQUEN S.A.', 97],
  ];
  // Código de banco a partir del nombre ("BANCO PROVINCIA DEL NEUQUEN S.A." → 97): equivalencias fijas, después
  // Bancos MELI (nombre o COBIS) y Bancos. Compara sin "banco", "de", "S.A.", etc.; acepta palabras cortadas
  // ("CORDO" = "CORDOBA") y elige el nombre con más palabras en común.
  function crearBuscadorBancoPorNombre(bancos, bancosMeli) {
    const VACIAS = new Set(['banco', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'sa', 'sau', 's', 'a', 'u', 'argentina', 'arg', 'and', 'of', 'bank']);
    const clavePalabras = t => normalizar(String(t || '').replace(/_/g, ' ')).split(' ').filter(w => w && !VACIAS.has(w));
    const alias = new Map(ALIAS_BANCOS.map(([n, c]) => [clavePalabras(n).join(' '), c]));
    const lista = [];
    (bancosMeli || []).forEach(b => { const n = Number(b.numero); if (n) [b.nombre, b.cobis].forEach(x => x && lista.push({ n, p: clavePalabras(x) })); });
    (bancos || []).forEach(b => { const n = Number(b.codigo); if (n && b.nombre) lista.push({ n, p: clavePalabras(b.nombre) }); });
    const igualOPrefijo = (a, b) => a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));
    const cache = new Map();
    return nombre => {
      const p = clavePalabras(nombre);
      const k = p.join(' ');
      if (!k) return null;
      if (alias.has(k)) return alias.get(k);
      if (cache.has(k)) return cache.get(k);
      let mejor = null, puntaje = 0;
      lista.forEach(x => {
        if (!x.p.length) return;
        const comunes = p.filter(w => x.p.some(v => igualOPrefijo(w, v))).length;
        // Todas las palabras de uno tienen que estar en el otro; gana el de más palabras en común y menos sobrantes.
        if (comunes < Math.min(p.length, x.p.length)) return;
        const pts = comunes * 10 - Math.abs(x.p.length - p.length);
        if (pts > puntaje) { puntaje = pts; mejor = x.n; }
      });
      cache.set(k, mejor);
      return mejor;
    };
  }

  function aCodigoBanco(v) {
    const n = aNumero(v);
    return n == null ? null : Math.round(n);
  }

  // ------------------------------------------------------ lectura del archivo

  // Formatos reconocidos en las hojas del archivo del cliente.
  const FORMATOS = {
    getnet: {
      nombre: 'Cupones GetNet',
      requeridas: ['cod_entidad_bancaria', 'dat_reconciliation_estimated_date'],
    },
    getnetCupones: {
      nombre: 'Cesión de cupones GetNet',
      requeridas: ['entidad_emisora', 'fecha_esperada_pago', 'mov_amount_install'],
    },
    reporte: {
      nombre: 'Reporte (formato conversor)',
      requeridas: ['cod_banco', 'fecha_vencimiento', 'monto'],
    },
    interfaz: {
      nombre: 'Interfaz del cliente',
      requeridas: [],
    },
  };

  // Campos que define la interfaz de un cliente (qué columna del archivo del cliente usar para cada dato).
  const CAMPOS_INTERFAZ = [
    { id: 'banco', nombre: 'Código de banco', requerido: true,
      sugeridas: ['userbank', 'cod_entidad_bancaria', 'cod_banco', 'codigo_banco', 'banco', 'bank'] },
    { id: 'fecha', nombre: 'Fecha de vencimiento', requerido: true,
      sugeridas: ['acceleratedpaymentdate', 'dat_reconciliation_estimated_date', 'fecha_vencimiento', 'fecha_de_vencimiento', 'fecha_pago', 'paymentdate'] },
    { id: 'monto', nombre: 'Monto', requerido: true,
      sugeridas: ['yieldamount', 'vlu_transaction_amount', 'monto', 'importe', 'amount'] },
    { id: 'nombreBanco', nombre: 'Nombre del banco', requerido: false,
      sugeridas: ['entidad_bancaria', 'nombre_banco', 'bankname'] },
    { id: 'id', nombre: 'Identificador', requerido: false,
      sugeridas: ['id', 'idt_transaction_identifier', 'id_lote', 'installmentid', 'transactionid'] },
  ];

  const COLUMNAS_MONTO = {
    vlu_transaction_amount: 'vlu_transaction_amount (monto de la transacción)',
    vlu_installment_amount: 'vlu_installment_amount (monto de la cuota)',
  };

  // Suma en centavos enteros: con cientos de miles de filas y totales de miles de millones, sumar decimales (float) arrastra error de
  // centavos (el total salía $ 0,01 de más). Cada importe se lleva a centavos y se suma como entero.
  const sumaCentavos = valores => { let c = 0; for (const v of valores) { const n = Number(v); if (isFinite(n)) c += Math.round(n * 100); } return c / 100; };

  const clave = h => normalizar(h).replace(/ /g, '_');

  // Lector de CSV (separador , o ; y comillas). Devuelve filas como texto; descarta las filas vacías
  // (",,,,") para no cargar en memoria archivos con miles de renglones en blanco.
  function leerCsv(texto) {
    if (texto.charCodeAt(0) === 0xFEFF) texto = texto.slice(1);
    const primera = texto.slice(0, texto.indexOf('\n') > -1 ? texto.indexOf('\n') : texto.length);
    const sep = (primera.split(';').length > primera.split(',').length) ? ';' : ',';
    const filas = [];
    let fila = [], campo = '', comillas = false;
    const cerrarFila = () => {
      fila.push(campo); campo = '';
      if (fila.some(c => c.trim() !== '')) filas.push(fila);
      fila = [];
    };
    for (let i = 0; i < texto.length; i++) {
      const ch = texto[i];
      if (comillas) {
        if (ch === '"') {
          if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
        } else campo += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(campo); campo = ''; }
      else if (ch === '\n') cerrarFila();
      else if (ch !== '\r') campo += ch;
    }
    if (campo !== '' || fila.length) cerrarFila();
    return filas;
  }

  // Encabezados de un archivo de ejemplo: la primera fila (entre las 20 primeras) con al menos 2 textos.
  function encabezadosEjemplo(filas) {
    for (let i = 0; i < Math.min(filas.length, 20); i++) {
      const r = (filas[i] || []).map(c => (c == null ? '' : String(c).trim()));
      if (r.filter(c => c && isNaN(Number(c))).length >= 2) return r.filter(Boolean);
    }
    return [];
  }

  // Si el archivo es una definición de interfaz (dos columnas: Campo | Columna), la devuelve.
  function leerDefinicionInterfaz(filas) {
    const alias = {
      banco: ['banco', 'cod banco', 'codigo banco', 'codigo de banco', 'cod_banco'],
      fecha: ['fecha', 'fecha vencimiento', 'fecha de vencimiento', 'fecha_vencimiento', 'vencimiento'],
      monto: ['monto', 'importe'],
      nombreBanco: ['nombre banco', 'nombre del banco', 'nombre_banco'],
      id: ['id', 'identificador', 'id_lote'],
    };
    const res = {};
    (filas || []).slice(0, 30).forEach(r => {
      if (!r || r[0] == null || r[1] == null || String(r[1]).trim() === '') return;
      const k = normalizar(r[0]);
      Object.keys(alias).forEach(campo => { if (alias[campo].includes(k)) res[campo] = String(r[1]).trim(); });
    });
    return res.banco && res.fecha && res.monto ? res : null;
  }

  function sugerirColumna(campo, encabezados) {
    const def = CAMPOS_INTERFAZ.find(c => c.id === campo);
    const claves = encabezados.map(clave);
    for (const s of def.sugeridas) {
      const i = claves.indexOf(s);
      if (i > -1) return encabezados[i];
    }
    return '';
  }

  // Busca en la hoja la fila de encabezados que tiene las columnas de la interfaz del cliente.
  function detectarHojaInterfaz(nombre, filas, interfaz) {
    const req = [interfaz.banco, interfaz.fecha, interfaz.monto].map(clave);
    for (let i = 0; i < Math.min(filas.length, 20); i++) {
      const enc = (filas[i] || []).map(clave);
      if (req.every(r => enc.includes(r))) {
        const datos = filas.slice(i + 1).filter(r => r && r.some(c => c != null && c !== ''));
        return { hoja: nombre, formato: 'interfaz', filaEncabezado: i, encabezados: enc, cantidad: datos.length };
      }
    }
    return { hoja: nombre, formato: null, cantidad: 0 };
  }

  // filas = array de arrays (sheet_to_json con header:1).
  function detectarHoja(nombre, filas) {
    for (let i = 0; i < Math.min(filas.length, 15); i++) {
      const enc = (filas[i] || []).map(clave);
      for (const [id, f] of Object.entries(FORMATOS)) {
        if (f.requeridas.length && f.requeridas.every(r => enc.includes(r))) {
          const datos = filas.slice(i + 1).filter(r => r && r.some(c => c != null && c !== ''));
          return { hoja: nombre, formato: id, filaEncabezado: i, encabezados: enc, cantidad: datos.length };
        }
      }
    }
    return { hoja: nombre, formato: null, cantidad: 0 };
  }

  // Columna de MONTO de un archivo GetNet. En estos archivos cada fila es una cuota y vlu_transaction_amount es el monto de TODA la compra
  // (se repite en cada cuota: = cuota × cantidad de cuotas), así que sumarlo cuenta cada compra varias veces. Se elige:
  //   1) la columna cuya suma coincide con el Bruto de la hoja Conciliación, si el archivo lo trae;
  //   2) si no, vlu_installment_amount cuando el monto de la transacción es cuota × cuotas en casi todas las filas con más de una cuota;
  //   3) si no, vlu_transaction_amount (lo de siempre).
  function columnaMontoGetnet(filas, det, bruto) {
    const enc = det.encabezados || [], col = k => enc.indexOf(k);
    const iT = col('vlu_transaction_amount'), iI = col('vlu_installment_amount'), iN = col('num_installment_number');
    if (iT < 0 || iI < 0) return { columna: 'vlu_transaction_amount', motivo: null };
    let sT = 0, sI = 0, multi = 0, coincide = 0;
    for (let k = det.filaEncabezado + 1; k < filas.length; k++) {
      const r = filas[k];
      if (!r) continue;
      const T = aNumero(r[iT]), I = aNumero(r[iI]), N = iN > -1 ? aNumero(r[iN]) : null;
      if (T != null) sT += T;
      if (I != null) sI += I;
      if (T != null && I != null && N > 1) { multi++; if (Math.abs(T - I * N) <= 0.02 * N) coincide++; }
    }
    sT = round2(sT); sI = round2(sI);
    if (bruto != null) {
      if (Math.abs(sI - bruto) < 0.01 * Math.max(1, Math.sqrt(filas.length))) return { columna: 'vlu_installment_amount', motivo: 'su suma coincide con el Bruto de la hoja Conciliación', totalTransaccion: sT, totalCuota: sI };
      if (Math.abs(sT - bruto) < 0.01 * Math.max(1, Math.sqrt(filas.length))) return { columna: 'vlu_transaction_amount', motivo: null, totalTransaccion: sT, totalCuota: sI };
    }
    if (multi >= 10 && coincide / multi >= 0.95) return { columna: 'vlu_installment_amount', totalTransaccion: sT, totalCuota: sI, multi, coincide,
      motivo: `en el archivo el monto de la transacción se repite en cada cuota (es cuota × cantidad de cuotas en ${coincide} de ${multi} filas): sumarlo contaría cada compra varias veces` };
    return { columna: 'vlu_transaction_amount', motivo: null, totalTransaccion: sT, totalCuota: sI };
  }

  // Varios archivos del mismo cliente en un solo lote: se unen las hojas que tienen el mismo formato y los mismos encabezados (los
  // renglones de datos de los demás archivos se agregan a los del primero). Lo demás (Conciliación, glosario, hojas de otro formato) se avisa.
  // archivos: [{ nombre, crudas: [{ hoja, filas }] }]; detectar(hoja) devuelve la detección de formato (detectarHoja o la de la interfaz).
  function fusionarHojas(archivos, detectar) {
    const avisos = [], detalle = [];
    const lista = (archivos || []).filter(a => a && (a.crudas || []).length);
    if (!lista.length) return { crudas: [], avisos, detalle };
    const mismos = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const base = lista[0].crudas.map(h => ({ hoja: h.hoja, filas: h.filas.slice() }));
    const principal = a => Math.max(0, ...a.crudas.map(h => detectar(h).cantidad || 0));
    detalle.push({ archivo: lista[0].nombre, filas: principal(lista[0]) });
    lista.slice(1).forEach(a => {
      detalle.push({ archivo: a.nombre, filas: principal(a) });
      a.crudas.forEach(h => {
        const d = detectar(h);
        if (!d.formato) return;
        const destino = base.find(x => { const dx = detectar(x); return dx.formato === d.formato && mismos(dx.encabezados || [], d.encabezados || []); });
        if (!destino) { avisos.push(`La hoja "${h.hoja}" de ${a.nombre} no tiene el mismo formato o los mismos encabezados que la del primer archivo: no se sumó.`); return; }
        h.filas.slice(d.filaEncabezado + 1).filter(r => r && r.some(c => c != null && c !== '')).forEach(r => destino.filas.push(r));
      });
    });
    return { crudas: base, avisos, detalle };
  }

  // Devuelve las filas de tblReporte a partir de la hoja elegida.
  function armarReporte(filas, deteccion, opciones) {
    const enc = deteccion.encabezados;
    const col = n => enc.indexOf(n);
    const salida = [];
    const datos = filas.slice(deteccion.filaEncabezado + 1);
    const tomar = (r, n) => (col(n) > -1 ? r[col(n)] : null);
    const vacio = v => v == null || String(v).trim() === '';
    let ignoradas = 0;
    const totalesPie = [];
    datos.forEach(r => {
      if (!r || !r.some(c => c != null && c !== '')) return;
      if (deteccion.formato === 'interfaz') {
        const it = opciones.interfaz;
        const k = n => (n ? clave(n) : '');
        // Filas sin banco ni fecha (por ejemplo, una fila de totales al pie) no son cupones.
        if (vacio(tomar(r, k(it.banco))) && vacio(tomar(r, k(it.fecha)))) {
          ignoradas++;
          const pie = aNumero(tomar(r, k(it.monto)));
          if (pie != null) totalesPie.push(pie);
          return;
        }
        salida.push({
          ID_LOTE: it.id ? tomar(r, k(it.id)) : null,
          COD_BANCO: aCodigoBanco(tomar(r, k(it.banco))),
          NOMBRE_BANCO: it.nombreBanco ? tomar(r, k(it.nombreBanco)) : null,
          MONTO: aNumero(tomar(r, k(it.monto))),
          FECHA_VENCIMIENTO: aFechaSerial(tomar(r, k(it.fecha))),
          PLAZO: null, TNA: null, TEA: null, CFT: null,
        });
      } else if (deteccion.formato === 'getnetCupones') {
        // Cesión de cupones GetNet: el banco viene por nombre (ENTIDAD_EMISORA) y se busca su código en Bancos.
        const nombreBanco = tomar(r, 'entidad_emisora');
        const resolver = opciones && opciones.codigoPorNombre;
        salida.push({
          ID_LOTE: tomar(r, 'pay_payment_id'),
          COD_BANCO: resolver ? resolver(nombreBanco) : null,
          NOMBRE_BANCO: nombreBanco,
          MONTO: aNumero(tomar(r, 'mov_amount_install')),
          FECHA_VENCIMIENTO: aFechaSerial(tomar(r, 'fecha_esperada_pago')),
          PLAZO: aNumero(tomar(r, 'gtwt_installments')),
          TNA: null, TEA: null, CFT: null,
        });
      } else if (deteccion.formato === 'getnet') {
        const campoMonto = (opciones && opciones.columnaMonto) || 'vlu_transaction_amount';
        salida.push({
          ID_LOTE: tomar(r, 'idt_transaction_identifier'),
          COD_BANCO: aCodigoBanco(tomar(r, 'cod_entidad_bancaria')),
          NOMBRE_BANCO: tomar(r, 'entidad_bancaria'),
          MONTO: aNumero(tomar(r, campoMonto)),
          FECHA_VENCIMIENTO: aFechaSerial(tomar(r, 'dat_reconciliation_estimated_date')),
          PLAZO: aNumero(tomar(r, 'num_installment_number')),
          TNA: null, TEA: null, CFT: null,
        });
      } else {
        salida.push({
          ID_LOTE: tomar(r, 'id_lote'),
          COD_BANCO: aCodigoBanco(tomar(r, 'cod_banco')),
          NOMBRE_BANCO: tomar(r, 'nombre_banco'),
          MONTO: aNumero(tomar(r, 'monto')),
          FECHA_VENCIMIENTO: aFechaSerial(tomar(r, 'fecha_vencimiento')),
          PLAZO: aNumero(tomar(r, 'plazo')),
          TNA: aNumero(tomar(r, 'tna')), TEA: aNumero(tomar(r, 'tea')), CFT: aNumero(tomar(r, 'cft')),
        });
      }
    });
    salida.ignoradas = ignoradas;
    salida.totalesPie = totalesPie;
    return salida;
  }

  // Busca en la hoja "Conciliacion" del cliente el importe Bruto, si existe.
  function leerConciliacion(filas) {
    const res = {};
    (filas || []).forEach(r => {
      if (!r || r[0] == null) return;
      const k = normalizar(r[0]);
      if (k === 'bruto') res.bruto = aNumero(r[1]);
      if (k === 'fecha cesion') res.fechaCesion = aFechaSerial(r[1]);
    });
    return res;
  }

  // ------------------------------------------------------------- TXT MELI

  // TXT de cuotas por banco (ancho fijo). Nombre: CUOTA_<NOMBRE COBIS>_<aaaammdd>.txt
  //   Cabecera: [0,6) "CUOTAS" · [6,12) cantidad · [12,20) fecha ddmmaaaa · [20,23) · [23,34) CUIT del banco · [34,54) total
  //   Detalle:  [0,13) · [13,21) vencimiento aaaammdd · [21,41) importe
  function leerTxtMeli(nombreArchivo, texto) {
    if (texto.charCodeAt(0) === 0xFEFF) texto = texto.slice(1);
    const lineas = texto.split(/\r?\n/).filter(l => l.trim() !== '');
    const res = { archivo: nombreArchivo, cobis: '', cuit: '', cantidad: null, total: null, filas: [], errores: [] };
    const m = String(nombreArchivo).match(/^CUOTA_(.+)_(\d{8})\.[^.]+$/i);
    if (m) res.cobis = m[1].replace(/_/g, ' ').trim();
    if (!lineas.length) { res.errores.push('El archivo está vacío.'); return res; }
    const cab = lineas[0];
    if (cab.slice(0, 6).toUpperCase() !== 'CUOTAS') res.errores.push('La primera línea no es una cabecera CUOTAS.');
    else {
      res.cantidad = Number(cab.slice(6, 12));
      res.cuit = cab.slice(23, 34);
      res.total = round2(Number(cab.slice(34, 54)) / 100); // importes en centavos: se divide por 100
    }
    lineas.slice(1).forEach((l, i) => {
      const f = l.slice(13, 21), imp = l.slice(21, 41);
      if (!/^\d{8}$/.test(f) || !/^\d+$/.test(imp.trim())) { res.errores.push(`Línea ${i + 2}: formato inválido.`); return; }
      res.filas.push({ fecha: partesASerial(+f.slice(0, 4), +f.slice(4, 6), +f.slice(6, 8)), monto: round2(Number(imp) / 100) });
    });
    if (res.cantidad != null && res.cantidad !== res.filas.length) res.errores.push(`La cabecera dice ${res.cantidad} registros y el archivo tiene ${res.filas.length}.`);
    const suma = res.filas.reduce((s, f) => s + f.monto, 0);
    if (res.total != null && Math.abs(res.total - suma) > 0.005) res.errores.push(`El total de la cabecera (${res.total}) no coincide con la suma de las líneas (${suma}).`);
    return res;
  }

  // Busca el banco de un TXT en la tabla MELI: por nombre COBIS del archivo y, si no, por el CUIT de la cabecera.
  function bancoMeliDeTxt(txt, bancosMeli) {
    const n = normalizar(txt.cobis);
    let b = n ? bancosMeli.find(x => x.cobis && normalizar(x.cobis) === n) : null;
    let por = 'nombre';
    if (!b && txt.cuit) { b = bancosMeli.find(x => String(x.cuit) === String(txt.cuit)); por = 'cuit'; }
    return b ? { banco: b, por, cuitDistinto: !!(txt.cuit && String(b.cuit) !== String(txt.cuit)) } : null;
  }

  // Tabla de bancos para generar Cuotas/Créditos con el esquema MELI: número, CUIT y sucursal de la tabla MELI;
  // nombre del banco de la tabla general por CUIT (como el conversor MELI) o, si no está, el de la tabla MELI.
  function bancosParaMeli(bancosMeli, bancosGenerales) {
    return bancosMeli.filter(b => b.numero != null && b.numero !== '').map(b => {
      const g = (bancosGenerales || []).find(x => String(x.cuit) === String(b.cuit));
      return {
        codigo: Number(b.numero), nombre: g ? g.nombre : b.nombre, cuit: String(b.cuit),
        jurisdiccion: b.sucursal != null && b.sucursal !== '' ? (b.pcia || 'Sin dato') : 'Prueba',
        sucursal: b.sucursal == null || b.sucursal === '' ? null : Number(b.sucursal), codCredito: String(b.numero),
      };
    });
  }

  // -------------------------------------------------------- CARTERA (BI)

  // Export de CreditoCarteraEspejoDetalleHistorico (BI ClickHouse): CSV con ';' o Excel.
  // Columnas que no se suman aunque sean números (igual que los totales del BI).
  const CARTERA_NO_SUMAR = ['periodo', 'serie', 'credito', 'sucursal', 'lote', 'ficuo doc titular', 'ficuo tipodoc titular', 'cuota', 'estado cuota', 'familia', 'motivo'];

  // Encabezados y filas como objetos, a partir de filas (array de arrays).
  function leerCartera(filas) {
    let fila = -1;
    for (let i = 0; i < Math.min(filas.length, 15) && fila < 0; i++) {
      const enc = (filas[i] || []).map(normalizar);
      if (enc.some(h => h.includes('titular')) || enc.includes('estado cuota')) fila = i;
    }
    if (fila < 0) throw new Error('No se encontró la fila de encabezados (se esperan columnas como "ficuo doc titular" y "Estado Cuota").');
    const encabezados = filas[fila].map(h => (h == null ? '' : String(h).trim()));
    const datos = filas.slice(fila + 1).filter(r => r && r.some(c => c != null && String(c).trim() !== ''))
      .map(r => { const o = {}; encabezados.forEach((h, i) => { if (h) o[h] = r[i]; }); return o; });
    return { encabezados: encabezados.filter(Boolean), datos };
  }

  function sugerirColumnaCartera(tipo, encabezados) {
    const n = encabezados.map(normalizar);
    const buscar = lista => { for (const x of lista) { const i = n.indexOf(x); if (i > -1) return encabezados[i]; } return ''; };
    const contiene = t => { const i = n.findIndex(h => h.includes(t)); return i > -1 ? encabezados[i] : ''; };
    if (tipo === 'titular') return buscar(['ficuo doc titular', 'titular', 'doc titular']) || contiene('titular');
    if (tipo === 'tipoDoc') return buscar(['ficuo tipodoc titular']) || contiene('tipodoc');
    if (tipo === 'estado') return buscar(['estado cuota', 'estado']);
    if (tipo === 'estadoDesc') return buscar(['estado cuota desc', 'estado desc', 'estado cuota descripcion']);
    if (tipo === 'periodo') return buscar(['periodo']);
    if (tipo === 'negocio') return buscar(['negocio', 'nro negocio', 'n negocio', 'numero negocio', 'serie', 'familia']);
    if (tipo === 'credito') return buscar(['credito', 'nro credito']);
    if (tipo === 'capital') return buscar(['ficuo saldo capital', 'saldo capital']) || contiene('saldo capital') || buscar(['ficuo capital', 'capital']) || contiene('capital');
    if (tipo === 'intDto') return buscar(['ficuo saldo int a dto', 'saldo int a dto', 'ficuo saldo int a desc', 'saldo int a descuento'])
      || buscar(['ficuo saldo interes a descuento', 'saldo interes a descuento']) || contiene('int a dto') || contiene('int a desc');
    if (tipo === 'intDev') return buscar(['ficuo int dev a cobrar', 'int dev a cobrar', 'ficuo int dev cobrar'])
      || contiene('dev a cobrar') || contiene('int dev') || contiene('int deveng');
    return '';
  }

  // Columnas a sumar: numéricas en todas las filas con dato, sin fechas ni identificadores.
  function columnasNumericasCartera(encabezados, datos) {
    const muestra = datos.slice(0, 2000);
    return encabezados.filter(h => {
      const n = normalizar(h);
      if (CARTERA_NO_SUMAR.includes(n) || /(^| )id$/.test(n) || /vencimiento|fecha|periodo/.test(n)) return false;
      let hay = false;
      for (const r of muestra) {
        const v = r[h];
        if (v == null || String(v).trim() === '') continue;
        if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v.trim())) return false;
        if (aNumero(v) == null) return false;
        hay = true;
      }
      return hay;
    });
  }

  const valorTexto = v => (v == null ? '' : String(v).trim());
  const mismoNegocio = (v, negocios) => {
    const t = valorTexto(v);
    return negocios.some(n => n === t || (t !== '' && !isNaN(Number(t)) && !isNaN(Number(n)) && Number(n) === Number(t)));
  };

  // Agrupa por titular: filtra periodo, negocios de Clientes y excluye los estados de cuota pagos.
  function agruparCartera(datos, cfg) {
    const excluidos = new Set((cfg.estadosExcluidos || []).map(String));
    const res = { leidas: datos.length, otrosPeriodos: 0, otrosNegocios: 0, pagas: 0, usadas: 0, grupos: [], totales: {}, porNegocio: {},
      calcTotales: { capital: 0, intDto: 0, intDev: 0 } };
    const grupos = new Map();
    cfg.sumar.forEach(c => { res.totales[c] = 0; });
    datos.forEach(r => {
      if (cfg.colPeriodo && cfg.periodo !== '' && cfg.periodo != null && valorTexto(r[cfg.colPeriodo]) !== String(cfg.periodo)) { res.otrosPeriodos++; return; }
      if (cfg.colNegocio && !mismoNegocio(r[cfg.colNegocio], cfg.negocios)) { res.otrosNegocios++; return; }
      const n = cfg.colCantidad ? aNumero(r[cfg.colCantidad]) || 0 : 1; // filas ya agregadas (Power BI) traen la cantidad de cuotas
      if (cfg.colEstado && excluidos.has(valorTexto(r[cfg.colEstado]))) { res.pagas += n; return; }
      res.usadas += n;
      const titular = valorTexto(r[cfg.colTitular]) || '(sin titular)';
      const negocio = cfg.colNegocio ? valorTexto(r[cfg.colNegocio]) : '';
      const k = titular; // se agrupa solo por titular
      if (!grupos.has(k)) {
        const e = cfg.ente ? cfg.ente(titular) : null;
        const g = { titular, ente: (e && e.nombre) || '', mis: e && e.mis != null ? e.mis : '', tipoDoc: cfg.colTipoDoc ? valorTexto(r[cfg.colTipoDoc]) : '', negocio,
          cuotas: 0, creditos: new Set(), sumas: {}, capital: 0, intDto: 0, intDev: 0 };
        cfg.sumar.forEach(c => { g.sumas[c] = 0; });
        grupos.set(k, g);
      }
      const g = grupos.get(k);
      g.cuotas += n;
      if (cfg.colCredito) g.creditos.add(valorTexto(r[cfg.colCredito]));
      if (!res.porNegocio[negocio]) res.porNegocio[negocio] = { titulares: new Set(), cuotas: 0, valor: 0, sumas: Object.fromEntries(cfg.sumar.map(c => [c, 0])) };
      const pn = res.porNegocio[negocio];
      pn.titulares.add(titular); pn.cuotas += n;
      // Valor a descuento = FICUO SALDO CAPITAL + (− FICUO SALDO INT A DTO + INT DEV A COBRAR)
      const calc = cfg.calc || {};
      const cap = calc.capital ? aNumero(r[calc.capital]) || 0 : 0;
      const dto = calc.intDto ? aNumero(r[calc.intDto]) || 0 : 0;
      const dev = calc.intDev ? aNumero(r[calc.intDev]) || 0 : 0;
      g.capital += cap; g.intDto += dto; g.intDev += dev;
      res.calcTotales.capital += cap; res.calcTotales.intDto += dto; res.calcTotales.intDev += dev;
      pn.valor += cap - dto + dev;
      cfg.sumar.forEach(c => { const v = aNumero(r[c]) || 0; g.sumas[c] += v; res.totales[c] += v; pn.sumas[c] += v; });
    });
    res.grupos = [...grupos.values()].map(g => {
      Object.keys(g.sumas).forEach(c => { g.sumas[c] = round2(g.sumas[c]); });
      return Object.assign(g, { creditos: g.creditos.size, capital: round2(g.capital), intDto: round2(g.intDto), intDev: round2(g.intDev),
        valor: round2(g.capital - g.intDto + g.intDev) });
    }).sort((a, b) => (a.titular < b.titular ? -1 : a.titular > b.titular ? 1 : 0));
    Object.keys(res.totales).forEach(c => { res.totales[c] = round2(res.totales[c]); });
    const ct = res.calcTotales;
    ct.valor = round2(ct.capital - ct.intDto + ct.intDev);
    ['capital', 'intDto', 'intDev'].forEach(k => { ct[k] = round2(ct[k]); });
    Object.values(res.porNegocio).forEach(pn => { pn.titulares = pn.titulares.size; pn.valor = round2(pn.valor); Object.keys(pn.sumas).forEach(c => { pn.sumas[c] = round2(pn.sumas[c]); }); });
    return res;
  }

  // ------------------------------------------------------------ POWER BI (modelo ePortfolio_Mensual)
  // Consulta DAX que la página manda al flujo de Power Automate ("Ejecutar una consulta en un conjunto de datos").
  // Agrega fctFideicomisoCuotaSaldo del último mes por titular, fideicomiso (negocio = FideicomisoSerie) y estado;
  // los nombres de salida coinciden con los que la pestaña reconoce sola (titular, Estado Cuota, saldo capital, ...).
  const PBI_TABLA = 'fctFideicomisoCuotaSaldo';
  function daxCarteraPowerBI(opciones = {}) {
    const t = opciones.tabla || PBI_TABLA;
    const c = n => `'${t}'[${n}]`;
    // Igual que el reporte ePortfolio: fideicomiso desde la tabla Fideicomiso y mes desde 'Fecha Periodo'[Mes]
    // (por las relaciones del modelo). Sin periodo: el último mes con cuotas; con periodo (ej. 2026-09): ese mes.
    const p = opciones.periodo != null ? String(opciones.periodo).trim() : '';
    const mes = p ? `"${p.replace(/"/g, '""')}"` : `MAXX ( SUMMARIZE ( '${t}', 'Fecha Periodo'[Mes] ), 'Fecha Periodo'[Mes] )`;
    // Solo los negocios de Clientes (por FideicomisoId o Serie): Power BI corta las respuestas de más de 15 MB.
    const negocios = (opciones.negocios || []).map(n => String(n).trim()).filter(Boolean);
    const lista = '{ ' + negocios.map(n => `"${n.replace(/"/g, '""')}"`).join(', ') + ' }';
    return [
      'DEFINE',
      `  VAR ElMes = ${mes}`,
      ...(negocios.length ? [
        '  VAR LosNegocios =',
        "    FILTER ( ALL ( 'Fideicomiso'[FideicomisoId], 'Fideicomiso'[FideicomisoSerie] ),",
        `      'Fideicomiso'[FideicomisoId] & "" IN ${lista} || 'Fideicomiso'[FideicomisoSerie] & "" IN ${lista} )`,
      ] : []),
      '  VAR T =',
      '    SUMMARIZECOLUMNS (',
      "      'Fecha Periodo'[Mes],",
      "      'Fideicomiso'[FideicomisoId],",
      "      'Fideicomiso'[FideicomisoSerie],",
      "      'Fideicomiso'[Fideicomiso],",
      `      ${c('CUITDeudor')},`,
      `      ${c('FideicomisoCreditoCuotaEstadoId')},`,
      `      ${c('Situacion ePortfolio')},`,
      "      TREATAS ( { ElMes }, 'Fecha Periodo'[Mes] ),",
      ...(negocios.length ? ['      LosNegocios,'] : []),
      `      "xCuotas", COUNTROWS ( '${t}' ),`,
      `      "xSaldoCapital", SUM ( ${c('Saldo_Capital')} ),`,
      `      "xIntDto", SUM ( ${c('Saldo_Interes_a_dto_')} ),`,
      `      "xIntDevVN", SUM ( ${c('Int Dev Calculado VN')} ),`,
      `      "xIntDevVD", SUM ( ${c('Int Dev Calculado VD')} ),`,
      `      "xSaldoDeuda", SUM ( ${c('SaldoDeDeuda')} )`,
      '    )',
      'EVALUATE',
      '  SELECTCOLUMNS (',
      '    T,',
      `    "Titular", ${c('CUITDeudor')},`,
      "    \"Negocio\", 'Fideicomiso'[FideicomisoSerie],",
      "    \"Fideicomiso\", 'Fideicomiso'[Fideicomiso],",
      "    \"FideicomisoId\", 'Fideicomiso'[FideicomisoId],",
      `    "Estado Cuota", ${c('FideicomisoCreditoCuotaEstadoId')},`,
      `    "Estado Cuota Desc", LOOKUPVALUE ( 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstado], 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstadoId], ${c('FideicomisoCreditoCuotaEstadoId')} ),`,
      `    "Situacion ePortfolio", ${c('Situacion ePortfolio')},`,
      "    \"Periodo\", 'Fecha Periodo'[Mes],",
      '    "Cuotas", [xCuotas],',
      '    "Saldo Capital", [xSaldoCapital],',
      '    "Saldo Int a Dto", [xIntDto],',
      '    "Int Dev a Cobrar", [xIntDevVN],',
      '    "Int Dev Calculado VD", [xIntDevVD],',
      '    "Saldo de Deuda", [xSaldoDeuda]',
      '  )',
      'ORDER BY [Titular]',
    ].join('\n');
  }

  // Saldo de deuda por fiduciante y mes de vencimiento, sin filtrar negocios. Cuotas de la última foto mensual
  // (Periodo más reciente) vencidas hasta antes de ayer (la cobranza de ayer y hoy puede no estar bajada). Deuda impaga = cuotas en estado
  // Impaga (4) por su valor (capital + interés, "ficuo valor cuota"); además, lo que falta cobrar de las Paga Parcial (1)
  // = saldo de capital + saldo de interés. Saldo de deuda = impago + saldo de Paga Parcial. Quedan afuera Normal (0),
  // Paga (2) y Paga a Regularizar (3) (cobradas, saldo 0).
  function daxSaldoDeuda(opciones = {}) {
    const t = opciones.tabla || PBI_TABLA, c = n => `'${t}'[${n}]`;
    const hasta = opciones.hasta ? `DATE ( ${opciones.hasta.slice(0, 4)}, ${Number(opciones.hasta.slice(5, 7))}, ${Number(opciones.hasta.slice(8, 10))} )` : 'TODAY () - 2';
    // Una misma cuota puede estar repetida en la foto (otro lote u otra fecha de cálculo, a veces con otro estado):
    // se toma el renglón más reciente de cada cuota (fecha de cálculo y número de lote) antes de mirar el estado.
    // Además devuelve, por fiduciante (renglones sin vencimiento), las cuotas vencidas que siguen en estado Normal: nadie
    // las marcó como pagas ni impagas, así que su estado en Power BI no está actualizado.
    return [
      'DEFINE',
      `  VAR Hasta = ${hasta}`,
      // Foto de cartera: la última, o la del mes elegido (ej. 2026-09 = cierre de septiembre, como el reporte del BI).
      opciones.periodo ? `  VAR UltimoPeriodo = CALCULATE ( MAX ( ${c('Periodo')} ), FILTER ( ALL ( ${c('Periodo')} ), FORMAT ( ${c('Periodo')}, "yyyy-MM" ) = "${String(opciones.periodo).slice(0, 7).replace(/"/g, '')}" ) )`
        : `  VAR UltimoPeriodo = MAX ( ${c('Periodo')} )`,
      '  VAR T = SELECTCOLUMNS (',
      `      FILTER ( '${t}', ${c('Periodo')} = UltimoPeriodo && ${c('CuotaFechaVencimientoId')} <= Hasta ),`,
      `      "Clave", ${c('NroCredito')} & "|" & ${c('CuotaNumero')},`,
      `      "Orden", FORMAT ( ${c('Fecha de Calculo')}, "yyyyMMdd" ) & FORMAT ( ${c('Numero de Lote')}, "000" ),`,
      `      "Fid", ${c('EnteFiducianteId')} & "",`,
      `      "Est", ${c('FideicomisoCreditoCuotaEstadoId')} & "",`,
      `      "Vto", FORMAT ( ${c('CuotaFechaVencimientoId')}, "yyyy-MM-dd" ),`,
      `      "Calc", ${c('Fecha de Calculo')},`,
      `      "Valor", ${c('Capital')} + ${c('Interes')},`,
      `      "Saldo", ${c('Saldo_Capital')} + ${c('Saldo_Interes')} )`,
      '  VAR Ult = SELECTCOLUMNS ( GROUPBY ( T, [Clave], "M", MAXX ( CURRENTGROUP (), [Orden] ) ), "Clave", [Clave] & "", "Orden", [M] & "" )',
      '  VAR Ultimas = NATURALINNERJOIN ( T, Ult )',
      '  VAR G = GROUPBY ( FILTER ( Ultimas, [Est] IN { "1", "4" } ), [Fid], [Vto],',
      '      "Cuotas", SUMX ( CURRENTGROUP (), IF ( [Est] = "4", 1, 0 ) ), "Deuda", SUMX ( CURRENTGROUP (), IF ( [Est] = "4", [Valor], 0 ) ),',
      '      "CuotasPP", SUMX ( CURRENTGROUP (), IF ( [Est] = "1", 1, 0 ) ), "SaldoPP", SUMX ( CURRENTGROUP (), IF ( [Est] = "1", [Saldo], 0 ) ) )',
      '  VAR SinMarcar = SELECTCOLUMNS ( GROUPBY ( Ultimas, [Fid], "N", SUMX ( CURRENTGROUP (), IF ( [Est] = "0", 1, 0 ) ), "V", SUMX ( CURRENTGROUP (), IF ( [Est] = "0", [Valor], 0 ) ),',
      '      "C", MAXX ( CURRENTGROUP (), [Calc] ) ), "Fid", [Fid], "Vto", "", "Cuotas", [N], "Deuda", [V], "CuotasPP", 0, "SaldoPP", 0 )',
      'EVALUATE',
      '  ADDCOLUMNS ( UNION ( G, SinMarcar ),',
      "    \"Fiduciante\", LOOKUPVALUE ( 'Fiduciante'[Ente], 'Fiduciante'[EnteId], [Fid] ),",
      '    "Periodo", UltimoPeriodo, "Hasta", Hasta )',
      'ORDER BY [Fid], [Vto]',
    ].join('\n');
  }
  // Detalle del saldo de deuda por deudor y crédito: un renglón por fiduciante, CUIT del deudor, número de crédito y
  // fecha de vencimiento, con lo impago (estado 4) y el saldo de las cuotas Paga Parcial (estado 1). Mismo criterio que
  // daxSaldoDeuda (última foto de cartera o la del mes elegido, el renglón más reciente de cada cuota).
  function daxSaldoDeudaDetalle(opciones = {}) {
    const t = opciones.tabla || PBI_TABLA, c = n => `'${t}'[${n}]`;
    const hasta = opciones.hasta ? `DATE ( ${opciones.hasta.slice(0, 4)}, ${Number(opciones.hasta.slice(5, 7))}, ${Number(opciones.hasta.slice(8, 10))} )` : 'TODAY () - 2';
    return [
      'DEFINE',
      `  VAR Hasta = ${hasta}`,
      opciones.periodo ? `  VAR UltimoPeriodo = CALCULATE ( MAX ( ${c('Periodo')} ), FILTER ( ALL ( ${c('Periodo')} ), FORMAT ( ${c('Periodo')}, "yyyy-MM" ) = "${String(opciones.periodo).slice(0, 7).replace(/"/g, '')}" ) )`
        : `  VAR UltimoPeriodo = MAX ( ${c('Periodo')} )`,
      '  VAR T = SELECTCOLUMNS (',
      `      FILTER ( '${t}', ${c('Periodo')} = UltimoPeriodo && ${c('CuotaFechaVencimientoId')} <= Hasta ),`,
      `      "Clave", ${c('NroCredito')} & "|" & ${c('CuotaNumero')},`,
      `      "Orden", FORMAT ( ${c('Fecha de Calculo')}, "yyyyMMdd" ) & FORMAT ( ${c('Numero de Lote')}, "000" ),`,
      `      "Fid", ${c('EnteFiducianteId')} & "",`,
      `      "Cuit", ${c('CUITDeudor')} & "",`,
      `      "Cred", ${c('NroCredito')} & "",`,
      `      "Est", ${c('FideicomisoCreditoCuotaEstadoId')} & "",`,
      `      "Vto", FORMAT ( ${c('CuotaFechaVencimientoId')}, "yyyy-MM-dd" ),`,
      `      "Valor", ${c('Capital')} + ${c('Interes')},`,
      `      "Saldo", ${c('Saldo_Capital')} + ${c('Saldo_Interes')} )`,
      '  VAR Ult = SELECTCOLUMNS ( GROUPBY ( T, [Clave], "M", MAXX ( CURRENTGROUP (), [Orden] ) ), "Clave", [Clave] & "", "Orden", [M] & "" )',
      '  VAR Ultimas = NATURALINNERJOIN ( T, Ult )',
      '  VAR G = GROUPBY ( FILTER ( Ultimas, [Est] IN { "1", "4" } ), [Fid], [Cuit], [Cred], [Vto],',
      '      "Cuotas", SUMX ( CURRENTGROUP (), IF ( [Est] = "4", 1, 0 ) ), "Deuda", SUMX ( CURRENTGROUP (), IF ( [Est] = "4", [Valor], 0 ) ),',
      '      "CuotasPP", SUMX ( CURRENTGROUP (), IF ( [Est] = "1", 1, 0 ) ), "SaldoPP", SUMX ( CURRENTGROUP (), IF ( [Est] = "1", [Saldo], 0 ) ) )',
      'EVALUATE',
      "  ADDCOLUMNS ( G, \"Fiduciante\", LOOKUPVALUE ( 'Fiduciante'[Ente], 'Fiduciante'[EnteId], [Fid] ) )",
      'ORDER BY [Fiduciante], [Cuit], [Cred], [Vto]',
    ].join('\n');
  }
  // Renglones del detalle: [{ fiduciante, cuitFid, cuit, credito, vto, cuotas, impago, cuotasPP, pp, saldo }].
  function armarDeudaDetalle(respuesta) {
    const num = v => Number(v) || 0;
    return leerFilasPowerBI(respuesta).datos.map(r => ({
      fiduciante: String(r.Fiduciante || ''), cuitFid: String(r.Fid == null ? '' : r.Fid), cuit: String(r.Cuit == null ? '' : r.Cuit).replace(/\D/g, ''),
      credito: String(r.Cred == null ? '' : r.Cred), vto: String(r.Vto || '').slice(0, 10),
      cuotas: num(r.Cuotas), impago: round2(num(r.Deuda)), cuotasPP: num(r.CuotasPP), pp: round2(num(r.SaldoPP)),
    })).map(x => Object.assign(x, { saldo: round2(x.impago + x.pp) })).filter(x => x.saldo || x.cuotas || x.cuotasPP);
  }
  // Tabla fiduciante × mes: { meses, filas: [{ cuit, fiduciante, porMes: {mes: deuda}, fechas: {mes: [vencimientos]},
  // cuotas, total }], totalesMes, total }. Power BI devuelve un renglón por fiduciante y fecha de vencimiento.
  function armarSaldoDeuda(respuesta) {
    const todos = leerFilasPowerBI(respuesta).datos;
    // Renglones sin vencimiento: cuotas vencidas de cada fiduciante que siguen en estado Normal (sin actualizar).
    const sinMarcar = [];
    let periodo = '', hasta = '';
    todos.forEach(r => {
      const cuit = String(r.Fid == null ? '' : r.Fid);
      if (!r.Vto && Number(r.Cuotas) > 0) sinMarcar.push({ cuit, fiduciante: r.Fiduciante || cuit, cuotas: Number(r.Cuotas), valor: round2(Number(r.Deuda) || 0) });
      periodo = periodo || String(r.Periodo || '').slice(0, 10);
      hasta = hasta || String(r.Hasta || '').slice(0, 10);
    });
    const datos = todos.filter(r => r.Vto);
    datos.forEach(r => { r.Vto = String(r.Vto).slice(0, 10); r.Mes = r.Vto.slice(0, 7); });
    const meses = [...new Set(datos.filter(r => Number(r.Deuda)).map(r => String(r.Mes)))].sort();
    const porFid = new Map();
    datos.forEach(r => {
      const cuit = String(r.Fid == null ? '' : r.Fid);
      if (!porFid.has(cuit)) porFid.set(cuit, { cuit, fiduciante: r.Fiduciante || cuit, porMes: {}, fechas: {}, porDia: {}, ppPorDia: {}, cuotas: 0, total: 0, ppCuotas: 0, pp: 0 });
      const f = porFid.get(cuit), v = Number(r.Deuda) || 0, pp = Number(r.SaldoPP) || 0;
      f.ppCuotas += Number(r.CuotasPP) || 0;
      f.pp = round2(f.pp + pp);
      if (r.Vto && pp) f.ppPorDia[r.Vto] = round2((f.ppPorDia[r.Vto] || 0) + pp);
      if (!v) return;
      f.porMes[r.Mes] = round2((f.porMes[r.Mes] || 0) + v);
      if (r.Vto) f.porDia[r.Vto] = round2((f.porDia[r.Vto] || 0) + v);
      if (r.Vto) { f.fechas[r.Mes] = f.fechas[r.Mes] || []; if (!f.fechas[r.Mes].includes(r.Vto)) f.fechas[r.Mes].push(r.Vto); f.fechas[r.Mes].sort(); }
      f.cuotas += Number(r.Cuotas) || 0;
      f.total = round2(f.total + v);
    });
    sinMarcar.sort((a, b) => b.valor - a.valor);
    porFid.forEach(f => { f.saldoDeuda = round2(f.total + f.pp); });
    const filas = [...porFid.values()].filter(f => f.total || f.pp).sort((a, b) => (b.total + b.pp) - (a.total + a.pp));
    const totalesMes = Object.fromEntries(meses.map(m => [m, round2(filas.reduce((s, f) => s + (f.porMes[m] || 0), 0))]));
    const total = round2(filas.reduce((s, f) => s + f.total, 0)), pp = round2(filas.reduce((s, f) => s + f.pp, 0));
    return { meses, filas, totalesMes, total, cuotas: filas.reduce((s, f) => s + f.cuotas, 0), pp, ppCuotas: filas.reduce((s, f) => s + f.ppCuotas, 0),
      saldoDeuda: round2(total + pp), periodo, hasta, sinMarcar };
  }

  // Consultas de diagnóstico: qué fideicomisos y periodos hay en la tabla de cuotas y cómo se ven por la dimensión Fideicomiso.
  function daxDiagnosticoPowerBI(tabla = PBI_TABLA) {
    const c = n => `'${tabla}'[${n}]`;
    return {
      porTabla: ['EVALUATE', 'SUMMARIZECOLUMNS (', `  ${c('FideicomisoId')},`, `  ${c('Periodo')},`, `  ${c('Fecha de Corte')},`,
        `  "Cuotas", COUNTROWS ( '${tabla}' ),`, `  "Saldo capital", SUM ( ${c('Saldo_Capital')} )`, ')',
        `ORDER BY ${c('FideicomisoId')}, ${c('Periodo')}`].join('\n'),
      porDimension: ['EVALUATE', 'SUMMARIZECOLUMNS (', "  'Fideicomiso'[FideicomisoId],", "  'Fideicomiso'[FideicomisoSerie],", "  'Fideicomiso'[Fideicomiso],",
        "  'Fecha Periodo'[Mes],", `  "Cuotas", COUNTROWS ( '${tabla}' ),`, `  "Periodo (tabla de cuotas)", MAX ( ${c('Periodo')} ),`, `  "Saldo capital", SUM ( ${c('Saldo_Capital')} )`, ')',
        "ORDER BY 'Fideicomiso'[FideicomisoId], 'Fecha Periodo'[Mes]"].join('\n'),
    };
  }

  // Filas que devuelve Power BI (firstTableRows del flujo o la respuesta cruda de executeQueries):
  // las claves vienen como "[Titular]" o "tabla[Columna]"; se dejan solo con el nombre de la columna.
  // ---------------------------------------------------- CUOTAS QUE VENCEN EN DÍAS NO HÁBILES (ePortfolio_Mensual)
  // Cuotas del último periodo (o del indicado) que no están pagas ni dadas de baja y cuyo vencimiento cae en un día que el
  // calendario del modelo ('Fecha Vencimiento'[DiaEsHabil]) marca como no hábil (fines de semana y feriados). Estados excluidos:
  // los que empiezan con "Paga" (Paga, Paga a Regularizar) salvo "Paga Parcial", que todavía tiene saldo, y los que dicen "baja".
  // opciones: { excluir: ['AAAA-MM-DD', …] fechas a no contar, periodo: 'AAAA-MM-DD' (fin de mes; vacío = el último), fiduciante: 'nombre exacto' (vacío = todos), desde, hasta ('AAAA-MM-DD') }
  const DAX_COLUMNAS_NO_HABIL = [
    ['Fiduciante', 'xFdte'], ['Fideicomiso', 'RELATED ( \'Fideicomiso\'[Fideicomiso] )'], ['Serie', 'RELATED ( \'Fideicomiso\'[FideicomisoSerie] )'],
    ['FideicomisoId', "RELATED ( 'Fideicomiso'[FideicomisoId] )"], ['Nro crédito', 'NroCredito'], ['Cuota', 'CuotaNumero'], ['CUIT deudor', 'CUITDeudor'],
    ['Vencimiento', 'CuotaFechaVencimientoId'], ['Estado Id', 'FideicomisoCreditoCuotaEstadoId'],
    ['Estado', 'xEstado'], ['Capital', 'Capital'], ['Saldo capital', 'Saldo_Capital'], ['Interés', 'Interes'], ['Saldo interés', 'Saldo_Interes'],
    ['Comisión', 'Comision'], ['Saldo comisión', 'Saldo_Comision'], ['Seguro', 'Seguro'], ['Saldo seguro', 'Saldo_Seguro'], ['Gastos', 'Gastos'], ['Saldo gastos', 'Saldo_Gastos'],
    ['Saldo punitorios', 'Saldo Punitorios'], ['Saldo de deuda', 'SaldoDeDeuda'], ['Valor nominal', 'ValorNominal'], ['Nro lote', 'Numero de Lote'], ['Fecha de corte', 'Fecha de Corte'], ['Periodo', 'Periodo'],
  ];
  // El calendario del modelo ('Fecha Vencimiento'[DiaEsHabil]) marca como hábil todo desde marzo de 2027 (incluso sábados y domingos),
  // así que los días no hábiles se calculan acá (sábados, domingos y feriadosArgentina) y se piden por fecha. Se suman los feriados
  // y puentes que el modelo sí tiene cargados (daxFeriadosModelo).
  const DAX_ESTADOS_ABIERTOS = [
    '  VAR EstadosAbiertos =',
    "    SELECTCOLUMNS ( FILTER ( 'FideicomisoCreditoCuotaEstado',",
    "      NOT ( SEARCH ( \"baja\", 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstado], 1, 0 ) > 0 )",
    "      && ( LEFT ( 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstado], 4 ) <> \"Paga\" || 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstado] = \"Paga Parcial\" ) ),",
    "      \"id\", 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstadoId] )",
  ];
  const dax_fecha = x => { const m = String(x || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `DATE ( ${+m[1]}, ${+m[2]}, ${+m[3]} )` : ''; };
  const dax_texto = x => '"' + String(x).replace(/"/g, '""') + '"';
  function daxPeriodoCuotas(opciones, t) {
    return dax_fecha(opciones.periodo) || `CALCULATE ( MAX ( '${t}'[Periodo] ), ALL ( '${t}' ) )`;
  }
  // Cuotas abiertas (no pagas, sin baja) por fiduciante y fecha de vencimiento: cuántas hay de cada una.
  function daxFiduciantesNoHabiles(opciones = {}) {
    const t = opciones.tabla || PBI_TABLA, c = n => `'${t}'[${n}]`;
    return [
      'DEFINE', `  VAR ElPeriodo = ${daxPeriodoCuotas(opciones, t)}`, ...DAX_ESTADOS_ABIERTOS,
      'EVALUATE', '  CALCULATETABLE (', `    SUMMARIZECOLUMNS ( 'Fiduciante'[Ente], ${c('CuotaFechaVencimientoId')}, "xCuotas", COUNTROWS ( '${t}' ) ),`,
      `    ${c('Periodo')} = ElPeriodo,`, `    TREATAS ( EstadosAbiertos, ${c('FideicomisoCreditoCuotaEstadoId')} ),`, "    'Fiduciante'[ETLCurrent] = TRUE () )",
    ].join('\n');
  }
  // Días no hábiles que el calendario del modelo tiene cargados entre dos fechas (los feriados y puentes; los fines de semana ya los sé).
  function daxFeriadosModelo(desde, hasta) {
    return ['EVALUATE', "  SELECTCOLUMNS ( FILTER ( 'Fecha Vencimiento',", `    'Fecha Vencimiento'[DiaEsHabil] = "NO" && 'Fecha Vencimiento'[Fecha] >= ${dax_fecha(desde)} && 'Fecha Vencimiento'[Fecha] <= ${dax_fecha(hasta)} ),`,
      "    \"f\", 'Fecha Vencimiento'[Fecha], \"d\", 'Fecha Vencimiento'[DiaDeSemanaNombre] )"].join('\n');
  }
  // Detalle de las cuotas de un fiduciante que vencen en las fechas indicadas ('AAAA-MM-DD', unas pocas por consulta).
  function daxCuotasNoHabiles(opciones = {}) {
    const t = opciones.tabla || PBI_TABLA, c = n => `'${t}'[${n}]`;
    const fechas = (opciones.fechas || []).map(dax_fecha).filter(Boolean);
    if (!fechas.length) throw new Error('daxCuotasNoHabiles: faltan las fechas de vencimiento');
    const filtros = [`${c('Periodo')} = ElPeriodo`, `TREATAS ( EstadosAbiertos, ${c('FideicomisoCreditoCuotaEstadoId')} )`, `${c('CuotaFechaVencimientoId')} IN { ${fechas.join(', ')} }`, "'Fiduciante'[ETLCurrent] = TRUE ()"];
    if (opciones.fiduciante) filtros.push(`'Fiduciante'[Ente] = ${dax_texto(opciones.fiduciante)}`);
    const cols = DAX_COLUMNAS_NO_HABIL.map(([h, e]) => `    "${h}", ${e === 'xFdte' || e === 'xEstado' ? '[' + e + ']' : /[(\[]/.test(e) ? e : c(e)}`).join(',\n');
    return [
      'DEFINE', `  VAR ElPeriodo = ${daxPeriodoCuotas(opciones, t)}`, ...DAX_ESTADOS_ABIERTOS,
      '  VAR Base =', `    CALCULATETABLE ( '${t}',`, '      ' + filtros.join(',\n      ') + ' )',
      'EVALUATE', '  SELECTCOLUMNS (', '    ADDCOLUMNS ( Base,',
      `      "xFdte", ${opciones.fiduciante ? dax_texto(opciones.fiduciante) : `LOOKUPVALUE ( 'Fiduciante'[Ente], 'Fiduciante'[EnteId], ${c('EnteFiducianteId')}, 'Fiduciante'[ETLCurrent], TRUE () )`},`,
      `      "xEstado", LOOKUPVALUE ( 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstado], 'FideicomisoCreditoCuotaEstado'[FideicomisoCreditoCuotaEstadoId], ${c('FideicomisoCreditoCuotaEstadoId')} ) ),`,
      cols, '  )',
    ].join('\n');
  }
  // Plan de consultas: de los conteos por fiduciante y fecha (daxFiduciantesNoHabiles) arma, por fiduciante, los grupos de fechas no
  // hábiles con a lo sumo `maxFilas` cuotas cada uno (Power BI corta las respuestas grandes). `feriadosExtra`: feriados del modelo;
  // `excluir`: fechas que no se cuentan (por ejemplo un feriado decretado a último momento).
  function planCuotasNoHabiles(conteos, opciones = {}) {
    const maxFilas = opciones.maxFilas || 6000, excluir = new Set(opciones.excluir || []);
    const porFdte = new Map(), fechas = [];
    (conteos || []).forEach(r => {
      const f = String(r.CuotaFechaVencimientoId || '').slice(0, 10), n = Number(r.xCuotas) || 0, nombre = r.Ente;
      if (!nombre || !/^\d{4}-\d{2}-\d{2}$/.test(f) || !n) return;
      fechas.push(f);
      if (!porFdte.has(nombre)) porFdte.set(nombre, []);
      porFdte.get(nombre).push({ f, n });
    });
    if (!fechas.length) return [];
    fechas.sort();
    const noHab = new Set(diasNoHabiles(fechas[0], fechas[fechas.length - 1], opciones.feriadosExtra || []));
    return [...porFdte.keys()].sort().map(nombre => {
      const dias = porFdte.get(nombre).filter(x => noHab.has(x.f) && !excluir.has(x.f)).sort((a, b) => a.f.localeCompare(b.f));
      const grupos = []; let g = null;
      dias.forEach(x => { if (!g || (g.n + x.n > maxFilas && g.fechas.length)) { g = { fechas: [], n: 0 }; grupos.push(g); } g.fechas.push(x.f); g.n += x.n; });
      return { fiduciante: nombre, cuotas: dias.reduce((a, x) => a + x.n, 0), grupos: grupos.map(x => x.fechas) };
    }).filter(p => p.cuotas);
  }
  // Una cuota por fila con día de la semana y motivo: Sábado, Domingo o Feriado (día no hábil de lunes a viernes).
  const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  function filaNoHabil(r) {
    const f = String(r['Vencimiento'] == null ? '' : r['Vencimiento']).slice(0, 10);
    const m = f.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
    const finde = dow === 0 || dow === 6;
    return Object.assign({}, r, { 'Vencimiento': f, 'Día de la semana': DIAS_SEMANA[dow], 'Día': finde ? DIAS_SEMANA[dow] : 'Feriado' });
  }

  // Feriados nacionales de Argentina de un año (Ley 27.399): inamovibles, Carnaval y Viernes Santo según la Pascua, y trasladables
  // (17/6, 17/8, 12/10, 20/11: martes y miércoles pasan al lunes anterior; jueves y viernes, al lunes siguiente).
  // No incluye los "días puente" ni los feriados que decreta el Ejecutivo cada año: se agregan a mano.
  // Devuelve ['AAAA-MM-DD', ...] ordenado.
  function feriadosArgentina(anio) {
    const f = (m, d) => new Date(Date.UTC(anio, m - 1, d));
    const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433);
    const mes = Math.floor((h + l - 7 * m + 90) / 25), dia = (h + l - 7 * m + 114) % 31 + 1;
    const pascua = f(mes, dia), mas = n => new Date(pascua.getTime() + n * 86400000);
    const trasl = (m, dd) => { const x = f(m, dd), w = x.getUTCDay(); return w === 2 || w === 3 ? new Date(x.getTime() - (w - 1) * 86400000) : w === 4 || w === 5 ? new Date(x.getTime() + (8 - w) * 86400000) : x; };
    const dias = [f(1, 1), mas(-48), mas(-47), f(3, 24), f(4, 2), mas(-2), f(5, 1), f(5, 25), trasl(6, 17), f(6, 20), f(7, 9), trasl(8, 17), trasl(10, 12), trasl(11, 20), f(12, 8), f(12, 25)];
    return [...new Set(dias.map(x => x.toISOString().slice(0, 10)))].sort();
  }
  // Días no hábiles entre dos fechas ('AAAA-MM-DD', inclusive): sábados, domingos y feriados de feriadosArgentina (más "extra").
  function diasNoHabiles(desde, hasta, extra = []) {
    const fer = new Set(extra), out = [];
    for (let y = Number(desde.slice(0, 4)); y <= Number(hasta.slice(0, 4)); y++) feriadosArgentina(y).forEach(x => fer.add(x));
    for (let t = Date.parse(desde + 'T00:00:00Z'); t <= Date.parse(hasta + 'T00:00:00Z'); t += 86400000) {
      const x = new Date(t), iso = x.toISOString().slice(0, 10), w = x.getUTCDay();
      if (w === 0 || w === 6 || fer.has(iso)) out.push(iso);
    }
    return out;
  }
  // Arma las hojas del Excel: "Resumen" (una fila por fiduciante) y una hoja por fiduciante con el detalle de cada cuota.
  // porFiduciante: [{ fiduciante, filas: [fila de Power BI leída con leerFilasPowerBI().datos] }]
  function armarCuotasNoHabiles(porFiduciante) {
    const orden = ['Fiduciante', 'Fideicomiso', 'Serie', 'FideicomisoId', 'Nro crédito', 'Cuota', 'CUIT deudor', 'Vencimiento', 'Día de la semana', 'Día', 'Estado Id', 'Estado'];
    const resto = DAX_COLUMNAS_NO_HABIL.map(x => x[0]).filter(h => !orden.includes(h));
    const encabezados = orden.concat(resto);
    const usados = new Set();
    const nombreHoja = n => {
      let b = String(n || 'Sin fiduciante').replace(/[\\\/?*\[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Fiduciante', k = b, i = 2;
      while (usados.has(k.toLowerCase())) { const suf = ' ' + i++; k = b.slice(0, 31 - suf.length) + suf; }
      usados.add(k.toLowerCase());
      return k;
    };
    usados.add('resumen');
    const hojas = [], resumen = [];
    (porFiduciante || []).slice().sort((a, b) => String(a.fiduciante).localeCompare(String(b.fiduciante))).forEach(g => {
      const filas = (g.filas || []).map(filaNoHabil).filter(Boolean)
        .sort((a, b) => a['Vencimiento'].localeCompare(b['Vencimiento']) || String(a['Serie']).localeCompare(String(b['Serie']), 'es', { numeric: true }) || Number(a['Nro crédito']) - Number(b['Nro crédito']) || Number(a['Cuota']) - Number(b['Cuota']));
      if (!filas.length) return;
      const cuenta = d => filas.filter(f => f['Día'] === d).length;
      resumen.push({ 'Fiduciante': g.fiduciante, 'Cuotas': filas.length, 'Créditos': new Set(filas.map(f => f['Serie'] + '|' + f['Nro crédito'])).size,
        'Sábado': cuenta('Sábado'), 'Domingo': cuenta('Domingo'), 'Feriado': cuenta('Feriado'),
        'Saldo capital': Math.round(filas.reduce((a, f) => a + (Number(f['Saldo capital']) || 0), 0) * 100) / 100,
        'Saldo de deuda': Math.round(filas.reduce((a, f) => a + (Number(f['Saldo de deuda']) || 0), 0) * 100) / 100 });
      hojas.push({ nombre: nombreHoja(g.fiduciante), encabezados, filas });
    });
    return { resumen, hojas };
  }

  function leerFilasPowerBI(respuesta) {
    let filas = respuesta;
    if (filas && !Array.isArray(filas)) {
      filas = filas.filas || filas.firstTableRows || filas.rows
        || (filas.results && filas.results[0] && filas.results[0].tables && filas.results[0].tables[0] && filas.results[0].tables[0].rows);
    }
    if (typeof filas === 'string') { try { filas = JSON.parse(filas); } catch (e) { /* no es JSON */ } }
    if (!Array.isArray(filas)) throw new Error('Power BI no devolvió filas (se esperaba una lista en "filas" o "firstTableRows").');
    const limpiar = k => { const m = String(k).match(/\[([^\]]*)\]\s*$/); return (m ? m[1] : String(k)).trim(); };
    const encabezados = [];
    const datos = filas.map(r => {
      const o = {};
      Object.keys(r || {}).forEach(k => { const h = limpiar(k); if (!encabezados.includes(h)) encabezados.push(h); o[h] = r[k]; });
      return o;
    });
    // Periodo y fecha de corte como texto corto (Power BI manda las fechas como 2026-09-30T00:00:00).
    datos.forEach(o => Object.keys(o).forEach(h => {
      if (typeof o[h] === 'string' && /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?Z?$/.test(o[h])) o[h] = o[h].slice(0, 10);
    }));
    const colCantidad = encabezados.find(h => normalizar(h) === 'cuotas') || '';
    // Identificadores que no son importes (vienen numéricos de Power BI).
    const noSumar = encabezados.filter(h => /^(titular|negocio|fideicomisoid|estado cuota|situacion eportfolio)$/.test(normalizar(h)));
    return { encabezados, datos, colCantidad, noSumar };
  }

  // ------------------------------------------------------------ INVENTARIO DE GARANTÍAS
  // Reportes de ancho fijo del sistema de cartera (garhicon.sqr "asociadas a deuda", garhisin.sqr "no asociadas a producto").
  // Detalle: MONEDA · PREF. (S/N) · ABIERTA_CERRADA · TIPO GARANTIA [43,65) · CODIGO GARANTIA [65,91) · CLIENTE [91,97)
  // · DESCRIPCION CLIENTE · MONTO PESOS · MONTO MONEDA ORIG. Los importes se toman del final de la línea
  // (la descripción puede traer caracteres de dos bytes que corren las columnas).
  const MONEDAS_GARANTIA = { 2: 'Dólar EE.UU.', 80: 'Pesos' };
  function leerInventarioGarantias(texto, nombreArchivo = '') {
    const lineas = String(texto).replace(/\r/g, '').split('\n');
    const num = v => Number(String(v).replace(/,/g, ''));
    let reporte = '', titulo = '', fecha = '';
    const filas = [], controles = [];
    for (const l of lineas) {
      if (!reporte) { const m = l.match(/REPORTE\s*:\s*(\S+)/); if (m) reporte = m[1]; }
      if (!titulo) { const m = l.match(/HISTORICO DE (GARANTIAS[A-Z ]+?)\s{2,}/); if (m) titulo = m[1].trim(); }
      if (!fecha) { const m = l.match(/\bAL:\s*(\d{1,2}\/[A-Z]{3}\/\d{4})/); if (m) fecha = m[1]; }
      const d = l.match(/^\s+(\d+)\s+([SN])\s+([AC])\s/);
      if (d && l.length > 100) {
        const m = l.slice(97).match(/^(.*?)\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})\s*$/);
        if (!m) continue;
        filas.push({
          moneda: Number(d[1]), monedaDesc: MONEDAS_GARANTIA[Number(d[1])] || String(d[1]), preferida: d[2] === 'S',
          abiertaCerrada: d[3], tipo: l.slice(43, 65).trim(), codigo: l.slice(65, 91).trim(), cliente: l.slice(91, 97).trim(),
          descripcion: m[1].trim(), montoPesos: num(m[2]), montoOrigen: num(m[3]),
        });
        continue;
      }
      // Nombre completo del tipo (el detalle lo trae cortado a 22 caracteres).
      const t = l.match(/\*\*\* TOTAL TIPO GARANTIA (.+?) EN MONEDA /);
      if (t) { filas.filter(f => f.tipo !== t[1] && t[1].startsWith(f.tipo)).forEach(f => { f.tipo = t[1]; }); continue; }
      const c = l.match(/\*\* TOTAL (NO PREFERIDA|PREFERIDA) PARA MONEDA (.+?) ES:\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})/);
      if (c) controles.push({ preferida: c[1] === 'PREFERIDA', moneda: c[2].trim(), montoPesos: num(c[3]), montoOrigen: num(c[4]) });
    }
    if (!filas.length) throw new Error(`${nombreArchivo || 'El archivo'} no tiene líneas de garantías (se espera el reporte HISTORICO DE GARANTIAS VIGENTES).`);
    const origen = /garhicon/i.test(reporte) || /ASOCIADAS A DEUDA/.test(titulo) ? 'Asociada a deuda'
      : /garhisin/i.test(reporte) || /NO ASOCIADAS/.test(titulo) ? 'No asociada a producto' : (titulo || reporte);
    filas.forEach(f => Object.assign(f, { origen, fecha, archivo: nombreArchivo }));
    // Control: los subtotales "** TOTAL PREFERIDA / NO PREFERIDA" del reporte contra la suma del detalle.
    const diferencias = controles.map(c => {
      const desc = c.moneda.toUpperCase().startsWith('PESOS') ? 'Pesos' : 'Dólar EE.UU.';
      const suma = round2(filas.filter(f => f.preferida === c.preferida && f.monedaDesc === desc).reduce((a, f) => a + f.montoPesos, 0));
      return Object.assign(c, { suma, ok: Math.abs(suma - c.montoPesos) < 0.01 });
    });
    return { reporte, titulo, fecha, origen, filas, controles: diferencias };
  }

  // ------------------------------------------------------------ USO DE ACUERDOS (ccusosob.sqr, libro de deudores)
  // Reporte de cuentas corrientes por oficina (ccusosob_<fecha>_ofN.lis). Detalle: CUENTA · NOMBRE (18 car.) · TIPO
  // (O / C1 / C2…) · LIMITE · TASA · FECHA USO · TOTAL UTILIZADO · INT.CONTRATADO · INT.EXEDIDO · INT.LIQUIDADO · ESTADO…
  // La cuenta y el nombre vienen solo en el primer uso de cada cuenta. Los intereses se ubican por la columna donde
  // termina el importe (el nombre puede traer caracteres de dos bytes que corren la línea uno o dos lugares).
  function leerUsoAcuerdos(texto, nombreArchivo = '') {
    const lineas = String(texto).replace(/\r/g, '').split('\n');
    const num = v => Number(String(v).replace(/,/g, ''));
    let fecha = '', oficina = '', oficinaNro = 0, moneda = '', cuenta = '', nombre = '', ultima = null;
    const filas = [], totalesCuenta = [], generales = [];
    const iso = t => { const m = String(t || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    for (const l of lineas) {
      if (!fecha) { const m = l.match(/FEC\. PROCESO:\s*(\d{2}\/\d{2}\/\d{4})/); if (m) fecha = iso(m[1]); }
      const o = l.match(/^OFICINA:\s*(.+?)\s*\((\d+)\)/);
      if (o) { oficina = o[1].trim(); oficinaNro = Number(o[2]); continue; }
      const mo = l.match(/^MONEDA:\s*(.+?)\s*\((\d+)\)/);
      if (mo) { moneda = Number(mo[2]); continue; }
      const a = l.match(/^ (\d-\d{3}-\d{10}-\d)\s/);
      const d = l.match(/^(.*?)\s+(\S+)\s+(?:-?[\d,]+\.\d{2}\s+)?-?\d+\.\d{4}\s+(\d{2}\/\d{2}\/\d{4})\s/);
      if (d && (a || /^\s{30,}\S/.test(l))) {
        if (a) { cuenta = a[1]; nombre = d[1].slice(a[0].length).trim(); }
        if (!cuenta) continue;
        let contratado = 0, excedido = 0, liquidado = 0;
        for (const m of l.matchAll(/-?[\d,]+\.\d{2}(?![\d.])/g)) {
          const fin = m.index + m[0].length;
          if (fin >= 124 && fin <= 142) contratado += num(m[0]);
          else if (fin >= 143 && fin <= 162) excedido += num(m[0]);
          else if (fin >= 163 && fin <= 182) liquidado += num(m[0]);
        }
        const resto = l.match(/\s([A-Z])\s+\d{2}\/\d{2}\/\d{4}/);
        ultima = { cuenta, nombre, tipo: d[2], fechaUso: iso(d[3]), contratado: round2(contratado), excedido: round2(excedido), liquidado: round2(liquidado),
          estado: resto ? resto[1] : '', moneda, oficina, oficinaNro, archivo: nombreArchivo };
        filas.push(ultima);
        continue;
      }
      // Total de intereses de cada cuenta (contratado · excedido · liquidado): sirve de control del detalle.
      const t = l.match(/TOTAL INTERESES:/);
      if (t && cuenta) {
        let c = 0, e = 0;
        for (const m of l.matchAll(/-?[\d,]+\.\d{2}(?![\d.])/g)) {
          const fin = m.index + m[0].length;
          if (fin >= 124 && fin <= 142) c += num(m[0]); else if (fin >= 143 && fin <= 162) e += num(m[0]);
        }
        totalesCuenta.push({ cuenta, moneda, intereses: round2(c + e) });
        continue;
      }
      const g = l.match(/TOTAL GENERAL:\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})/);
      if (g) generales.push({ moneda, contratado: num(g[1]), excedido: num(g[2]), liquidado: num(g[3]) });
    }
    if (!filas.length && !generales.length) throw new Error(`${nombreArchivo || 'El archivo'} no tiene usos de acuerdos (se espera el reporte ccusosob, LIBRO DE DEUDORES).`);
    filas.forEach(f => { f.fechaProceso = fecha; });
    const porCuenta = new Map();
    filas.forEach(f => { const k = f.cuenta + '|' + f.moneda; porCuenta.set(k, round2((porCuenta.get(k) || 0) + f.contratado + f.excedido)); });
    const malos = totalesCuenta.filter(t => Math.abs((porCuenta.get(t.cuenta + '|' + t.moneda) || 0) - t.intereses) >= 0.01);
    return { reporte: 'ccusosob', usoAcuerdos: true, fecha, origen: 'Uso de acuerdos (cuentas corrientes)', oficinas: [...new Set(filas.map(f => f.oficina))],
      filas, controles: totalesCuenta.map(t => ({ cuenta: t.cuenta, ok: !malos.includes(t) })), generales };
  }

  // ------------------------------------------------------------ INVENTARIOS CONTABLES DE GARANTÍAS
  // A partir de garhicon + garhisin se arman los inventarios por cuenta (modelo: Inventarios_ejemplos.xlsx).
  // moneda 'USD': importe en dólares (monto moneda orig.) × tipo de cambio Com. A 3500; 'ARS': monto en pesos.
  const INVENTARIOS_CONTABLES = [
    { id: '715.023.007.02', cuenta: '715.023.007.02.9', contra: '725.084.007.02.9', titulo: 'Preferidas en USD - EFECTU$S',
      moneda: 'USD', filtro: f => f.moneda === 2 && f.preferida && f.tipo === 'EFECTU$S', columnas: ['ente', 'fecha', 'concepto', 'cuit', 'importe'] },
    { id: '715.025.091.02', cuenta: '715.025.091.02.1', contra: '725.084.091.02.6', titulo: 'No preferidas en USD',
      moneda: 'USD', filtro: f => f.moneda === 2 && !f.preferida, columnas: ['ente', 'fecha', 'concepto', 'cuit', 'importe'] },
    { id: '715.023.091.02', cuenta: '715.023.091.02.6', contra: '725.084.091.02.6', titulo: 'Preferidas en USD (sin EFECTU$S)',
      moneda: 'USD', filtro: f => f.moneda === 2 && f.preferida && f.tipo !== 'EFECTU$S', columnas: ['ente', 'fecha', 'concepto', 'cuit', 'importe'] },
    { id: '711.023.090.3', cuenta: '711.023.090.3', contra: '721.084.090.3', titulo: 'Preferidas en pesos',
      moneda: 'ARS', filtro: f => f.moneda === 80 && f.preferida, columnas: ['ente', 'concepto', 'cuit', 'importe'] },
    { id: '711.025.090.8', cuenta: '711.025.090.8', contra: '721.084.090.3', titulo: 'No preferidas en pesos',
      moneda: 'ARS', filtro: f => f.moneda === 80 && !f.preferida, columnas: ['fecha', 'ente', 'concepto', 'cuit', 'importe'] },
    // Desde el reporte de uso de acuerdos (ccusosob): interés contratado + interés excedido de cada uso en pesos.
    { id: '131.804.015', cuenta: '131.804.015.0', contra: '131804015', titulo: 'Intereses devengados a cobrar cuentas corrientes',
      denominacion: 'Intereses devengados a cobrar cuentas corrientes', encabezado: 'Inventario de Intereses', fuente: 'ccusosob',
      moneda: 'ARS', columnas: ['concepto', 'cuit', 'tipo', 'importe'] },
  ];
  const INVENTARIO_DENOMINACION = 'Garantía Valor Actualizado';
  const INVENTARIO_FIRMAS = [
    { nombre: 'Otto Zygal', cargo: 'Analista Senior de Administración de Carteras de Crédito y Garantías' },
    { nombre: 'Paola S. Pupich', cargo: 'Jefe de Administración de Carteras de Crédito y Garantías' },
  ];
  // Tipos que no son títulos: el concepto es solo el nombre del cliente.
  const TIPOS_SIN_SUFIJO = /^(EFECT|EFECTU\$S|FZAGRAL|FZAESPEC|AVALGRAL|CESIOCHEQ|CESION|OTVIV)/;
  const conceptoGarantia = f => (TIPOS_SIN_SUFIJO.test(f.tipo) ? f.descripcion : `${f.descripcion} - ${f.tipo}`);
  const fechaReporteIso = t => { // "1/OCT/2026" → "2026-10-01"
    const m = String(t || '').match(/^(\d{1,2})\/([A-Z]{3})\/(\d{4})$/);
    const meses = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
    const meses2 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    if (!m) return '';
    let i = meses.indexOf(m[2]); if (i < 0) i = meses2.indexOf(m[2]);
    return i < 0 ? '' : `${m[3]}-${ceros(i + 1, 2)}-${ceros(m[1], 2)}`;
  };

  // Fecha del inventario: los reportes de los primeros días del mes (AL 1/OCT) corresponden al cierre del mes anterior
  // (30/09). Se toma hasta el día 10; después, la fecha del reporte.
  function fechaInventarioDesdeReporte(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    if (Number(m[3]) > 10) return iso;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, 0);
    return claveDia(d);
  }

  // Padrón (CUIT y fecha de cada garantía) armado desde inventarios anteriores en Excel (hojas con Ente, Fecha, Concepto,
  // CUIT, Importe, o Cliente/CUIT). Devuelve { entes: {ente: {cuit, historial:[{fecha, concepto, importe}]}}, nombres: {nombre: cuit} }.
  function leerPadronDesdeInventarios(hojas) {
    const padron = { entes: {}, nombres: {}, garantias: {} };
    const iso = v => {
      if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${ceros(v.getMonth() + 1, 2)}-${ceros(v.getDate(), 2)}`;
      if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return `${d.getUTCFullYear()}-${ceros(d.getUTCMonth() + 1, 2)}-${ceros(d.getUTCDate(), 2)}`; }
      const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/) || String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (!m) return '';
      return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${ceros(m[2], 2)}-${ceros(m[1], 2)}`;
    };
    const cuitDe = v => { const d = String(v == null ? '' : v).replace(/\D/g, ''); return d.length === 11 ? d : ''; };
    hojas.forEach(h => {
      const filas = h.filas || [];
      for (let i = 0; i < Math.min(filas.length, 20); i++) {
        const enc = (filas[i] || []).map(normalizar);
        const col = n => enc.indexOf(n);
        const cCuit = col('cuit');
        if (cCuit < 0) continue;
        const cEnte = col('ente'), cFecha = col('fecha'), cConc = col('concepto'), cImp = col('importe');
        const cNombre = cConc > -1 ? cConc : col('cliente');
        for (const r of filas.slice(i + 1)) {
          if (!r) continue;
          const cuit = cuitDe(r[cCuit]);
          if (!cuit) continue;
          const nombre = String(r[cNombre] == null ? '' : r[cNombre]).trim();
          if (nombre) padron.nombres[normalizar(nombre.replace(/\s*-\s*[^-]*$/, '')) || normalizar(nombre)] = cuit;
          const ente = cEnte > -1 ? String(r[cEnte] == null ? '' : r[cEnte]).trim() : '';
          if (!/^\d+$/.test(ente)) continue;
          const e = padron.entes[ente] || (padron.entes[ente] = { cuit, historial: [] });
          e.cuit = cuit;
          e.historial.push({ fecha: cFecha > -1 ? iso(r[cFecha]) : '', concepto: nombre, importe: cImp > -1 ? aNumero(r[cImp]) || 0 : 0 });
        }
        break;
      }
    });
    return padron;
  }

  // Inventarios anteriores en PDF (renglones "NOMBRE  CUIT  …"): nombre → CUIT, para los reportes que no traen el ente.
  function leerPadronDesdeLineasPdf(lineas) {
    const nombres = {};
    (lineas || []).forEach(l => {
      const m = String(l || '').match(/^(.*?[A-Za-zÁÉÍÓÚÑáéíóúñ].*?)\s+(\d{11})(?:\s|$)/);
      if (!m) return;
      const n = normalizar(m[1].replace(/^\d+\s+/, ''));
      if (n && !/^(cuit|concepto|total)/.test(n)) nombres[n] = m[2];
    });
    return { entes: {}, nombres, garantias: {} };
  }

  // Base de entes desde Excel: personas jurídicas (legal_name, tax_id_number, external_code), personas humanas
  // (first_name, last_name, second_last_name, tax_id_number, external_code) o una planilla simple Ente / CUIT / Nombre.
  // Solo se guardan ente, CUIT y nombre.
  function leerBaseEntes(hojas) {
    const filas = [];
    let sinEnte = 0, sinCuit = 0;
    hojas.forEach(h => {
      const t = h.filas || [];
      for (let i = 0; i < Math.min(t.length, 15); i++) {
        const enc = (t[i] || []).map(normalizar);
        const col = (...ns) => { for (const n of ns) { const k = enc.indexOf(n); if (k > -1) return k; } return -1; };
        const cEnte = col('external code', 'ente', 'codigo ente', 'cliente', 'codigo cliente');
        const cCuit = col('tax id number', 'cuit', 'cuil', 'cuit cuil');
        if (cEnte < 0 || cCuit < 0) continue;
        const cRazon = col('legal name', 'razon social', 'nombre', 'denominacion', 'descripcion');
        const cNom = col('first name'), cApe = col('last name'), cApe2 = col('second last name');
        const tipo = cRazon > -1 && cNom < 0 ? 'juridica' : cNom > -1 ? 'humana' : '';
        for (const r of t.slice(i + 1)) {
          if (!r) continue;
          const ente = String(r[cEnte] == null ? '' : r[cEnte]).trim().replace(/\.0+$/, '');
          const cuit = String(r[cCuit] == null ? '' : r[cCuit]).replace(/\D/g, '');
          if (!/^\d+$/.test(ente)) { sinEnte++; continue; }
          if (cuit.length !== 11) { sinCuit++; continue; }
          const nombre = cRazon > -1 && cNom < 0 ? String(r[cRazon] || '').trim()
            : [r[cNom], r[cApe], cApe2 > -1 ? r[cApe2] : ''].map(x => String(x == null ? '' : x).trim()).filter(Boolean).join(' ');
          filas.push({ ente, cuit, nombre: nombre.replace(/\s+/g, ' '), tipo });
        }
        break;
      }
    });
    const unicos = new Map();
    filas.forEach(f => { if (!unicos.has(f.ente)) unicos.set(f.ente, f); });
    return { filas: [...unicos.values()], sinEnte, sinCuit, repetidos: filas.length - unicos.size };
  }

  function unirPadron(base, nuevo) {
    const p = { entes: Object.assign({}, (base && base.entes) || {}), nombres: Object.assign({}, (base && base.nombres) || {}, nuevo.nombres || {}),
      garantias: Object.assign({}, (base && base.garantias) || {}, nuevo.garantias || {}) };
    Object.entries(nuevo.entes || {}).forEach(([k, v]) => { p.entes[k] = v; });
    return p;
  }

  // Arma los inventarios. padron.garantias[codigo] = {fecha, cuit, concepto} (lo cargado a mano) manda sobre el resto.
  // usos: filas de leerUsoAcuerdos (cuenta 131.804.015). padron.cuentasCC[cuenta] = {cuit, nombre, excluir} (cargado a mano);
  // opciones.cuentasPbi: leerCuentasPowerBI (cuenta → cliente, del cubo PasivasComercial);
  // opciones.cuitsPorNombre: {nombre del reporte: cuit} encontrado en la base de entes.
  function armarInventariosContables(filas, padron = {}, base = {}, usos = [], opciones = {}) {
    const entes = padron.entes || {}, garantias = padron.garantias || {}, nombres = padron.nombres || {};
    const cuitPorNombre = desc => {
      const n = normalizar(desc);
      if (!n) return '';
      if (nombres[n]) return nombres[n];
      const k = Object.keys(nombres).find(x => x.length >= 8 && (x.startsWith(n) || n.startsWith(x)));
      return k ? nombres[k] : '';
    };
    const contables = INVENTARIOS_CONTABLES.map(def => {
      if (def.fuente === 'ccusosob') return inventarioUsoAcuerdos(def, usos, padron, cuitPorNombre, opciones);
      const elegidas = filas.filter(f => def.filtro(f)).map(f => Object.assign({}, f, { importe: round2(def.moneda === 'USD' ? f.montoOrigen : f.montoPesos) }))
        .filter(f => f.importe !== 0);
      // Fecha por ente: si el inventario anterior tiene una sola garantía de ese ente, esa fecha; si tiene varias,
      // la del importe más parecido (sin repetir).
      const usadas = new Map();
      const filasInv = elegidas.map(f => {
        const g = garantias[f.codigo] || {};
        const e = entes[f.cliente];
        let fecha = g.fecha || '', concepto = g.concepto || '';
        if (!fecha && e && e.historial && e.historial.length) {
          const libres = e.historial.map((h, i) => i).filter(i => !(usadas.get(f.cliente) || new Set()).has(i));
          const pool = libres.length ? libres : e.historial.map((h, i) => i);
          const i = pool.reduce((b, j) => (Math.abs(e.historial[j].importe - f.importe) < Math.abs(e.historial[b].importe - f.importe) ? j : b), pool[0]);
          fecha = e.historial[i].fecha;
          if (!usadas.has(f.cliente)) usadas.set(f.cliente, new Set());
          usadas.get(f.cliente).add(i);
        }
        const b = base[f.cliente];
        const cuit = g.cuit || (b && b.cuit) || (e && e.cuit) || cuitPorNombre(f.descripcion);
        // Nombre: el del inventario anterior (el reporte corta los nombres y a veces pega nombre y apellido),
        // sin el sufijo que traía ("- AL41", "- FIANZA"); después se agrega el tipo de la garantía actual.
        if (!concepto && e && e.historial && e.historial.length && e.historial[0].concepto) {
          const nombre = e.historial[0].concepto.replace(/\s*-\s*[^-]*$/, '').trim() || e.historial[0].concepto;
          concepto = conceptoGarantia(Object.assign({}, f, { descripcion: nombre }));
        }
        if (!concepto && b && b.nombre) concepto = conceptoGarantia(Object.assign({}, f, { descripcion: b.nombre }));
        return { codigo: f.codigo, ente: f.cliente, fecha, concepto: concepto || conceptoGarantia(f), cuit, importe: f.importe, tipo: f.tipo,
          descripcion: f.descripcion, origen: f.origen, faltaCuit: !cuit, faltaFecha: !fecha };
      }).sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999') || String(a.concepto).localeCompare(String(b.concepto)));
      return { def, filas: filasInv, total: round2(filasInv.reduce((a, f) => a + f.importe, 0)) };
    });
    return contables.concat(opciones.cadeval && opciones.cadeval.length ? armarInventariosCadeval(opciones.cadeval, padron, base, opciones) : []);
  }

  // Filas de la consulta de Power BI (tabla CuentasClientes: Cuenta, CUIT, Ente, Nombre, Estado) → { cuenta: [clientes] }.
  // La cuenta va sin guiones: 3-001-0000001560-0 del ccusosob = 300100000015600 del cubo.
  function leerCuentasPowerBI(filas) {
    const r = {};
    (filas || []).forEach(f => {
      const x = {};
      Object.entries(f || {}).forEach(([k, v]) => { x[normalizar(String(k).replace(/^.*\[(.+)\]$/, '$1'))] = v; });
      const cuenta = String(x.cuenta == null ? '' : x.cuenta).replace(/\D/g, ''), cuit = String(x.cuit == null ? '' : x.cuit).replace(/\D/g, '');
      if (!cuenta || cuit.length !== 11) return;
      const ente = String(x.ente == null ? '' : x.ente).replace(/\.0+$/, '').trim();
      (r[cuenta] || (r[cuenta] = [])).push({ cuit, ente, nombre: String(x.nombre || '').trim(), estado: String(x.estado || '').trim() });
    });
    return r;
  }
  // Cliente de una cuenta: si hay varios (cotitulares), el que tiene el nombre del reporte; si no, el de la cuenta activa.
  function clienteDeCuenta(mapa, cuenta, nombre) {
    const lista = (mapa || {})[String(cuenta).replace(/\D/g, '')] || [];
    if (lista.length < 2) return lista[0] || {};
    const n = normalizar(nombre);
    return lista.find(c => n && normalizar(c.nombre).startsWith(n)) || lista.find(c => /activa/i.test(c.estado)) || lista[0];
  }

  function inventarioUsoAcuerdos(def, usos, padron, cuitPorNombre, opciones) {
    const cuentas = padron.cuentasCC || {}, porNombre = opciones.cuitsPorNombre || {};
    const proceso = usos.map(u => u.fechaProceso).filter(Boolean).sort().pop() || '';
    const limite = proceso ? `${Number(proceso.slice(0, 4)) - 1}${proceso.slice(4)}` : '';
    const conInteres = usos.filter(u => u.moneda === 80 && round2(u.contratado + u.excedido) !== 0);
    const antiguo = u => !!(limite && u.fechaUso && u.fechaUso < limite);
    // Cuentas que se sacan a mano (ej. intereses viejos de una entidad en liquidación): se informan aparte.
    const excluidos = conInteres.filter(u => (cuentas[u.cuenta] || {}).excluir);
    const porUso = conInteres.filter(u => !excluidos.includes(u)).map(u => {
      const m = cuentas[u.cuenta] || {};
      const cuit = m.cuit || clienteDeCuenta(opciones.cuentasPbi, u.cuenta, u.nombre).cuit || porNombre[u.nombre] || cuitPorNombre(u.nombre);
      return { codigo: u.cuenta, ente: u.cuenta, cuentaCC: true, concepto: u.nombre, descripcion: m.nombre || u.nombre, cuit, tipo: u.tipo,
        importe: round2(u.contratado + u.excedido), fechaUso: u.fechaUso, antiguo: antiguo(u), oficina: u.oficina, faltaCuit: !cuit, faltaFecha: false };
    });
    // Una fila por cliente (CUIT; sin CUIT, por cuenta) y tipo de descubierto, en el orden en que aparece en el reporte.
    const grupos = new Map();
    porUso.forEach(f => {
      const k = (f.cuit || f.codigo) + '|' + f.tipo;
      const g = grupos.get(k);
      if (!g) grupos.set(k, Object.assign({}, f, { usos: 1, cuentas: [f.codigo] }));
      else { g.importe = round2(g.importe + f.importe); g.usos++; if (!g.cuentas.includes(f.codigo)) g.cuentas.push(f.codigo); }
    });
    const filasInv = [...grupos.values()];
    const resumen = lista => [...lista.reduce((m, u) => m.set(u.cuenta, { cuenta: u.cuenta, nombre: u.nombre,
      importe: round2(((m.get(u.cuenta) || {}).importe || 0) + u.contratado + u.excedido), usos: ((m.get(u.cuenta) || {}).usos || 0) + 1 }), new Map()).values()];
    return { def, filas: filasInv, usos: porUso.length, total: round2(filasInv.reduce((a, f) => a + f.importe, 0)), excluidos: resumen(excluidos),
      antiguos: resumen(conInteres.filter(antiguo)), fechaProceso: proceso };
  }

  // ---------------------------------------------------------------- Cadeval (cartera de préstamos, cadeval.sqr)
  // Reporte del sistema de cartera del Banco: por sucursal, moneda y tipo de producto, una línea por operación con el saldo
  // de capital (siempre en pesos, también en la moneda 2), el devengado de interés / ICO / acumulado y los intereses
  // documentados. Va a las cuentas contables según la tabla CADEVAL_CUENTAS (la lógica del Excel "Inventarios (Activas) -
  // Origen Cadeval").
  function leerCadeval(texto, nombreArchivo = '') {
    const lineas = String(texto).replace(/\r/g, '').split('\n');
    const num = v => { const t = String(v).trim(); const neg = /^-|-$/.test(t); return (neg ? -1 : 1) * Number(t.replace(/[,-]/g, '')); };
    const iso = t => { const m = String(t || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const N = '(-?[\\d,]+\\.\\d\\d-?)';
    const reFila = new RegExp(`^\\s*(\\d{10})\\s+(\\d+)\\s+(.+?)\\s{2,}([\\d,]+\\.\\d\\d)\\s+(\\d\\d/\\d\\d/\\d{4})\\s+(\\d\\d/\\d\\d/\\d{4})\\s+([\\d.]+)\\s+(?:(\\d\\d/\\d\\d/\\d{4})\\s+)?${N}\\s+${N}\\s+${N}\\s+${N}\\s+${N}\\s*$`);
    const reTotal = new RegExp(`^\\s*TOTAL\\s+TIPO OP\\s+${N}\\s+${N}\\s+${N}\\s+${N}\\s+${N}\\s*$`);
    let fecha = '', sucursal = 0, sucursalNombre = '', moneda = 0, producto = '', productoNombre = '';
    const filas = [], controles = [], sinLeer = [];
    let actual = null;
    for (const l of lineas) {
      if (!fecha) { const m = l.match(/\bAL:\s*(\d{1,2})\/([A-Za-z]{3})\/(\d{4})/); if (m) fecha = fechaReporteIso(`${m[1]}/${m[2]}/${m[3]}`); }
      let m = l.match(/^SUCURSAL\s*:\s*(\d+)\s+(.*?)\s*$/);
      if (m) { sucursal = Number(m[1]); sucursalNombre = m[2]; continue; }
      m = l.match(/^MONEDA\s*:\s*(\d+)\s+(.*?)\s*$/);
      if (m) { moneda = Number(m[1]); continue; }
      m = l.match(/^TIPO PROD:\s*(\d+)\s+(.*?)\s*$/);
      if (m) {
        // El encabezado se repite en cada página: el control es uno por sucursal, moneda y producto.
        producto = m[1]; productoNombre = m[2];
        actual = controles.find(x => x.sucursal === sucursal && x.moneda === moneda && x.producto === producto);
        if (!actual) { actual = { sucursal, moneda, producto, filas: 0, capital: 0, acumulado: 0 }; controles.push(actual); }
        continue;
      }
      m = l.match(reFila);
      if (m) {
        const f = { sucursal, sucursalNombre, moneda, producto, productoNombre, operacion: m[1], ente: m[2], cliente: m[3].trim(), montoOrigen: num(m[4]),
          fechaInicio: iso(m[5]), fechaVto: iso(m[6]), tasa: Number(m[7]), fechaUltCobro: iso(m[8]), saldoCapital: num(m[9]), devengadoInteres: num(m[10]),
          devengadoIco: num(m[11]), devengadoAcumulado: num(m[12]), interesesDocumentados: num(m[13]), archivo: nombreArchivo };
        filas.push(f);
        if (actual) { actual.filas++; actual.capital += f.saldoCapital; actual.acumulado += f.devengadoAcumulado; }
        continue;
      }
      if (/^\s*\d{10}\s/.test(l)) { sinLeer.push(l.trim().slice(0, 80)); continue; }
      m = l.match(reTotal);
      if (m && actual) { actual.totalCapital = num(m[1]); actual.totalAcumulado = num(m[4]); actual = null; }
    }
    // Control: lo leído de cada tipo de producto coincide con su "TOTAL TIPO OP" del reporte.
    controles.forEach(c => { c.capital = round2(c.capital); c.acumulado = round2(c.acumulado);
      c.ok = c.totalCapital != null && Math.abs(c.capital - c.totalCapital) < 0.05 && Math.abs(c.acumulado - c.totalAcumulado) < 0.05; });
    const sucursales = [...new Set(filas.map(f => `${f.sucursal} ${f.sucursalNombre}`))];
    return { cadeval: true, fecha, filas, controles: controles.filter(c => c.filas || c.totalCapital != null), sinLeer, sucursales, nombre: nombreArchivo };
  }

  // Cuentas de Cadeval (hoja "Cadeval Suc 1" y "Cadeval Suc 2" del Excel de inventarios): sucursal, producto y moneda del
  // reporte, y el concepto que se toma de cada operación:
  //   capital      = saldo de capital
  //   devengado    = devengado acumulado
  //   documentados = -intereses documentados + devengado acumulado
  // usd = la cuenta es en dólares: el saldo del reporte está en pesos y se pasa a dólares con el tipo de cambio Com. A 3500
  // del último día hábil del mes del inventario (importe U$S = pesos / TC).
  // entidad: en el producto 10051 (compra de cartera) separa las operaciones de entidades financieras (según el BCRA) de las
  // que no lo son (por ejemplo Cencosud o Tarjeta Naranja).
  const cta = (suc, cuenta, titulo, producto, concepto, usd = false, extra = {}) => Object.assign({ suc, cuenta, titulo, producto, concepto, usd }, extra);
  const CADEVAL_CUENTAS = [
    cta(1, '131.421.014.4', 'DOCUMENTOS COMPRADOS (SECTOR FCIERO)', '10051', 'capital', false, { entidad: 'financiera' }),
    cta(1, '131.491.014.7', 'ints DOCUMENTOS COMPRADOS (SECTOR FCIERO)', '10051', 'documentados', false, { entidad: 'financiera' }),
    cta(1, '131.721.040.5', 'COMPRA DE CARTERA SIN RESPONSABILIDAD – CAPITAL', '10051', 'capital', false, { entidad: 'no financiera' }),
    cta(1, '131.791.040.8', 'COMPRA CARTERA SIN RESPONSABILIDAD- INT DOCUMENTADOS', '10051', 'documentados', false, { entidad: 'no financiera' }),
    cta(1, '135.741.010.02', 'CAPITAL- PREFINANCIACION DE IMPORTACIONES', '5060', 'capital', true),
    cta(1, '135.801.010.02.5', 'INTERES- PREFINANCIACION DE IMPORTACIONES', '5060', 'devengado', true),
    cta(1, '131.718.041.0', 'Documentos Comprados Con Responsabilidad - Valor Nominal', '10011', 'capital'),
    cta(1, '131.715.011.02', 'Documentos a sola firma - Capital', '5020', 'capital'),
    cta(1, '131.721.061.9', 'Doc comprados- Desc de pagares', '10032', 'capital'),
    cta(1, '131.791.041.7', 'COMPRA CARTERA CON RESPONSABILIDAD- INT DOCUMENTADOS', '10011', 'documentados'),
    cta(1, '131.791.061.2', 'Otros ints documentados de pagares', '10032', 'documentados'),
    cta(1, '131.805.011.2', 'Documentos a sola firma - Interes', '5020', 'devengado'),
    cta(1, '131.741.031.4', 'PRESTAMOS DOLAR LINKED - CAPITAL', '5090', 'capital'),
    cta(1, '131.801.031.6', 'PRESTAMOS DOLAR LINKED - INTERES', '5090', 'devengado'),
    cta(1, '135.715.011.02', 'Documentos a sola firma - Capital SUCURSAL 1', '5020', 'capital', true),
    cta(1, '135.799.001.02', 'Pre financiación y financiación de exportaciones- Capital SUCURSAL 1', '5050', 'capital', true),
    cta(1, '135.815.001.02', 'Pre financiación y financiación de exportaciones- Intereses SUC 1', '5050', 'devengado', true),
    cta(1, '135.805.011.02', 'Documentos a sola firma - Intereses SUC 1', '5020', 'devengado', true),
    cta(1, '171.112.030.0', 'Préstamos Personales - Capital', '4011', 'capital'),
    cta(1, '171.201.030.1', 'Préstamos Personales - Intereses', '4011', 'devengado'),
    cta(1, '171.112.040.8', 'Préstamos Hipotecarios al Personal - Capital', '2011', 'capital'),
    cta(1, '171.201.040.9', 'Intereses Préstamos Hipotecarios al Personal', '2011', 'devengado'),
    cta(1, '131.718.020.5', 'DOCUMENTOS DESCONTADOS', '10030', 'capital'),
    cta(1, '131.791.036.4', '[INTS. DOCUMENTADOS] - DOC. DESCONTADOS', '10030', 'documentados'),
    cta(1, '135.721.061.02.3', 'DOC COMPRADOS DESCUENTO DE PAGARES', '10032', 'capital', true),
    cta(1, '135.791.061.02', 'DOCUMENTOS COMPRADOS DESC DE PAGARES', '10032', 'documentados', true),
    cta(1, '711.046.001.2', 'Creditos Clasificados Irrecuperables', '1500', 'capital', false, { contra: '721.086.001.6' }),
    cta(1, '131.731.001.1', 'PRESTAMOS PERSONALES', '4020', 'capital'),
    cta(1, '131.808.017.9', 'INTS COMP. DEV A COBRAR POR PRESTAMOS PERSONALES', '4020', 'devengado'),
    cta(1, '131.712.081.9', 'OTROS ADELANTOS - OPS. MONETARIAS', '5070', 'capital'),
    cta(1, '131.804.017.8', 'INTS. - ADELANTOS POR OPS. MONETARIAS (SP)', '5070', 'devengado'),
    cta(2, '135.715.050.02', 'PREST SOLA FIRMA SUC QUILMES - Capital', '5020', 'capital', true),
    cta(2, '135.805.050.7', 'Documentos a sola firma - Intereses SUC 2', '5020', 'devengado', true),
    cta(2, '135.799.001.02.7', 'Pre financiación y financiación de exportaciones- Capital SUCURSAL 2', '5050', 'capital', true),
    cta(2, '135.815.050.02', 'Pre financiación y financiación de exportaciones- Intereses SUC 2', '5050', 'devengado', true),
  ];
  // Entidades que no son financieras según el BCRA (producto 10051). Se puede cambiar por ente desde la pantalla.
  const CADEVAL_NO_FINANCIERA = /cencosud|tarjeta naranja|naranja\s*x|^naranja/i;
  const esEntidadNoFinanciera = (ente, nombre, marcas = {}) => (ente in marcas ? !!marcas[ente] : CADEVAL_NO_FINANCIERA.test(String(nombre || '')));

  // Inventarios de las cuentas de Cadeval: una fila por ente (cliente) con el importe de la cuenta.
  // opciones: { tc (Com. A 3500), noFinancieras ({ ente: true/false }), cuitsPorNombre }
  function armarInventariosCadeval(filasCadeval, padron = {}, base = {}, opciones = {}) {
    const entes = padron.entes || {}, tc = opciones.tc > 0 ? opciones.tc : 0, marcas = opciones.noFinancieras || {};
    const valor = (f, concepto) => concepto === 'capital' ? f.saldoCapital : concepto === 'devengado' ? f.devengadoAcumulado : -f.interesesDocumentados + f.devengadoAcumulado;
    return CADEVAL_CUENTAS.map(def => {
      const ops = (filasCadeval || []).filter(f => f.sucursal === def.suc && String(f.producto) === def.producto && (def.usd ? f.moneda === 2 : f.moneda === 80)
        && (!def.entidad || esEntidadNoFinanciera(f.ente, f.cliente, marcas) === (def.entidad === 'no financiera')));
      const porEnte = new Map();
      ops.forEach(f => {
        const g = porEnte.get(f.ente) || { ente: f.ente, cliente: f.cliente, pesos: 0, operaciones: 0 };
        g.pesos += valor(f, def.concepto); g.operaciones++;
        porEnte.set(f.ente, g);
      });
      const filas = [...porEnte.values()].map(g => {
        const b = base[g.ente], e = entes[g.ente];
        const cuit = (b && b.cuit) || (e && e.cuit) || '';
        const pesos = round2(g.pesos);
        return { codigo: g.ente, ente: g.ente, concepto: g.cliente, descripcion: g.cliente, cuit, pesos, importe: def.usd ? (tc ? round2(pesos / tc) : 0) : pesos,
          operaciones: g.operaciones, faltaCuit: !cuit, faltaFecha: false };
      }).filter(f => f.pesos !== 0).sort((a, b2) => String(a.concepto).localeCompare(String(b2.concepto)));
      const defInv = { id: def.cuenta, cuenta: def.cuenta, contra: def.contra || '', titulo: def.titulo, denominacion: def.titulo,
        encabezado: def.concepto === 'capital' ? 'Inventario de Cartera de Préstamos' : 'Inventario de Intereses', fuente: 'cadeval', moneda: def.usd ? 'USD' : 'ARS',
        columnas: ['ente', 'concepto', 'cuit', 'importe'], suc: def.suc, producto: def.producto, concepto: def.concepto, entidad: def.entidad || '' };
      return { def: defInv, filas, total: round2(filas.reduce((a, f) => a + f.importe, 0)), totalPesos: round2(filas.reduce((a, f) => a + f.pesos, 0)), operaciones: ops.length,
        faltaTc: def.usd && !tc && filas.length > 0 };
    });
  }

  // Com. A 3500 del BCRA (com3500.xls): filas con una fecha y el tipo de cambio de referencia.
  function leerCom3500(filas) {
    const lista = [];
    const iso = v => {
      if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${ceros(v.getMonth() + 1, 2)}-${ceros(v.getDate(), 2)}`;
      if (typeof v === 'number' && v > 30000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return `${d.getUTCFullYear()}-${ceros(d.getUTCMonth() + 1, 2)}-${ceros(d.getUTCDate(), 2)}`; }
      const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      return m ? `${m[3]}-${ceros(m[2], 2)}-${ceros(m[1], 2)}` : '';
    };
    (filas || []).forEach(r => {
      if (!r) return;
      for (let i = 0; i < r.length - 1; i++) {
        const f = iso(r[i]);
        if (!f) continue;
        const tc = r.slice(i + 1).map(aNumero).find(x => x != null && x > 0 && x < 1e6);
        if (tc != null) { lista.push({ fecha: f, tc }); break; }
      }
    });
    const unicos = new Map(lista.map(x => [x.fecha, x]));
    return [...unicos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  // Respuesta de la API de estadísticas del BCRA (variable 5, Com. A 3500): v4 {results:[{detalle:[{fecha, valor}]}]}
  // o v3 {results:[{fecha, valor}]} → [{fecha, tc}] ordenado.
  function leerTcApiBcra(json) {
    const res = (json && (json.results || (json.body && json.body.results))) || [];
    const filas = res.flatMap(r => (Array.isArray(r.detalle) ? r.detalle : [r]));
    const lista = filas.map(x => ({ fecha: String(x.fecha || '').slice(0, 10), tc: Number(x.valor) }))
      .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.fecha) && x.tc > 0);
    const unicos = new Map(lista.map(x => [x.fecha, x]));
    return [...unicos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  // Tipo de cambio del último día hábil del mes de 'hoy' (el mes del inventario), o el último publicado antes de ese día.
  function elegirTipoCambio(lista, hoy = new Date(), feriados = []) {
    if (!lista || !lista.length) return null;
    const objetivo = claveDia(ultimoDiaHabil(hoy, 0, feriados));
    const exacto = lista.find(x => x.fecha === objetivo);
    if (exacto) return Object.assign({ objetivo, exacto: true }, exacto);
    const previos = lista.filter(x => x.fecha <= objetivo);
    const r = previos.length ? previos[previos.length - 1] : lista[lista.length - 1];
    return Object.assign({ objetivo, exacto: false }, r);
  }

  // Importe en letras (castellano), ej. 1234.5 → "MIL DOSCIENTOS TREINTA Y CUATRO CON 50/100".
  function numeroEnLetras(n) {
    const U = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE',
      'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDOS', 'VEINTITRES', 'VEINTICUATRO', 'VEINTICINCO',
      'VEINTISEIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
    const D = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
    const C = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];
    const menorMil = x => {
      if (x === 0) return '';
      if (x === 100) return 'CIEN';
      const c = Math.floor(x / 100), r = x % 100;
      const dec = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ' Y ' + U[r % 10] : '');
      return [C[c], dec].filter(Boolean).join(' ');
    };
    const apocope = t => t.replace(/VEINTIUNO$/, 'VEINTIUN').replace(/(^| )UNO$/, '$1UN');
    const entero = x => {
      if (x === 0) return 'CERO';
      const partes = [];
      const billones = Math.floor(x / 1e12), millones = Math.floor((x % 1e12) / 1e6), miles = Math.floor((x % 1e6) / 1e3), resto = x % 1e3;
      if (billones) partes.push(billones === 1 ? 'UN BILLON' : apocope(entero(billones)) + ' BILLONES');
      if (millones) partes.push(millones === 1 ? 'UN MILLON' : apocope(entero(millones)) + ' MILLONES');
      if (miles) partes.push(miles === 1 ? 'MIL' : apocope(menorMil(miles)) + ' MIL');
      if (resto) partes.push(menorMil(resto));
      return partes.join(' ');
    };
    const v = Math.round(Math.abs(Number(n) || 0) * 100);
    const ent = Math.floor(v / 100), cent = v % 100;
    return `${n < 0 ? 'MENOS ' : ''}${entero(ent)} CON ${ceros(cent, 2)}/100`;
  }

  // ------------------------------------------------------------ BASTANTEO DE FIRMANTES
  // A partir del "Resumen documentos OCR" (PDF) y la planilla del cliente (Excel con los firmantes y sus CUIT) se arma
  // un JSON por poder (modelo PODER_COMPLEJO_AR). Catálogo de circuitos operativos: código, nombre y clave del JSON.
  const BASTANTEO_CATALOGO = [
    ['CA_ABRIR', 'Abrir caja de ahorro', 'abrir_caja_de_ahorro'], ['CA_CERRAR', 'Cerrar caja de ahorro', 'cerrar_caja_de_ahorro'],
    ['CA_EXTRAER', 'Extraer fondos', 'extraer_fondos'], ['CA_SOBREGIRO_FCI', 'Sobregiro de FCI', 'sobregiro_de_fci'],
    ['CC_ABRIR', 'Abrir cuentas corrientes', 'abrir_cuentas_corrientes'], ['CC_CERRAR', 'Cerrar cuentas corrientes', 'cerrar_cuentas_corrientes'],
    ['CC_GIRAR_DESC', 'Girar descubierto dentro limites', 'girar_descubierto_dentro_limites'], ['CC_SOL_ACUERDO_DESC', 'Solicitar acuerdo descubierto', 'solicitar_acuerdo_descubierto'],
    ['CG_CEDER_CREDITO_GAR', 'Ceder credito en garantia', 'ceder_credito_en_garantia'], ['CG_CREDITO_MONEDA_EX', 'Tomar credito en moneda extranjera', 'tomar_credito_en_moneda_extranjera'],
    ['CG_CREDITO_PESOS', 'Tomar credito en pesos', 'tomar_credito_en_pesos'], ['CG_GAR_ADUANERA', 'Solicitar garantia aduanera', 'solicitar_garantia_aduanera'],
    ['CG_HIPOTECA', 'Constituir hipoteca', 'construir_hipoteca'], ['CG_OTORGAR_FIANZAS', 'Otorgar fianzas', 'otorgar_fianzas'],
    ['CG_PERCIBIR_CREDITOS', 'Percibir importes de creditos', 'percibir_importes_de_creditos'], ['CG_PRENDA_REG', 'Constituir prenda con registro', 'construir_prenda_con_registro'],
    ['CG_PRENDA_SIN_REG', 'Constituir prenda sin registro', 'construir_prenda_sin_registro'], ['CG_SOL_GARANTIAS', 'Solicitar garantias', 'solicitar_garantias'],
    ['COMEX_CAMBIO_MONEDA', 'Operaciones cambio moneda', 'operaciones_cambio_moneda'], ['COMEX_CARTA_CRED_IMP', 'Solicitar apertura carta credito importacion', 'solicitar_apertura_carta_credito_importacion'],
    ['COMEX_POSTFIN_EXPORT', 'Solicitar postfinanciacion de exportaciones', 'solicitar_postfinanciacion_de_exportaciones'], ['COMEX_PREFIN_EXPORT', 'Solicitar prefinanciacion de exportaciones', 'solicitar_prefinanciacion_de_exportaciones'],
    ['CONS_SOLICITAR_SALDO', 'Solicitar saldo de cuentas', 'solicitar_saldo_de_cuentas'], ['CSEG_ABRIR', 'Abrir caja de seguridad', 'abrir_caja_de_seguridad'],
    ['CSEG_ACCEDER', 'Acceder caja de seguridad', 'acceder_caja_de_seguridad'], ['CSEG_CERRAR', 'Cerrar caja de seguridad', 'cerrar_caja_de_seguridad'],
    ['CTR_BANCA_ELECTRON', 'Firmar contratos de banca electronica', 'firmar_contratos_de_banca_electronica'], ['CTR_FIDEICOMISO', 'Celebrar contratos fideicomiso', 'celebrar_contratos_fideicomiso'],
    ['CTR_FIRMA_DIGITAL', 'Firma digital', 'firma_digital'], ['CTR_FIRMAR_SERVICIOS', 'Firmar contratos de prestacion de servicios', 'firmar_contratos_de_prestacion_de_servicios'],
    ['CTR_LEASING', 'Tomar bienes en leasing', 'tomar_bienes_en_leasing'], ['ECHEQ_COBRAR', 'Cobrar cheques', 'cobrar_cheques'],
    ['ECHEQ_DEPOSITAR', 'Depositar eCheqs', 'depositar_echeqs'], ['ECHEQ_DESC_PAGO_DIF', 'Descontar cheques pagos diferidos', 'descontar_cheques_pagos_diferidos'],
    ['ECHEQ_DESCONTAR', 'Descontar cheques', 'descontar_cheques'], ['ECHEQ_ENDOSAR', 'Endosar cheques', 'endosar_cheques'],
    ['ECHEQ_ENDOSAR_DEP', 'Endosar para deposito', 'endosar_para_deposito'], ['ECHEQ_FIRMAR', 'Firmar cheques', 'firmar_cheques'],
    ['ECHEQ_FIRMAR_PROV', 'Proveedores firmar cheques', 'proveedores_firmar_cheques'], ['ECHEQ_RET_CHEQUERAS', 'Retirar chequeras', 'retirar_chequeras'],
    ['ECHEQ_RET_RECHAZADOS', 'Retirar cheques rechazados', 'retirar_cheques_rechazados'], ['ECHEQ_SOL_CHEQUERAS', 'Solicitar chequeras', 'solicitar_chequeras'],
    ['LYP_ACEPTAR_LETRAS', 'Aceptar letras de cambio', 'aceptar_letras_de_cambio'], ['LYP_AVALAR_LETRAS', 'Avalar letras de cambio', 'avalar_letras_de_cambio'],
    ['LYP_DESC_PAGARES', 'Descontar pagares', 'descontar_pagares'], ['LYP_ENDOSAR_PAGARES', 'Endosar pagares', 'endosar_pagares'],
    ['LYP_FIRMAR_LETRAS', 'Firmar letras de cambio', 'firmar_letras_de_cambio'], ['LYP_FIRMAR_PAGARES', 'Firmar pagares', 'firmar_pagares'],
    ['PF_CEDER', 'Ceder plazo fijo', 'ceder_plazo_fijo'], ['PF_COBRAR', 'Cobrar plazo fijo', 'cobrar_plazo_fijo'],
    ['PF_CONSTITUIR', 'Constituir plazo fijo', 'constituir_plazo_fijo'], ['PF_ENDOSAR', 'Endosar plazo fijo', 'endosar_plazo_fijo'],
    ['TRF_A_TERCEROS', 'Transferencias a cuentas de terceros', 'transferencias_a_cuentas_de_terceros'], ['TRF_ENTRE_CTAS_EMP', 'Transferencias entre cuentas de la empresa', 'transferencias_entre_cuentas_de_la_empresa'],
    ['VN_ABRIR_CUENTA_ALYC', 'Abrir cuentas ALyC', 'abrir_cuentas_alyc'], ['VN_CAUCIONAR', 'Caucionar valores negociables', 'caucionar_valores_negociables'],
    ['VN_DEPOSITAR', 'Depositar valores negociables', 'depositar_valores_negociables'], ['VN_OPERAR_BOLSAS', 'Operar en bolsas', 'operar_en_bolsas'],
    ['VN_ORDEN_COMPRA', 'Ordenar compra valores negociables', 'ordenar_compra_valores_negociables'], ['VN_ORDEN_VENTA', 'Ordenar venta valores negociables', 'ordenar_venta_valores_negociables'],
    ['VN_RETIRAR', 'Retirar valores negociables', 'retirar_valores_negociables'],
  ];
  // Orden de las facultades en el JSON (el del modelo PODER_COMPLEJO_AR); incluye tres sin código en el catálogo.
  const BASTANTEO_CLAVES = ['extraer_fondos', 'operar_en_bolsas', 'abrir_cuentas_alyc', 'tomar_bienes_en_leasing', 'solicitar_saldo_de_cuentas',
    'firmar_contratos_de_prestacion_de_servicios', 'firmar_contratos_de_banca_electronica', 'operaciones_cambio_moneda', 'proveedores_firmar_cheques',
    'firma_digital', 'celebrar_contratos_fideicomiso', 'construir_prenda_con_registro', 'construir_prenda_sin_registro', 'construir_hipoteca',
    'otorgar_fianzas', 'ceder_credito_en_garantia', 'tomar_credito_en_pesos', 'tomar_credito_en_moneda_extranjera',
    'solicitar_apertura_carta_credito_importacion', 'solicitar_prefinanciacion_de_exportaciones', 'solicitar_postfinanciacion_de_exportaciones',
    'percibir_importes_de_creditos', 'descontar_pagares', 'solicitar_garantia_aduanera', 'descontar_cheques_pagos_diferidos', 'solicitar_garantias',
    'abrir_caja_de_seguridad', 'cerrar_caja_de_seguridad', 'acceder_caja_de_seguridad', 'firmar_letras_de_cambio', 'aceptar_letras_de_cambio',
    'avalar_letras_de_cambio', 'firmar_pagares', 'endosar_pagares', 'depositar_valores_negociables', 'retirar_valores_negociables',
    'ordenar_compra_valores_negociables', 'ordenar_venta_valores_negociables', 'alquilar_valores_negociables', 'caucionar_valores_negociables',
    'celebrar_contratos_colocacion', 'celebrar_contratos_underwriting', 'firmar_cheques', 'endosar_cheques', 'endosar_para_deposito', 'cobrar_cheques',
    'descontar_cheques', 'retirar_cheques_rechazados', 'depositar_echeqs', 'solicitar_chequeras', 'retirar_chequeras', 'constituir_plazo_fijo',
    'cobrar_plazo_fijo', 'endosar_plazo_fijo', 'ceder_plazo_fijo', 'transferencias_entre_cuentas_de_la_empresa', 'transferencias_a_cuentas_de_terceros',
    'abrir_caja_de_ahorro', 'cerrar_caja_de_ahorro', 'sobregiro_de_fci', 'abrir_cuentas_corrientes', 'cerrar_cuentas_corrientes',
    'girar_descubierto_dentro_limites', 'solicitar_acuerdo_descubierto'];
  const BASTANTEO_EXTRA = { alquilar_valores_negociables: 'Alquilar valores negociables', celebrar_contratos_colocacion: 'Celebrar contratos de colocación',
    celebrar_contratos_underwriting: 'Celebrar contratos de underwriting' };

  // Facultades tal como aparecen en el resumen OCR: [grupo, texto] → clave del JSON.
  const FACULTADES_OCR = [
    ['cuentas corrientes', 'abrir', 'abrir_cuentas_corrientes'], ['cuentas corrientes', 'cerrar', 'cerrar_cuentas_corrientes'],
    ['cuentas corrientes', 'girar en descubierto', 'girar_descubierto_dentro_limites'], ['cuentas corrientes', 'solicitar acuerdo en descubierto', 'solicitar_acuerdo_descubierto'],
    ['cajas de ahorro', 'abrir', 'abrir_caja_de_ahorro'], ['cajas de ahorro', 'cerrar', 'cerrar_caja_de_ahorro'],
    ['', 'extraer fondos', 'extraer_fondos'], ['', 'sobregiro de fci', 'sobregiro_de_fci'],
    ['caja de seguridad', 'abrir', 'abrir_caja_de_seguridad'], ['caja de seguridad', 'cerrar', 'cerrar_caja_de_seguridad'], ['caja de seguridad', 'acceder', 'acceder_caja_de_seguridad'],
    ['plazos fijos', 'constituir', 'constituir_plazo_fijo'], ['plazos fijos', 'cobrar', 'cobrar_plazo_fijo'], ['plazos fijos', 'endosar', 'endosar_plazo_fijo'], ['plazos fijos', 'ceder', 'ceder_plazo_fijo'],
    ['transferencias', 'entre cuentas de la empresa', 'transferencias_entre_cuentas_de_la_empresa'], ['transferencias', 'a cuentas de terceros', 'transferencias_a_cuentas_de_terceros'],
    ['chequeras', 'solicitar', 'solicitar_chequeras'], ['chequeras', 'retirar', 'retirar_chequeras'],
    ['cheques', 'firmar', 'firmar_cheques'], ['cheques', 'endosar', 'endosar_cheques'], ['cheques', 'cobrar', 'cobrar_cheques'], ['cheques', 'descontar', 'descontar_cheques'],
    ['cheques', 'retirar rechazados', 'retirar_cheques_rechazados'], ['cheques', 'depositar e cheqs', 'depositar_echeqs'], ['cheques', 'depositar echeqs', 'depositar_echeqs'],
    ['cheques', 'endosar para deposito', 'endosar_para_deposito'], ['cheques', 'descontar pagos diferidos', 'descontar_cheques_pagos_diferidos'],
    ['creditos', 'tomar en pesos', 'tomar_credito_en_pesos'], ['creditos', 'tomar en moneda extranjera', 'tomar_credito_en_moneda_extranjera'],
    ['creditos', 'solicitar apertura carta de credito importacion', 'solicitar_apertura_carta_credito_importacion'],
    ['creditos', 'solicitar prefinanciacion de exportaciones', 'solicitar_prefinanciacion_de_exportaciones'],
    ['creditos', 'solicitar post financiacion de exportaciones', 'solicitar_postfinanciacion_de_exportaciones'],
    ['creditos', 'solicitar postfinanciacion de exportaciones', 'solicitar_postfinanciacion_de_exportaciones'],
    ['creditos', 'solicitar garantias', 'solicitar_garantias'], ['creditos', 'percibir importes de credito', 'percibir_importes_de_creditos'],
    ['creditos', 'descontar pagares', 'descontar_pagares'], ['creditos', 'solicitar garantia aduanera', 'solicitar_garantia_aduanera'],
    ['garantias', 'construir prenda con registro', 'construir_prenda_con_registro'], ['garantias', 'construir prenda sin registro', 'construir_prenda_sin_registro'],
    ['garantias', 'constituir prenda con registro', 'construir_prenda_con_registro'], ['garantias', 'constituir prenda sin registro', 'construir_prenda_sin_registro'],
    ['garantias', 'construir hipoteca', 'construir_hipoteca'], ['garantias', 'constituir hipoteca', 'construir_hipoteca'],
    ['garantias', 'otorgar fianzas', 'otorgar_fianzas'], ['garantias', 'ceder credito en garantia', 'ceder_credito_en_garantia'],
    ['valores negociables', 'depositar', 'depositar_valores_negociables'], ['valores negociables', 'retirar', 'retirar_valores_negociables'],
    ['valores negociables', 'ordenar compra', 'ordenar_compra_valores_negociables'], ['valores negociables', 'ordenar venta', 'ordenar_venta_valores_negociables'],
    ['valores negociables', 'alquilar', 'alquilar_valores_negociables'], ['valores negociables', 'caucionar', 'caucionar_valores_negociables'],
    ['valores negociables', 'operar en bolsas', 'operar_en_bolsas'], ['valores negociables', 'abrir cuentas alyc', 'abrir_cuentas_alyc'],
    ['cambiarias', 'firmar letras de cambio', 'firmar_letras_de_cambio'], ['cambiarias', 'aceptar letras de cambio', 'aceptar_letras_de_cambio'],
    ['cambiarias', 'avalar letras de cambio', 'avalar_letras_de_cambio'], ['cambiarias', 'firmar pagares', 'firmar_pagares'], ['cambiarias', 'endosar pagares', 'endosar_pagares'],
  ];
  const GRUPOS_OCR = [...new Set(FACULTADES_OCR.map(f => f[0]).filter(Boolean))];
  function claveFacultadOcr(grupo, texto) {
    const t = normalizar(texto), g = normalizar(grupo || '');
    const f = FACULTADES_OCR.find(x => x[0] === g && x[1] === t) || FACULTADES_OCR.find(x => !x[0] && x[1] === t)
      || FACULTADES_OCR.find(x => x[1] === t && x[1].split(' ').length > 1);
    if (f) return f[2];
    // También vale el nombre del catálogo o la clave escrita con espacios.
    const c = BASTANTEO_CATALOGO.find(x => normalizar(x[1]) === t || normalizar(x[2]) === t);
    return c ? c[2] : null;
  }

  // Lee el "Resumen documentos OCR" (líneas de texto del PDF) y devuelve los poderes ("Acreditación de Poderes").
  // "Dictamen Acta de Designación de Autoridades": razón social, fecha y autoridades (nombre, DNI, rol). El rol puede venir
  // en la misma línea que el nombre y el DNI o en las líneas siguientes.
  function leerAutoridadesOcr(lineas) {
    const L = lineas.map(l => String(l || '').replace(/\s+/g, ' ').trim()).filter(l => l && l !== '<<PAGINA>>');
    const actas = [];
    // Actas de designación y estatutos (su "Estructura Administración": presidente, gerentes…).
    L.forEach((l, i) => {
      const esEstatuto = /^estatuto$/i.test(l);
      if (!esEstatuto && !/^dictamen acta de designaci[oó]n/i.test(l)) return;
      let fin = L.length;
      for (let j = i + 1; j < L.length; j++) if (/^(acreditaci[oó]n de poderes|balance|dictamen\b|estatuto$)/i.test(L[j])) { fin = j; break; }
      const b = L.slice(i, fin);
      const valor = et => { const re = new RegExp('^' + et + '\\s*:\\s*(.*)$', 'i'); const x = b.find(y => re.test(y)); return x ? x.match(re)[1].trim() : ''; };
      const acta = { razon_social: valor('Raz[oó]n Social'), cuit_empresa: valor('CUIT').replace(/\D/g, ''), fecha: valor('Fecha del Documento') || valor('Fecha de Constituci[oó]n'), autoridades: [] };
      if (esEstatuto) acta.estatuto = true;
      const ia = b.findIndex(x => (esEstatuto ? /^estructura (de )?administraci[oó]n/i : /^autoridades designadas/i).test(x));
      if (esEstatuto && ia < 0) return;
      const corte = esEstatuto ? b.findIndex((x, k) => k > ia && /^(accionistas|otros autorizados|facultades|conclusi[oó]n)/i.test(x)) : -1;
      let ult = null;
      b.slice(ia > -1 ? ia + 1 : 0, corte > -1 ? corte : undefined).forEach(x => {
        if (/^(nombre completo|identificaci[oó]n|rol|duraci[oó]n)(\s|$)/i.test(x) || /:/.test(x)) return;
        const m = x.match(/^(.*?\D)\s*(\d{6,9})(?:\s+(.+))?$/);
        const sinDni = !m && x.match(/^(.+?)\s+((?:director|directora|presidente|presidenta|vicepresidente|vicepresidenta|s[ií]ndico|gerente|socio gerente)\b.*)$/i);
        if (m && m[1].trim()) { ult = { nombre_completo: m[1].trim(), dni: m[2], rol: (m[3] || '').trim() }; acta.autoridades.push(ult); }
        else if (sinDni) { ult = { nombre_completo: sinDni[1].trim(), dni: '', rol: sinDni[2].trim() }; acta.autoridades.push(ult); }
        else if (ult && !ult.rol) ult.rol = x;
      });
      acta.autoridades.forEach(a => { a.vencimiento = vencimientoDeCargo(acta.fecha, a.rol, null); a.rol = a.rol.replace(/\s+(indefinid[oa]|indefinite|\d+(\s*(años?|ejercicios?))?)$/i, '').trim(); });
      actas.push(acta);
    });
    return actas;
  }
  // Presidente o equivalente: "Director titular y/- Presidente", "Socio gerente", "Gerente titular" (SRL). No vicepresidente
  // ni suplentes.
  // También quien tiene la representación legal ("Director Titular / Vicepresidente (con representación legal)").
  const esPresidente = rol => { const r = normalizar(rol); return /\bpresident[ea]\b/.test(r) || (/\bgerente\b|representacion legal|representante legal/.test(r) && !/suplente/.test(r)); };
  // Firmante con grupo "D" en el resumen = el presidente, con todas las facultades (firma individual). Si no figura en
  // ningún poder, se arma un poder con él para el bastanteo y el control.
  // Presidente: el de la última acta de directorio (actas de Complif o del PDF), o el firmante "D" o "(Presidente)" del resumen.
  function presidentesDeActas(actas) {
    const l = [].concat(actas || []).filter(a => a && a.autoridades).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    // La última acta de cada empresa (Complif vincula actas de empresas del mismo grupo): se juntan sus presidentes.
    const vistas = new Set(), out = [];
    for (const a of l) {
      const k = razonClave(a.razon_social || '');
      if (vistas.has(k)) continue;
      const p = a.autoridades.filter(x => esPresidente(x.rol));
      if (p.length) { vistas.add(k); out.push(...p); }
    }
    return out;
  }
  // Mismo firmante para el presidente del acta: si el Excel repite el CUIT de otro firmante (Benjamín Pérez con el CUIT de Guido Pérez
  // Fano), el documento coincide pero son personas distintas y el presidente no tiene poder por eso.
  const mismoFirmante = (p, f) => {
    if (!firmanteDe(p, [f])) return false;
    const a = palabrasNombre(p.nombre_completo), b = palabrasNombre(f.nombre);
    return a.length < 2 || b.length < 2 || a.filter(w => b.includes(w)).length >= 2 || nombresParecidos(p.nombre_completo, f.nombre);
  };
  // Presidente del acta que coincide con el firmante sin ambigüedad: si el resumen tiene homónimos con documentos distintos
  // (padre, hijo y nieto con el mismo nombre), solo vale el que tiene el documento del acta; sin documento en el acta, ninguno.
  const idFirmante = f => String(f.cuit || f.dni || '').replace(/\D/g, '');
  const doc8 = x => { const c = String(x.cuit || '').replace(/\D/g, ''), d = String(x.dni || '').replace(/\D/g, ''); return d ? d.replace(/^0+/, '') : c.length === 11 ? c.slice(2, 10).replace(/^0+/, '') : ''; };
  // (Sin homónimos vale como siempre, aunque el documento del Excel esté mal: el CUIT de otro firmante.)
  const presidenteSinDudas = (p, f, firmantes) => mismoFirmante(p, f)
    && (!(firmantes || []).some(g => g !== f && idFirmante(g) !== idFirmante(f) && mismoFirmante(p, g)) || (!!doc8(p) && doc8(p) === doc8(f)));
  // ¿El poder le da al firmante algún uso de firma? Figurar como apoderado sin que ningún uso lo alcance (el uso es de
  // grupos que no son el suyo) no cuenta: para el control es como no tener poder.
  function conUsoEnPoder(p, f) {
    const i = (p.apoderados || []).findIndex(a => mismoFirmante(a, f));
    if (i < 0) return false;
    const j = jsonPoder(p, null, { todosApoderados: true });
    const id = (j.apoderados[i] || {}).numero_de_identificacion;
    return j.estructuras_de_firma.some(e => (e.apoderados || []).includes(id));
  }
  // Vicepresidente de la última acta de cada empresa (sin suplentes).
  function vicepresidentesDeActas(actas) {
    const l = [].concat(actas || []).filter(a => a && a.autoridades).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    const vistas = new Set(), out = [];
    for (const a of l) {
      const k = razonClave(a.razon_social || '');
      if (vistas.has(k)) continue;
      const v = a.autoridades.filter(x => /\bvice\s*-?\s*president[ea]\b/.test(normalizar(x.rol)) && !/suplente/.test(normalizar(x.rol)));
      if (v.length) { vistas.add(k); out.push(...v); }
    }
    return out;
  }
  function poderesFirmantesD(cliente, poderes, actas) {
    // El vicepresidente tiene las facultades del presidente cuando el estatuto da la representación y la firma social a ambos en forma
    // indistinta (revisión legal). Se toma como presidente solo si el resumen lo pone como vicepresidente y el acta lo confirma.
    const firmantesVp = ((cliente && cliente.firmantes) || []).filter(f => /\bvice\s*-?\s*president[ea]\b/i.test(f.observacion || ''));
    const pres = presidentesDeActas(actas).concat(vicepresidentesDeActas(actas).filter(v => firmantesVp.some(f => presidenteSinDudas(v, f, cliente.firmantes))));
    ((cliente && cliente.firmantes) || []).forEach(f => { delete f.presidentePorActa; });
    const aIndividual = (poderes || []).some(p => p.apoderados.some(a => letraGrupo(a.grupo) === 'A') && (p.usos || []).some(u => /INDIVIDUAL|INDISTINTA/.test(u.tipo || '')));
    // Presidente de la última acta que el resumen pone con firma INDIVIDUAL y cuyos poderes solo le dan firma conjunta: la
    // individual viene del acta (representación legal) y se suma a lo que le dan los poderes.
    const gruposPoderes = new Set((poderes || []).flatMap(p => (p.apoderados || []).map(a => letraGrupo(a.grupo)).concat((p.usos || []).flatMap(u => u.grupos || (u.grupo ? [u.grupo] : [])))).filter(Boolean));
    const individualDelActa = f => {
      const tipos = (f.uso && (f.uso.tipos || [f.uso.tipo])) || [];
      if (!tipos.includes('INDIVIDUAL') || !pres.some(p => presidenteSinDudas(p, f, cliente && cliente.firmantes))) return false;
      return !(poderes || []).some(p => (p.apoderados || []).some(a => mismoFirmante(a, f)) && (p.usos || []).some(u => /INDIVIDUAL|INDISTINTA/.test(u.tipo || '')
        && (!(u.grupos || []).length || (u.grupos || []).includes(letraGrupo((p.apoderados.find(a => mismoFirmante(a, f)) || {}).grupo)))));
    };
    return ((cliente && cliente.firmantes) || []).filter(f => !f.revocado
      // "D" es el presidente cuando firma individual (o lo dice el texto / el acta). "D CONJUNTA: A+D, B+D…" con varios
      // firmantes es un grupo D de un poder, no el presidente.
      && ((f.uso && f.uso.grupo === 'D' && !(f.uso.tipos || [f.uso.tipo]).every(t => t === 'CONJUNTA')) || /\bpresident[ea]\b|\bsocio\s+gerente\b/i.test(f.observacion || '')
        || pres.some(p => presidenteSinDudas(p, f, cliente.firmantes)) || ((cliente && cliente.presidentes) || []).some(p => firmanteDe({ nombre_completo: p }, [f])))
      && (!(poderes || []).some(p => conUsoEnPoder(p, f)) || individualDelActa(f))).map(f => {
      // Sin grupo en el resumen: grupo A (firma individual con todas las facultades). Si los poderes ya tienen un grupo A
      // con firma individual, se usa la D, para no darles las facultades del presidente a los demás de ese grupo.
      // Presidente que también está en un poder conjunto: su letra del resumen, salvo que sea un grupo de los poderes (D).
      const enPoder = (poderes || []).some(p => conUsoEnPoder(p, f));
      const letra = enPoder ? (f.uso && f.uso.grupo && !gruposPoderes.has(f.uso.grupo) ? f.uso.grupo : 'D') : (f.uso && f.uso.grupo) || (aIndividual ? 'D' : 'A');
      // Presidente por el acta (no por el resumen): el control lo muestra en el punto "Poder".
      const porActa = pres.find(p => presidenteSinDudas(p, f, cliente.firmantes));
      if (porActa) f.presidentePorActa = { rol: porActa.rol || 'Presidente', grupo: letra, vencimiento: porActa.vencimiento || null };
      const persona = { nombre_completo: f.nombre, dni: f.dni || '', cuit: f.cuit || '', grupo: letra };
      const u = { tipo: 'INDIVIDUAL', descripcion: 'Presidente: todas las facultades', limitaciones: null, grupo: letra, grupos: [letra], combinaciones: [letra],
        facultades: Object.fromEntries(BASTANTEO_CLAVES.map(k => [k, true])) };
      return { razon_social: cliente.cliente || '', cuit_empresa: cliente.cuit || '', fecha_emision: null, otorgante: { nombre_completo: f.nombre, dni: f.dni || '', fecha_nacimiento: null },
        apoderados: [persona], usos: [u], presidente: persona, porFirmanteD: true, vencimiento: (porActa && porActa.vencimiento) || null };
    });
  }

  // Sin "Acreditación de Poderes": poder armado con el presidente del acta, con todas las facultades.
  function poderDelPresidente(actas) {
    for (const acta of [].concat(actas || []).reverse()) {
      const pres = acta.autoridades.find(a => esPresidente(a.rol));
      if (!pres) continue;
      const persona = { nombre_completo: pres.nombre_completo, dni: pres.dni, grupo: null };
      return {
        razon_social: acta.razon_social, cuit_empresa: acta.cuit_empresa, fecha_emision: acta.fecha,
        otorgante: { nombre_completo: pres.nombre_completo, dni: pres.dni, fecha_nacimiento: null },
        apoderados: [persona],
        usos: [{ tipo: 'INDIVIDUAL', descripcion: pres.rol + ' según el acta del ' + (acta.fecha || 's/f') + ': todas las facultades (el PDF no trae acreditación de poderes)', limitaciones: null,
          facultades: Object.fromEntries(BASTANTEO_CLAVES.map(k => [k, true])) }],
        presidente: persona, porActa: true, vencimiento: pres.vencimiento || null,
      };
    }
    return null;
  }

  // Grupos y combinaciones de firma de un uso, según su descripción (y sus limitaciones). Contempla:
  //  - combinaciones explícitas "A+A, A+B, B+B+C" (en la descripción o las limitaciones): mandan;
  //  - cláusulas separadas por "o" / "y/o" / ";": "Dos del Grupo A, o uno del A con uno del B, o dos del B con uno
  //    del C" → A+A, A+B, B+B+C;
  //  - en cada cláusula, integrantes unidos por "con", "junto con", "+", "y uno/otro…": cada uno con su cantidad
  //    (un/uno/una/otro = 1, dos/ambos/2 = 2, tres/3 = 3…) y sus grupos alternativos ("uno del Grupo B o C");
  //  - un solo grupo sin cantidad en una firma conjunta ("Grupo B conjuntamente") → B+B; "tres del Grupo A" → A+A+A;
  //  - "dos cualesquiera de los Grupos A, B y C" → todos los pares entre esos grupos;
  //  - "con el Presidente" → grupo + D; letras sin rótulo "A y B", "A + B", "un A con un B"; texto en mayúsculas.
  // Sin grupo en la descripción: grupo null (los grupos se arman por facultades).
  const RE_ETIQUETA = '(?:[Gg]rupos?|GRUPOS?|[Cc]ategor[ií]as?|CATEGOR[IÍ]AS?|[Cc]lases?|CLASES?)';
  const RE_SEP = '(?:,|\\b[oOyYuU]\\b|\\b[yY]\\s*\\/\\s*[oO]\\b|\\/|-)';
  const RE_CUANTO = '(?:[Uu]n[oa]?|U[Nn][OoAa]?|[Oo]tr[oa]|O[Tt][Rr][OoAa]|[Dd]os|DOS|[Tt]res|TRES|[Cc]uatro|CUATRO|[Aa]mbos|AMBOS)';
  // "Grupo de Apoderados B", "Clase de los Firmantes A": es el Grupo B / la Clase A (el texto del poder intercala el sustantivo).
  const grupoDeApoderados = t => String(t == null ? '' : t).replace(/\b([Gg]rupos?|GRUPOS?|[Cc]lases?|CLASES?|[Cc]ategor[ií]as?|CATEGOR[IÍ]AS?)\s+(?:de|DE)\s+(?:(?:los|LOS)\s+)?(?:[Aa]poderad[oa]s?|APODERAD[OA]S?|[Ff]irmantes?|FIRMANTES?|[Mm]andatari[oa]s?|MANDATARI[OA]S?)\s+(?=[A-Z0-9])/g, '$1 ');
  function letrasDe(texto) {
    texto = grupoDeApoderados(texto);
    // "Categoría B o C", "Grupos A, B y C", "Grupo A / Grupo B", "GRUPO A Y GRUPO B".
    const re = new RegExp(`\\b${RE_ETIQUETA}\\s+([A-Z0-9]{1,2})\\b((?:\\s*${RE_SEP}\\s*(?:${RE_ETIQUETA}\\s+)?[A-Z0-9]\\b(?!\\.))*)`, 'g');
    const sig = new RegExp(`${RE_SEP}\\s*(?:${RE_ETIQUETA}\\s+)?([A-Z0-9])\\b`, 'g');
    let out = [];
    for (const m of texto.matchAll(re)) out.push(m[1], ...[...m[2].matchAll(sig)].map(x => x[1]));
    // "un A con un B", "dos B".
    if (!out.length) out = [...texto.matchAll(new RegExp(`\\b${RE_CUANTO}\\s+([A-Z])\\b`, 'g'))].map(m => m[1]);
    // Letras sin rótulo: "A y B", "A + B", "A con B", "A, B o C".
    if (!out.length) {
      const m = texto.match(/(?:^|[\s(])([A-Z])((?:\s*(?:,|\+|\b[yYoOeE]\b|\bcon\b|\bCON\b)\s*[A-Z])+)\b(?![a-záéíóúñ])/);
      if (m) out = [m[1], ...[...m[2].matchAll(/(?:,|\+|\b[yYoOeE]\b|\bcon\b|\bCON\b)\s*([A-Z])/g)].map(x => x[1])];
    }
    return out.map(x => x.toUpperCase());
  }
  // Cantidad de firmantes de un integrante ("dos del Grupo B" → 2; sin cantidad → null).
  function cuantosDe(t) {
    // La cantidad más cercana antes del grupo ("Dos firmas: una del Grupo A" → 1).
    const ms = [...String(t).matchAll(/\b(un|uno|una|otro|otra|dos|ambos|tres|cuatro|1|2|3|4)\b(?!\s*[.,]\d)/gi)];
    const g = String(t).search(new RegExp(`\\b${RE_ETIQUETA}\\s+[A-Z0-9]|\\b[A-Z]\\b`));
    const m = ms.filter(x => g < 0 || x.index < g).pop() || ms[0];
    if (!m) return null;
    return { un: 1, uno: 1, una: 1, otro: 1, otra: 1, 1: 1, dos: 2, ambos: 2, 2: 2, tres: 3, 3: 3, cuatro: 4, 4: 4 }[m[1].toLowerCase()];
  }
  // Combinaciones de una cláusula, leída como una pequeña gramática:
  //   alternativas (separadas por "o", "/", ";") de integrantes (unidos por "con", "+", "y", "junto con"), cada uno
  //   con su cantidad ("dos del Grupo B") y sus grupos posibles ("uno del Grupo B o C", "Grupo I/II/III").
  // Casos: "Grupo B + Grupo A o Grupo B + Grupo B" → A+B, B+B; "Grupo A con Grupo B o con Grupo C" → A+B, A+C;
  // "Grupo A (dos cualesquiera) o indistinta con Grupo B" → A+A, A+B; "Grupo I con Grupo I (dos integrantes)" → I+I;
  // "2 apoderados de Grupo A + Grupo B" → A+B (el 2 es el total); "Grupo 1 (dos) + Grupo 2 (uno)" → 1+1+2;
  // lo que está entre paréntesis y nombra grupos es otra alternativa: "Grupo A (2 de A) o (1 de A + 1 de B)".
  // Las palabras se escriben sin distinguir mayúsculas, pero las letras de grupo tienen que ser mayúsculas ("Grupo A",
  // no "grupo a la vez"): la expresión no usa la bandera i y cada palabra se arma con ci().
  const ci = w => w.split('').map(ch => ch === ' ' ? '\\s+' : ch.toLowerCase() !== ch.toUpperCase() ? `[${ch.toLowerCase()}${ch.toUpperCase()}]` : ch).join('');
  const cis = l => '(?:' + l.map(ci).join('|') + ')';
  const RE_GX = '(?:IV|VI{1,3}|IX|I{2,3}|\\d{1,2}|[A-Z])(?![\\wÁÉÍÓÚáéíóúÑñ-])';
  const NUM = { un: 1, uno: 1, una: 1, otro: 1, otra: 1, dos: 2, ambos: 2, tres: 3, cuatro: 4 };
  const RE_NUM = `(?:${cis(Object.keys(NUM))}|[1-4](?![\\d.,%]))`;
  const RE_SUST = cis(['apoderados', 'apoderado', 'apoderadas', 'apoderada', 'firmas', 'firma', 'integrantes', 'integrante', 'miembros', 'miembro', 'mandatarios', 'mandatario', 'del', 'de', 'los', 'las', 'la', 'el']);
  const numDe = t => NUM[t.toLowerCase()] || Number(t);
  function tokensDe(s, sueltas = false) {
    s = grupoDeApoderados(s);
    const etq = RE_ETIQUETA, b = '(?<![\\wÁÉÍÓÚáéíóúÑñ])', f = '(?![\\wÁÉÍÓÚáéíóúÑñ])';
    // Un elemento de lista no es una cantidad ("Grupo 1 y 1 del Grupo 2").
    const noCant = `(?!\\s+${RE_SUST}${f})`;
    const sepLista = `(?:,|\\/|${b}${ci('y')}\\s*\\/\\s*${ci('o')}${f}|${b}[oOyYuUeE]${f})`;
    const re = new RegExp([
      // "de cualquier otro Grupo", "de otro Grupo distinto" (= un grupo distinto de los demás) / "de cualquier Grupo".
      `${b}(?<comodin>(?:${cis(['cualquier', 'cualquiera'])}\\s+(?:${cis(['de los', 'del'])}\\s+)?)?(?:${cis(['otro', 'otros'])}\\s+)?${etq}(?:\\s+${cis(['distinto', 'distintos', 'diferente'])})?)(?!\\s+(?:${ci('tipo')}\\s+)?${RE_GX})(?=[\\s,;.)]|$)`,
      `${b}${etq}\\s+(?:${ci('tipo')}\\s+)?(?<g>${RE_GX})(?<lista>(?:\\s*${sepLista}\\s*(?:${etq}\\s+)?${RE_GX}${noCant})*)`, // Grupo X (o lista "B o C", "A y B", "I/II")
      `${b}(?<ng>${RE_NUM})\\s+(?:${RE_SUST}\\s+)*(?<gn>${RE_GX})(?=\\s|$|[,;)+.])`, // dos del A / 2 Firma A
      `${b}(?<sg>${cis(['apoderado', 'apoderada', 'apoderados', 'apoderadas', 'mandatario', 'mandataria', 'mandatarios', 'mandatarias', 'firmante', 'firmantes'])}\\s+(?<sgl>${RE_GX}))(?=[\\s,;.)+]|$)`, // "Apoderado B", "Mandatario A" (sin cantidad ni "Grupo")
      `${b}(?<n>${RE_NUM})${f}`,
      `${b}(?<j>${cis(['junto con', 'conjuntamente con', 'con', 'más', 'mas'])})${f}|(?<mas>\\+)`,
      `${b}(?<o>${cis(['o bien', 'o', 'u', 'ó'])}|${ci('y')}\\s*\\/\\s*${ci('o')})${f}|(?<barra>\\/)`,
      `${b}(?<y>[yYeE])${f}`,
      `(?<s>;)`, `(?<c>,)`,
      `⟨(?<p>\\d)⟩`,
      sueltas ? `${b}(?<l>[A-Z])(?![\\wÁÉÍÓÚáéíóúÑñ.-])` : '(?<l>(?!))', // (no iniciales: "J.A. Salvochea")
    ].join('|'), 'g');
    const out = [];
    for (const m of s.matchAll(re)) {
      const g = m.groups;
      if (g.comodin != null) {
        // Solo cuenta si dice "cualquier" u "otro" (un "Grupo" suelto no es un comodín).
        if (/cualquier|otro|distint|diferente/i.test(g.comodin)) out.push({ t: 'G', v: /otro|distint|diferente/i.test(g.comodin) ? '*' : '?' });
      } else if (g.g != null) {
        out.push({ t: 'G', v: g.g });
        // Lista: "," "/" "o" = otro grupo posible del mismo integrante; "y" = otro integrante.
        // Con rótulo propio ("Grupo A o Grupo B + …") la "o" puede abrir otra combinación: decide la gramática.
        for (const x of (g.lista || '').matchAll(new RegExp(`(${sepLista})\\s*(${etq}\\s+)?(${RE_GX})${noCant}`, 'g')))
          out.push(/^[yYeE]$/.test(x[1]) ? { t: 'J' } : x[2] ? { t: 'O' } : { t: 'A' }, { t: 'G', v: x[3] });
      } else if (g.ng != null) out.push({ t: 'N', v: numDe(g.ng) }, { t: 'G', v: g.gn });
      else if (g.sg != null) out.push({ t: 'G', v: g.sgl });
      else if (g.n != null) out.push({ t: 'N', v: numDe(g.n) });
      else if (g.j != null || g.mas != null || g.y != null) out.push({ t: 'J' });
      else if (g.o != null || g.barra != null) out.push({ t: 'O' });
      else if (g.s != null) out.push({ t: 'S' });
      else if (g.c != null) out.push({ t: 'C' });
      else if (g.p != null) out.push({ t: 'P', v: Number(g.p) });
      else if (g.l != null) out.push({ t: 'G', v: g.l });
    }
    return out;
  }
  // Corte entre oraciones "Para operaciones … actuarán …": con punto, coma, punto y coma o sin puntuación (el OCR a veces la pierde).
  const RE_CORTE_PARA = /[\s.;,]+(?=Para\s+operaciones\b)(?<=\S[\s.;,]*)/i;
  function combosDeClausula(c, minimo = 2) {
    // Cada oración "Para operaciones … actuarán …" es una cláusula propia: unidas, el "y con cualquier plazo" de una pisaba los
    // grupos de la anterior (Profertil: "Grupo II con … Grupo IV. Para … dos cualquiera del Grupo I" daba IV+IV en lugar de II+IV).
    const oraciones = String(c).split(RE_CORTE_PARA);
    if (oraciones.length > 1) return oraciones.flatMap(o => combosDeClausula(o, minimo));
    const res = [];
    // "… o del Grupo IV con plazo igual o inferior a 36 meses" / "… y con cualquier plazo": el plazo no es una firma; su "con" no une a otro grupo.
    c = String(c).replace(/(?:\by\s+)?\bcon\s+(?:un\s+|el\s+)?(?:cualquier\s+)?plazos?\b[^.;,]*/gi, ' ');
    // Paréntesis: si nombran grupos son otra alternativa; si solo dicen una cantidad ("(dos)", "(2)") quedan como marca.
    let s = String(c);
    for (let i = 0; i < 3 && /\([^()]*\)/.test(s); i++) {
      s = s.replace(/\(([^()]*)\)/g, (x, inner) => {
        const sub = inner.replace(/^\s*(?:o|y\s*\/\s*o|o\s+bien)\s+/i, '');
        const ts = tokensDe(sub);
        // "(entre sí o con Grupo A)", "(…, o … con Clase C)": sigue la frase de afuera ("Grupo C … o con Grupo A").
        const primero = ts.find(t => t.t !== 'C' && t.t !== 'O');
        if (ts.some(t => t.t === 'G') && primero && primero.t === 'J') return ' o ' + sub.replace(/^[^]*?(?=\b(?:junto\s+con|conjuntamente\s+con|con)\b)/i, '') + ' ';
        if (ts.some(t => t.t === 'G')) { combosDeClausula(sub, minimo).forEach(r => res.push(r)); return ' ; '; }
        const n = inner.match(new RegExp(`^\\s*(?:${RE_NUM})(?![\\wÁÉÍÓÚáéíóúÑñ])`));
        return n ? ` ⟨${numDe(n[0].trim())}⟩ ` : ' ';
      });
    }
    let tk = tokensDe(s);
    if (!tk.some(t => t.t === 'G')) tk = tokensDe(s, true);
    let alt = [], ult = null, union = false, pend = null;
    const cerrar = () => {
      if (!alt.length) return;
      const m = alt.map(x => ({ gs: [...new Set(x.gs)], n: x.n }));
      // "2 apoderados de Grupo A + Grupo B": la cantidad inicial es el total de firmantes.
      if (m.length > 1 && !alt[0].fijo && m[0].n === m.length && m.slice(1).every(x => x.n == null)) m[0].n = 1;
      if (m.length === 1) m[0].n = Math.max(m[0].n || minimo, minimo);
      let r = [[]];
      m.forEach(x => { r = r.flatMap(p => x.gs.map(g => [...p, ...Array(x.n || 1).fill(g)])); });
      // Un integrante con varios grupos posibles y cantidad 2 ("dos del Grupo A o B"): sin repetir el mismo par.
      r.forEach(p => res.push(p.slice().sort()));
      alt = []; ult = null; union = false; pend = null;
    };
    const siguiente = i => tk.slice(i + 1).find(t => t.t !== 'C');
    const hayUnionAntesDeOtra = i => { for (let k = i + 1; k < tk.length; k++) { if (tk[k].t === 'O' || tk[k].t === 'S') return false; if (tk[k].t === 'J') return true; } return false; };
    tk.forEach((t, i) => {
      if (t.t === 'S') { cerrar(); return; }
      if (t.t === 'N') { pend = t.v; return; }
      // "(dos)" detrás de un grupo es su cantidad; "(dos integrantes)" detrás de "Grupo I con Grupo I" es el total.
      if (t.t === 'P') { if (ult && (alt.length === 1 || t.v !== alt.length)) { ult.n = t.v; ult.fijo = true; } return; }
      if (t.t === 'J') { union = true; return; }
      if (t.t === 'A') { if (ult) ult.alterna = true; return; }
      if (t.t === 'G') {
        if (ult && !union && ult.gs.includes(t.v) && pend == null) return;            // "Grupo A (2 de A)"
        if (ult && !union && (pend == null || pend === ult.n) && ult.alterna) { ult.gs.push(t.v); ult.alterna = false; pend = null; return; }
        if (ult && !union && ult.gs.includes(t.v) && pend != null) { ult.n = pend; pend = null; return; }
        // Sin "con" y con un grupo ya nombrado: es la misma regla dicha de nuevo ("Grupo A (…) + Grupo B (…) - uno de A
        // con uno de B"): otra alternativa.
        if (!union && alt.some(x => x.gs.includes(t.v))) { const p = pend; cerrar(); pend = p; }
        ult = { gs: [t.v], n: pend }; alt.push(ult); pend = null; union = false; return;
      }
      if (t.t === 'O' || t.t === 'C') {
        const sig = siguiente(i);
        if (!sig || !alt.length) return;
        // "Uno del Grupo B o uno del Grupo C junto con uno del Grupo A": un integrante solo ("uno") no es una combinación; la "o" lo une
        // con el siguiente grupo como alternativa del mismo integrante (B o C) y la unión viene después.
        if (sig.t === 'N') { if (t.t === 'O' && alt.length === 1 && alt[0].n === 1 && ult && !union && hayUnionAntesDeOtra(i)) { ult.alterna = true; return; } cerrar(); return; }
        if (sig.t === 'J' && t.t === 'O') {
          // "Grupo A con Grupo B o con Grupo C": otra alternativa con los mismos integrantes salvo el último.
          const base = alt.length > 1 ? alt.slice(0, -1).map(x => Object.assign({}, x)) : [{ gs: alt[0].gs.slice(), n: 1 }];
          cerrar(); alt = base; ult = alt[alt.length - 1]; return;
        }
        if (sig.t === 'G') {
          if (t.t === 'O' && hayUnionAntesDeOtra(i) && !(alt.length === 1 && alt[0].n === 1 && ult && !union)) { cerrar(); return; }
          if (ult) ult.alterna = true;
        }
      }
    });
    cerrar();
    return res;
  }
  // Uso de firma tal como queda en el bastanteo: corrige el tipo cuando la descripción lo contradice (Complif a veces
  // marca INDIVIDUAL "Dos cualesquiera conjunta e indistinta") y separa los usos mixtos ("Grupo A individual, o dos de
  // Grupo B conjuntos, o uno de Grupo B con uno de Grupo C") en uno individual y uno conjunto.
  // "Firma 2: …", "Uso 3 - …": numeración del uso, no una cantidad de firmantes.
  // Tampoco son grupos los números de escritura, acta o folio ("escritura N°257", "Nº 45", "Nro. 12"): la "N" no es una letra de grupo.
  const sinNumeracion = t => String(t || '').replace(/^\s*(?:firma|uso(?:\s+de\s+firma)?|estructura|esquema)\s+\d+\s*[:\-–.]\s*/i, '')
    .replace(/\b(?:N\s*[°º˚]|N\.\s*[°º]|Nro\.?|Num\.?|N[úu]mero)\s*\.?\s*(?=\d)/g, '');
  function usoCompleto(u) {
    const d = sinNumeracion(u.descripcion);
    // "conjunta e indistinta" = dos cualesquiera en conjunto; "conjunta o indistinta" / "y/o" = cualquiera de las dos formas.
    const plano = t => String(t).replace(/conjunta(mente)?\s+e\s+indistinta(mente)?/gi, 'conjunta');
    const RE_IND = /individual|indistint|separad|alternad/i, RE_CONJ = /conjunt/i;
    const esConj = c => { const t = tokensDe(c); return RE_CONJ.test(plano(c)) || t.some(x => x.t === 'J') || t.some(x => x.t === 'N' && x.v >= 2); };
    const esInd = c => RE_IND.test(plano(c)) && !esConj(c);
    let tipo = String(u.tipo || '').toUpperCase();
    // Cláusulas (fuera de paréntesis) separadas por "o" / ";".
    const partes = [];
    let desde = 0;
    for (const m of d.matchAll(/;|,?\s+(?:o|u|ó)\s+(?=(?:dos|tres|un|uno|una|ambos|cualquier|grupo|categor|clase|[A-Z]\b|[1-4]\b))/gi)) {
      const antes = d.slice(0, m.index);
      if ((antes.match(/\(/g) || []).length > (antes.match(/\)/g) || []).length) continue;
      partes.push(d.slice(desde, m.index)); desde = m.index + m[0].length;
    }
    partes.push(d.slice(desde));
    const ind = partes.filter(esInd), conj = partes.filter(c => !esInd(c) && esConj(c));
    if (ind.length && conj.length && tokensDe(ind.join(' ')).some(t => t.t === 'G') && tokensDe(conj.join(' ')).some(t => t.t === 'G')) {
      const parte = (tp, txt) => { const v = Object.assign({}, u, { tipo: tp, descripcion: txt }); Object.assign(v, gruposDelUso(v)); v.descripcion = u.descripcion; v.parte = txt; return v; };
      return [parte('INDIVIDUAL', ind.join(' o ')), parte('CONJUNTA', conj.join(' o '))];
    }
    const pd = plano(d);
    if (/INDIVIDUAL|INDISTINTA/.test(tipo) && !RE_IND.test(pd) && esConj(d)) tipo = 'CONJUNTA';
    else if (/CONJUNTA/.test(tipo) && RE_IND.test(pd) && !esConj(d)) tipo = 'INDIVIDUAL';
    if (tipo && tipo !== String(u.tipo || '').toUpperCase()) { u.tipoOriginal = u.tipo; u.tipo = tipo; }
    return [Object.assign(u, gruposDelUso(u))];
  }
  // "actos V", "actos I a IV", "punto C", "inciso b)": numeración de los actos o cláusulas del poder, no un grupo de firma.
  const sinActos = t => String(t || '').replace(/\b(actos?|puntos?|incisos?|apartados?|art[ií]culos?|cap[ií]tulos?)\s+(?:del?\s+)?(?:[IVX]+|[A-Z]|\d+)\b\)?(?:\s*(?:a|al|y|,|-|–)\s*(?:[IVX]+|[A-Z]|\d+)\b\)?)*/gi, '$1');
  function gruposDelUso(u) {
    // "con Grupo A u otro del Grupo B o Grupo C" = con Grupo A, o con otro del Grupo B, o con Grupo C: se lee como "con Grupo A o Grupo B o Grupo C".
    const d = sinActos(sinNumeracion(u.descripcion)).replace(/\b(?:u|o)\s+otr[oa](?:\s+integrante|\s+apoderad[oa])?\s+(?:del?\s+)?(?=(?:grupo|clase|categor[ií]a)\s+[A-Z]\b)/gi, 'o '), lim = sinActos(u.limitaciones);
    const conjunta = /CONJUNTA/.test(u.tipo || '');
    const combo = l => l.slice().sort().join('+');
    const unicos = l => [...new Set(l)].sort();
    // Firma conjunta "con el Presidente": el presidente es el grupo D (A + Presidente → A+D).
    if (conjunta && /\bpresident[ea]\b/i.test(d)) {
      const gp = unicos(letrasDe(d).filter(x => x !== 'D'));
      return { grupo: gp[0] || null, grupos: gp, combinaciones: gp.map(x => x + '+D'), conPresidente: true };
    }
    const todas = letrasDe(d);
    if (!conjunta) {
      if (!todas.length) return { grupo: null, grupos: [], combinaciones: [] };
      // Individual: vale para todos los grupos que nombra ("cualquier apoderado de Grupo A o Grupo B").
      const grupos = unicos(todas);
      return { grupo: todas[0], grupos, combinaciones: grupos };
    }
    // 1) Combinaciones explícitas ("A+B", "B + B + C").
    let combos = unicos([...`${d} ${lim}`.matchAll(/\b[A-Z](?:\s*\+\s*[A-Z])+\b/g)].map(m => combo(m[0].replace(/\s/g, '').split('+'))));
    // Junto a las explícitas: "2 de A, o A+B, o A+C, o 2 de C" → también A+A y C+C.
    if (combos.length) [...d.matchAll(/\b(dos|2|tres|3)\s+(?:del?\s+)?(?:(?:los|las)\s+)?(?:apoderad[oa]s\s+)?(?:(?:del?\s+)?(?:grupo|clase|categor[ií]a)\s+)?([A-Z])\b(?!\s*\+)/gi)]
      .filter(m => /[A-Z]/.test(m[2]) && m[2] === m[2].toUpperCase()).forEach(m => combos.push(combo(Array(/tres|3/i.test(m[1]) ? 3 : 2).fill(m[2]))));
    combos = unicos(combos);
    // "Tipo de Firma C - Fulano, Mengano (indistinta, con Firma B)": una persona del grupo del título firma con una del grupo B
    // (C+B). "Indistinta" es cuál de los del grupo C, no que dos del C firmen juntos.
    if (!combos.length) {
      const con = unicos([...d.matchAll(/\b[Cc]on\s+(?:[Uu]n[ao]?\s+|[Ee]l\s+|[Ll]a\s+)?(?:[Tt]ipo\s+de\s+)?(?:[Ff]irma|[Gg]rupo|[Cc]lase|[Cc]ategor[ií]a)\s+([A-Z])\b/g)].map(m => m[1]));
      const titulo = [...d.matchAll(/(?:^|[·\-–]\s*)[Tt]ipo\s+de\s+[Ff]irma\s+([A-Z])\b/g)].map(m => m[1]);
      const cabeza = unicos([...todas, ...titulo].filter(x => !con.includes(x)));
      // ("Grupo B con Grupo B o Grupo C o Grupo D", "Grupo A con Grupo B o C": después del "con" hay más grupos que uno, o el grupo del "con"
      // ya figuraba antes: no es un "Tipo de Firma C … con Firma B"; las lee la gramática de cláusulas. En cambio "Un Grupo B o Grupo C con un
      // Grupo A" sí: las alternativas están antes del "con" y solo hay un grupo después.)
      const iCon = d.search(/\bcon\b/i);
      const antesCon = iCon > -1 ? letrasDe(d.slice(0, iCon)) : [], despuesCon = iCon > -1 ? letrasDe(d.slice(iCon)) : [];
      const grupoConGrupo = /\b(?:grupo|clase|categor[ií]a)\s+[A-Z]\s*(?:[-–,:]\s*)?(?:\([^)]*\)\s*)?(?:conjunt\w+\s+)?con\s+(?:un[ao]?\s+|el\s+|la\s+|otro\s+)?(?:grupo|clase|categor[ií]a)\s+[A-Z]/i.test(d)
        && (despuesCon.some(x => !con.includes(x)) || antesCon.some(x => con.includes(x)));
      // (También si antes del "con" hay otra alternativa con cantidad: "Dos del Grupo B, o Grupo B con Grupo C".)
      const conOtraAlternativa = iCon > -1 && /\b(?:dos|2|tres|3)\b/i.test(d.slice(0, iCon)) && /\b(?:grupo|clase|categor[ií]a)\s+[A-Z]/i.test(d.slice(0, iCon));
      if (con.length && cabeza.length && !grupoConGrupo && !conOtraAlternativa) {
        const pares = unicos(cabeza.flatMap(c => con.map(o => combo([c, o]))));
        return { grupo: cabeza[0], grupos: unicos([...cabeza, ...con]), combinaciones: pares };
      }
    }
    // "Cualquier apoderado del Grupo A conjuntamente con cualquier otro apoderado (sea del Grupo A o del Grupo B)": A+A y A+B.
    if (!combos.length) {
      const m = `${d} ${lim}`.match(/\bgrupo\s+([A-Z])\b[^.;]*?cualquier\s+otro\s+apoderado\s*\(\s*sea\s+(?:del?\s+)?(?:grupo\s+)?([A-Z])\s+o\s+(?:del?\s+)?(?:grupo\s+)?([A-Z])\s*\)/i);
      if (m) { const alt = unicos([m[2], m[3]].map(x => x.toUpperCase())); return { grupo: m[1].toUpperCase(), grupos: unicos([m[1].toUpperCase()].concat(alt)), combinaciones: unicos(alt.map(g => combo([m[1].toUpperCase(), g]))) }; }
    }
    // 2) Cláusulas.
    if (!combos.length) {
      const RE_INICIO = '(?=(?:dos|tres|cuatro|un|uno|una|ambos|cualquier|al menos|de a|1|2|3|4)\\b)';
      // También una cláusula que empieza con la letra del grupo, después de una coma: "Dos apoderados A, o A con B/C, o B
      // con A/C". (Sin coma, "Grupo B o C con …" es una alternativa de grupos, no otra cláusula.)
      const RE_LETRA = '(?=(?:grupo\\s+|clase\\s+|categor[ií]a\\s+)?[A-Z]\\s+(?:con|junto)\\b)';
      // Cortes fuera de los paréntesis ("Grupo A (2 de A, o 1 de A + 1 de B)" queda entero).
      const clausulas = [];
      let desde = 0;
      for (const m of d.matchAll(new RegExp(`;|,?\\s+(?:y\\s*\\/\\s*o|o|u|ó)\\s+${RE_INICIO}|,\\s+(?:y\\s*\\/\\s*o|o|u|ó)\\s+${RE_LETRA}`, 'gi'))) {
        const antes = d.slice(0, m.index);
        if ((antes.match(/\(/g) || []).length > (antes.match(/\)/g) || []).length) continue;
        // "Uno del Grupo B o uno del Grupo C junto con uno del Grupo A": el primer "uno" solo no es una combinación; la "o" ofrece otro grupo
        // para el mismo integrante y la unión (con / junto con / +) viene después. No se corta ahí.
        const previa = d.slice(desde, m.index), resto = d.slice(m.index + m[0].length), UNO = /^\s*(?:un|uno|una|1)\b/i, UNION = /\b(?:con|junto|conjuntamente)\b|\+/i;
        if (/^\s*(?:y\s*\/\s*o|o|u|ó)\b/i.test(m[0].replace(/^[,\s]+/, '')) && UNO.test(previa) && !UNION.test(previa) && UNO.test(resto) && UNION.test(resto.split(/;|,?\s+(?:y\s*\/\s*o|o|u|ó)\s+/i)[0])) continue;
        clausulas.push(d.slice(desde, m.index)); desde = m.index + m[0].length;
      }
      clausulas.push(d.slice(desde));
      // Todos los multiconjuntos de tamaño n con esas letras.
      const multis = (ls, n, desde = 0) => n === 0 ? [[]] : ls.slice(desde).flatMap((x, i) => multis(ls, n - 1, desde + i).map(r => [x, ...r]));
      clausulas.forEach(c => {
        const l = letrasDe(c);
        if (!l.length && !tokensDe(c).some(t => t.t === 'G') && !tokensDe(c, true).some(t => t.t === 'G')) return;
        const ls = [...new Set(l)];
        const n = cuantosDe(c);
        // "Dos cualesquiera de los Grupos A, B y C": todas las combinaciones posibles entre esos grupos.
        if (ls.length > 1 && /\b(cualesquiera|cualquiera|indistintamente)\b/i.test(c) && !/\bcon\b|\+/i.test(c)) { multis(ls, Math.max(n || 2, 2)).forEach(r => combos.push(combo(r))); return; }
        combosDeClausula(c).forEach(r => combos.push(combo(r)));
      });
      combos = unicos(combos);
    }
    if (!combos.length) return { grupo: todas[0] || null, grupos: unicos(todas), combinaciones: [] };
    const grupos = unicos(combos.flatMap(c => c.split('+')).filter(x => x !== '*' && x !== '?'));
    return { grupo: todas[0] || grupos[0], grupos, combinaciones: combos };
  }

  // ------------------------------------------------------------ COMPLIF
  // Documentos de GET /api/documents/v1/organization (type = "Poder", "Poder Complejo", "Acta de designación de
  // autoridades"; document_type = PODER_COMPLEJO_AR, ACTA_DESIGNACION_AUTORIDADES_AR…). Lo que extrajo el OCR viene en
  // ocr_data_responses; se busca adentro el objeto con apoderados / estructuras de firma (mismo modelo que el JSON del
  // bastanteo) o la lista de autoridades del acta.
  // El Estatuto trae las autoridades de la sociedad ("directors": presidente, gerentes…): se usa como un acta.
  const COMPLIF_TIPOS = ['Poder', 'Poder Complejo', 'Acta de designación de autoridades', 'Estatuto'];
  function complifJson(v) {
    if (typeof v === 'string' && /^\s*[\[{]/.test(v)) { try { return JSON.parse(v); } catch (e) { return v; } }
    return v;
  }
  function complifBuscar(v, prueba, prof = 0) {
    v = complifJson(v);
    if (!v || typeof v !== 'object' || prof > 7) return null;
    if (prueba(v)) return v;
    for (const x of Array.isArray(v) ? v : Object.values(v)) { const r = complifBuscar(x, prueba, prof + 1); if (r) return r; }
    return null;
  }
  const complifEsActa = doc => /acta de designaci|^estatuto/i.test(doc.type || '') || /ACTA_DESIGNACION|ESTATUTO/i.test(doc.document_type || '');
  const complifEsPoder = doc => !complifEsActa(doc) && (/^poder/i.test(doc.type || '') || /^PODER/i.test(doc.document_type || ''));
  const complifNumero = v => String(v == null ? '' : v).replace(/\D/g, '');
  const complifDni = v => { const d = complifNumero(v); return d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d; };
  const complifSiNo = v => v === true || /^(s[ií]|true|1|yes)$/i.test(String(v == null ? '' : v).trim());
  // Primer valor de texto con alguna de esas claves (en cualquier nivel).
  function complifCampo(obj, claves) {
    const o = complifBuscar(obj, x => !Array.isArray(x) && claves.some(k => x[k] != null && String(x[k]).trim() !== '' && typeof x[k] !== 'object'));
    if (!o) return '';
    const k = claves.find(c => o[c] != null && String(o[c]).trim() !== '' && typeof o[c] !== 'object');
    return String(o[k]).trim();
  }
  // Valor de la primera clave de un objeto que cumpla la expresión (plantillas con nombres en inglés).
  const complifValor = (o, re) => { const k = Object.keys(o || {}).find(c => re.test(c) && o[c] != null && typeof o[c] !== 'object'); return k ? String(o[k]).trim() : ''; };
  const RE_NOMBRE = /^(nombre_completo|full_name|name|nombre)$/i, RE_ID = /identificaci|dni|document|id_number|cuit|cuil|tax/i;
  // Plantilla "Poder" (simple): principal (otorgante), authorized_agents (apoderados), company_name, issue_date.
  // Vencimiento del poder en Complif (expiration_date del documento o fecha_vencimiento del OCR). 2199-12-31 = sin vencimiento.
  // Vencimiento de un cargo de acta de directorio: expiration_date del documento, o fecha del acta + plazo del mandato ("3 ejercicios", "2 años";
  // un ejercicio se cuenta como un año).
  const isoFecha = f => { const s = String(f || '').trim(), a = /^(\d{4})-(\d{2})-(\d{2})/.exec(s), b = /^(\d{2})[\/.-](\d{2})[\/.-](\d{4})/.exec(s); return a ? `${a[1]}-${a[2]}-${a[3]}` : b ? `${b[3]}-${b[2]}-${b[1]}` : null; };
  const plazoMandatoAnios = rol => { const x = /\b(\d+)\s*(?:a[ñn]os?|ejercicios?)\b/i.exec(String(rol || '')); return x ? Number(x[1]) : null; };
  const vencimientoDeCargo = (fecha, rol, delDocumento) => {
    if (delDocumento) return delDocumento;
    const f = isoFecha(fecha), n = plazoMandatoAnios(rol);
    return f && n ? `${Number(f.slice(0, 4)) + n}${f.slice(4)}` : null;
  };
  function vencimientoComplif(doc) {
    const v = String((doc && doc.expiration_date) || (doc && doc.ocr_data_responses && doc.ocr_data_responses.fecha_vencimiento) || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v < '2199-01-01') return v;
    return doc && doc.ocr_data_responses ? vigenciaDelTexto(doc.ocr_data_responses) : null;
  }
  // Sin vencimiento cargado en Complif: la vigencia escrita en el poder. "Vigencia de tres (3) años contados desde la fecha de la
  // escritura" / "por el plazo de 2 años" → fecha de emisión + N años; "hasta el 30 de junio de 2028" → esa fecha.
  const MESES_VIG = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
  const NUM_VIG = { un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
  function vigenciaDelTexto(ocr) {
    const t = normalizar(typeof ocr === 'string' ? ocr : JSON.stringify(ocr));
    const h = /\b(?:vigencia|vigente|validez|valido)(?: [a-z0-9]+){0,6}? hasta el (\d{1,2}) de ([a-z]+) de (\d{4})\b/.exec(t);
    if (h && MESES_VIG.includes(h[2])) { const m = MESES_VIG.indexOf(h[2]) + 1 - (MESES_VIG.indexOf(h[2]) > 8 ? 1 : 0); return `${h[3]}-${String(m).padStart(2, '0')}-${h[1].padStart(2, '0')}`; }
    const a = /\b(?:vigencia|validez|(?:poder|mandato)(?: [a-z]+){0,4}? (?:el )?(?:plazo|termino)) (?:de|por) (?:(un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) )?(?:(\d{1,2}) )?anos?\b/.exec(t);
    const n = a ? Number(a[2] || NUM_VIG[a[1]] || 0) : 0;
    const f = isoFecha(complifCampo(ocr, ['fecha_emision', 'issue_date', 'fecha_escritura', 'fecha']));
    return n && f ? `${Number(f.slice(0, 4)) + n}${f.slice(4)}` : null;
  }
  function poderSimpleComplif(doc) {
    const ocr = complifBuscar(doc.ocr_data_responses != null ? doc.ocr_data_responses : doc, x => !Array.isArray(x) && Array.isArray(complifJson(x.authorized_agents)));
    if (!ocr) return null;
    const pr = complifJson(ocr.principal) || {};
    const persona = a => { a = typeof a === 'object' && a ? a : { name: String(a || '') }; const id = complifValor(a, RE_ID);
      return { nombre_completo: complifValor(a, RE_NOMBRE) || complifValor(a, /name|nombre/i), dni: complifDni(id), cuit: complifNumero(id).length === 11 ? complifNumero(id) : '', grupo: complifValor(a, /^(grupo|group)$/i).toUpperCase() || null }; };
    const otorg = persona(pr);
    const u = { descripcion: complifValor(ocr, /signature|firma/i), tipo: /conjunt|joint/i.test(JSON.stringify(ocr)) && !/individual|indistint/i.test(JSON.stringify(ocr)) ? 'CONJUNTA' : 'INDIVIDUAL', limitaciones: complifValor(ocr, /limit/i) || null, facultades: {} };
    return {
      razon_social: complifValor(ocr, /^(company_name|razon_social)$/i), cuit_empresa: complifNumero(complifValor(ocr, /cuit|tax/i)), fecha_emision: complifValor(ocr, /^(issue_date|fecha_emision)$/i) || null,
      deed_number: complifValor(ocr, /deed|escritura/i), board_resolution_power_attorney: '', power_attorney_type: '',
      otorgante: { nombre_completo: otorg.nombre_completo, dni: otorg.dni, fecha_nacimiento: null },
      apoderados: complifJson(ocr.authorized_agents).map(persona).filter(a => a.nombre_completo),
      usos: usoCompleto(u),
      simple: true,
      vencimiento: vencimientoComplif(doc),
      complif: { id: doc.id_document || doc.id || doc.uuid || null, type: doc.type || '', document_type: doc.document_type || '' },
    };
  }
  // Un uso que nombra a una persona ("Jorge Fernandez Ripoll con cualquiera del grupo B"): el texto solo da la letra del
  // otro grupo (B+B). La persona firma con el grupo que le asigna el poder: si es A, el uso es A+B, no B+B.
  // Solo cuando la persona nombrada es de un grupo que el texto no menciona; si no, queda como está.
  function conPersonasEnUsos(poder) {
    const palabras = t => normalizar(String(t || '')).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    poder.usos = (poder.usos || []).map(u => {
      if (!/CONJUNTA/.test(u.tipo || '')) return u;
      const lista = palabras(sinNumeracion(u.descripcion)), texto = new Set(lista);
      const nombradas = (poder.apoderados || []).filter(a => { const w = palabras(a.nombre_completo); return w.length >= 2 && w.every(x => texto.has(x)) && letraGrupo(a.grupo); });
      // Sin ninguna letra en el texto ("Mario Sanchez con cualquiera de: Fernando Roldán, Guido Bossio…"): firma la primera
      // persona nombrada con cada una de las otras, según el grupo de cada una (C+B), no todas las parejas entre los grupos.
      if (!(u.grupos || []).length) {
        if (!/\bcon\s+(cualquiera|alguno|uno)\s+de\b/i.test(String(u.descripcion || '')) || nombradas.length < 2) return u;
        const pos = a => Math.min(...palabras(a.nombre_completo).map(w => lista.indexOf(w)));
        const orden = nombradas.slice().sort((x, y) => pos(x) - pos(y)), pivote = letraGrupo(orden[0].grupo);
        const combinaciones = [...new Set(orden.slice(1).map(a => [pivote, letraGrupo(a.grupo)].sort().join('+')))].sort();
        return Object.assign({}, u, { grupo: pivote, grupos: [...new Set(combinaciones.flatMap(c => c.split('+')))].sort(), combinaciones });
      }
      const letras = [...new Set(nombradas.map(a => letraGrupo(a.grupo)))].filter(l => !u.grupos.includes(l));
      if (!letras.length) return u;
      const combinaciones = [...new Set(letras.flatMap(l => u.grupos.map(g => [l, g].sort().join('+'))))].sort();
      return Object.assign({}, u, { grupo: letras[0], grupos: [...new Set(letras.concat(u.grupos))].sort(), combinaciones });
    });
    return poder;
  }
  function revocacionesComplif(rev) {
    const l = complifJson(rev);
    if (!Array.isArray(l)) return [];
    return l.map(x => {
      const rp = complifJson(x && x.revoked_power) || {};
      const ag = complifJson(x && x.revoked_agents);
      return {
        alcance: String((x && x.scope) || '').toUpperCase(),
        deed: String(rp.deed_number != null ? rp.deed_number : '').replace(/\D/g, ''),
        fecha: rp.issue_date || null,
        agentes: (Array.isArray(ag) ? ag : []).map(a => ({ nombre_completo: a.nombre_completo || a.nombre || '', dni: complifDni(a.numero_de_identificacion || a.dni) })),
      };
    }).filter(x => x.deed || x.fecha || x.agentes.length);
  }
  function poderDesdeComplif(doc) {
    const simple = poderSimpleComplif(doc);
    if (simple) return simple;
    const ocr = complifBuscar(doc.ocr_data_responses != null ? doc.ocr_data_responses : doc, x => !Array.isArray(x) && (Array.isArray(complifJson(x.apoderados)) || Array.isArray(complifJson(x.estructuras_de_firma))));
    if (!ocr) return null;
    const otorg = complifJson(ocr.otorgante) || {};
    const estructuras = complifJson(ocr.estructuras_de_firma);
    const usos = (Array.isArray(estructuras) && estructuras.length ? estructuras : [ocr]).flatMap(e => {
      const fac = complifJson(e.facultades) || {};
      const facultades = {};
      Object.keys(fac).forEach(k => { if (typeof fac[k] !== 'object') facultades[k] = complifSiNo(fac[k]); });
      const tipo = String(e.tipo_de_firma || (e.firma_conjunta ? 'CONJUNTA' : e.firma_individual ? 'INDIVIDUAL' : '')).toUpperCase();
      const u = { descripcion: e.estructura_de_firma || e.descripcion || '', tipo, limitaciones: e.limitaciones || null, limite_de_operacion: e.limite_de_operacion || null, facultades };
      return usoCompleto(u);
    });
    return conPersonasEnUsos({
      razon_social: ocr.razon_social || complifCampo(doc, ['razon_social', 'company_name']) || '',
      cuit_empresa: complifNumero(ocr.cuit_empresa || complifCampo(doc, ['cuit_empresa', 'cuit', 'tax_id'])),
      fecha_emision: ocr.fecha_emision || null,
      deed_number: ocr.deed_number != null ? String(ocr.deed_number) : '',
      board_resolution_power_attorney: ocr.board_resolution_power_attorney != null ? String(ocr.board_resolution_power_attorney) : '',
      alcance: complifJson(ocr.power_attorney_scope) || null,
      // Revocaciones estructuradas de Complif (poder revocado: escritura y fecha; alcance WHOLE_POWER o por apoderados).
      revocaciones: revocacionesComplif(ocr.revocations),
      power_attorney_type: ocr.power_attorney_type || '',
      otorgante: { nombre_completo: otorg.nombre_completo || '', dni: complifDni(otorg.numero_de_identificacion), fecha_nacimiento: otorg.fecha_nacimiento || null },
      apoderados: (complifJson(ocr.apoderados) || []).map(a => ({ nombre_completo: a.nombre_completo || a.nombre || '', dni: complifDni(a.numero_de_identificacion || a.dni), cuit: complifNumero(a.numero_de_identificacion).length === 11 ? complifNumero(a.numero_de_identificacion) : '', grupo: a.grupo ? String(a.grupo).trim().toUpperCase() : null })),
      usos,
      vencimiento: vencimientoComplif(doc),
      complif: { id: doc.id_document || doc.id || doc.uuid || null, type: doc.type || '', document_type: doc.document_type || '' },
    });
  }
  // Acta de designación: lista de autoridades (nombre, identificación, rol / cargo).
  function actaDesdeComplif(doc) {
    const lista = complifBuscar(doc.ocr_data_responses != null ? doc.ocr_data_responses : doc, x => Array.isArray(x) && x.length && x.every(y => y && typeof y === 'object')
      && x.some(y => Object.keys(y).some(k => /nombre|name/i.test(k)) && Object.keys(y).some(k => /rol|cargo|role|position/i.test(k))));
    if (!lista) return null;
    const valor = (y, re) => { const k = Object.keys(y).find(c => re.test(c)); return k && y[k] != null ? String(y[k]).trim() : ''; };
    return {
      razon_social: complifCampo(doc.ocr_data_responses || doc, ['razon_social', 'company_name']), cuit_empresa: complifNumero(complifCampo(doc.ocr_data_responses || doc, ['cuit_empresa', 'cuit', 'tax_id'])),
      fecha: complifCampo(doc.ocr_data_responses || doc, ['fecha_del_documento', 'fecha_documento', 'fecha', 'document_date', 'issue_date', 'registration_date', 'incorporation_date']),
      estatuto: /^estatuto/i.test(doc.type || '') || undefined,
      autoridades: lista.map(y => { const rol = valor(y, /rol|cargo|role|position|title/i), dur = valor(y, /duraci|mandato|term/i); return { nombre_completo: valor(y, /nombre|name/i), dni: complifDni(valor(y, /identificaci|dni|document|numero|id_number|cuit|cuil|tax/i)), rol, vencimiento: vencimientoDeCargo(complifCampo(doc.ocr_data_responses || doc, ['fecha_del_documento', 'fecha_documento', 'fecha', 'document_date', 'issue_date', 'registration_date', 'incorporation_date']), `${rol} ${dur}`, vencimientoComplif(doc)) }; }).filter(a => a.nombre_completo),
      complif: { id: doc.id_document || doc.id || doc.uuid || null, type: doc.type || '', document_type: doc.document_type || '' },
    };
  }
  // Documentos de una empresa: por CUIT (el OCR no siempre lo trae) o por razón social (sin "S.A.", "SA", "SRL"…).
  // Abreviaturas de cooperativas ("PLURAL COOP DE CRED CONS Y VIV LTDA").
  const ABREV_RAZON = { coop: 'cooperativa', cred: 'credito', cons: 'consumo', viv: 'vivienda', serv: 'servicios', prov: 'provision' };
  const razonClave = t => normalizar(String(t || '').replace(/\((?:ex|antes)\b[^)]*\)|\s-\s*(?:ex|antes)\b.*$|\s-\s*cuenta cerrada.*$/i, ' ')).replace(/[.,]/g, ' ')
    .replace(/\b(s ?a ?u?|s ?r ?l|s ?a ?s|sociedad anonima|ltda|limitada|sa|srl|sas|sau)\b/g, ' ').replace(/\b(coop|cred|cons|viv|serv|prov)\b/g, w => ABREV_RAZON[w]).replace(/\s+/g, ' ').trim();
  // Palabras que pueden sobrar en una razón social sin que sea otra empresa ("… SOCIEDAD DE BOLSA", "… ALYC Y AN PROPIO").
  const RAZON_EXTRA = new Set(['compania', 'sociedad', 'de', 'del', 'la', 'el', 'y', 'bolsa', 'agente', 'agentes', 'liquidacion', 'compensacion', 'integral', 'alyc', 'an', 'propio',
    'negociacion', 'argentina', 'sucursal', 'anonima', 'colectiva', 'unipersonal', 'comercial', 'industrial', 'financiera', 'saic', 'saci', 'sacif', 'saicf', 'sacifi', 'saicfi', 'sh', 'scs', 'sca']);
  // Palabras comunes que solas no identifican a una empresa.
  const RAZON_GENERICA = new Set(['cooperativa', 'mercado', 'banco', 'grupo', 'inversiones', 'valores', 'capital', 'seguros', 'credito', 'consumo', 'vivienda',
    'servicios', 'asociacion', 'mutual', 'fondos', 'fondo', 'fideicomiso', 'securities', 'bursatil', 'financiera', 'argentina', 'asset', 'management', 'partners', 'holding']);
  const extraOk = w => RAZON_EXTRA.has(w) || w.length <= 2; // iniciales ("C.I.A.S.A.")
  const sinExtra = (corto, largo) => largo.split(' ').filter(w => w && !corto.split(' ').includes(w)).every(extraOk);
  // Razones sociales parecidas, con errores de tipeo ("INTERPRISE" / "ENTERPRISES"): cada palabra de la más corta está
  // en la otra, igual o a 2 letras de distancia (palabras de más de 4 letras).
  function distancia(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function razonParecida(a, b) {
    let x = a.split(' ').filter(Boolean), y = b.split(' ').filter(Boolean);
    if (x.length > y.length) [x, y] = [y, x];
    if (!x.length || x.join('').length < 6) return false;
    // Una palabra con letras agregadas adelante es otra palabra ("CAPITAL" / "INCAPITAL"); al final es un plural
    // ("SERVICE" / "SERVICES").
    const otra = (w, v) => { const [c, l] = w.length <= v.length ? [w, v] : [v, w]; return l.includes(c) && !l.startsWith(c); };
    // Una sola palabra: hasta 1 letra de diferencia ("CETROGAR" no es "METROGAS").
    const tope = x.length === 1 ? 1 : 2;
    const parecida = (w, v) => v === w || (w.length > 4 && v.length > 4 && !otra(w, v) && distancia(w, v) <= tope);
    // Las palabras de más en la razón más larga tienen que ser de forma ("SOCIEDAD DE BOLSA"), no otro nombre ("Y CIA").
    return x.every(w => y.some(v => parecida(w, v))) && y.filter(v => !x.some(w => parecida(w, v))).every(extraOk);
  }
  // ¿La razón social del Excel ("CLIENTE") corresponde al nombre del archivo? Un resumen copiado de otra empresa
  // conserva el CLIENTE de la original ("FIORITO FACTORING SA.xlsx" con CLIENTE "ABUT S.A"). Basta una palabra
  // distintiva en común, un prefijo ("BCO" / "BANCO") o la sigla ("CAMMESA").
  function razonDelArchivo(cliente, archivo) {
    const pal = t => razonClave(String(t || '').replace(/\.xlsx?$/i, '').replace(/[()_\-]/g, ' ')).split(' ').filter(w => w.length >= 2);
    const x = pal(cliente), y = pal(archivo);
    if (!x.length || !y.length) return true;
    if (x.join('') === y.join('')) return true;
    const dist = w => w.length >= 3 && !RAZON_EXTRA.has(w) && !RAZON_GENERICA.has(w);
    const igual = (w, v) => w === v || (w.length >= 3 && v.length >= 3 && (w.startsWith(v) || v.startsWith(w))) || (w.length > 4 && v.length > 4 && distancia(w, v) <= 1);
    if (x.some(w => dist(w) && y.some(v => dist(v) && igual(w, v)))) return true;
    // Sigla con sílabas ("FECOVITA" = FEderación de COoperativas VITivinícolas Argentinas).
    const silabas = (t, ws, usadas) => !t ? usadas >= 2 : ws.some((w, i) => [...Array(Math.min(w.length, t.length))].some((_, k) => t.startsWith(w.slice(0, k + 1)) && silabas(t.slice(k + 1), ws.slice(i + 1), usadas + 1)));
    if ((y.length === 1 && y[0].length >= 4 && silabas(y[0], x, 0)) || (x.length === 1 && x[0].length >= 4 && silabas(x[0], y, 0))) return true;
    const sigla = ws => ws.filter(w => !['de', 'del', 'la', 'el', 'y'].includes(w)).map(w => w[0]).join('');
    const jx = x.join(''), jy = y.join('');
    return [sigla(x), jx].some(a => a.length >= 3 && (a === sigla(y) || jy.includes(a))) || [sigla(y), jy].some(a => a.length >= 3 && jx.includes(a));
  }
  // Razón social de los documentos de Complif con ese CUIT (la del poder más usado), o ''.
  function razonPorCuit(docs, cuit) {
    const c = complifNumero(cuit);
    if (c.length !== 11) return '';
    const cuenta = new Map();
    (docs || []).forEach(doc => {
      const p = leidoDe(doc);
      if (!p || p.autoridades || p.cuit_empresa !== c || !p.razon_social) return;
      cuenta.set(p.razon_social, (cuenta.get(p.razon_social) || 0) + 1);
    });
    return [...cuenta].sort((a, b) => b[1] - a[1]).map(e => e[0])[0] || '';
  }
  // Texto completo de un documento (para buscar el CUIT): se calcula una vez por documento (el chequeo masivo recorre
  // todos los documentos de Complif por cada empresa).
  const TEXTO_DOC = new WeakMap();
  const textoDoc = doc => { if (!TEXTO_DOC.has(doc)) TEXTO_DOC.set(doc, JSON.stringify(doc)); return TEXTO_DOC.get(doc); };
  const LEIDO_DOC = new WeakMap();
  const leidoDe = doc => { if (!LEIDO_DOC.has(doc)) LEIDO_DOC.set(doc, complifEsActa(doc) ? actaDesdeComplif(doc) : poderDesdeComplif(doc)); return LEIDO_DOC.get(doc); };
  function complifDeEmpresa(docs, cuit, nombre, opciones) {
    const soloCuit = !!(opciones && opciones.soloCuit);
    // Un documento que Complif tiene "rechazado" (una persona lo revisó y no vale: escaneo incompleto, subido de nuevo, etc.) no se toma:
    // ni como poder, ni como acta, ni como revocatoria. Los pendientes y los aprobados sí. Se cuentan para avisarlo.
    // (Los rechazados sí sirven para reconocer a la empresa —CUIT y vínculos—: un poder subido de nuevo puede no traer el CUIT.)
    const todosDocs = docs || [];
    const rechazados = todosDocs.filter(d => d && d.status === 'REJECTED');
    docs = todosDocs.filter(d => !(d && d.status === 'REJECTED'));
    const c = complifNumero(cuit);
    // Sin razón social: la del primer documento que coincide por CUIT (así entran las actas, que no traen CUIT).
    if (!nombre && c.length === 11) {
      const d = (docs || []).find(x => JSON.stringify(x).includes(formatoCuit(c)) || JSON.stringify(x).includes(c));
      if (d) { const p = complifEsActa(d) ? actaDesdeComplif(d) : poderDesdeComplif(d); if (p) nombre = p.razon_social; }
    }
    const n = razonClave(nombre);
    // Alias entre paréntesis ("NSS SA (IPLAN)", "… SOCIEDAD ANONIMA (CAMMESA)"): también valen como nombre.
    // (Un alias genérico como "(COOPERATIVA LIMITADA)" no cuenta.)
    const alias = t => [...String(t || '').matchAll(/\(([^)]+)\)/g)].map(m => m[1]).filter(x => !/^\s*(ex|antes)\b/i.test(x)).map(x => razonClave(x))
      .filter(x => x.length >= 3 && !x.split(' ').every(w => RAZON_EXTRA.has(w) || RAZON_GENERICA.has(w)));
    const sinParen = t => razonClave(String(t || '').replace(/\([^)]*\)/g, ' '));
    const nombres = [...new Set([n, sinParen(nombre), ...alias(nombre)].filter(Boolean))];
    const mismaRazon = (dnTexto) => { const ds = [...new Set([razonClave(dnTexto), sinParen(dnTexto), ...alias(dnTexto)].filter(Boolean))];
      // Nombre de una sola palabra distintiva ("PLURALCOOP") que aparece como palabra en la razón del documento.
      const palabra = (a, b) => !a.includes(' ') && a.length >= 6 && !RAZON_GENERICA.has(a) && b.split(' ').includes(a);
      return nombres.some(a => ds.some(b => a === b || palabra(a, b) || palabra(b, a) || (a.length > 5 && b.length > 5 && ((b.includes(a) && sinExtra(a, b)) || (a.includes(b) && sinExtra(b, a)))) || razonParecida(a, b))); };
    const poderes = [], actas = [];
    // Vínculos de Complif (relations: id, name, type): un documento es de la empresa si está vinculado a ella, aunque el
    // OCR diga otra razón social (un poder otorgado por varias empresas). Se toman los vínculos de los documentos que
    // coinciden por CUIT y los que tienen el nombre de la empresa.
    const rels = doc => (Array.isArray(doc.relations) ? doc.relations : []).filter(x => x && typeof x === 'object');
    const relDeEmpresa = x => !!(n && x.name && mismaRazon(x.name));
    const idsEmpresa = new Set();
    todosDocs.forEach(doc => {
      const p0 = leidoDe(doc);
      // soloCuit (el Excel de una empresa con la razón social de otra): por nombre solo si el documento no es de otro CUIT.
      const otroCuit = x => soloCuit && c.length === 11 && complifNumero(x && x.cuit_empresa).length === 11 && complifNumero(x.cuit_empresa) !== c;
      const porCuit = (c && p0 && !p0.autoridades && p0.cuit_empresa === c) || (p0 && n && p0.razon_social && !otroCuit(p0) && mismaRazon(p0.razon_social));
      rels(doc).forEach(x => { if (x.id != null && (porCuit || relDeEmpresa(x))) idsEmpresa.add(String(x.id)); });
    });
    const vinculado = doc => rels(doc).some(x => (x.id != null && idsEmpresa.has(String(x.id))) || relDeEmpresa(x));
    (docs || []).forEach(doc => {
      const p0 = leidoDe(doc);
      if (!p0) return;
      // Copia: el resultado leído se reutiliza entre empresas y acá se le agregan datos.
      const p = structuredClone(p0);
      if (vinculado(doc)) { p.vinculado = true; p.complif.creado = doc.ocr_created_at || doc.created_at || ''; (p.autoridades ? actas : poderes).push(p); return; }
      const dc = p.cuit_empresa || complifNumero(complifCampo(doc, ['cuit_empresa', 'cuit', 'tax_id']));
      const dn = razonClave(p.razon_social || complifCampo(doc, ['razon_social', 'company_name']));
      // El CUIT se busca con guiones (30-70819244-5, como lo guarda Complif) y sin guiones, en cualquier campo del documento.
      const enDoc = c.length === 11 && (texto => texto.includes(formatoCuit(c)) || texto.includes(c))(textoDoc(doc));
      const dcOtro = soloCuit && c.length === 11 && complifNumero(dc).length === 11 && complifNumero(dc) !== c;
      if (!((c && (dc === c || enDoc)) || (n && dn && !dcOtro && mismaRazon(p.razon_social || complifCampo(doc, ['razon_social', 'company_name']))))) return;
      p.complif.creado = doc.ocr_created_at || doc.created_at || '';
      (p.autoridades ? actas : poderes).push(p);
    });
    // Complif puede tener el mismo poder más de una vez (subido de nuevo, o con la plantilla "Poder" y la "Poder
    // Complejo"): mismos apoderados y misma fecha = el mismo poder. Queda el Poder Complejo y, entre iguales, el último.
    const firma = p => (p.fecha_emision || '') + '|' + p.apoderados.map(a => a.dni || normalizar(a.nombre_completo)).sort().join(',');
    const unicos = new Map();
    poderes.forEach(p => {
      const k = firma(p), prev = unicos.get(k);
      const mejor = !prev || (prev.simple && !p.simple) || (!!prev.simple === !!p.simple && String(p.complif.creado) > String(prev.complif.creado));
      if (mejor) { if (prev) p.duplicados = (prev.duplicados || 0) + 1; unicos.set(k, p); } else prev.duplicados = (prev.duplicados || 0) + 1;
    });
    poderes.length = 0;
    unicos.forEach(p => poderes.push(p));
    poderes.sort((a, b) => String(a.fecha_emision || '').localeCompare(String(b.fecha_emision || '')));
    actas.sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
    return { poderes, actas, rechazados: rechazados.length };
  }

  // Control firmante por firmante: el uso de firma del resumen (Excel) contra lo que dan los poderes (JSON único).
  // Puntos: tipo de firma, grupo, combinaciones conjuntas y límite.
  const TIENE_LIMITE = /(no exced|no superen?|hasta (la suma|un monto|u\$s|usd|\$)|monto m[aá]ximo|l[ií]mite de|tope)/i;
  // Una frase pone un límite de monto si habla de un tope y trae un importe ("hasta U$S 50.000", "no superen $3.000.000"),
  // y no es "sin límite de monto" ni "hasta la suma autorizada por el Banco".
  const RE_IMPORTE = /(\$|u\$s|usd|d[oó]lares|pesos|\b\d{1,3}(?:\.\d{3}){1,}\b|\b\d+\s*(?:mil|millones)\b)/i;
  const fraseConLimite = x => TIENE_LIMITE.test(x) && RE_IMPORTE.test(x) && !/\bsin\s+(l[ií]mite|limitaci[oó]n)\s+de\s+(tiempo\s+ni\s+de\s+)?(monto|montos|importe|cantidad)/i.test(x);
  const frasesDe = l => String(l).split(/(?<=[.;|])\s+(?=[A-ZÁÉÍÓÚ¡¿(])|\s+\|\s+/);
  const tieneLimite = l => frasesDe(l).some(fraseConLimite);
  // Grupos para comparar: "1"/"I" = A, "2"/"II" = B… (un poder numera los grupos y el resumen usa letras, o al revés).
  const GRUPO_EQUIV = { 1: 'A', I: 'A', 2: 'B', II: 'B', 3: 'C', III: 'C', 4: 'D', IV: 'D', 5: 'E', V: 'E', 6: 'F', VI: 'F' };
  const grupoComparable = g => GRUPO_EQUIV[g] || g;
  const comboComparable = c => c.split('+').map(grupoComparable).sort().join('+');
  // Criterios que la persona acepta desde la pantalla ("esta diferencia en realidad está bien"): se guardan con el punto y los
  // textos del resumen y del poder, y una diferencia igual pasa a "a revisar" (ok = null) con el criterio a la vista.
  // No cambian la lógica del control: sirven de casos para que el skill control-resumenes-review los generalice con su test.
  const claveCriterio = (punto, resumen, poder) => [punto, resumen, poder].map(x => normalizar(String(x == null ? '' : x))).join(' | ');
  function controlResumen(unico, cliente, actas, revocados, criterios) {
    const filas = controlResumenBase(unico, cliente, actas, revocados);
    // Firmante cuyo uso de firma y límite el resumen deja "según la facultad": se controla en el cuadro por facultad.
    filas.forEach(f => {
      const fi = ((cliente && cliente.firmantes) || []).find(x => x.nombre === f.nombre);
      if (!fi || !fi.porFacultad) return;
      f.puntos.forEach(p => { if (/^(Uso de firma|Límite|Firmas conjuntas)$/.test(p.punto) && p.ok !== true) { p.ok = null; p.resumen = 'según la facultad'; p.detalle = 'el resumen lo deja según la facultad: ver el control por facultad'; } });
    });
    if (criterios && criterios.length) {
      const porClave = new Map(criterios.map(c => [claveCriterio(c.punto, c.resumen, c.poder), c]));
      filas.forEach(f => f.puntos.forEach(p => {
        const c = p.ok === false && porClave.get(claveCriterio(p.punto, p.resumen, p.poder));
        if (!c) return;
        p.detalle = ['criterio aceptado' + (c.comentario ? ': ' + c.comentario : ''), p.detalle].filter(Boolean).join(' · ');
        p.ok = null; p.criterio = c.id || true;
      }));
    }
    return filas;
  }
  // Un firmante del resumen que no figura en los poderes pero se parece a un apoderado (mismas palabras del nombre, con otro
  // documento o una letra mal escrita): se muestra cuál para que se vea si es la misma persona y se corrija el dato.
  function parecidoEnPoderes(f, apoderados) {
    const pal = t => new Set(normalizar(t).split(' ').filter(w => w.length > 1));
    const mias = pal(f.nombre);
    let mejor = null, mejorN = 0;
    // Si los dos tienen un CUIT/CUIL válido y distinto, y cada uno tiene palabras propias ("Agustín Luis TRUCCO" / "Luis Domingo TRUCCO"),
    // son personas distintas que comparten nombre de pila y apellido: no se sugiere. Con documento dudoso o faltante sí.
    const propias = (x, y) => { const py = palabrasNombre(y); return palabrasNombre(x).filter(w => !py.some(v => casiIgual(w, v))); };
    (apoderados || []).forEach(a => {
      const cf = String(f.cuit || '').replace(/\D/g, ''), ca = String(a.numero_de_identificacion != null ? a.numero_de_identificacion : a.dni || '').replace(/\D/g, '');
      if (cf !== ca && cuitValido(cf) && cuitValido(ca) && propias(f.nombre, a.nombre_completo).length && propias(a.nombre_completo, f.nombre).length) return;
      const comunes = [...pal(a.nombre_completo)].filter(w => mias.has(w)).length;
      if (comunes > mejorN) { mejor = a; mejorN = comunes; }
    });
    return mejor && mejorN >= 2 ? `¿Será ${mejor.nombre_completo} (identificación ${mejor.numero_de_identificacion != null ? mejor.numero_de_identificacion : mejor.dni})? El nombre se parece pero el documento o alguna letra no coincide.` : '';
  }
  // La misma persona (al menos dos palabras del nombre en común) con un documento que difiere en un solo dígito: error de tipeo.
  function mismoConDocTipeado(f, apoderados) {
    const pal = t => new Set(normalizar(t).split(' ').filter(w => w.length > 1));
    const dniDe = x => { const d = String(x == null ? '' : x).replace(/\D/g, ''); return (d.length === 11 ? d.slice(2, 10) : d).replace(/^0+/, ''); };
    const mios = [f.dni, f.cuit].filter(Boolean).map(dniDe).filter(d => d.length >= 7);
    const mias = pal(f.nombre);
    return (apoderados || []).find(a => {
      const d = dniDe(a.numero_de_identificacion != null ? a.numero_de_identificacion : a.dni);
      if (d.length < 7 || [...pal(a.nombre_completo)].filter(w => mias.has(w)).length < 2) return false;
      return mios.some(m => m.length === d.length && m !== d && [...m].filter((c, i) => c !== d[i]).length === 1);
    }) || null;
  }
  function controlResumenBase(unico, cliente, actas, revocados) {
    const firmantes = (cliente && cliente.firmantes) || [];
    const actasPres = actas ? presidentesDeActas(actas) : [];
    const presidentes = actasPres.slice().concat(((cliente && cliente.presidentes) || []).map(n => ({ nombre_completo: n })));
    const textoDe = (f, res) => `${res.texto || ''} ${f.observacion || ''}`;
    const base = firmantes.map(f => {
      const ids = [f.cuit, f.dni].filter(Boolean).map(x => String(Number(String(x).replace(/\D/g, ''))));
      const apoId = (unico.apoderados || []).find(a => ids.includes(String(a.numero_de_identificacion)) || (a.numero_de_identificacion && ids.some(i => i.length <= 8 && String(a.numero_de_identificacion).slice(2, 10).replace(/^0+/, '') === i)));
      const apoNom = (unico.apoderados || []).find(a => firmanteDe({ nombre_completo: a.nombre_completo }, [f]));
      // Si el CUIT/DNI del resumen es de otra persona (el nombre no coincide) y por nombre aparece un apoderado,
      // vale el nombre: el documento del renglón está mal cargado en el resumen.
      const mismoNombre = a => !!firmanteDe({ nombre_completo: a.nombre_completo }, [f]);
      const idEquivocado = apoNom && !apoNom.advertencia && apoNom !== apoId && apoId && (apoId.advertencia || !mismoNombre(apoId)) ? apoId : null;
      // Con ese documento sale otra persona (ni una palabra del nombre en común) y por nombre no hay nadie en los poderes:
      // no es este firmante; se lo trata como sin poder (no se compara contra los grupos de otro).
      const palabrasDe = t => new Set(normalizar(t).split(' ').filter(w => w.length > 3));
      // Tampoco es la misma si, aunque compartan palabras (nombres de pila), cada una tiene palabras propias que la otra no tiene
      // ("Carlos Alberto HONIG" / "Carlos Alberto GIL", "Julio César BRUNI" / "José César BRUNI"): son personas distintas.
      const palabrasPropias = (x, y) => { const py = palabrasNombre(y); return palabrasNombre(x).filter(w => !py.some(v => casiIgual(w, v))); };
      // (Salvo que otro apoderado de los poderes sí tenga el nombre del firmante: entonces el documento está mal cargado en Complif.)
      const hayConEseNombre = ((cliente && cliente.otrosApoderados) || []).some(x => firmanteDe(x, [f]));
      const distintas = a => !hayConEseNombre && palabrasPropias(a.nombre_completo, f.nombre).length > 0 && palabrasPropias(f.nombre, a.nombre_completo).length > 0 && !nombresParecidos(a.nombre_completo, f.nombre);
      const otraPersona = !idEquivocado && !apoNom && apoId && !apoId.advertencia && (![...palabrasDe(apoId.nombre_completo)].some(w => palabrasDe(f.nombre).has(w)) || distintas(apoId));
      const apo = idEquivocado ? apoNom : otraPersona ? null : (apoId || apoNom);
      const est = apo && !apo.advertencia ? unico.estructuras_de_firma.filter(e => e.apoderados.includes(apo.numero_de_identificacion)) : [];
      const res = f.uso || { grupo: '', tipo: '', tipos: [], combinaciones: [], texto: f.observacion || '' };
      return { f, est, res, apo, idEquivocado: idEquivocado ? { quien: idEquivocado, apo } : null, otraPersona: otraPersona ? apoId : null };
    });
    // Equivalencia de grupos de la empresa: el resumen puede nombrar con otra letra (o con letras donde el poder usa
    // números) el mismo grupo. Se arma con los firmantes que tienen un solo grupo en el poder: números y romanos por
    // mayoría; letras solo si todos los firmantes de ese grupo coinciden y ninguna letra del resumen se repite.
    const votos = {};
    base.forEach(({ f, est, res }) => {
      if (!res.grupo || !est.length || est.every(e => e.grupoAutomatico) || /\bpresident/i.test(textoDe(f, res))) return;
      const gs = [...new Set(est.map(e => e.grupo).filter(Boolean))];
      if (gs.length !== 1) return;
      (votos[gs[0]] = votos[gs[0]] || {})[res.grupo] = (votos[gs[0]][res.grupo] || 0) + 1;
    });
    const equiv = {};
    Object.entries(votos).forEach(([g, v]) => {
      const tot = Object.values(v).reduce((x, y) => x + y, 0);
      const [letra, n] = Object.entries(v).sort((x, y) => y[1] - x[1])[0];
      if (letra === g) return;
      if (!/^[A-Z]$/.test(g)) { if (n / tot >= 0.6) equiv[g] = letra; return; }
      if (n === tot) equiv[g] = letra;
    });
    Object.keys(equiv).forEach(g => { if (/^[A-Z]$/.test(g) && Object.keys(equiv).some(h => h !== g && equiv[h] === equiv[g])) delete equiv[g]; });
    // No se traduce a una letra que ya es un grupo propio del poder (sería mezclar dos grupos distintos).
    const gruposPoder = new Set(base.flatMap(x => x.est.map(e => e.grupo)).filter(Boolean));
    // (Salvo la categoría E: en otro sistema "E" significa otra cosa y el Excel la renombra a otra letra, aunque el poder
    // también tenga un grupo con esa letra.)
    Object.keys(equiv).forEach(g => { if (g !== 'E' && gruposPoder.has(equiv[g])) delete equiv[g]; });
    // Grupos que armó la página (el poder no asigna grupos): su letra es arbitraria. Si todos sus integrantes que están en el
    // resumen tienen la misma letra, esa es la del grupo (igual que el bastanteo, que lo renombra con la letra de la planilla).
    const autoLetra = {};
    unico.estructuras_de_firma.filter(e => e.grupoAutomatico).forEach(e => {
      const ls = [...new Set(e.apoderados.map(id => { const x = base.find(b => b.apo && b.apo.numero_de_identificacion === id); return x && x.res.grupo ? grupoComparable(x.res.grupo) : ''; }))];
      if (ls.length === 1 && ls[0] && ls[0] !== grupoComparable(e.grupo)) autoLetra[e.grupo] = ls[0];
    });
    const trad = g => equiv[g] || autoLetra[g] || grupoComparable(g);
    // Grupo armado por la página con una sola persona y firma conjunta ("dos cualesquiera apoderados"): la segunda firma es
    // la de otro apoderado del poder. Su "L+L" vale también para L con cada otro grupo (y los otros firman con ella).
    const grupoSolo = new Set(unico.estructuras_de_firma.filter(e => e.grupoAutomatico && e.firma_conjunta && new Set(e.apoderados).size === 1).map(e => e.grupo));
    const tradCombo = c => c.split('+').map(trad).sort().join('+');
    // Grupos propios (de una sola persona) que el resumen pone en otro grupo: Bartolucci es el grupo B del poder y el
    // resumen lo pone en el A, así que para todos el B+A del poder es A+A.
    const unaPersona = g => new Set(unico.estructuras_de_firma.filter(e => e.grupo === g).flatMap(e => e.apoderados)).size <= 1;
    const propioComo = {};
    base.forEach(({ est, res }) => {
      if (!res.grupo) return;
      [...new Set(est.map(e => e.grupo))].forEach(g => {
        if (!g || grupoComparable(g) === grupoComparable(res.grupo) || !unaPersona(g)) return;
        propioComo[g] = propioComo[g] && propioComo[g] !== grupoComparable(res.grupo) ? null : grupoComparable(res.grupo);
      });
    });
    return base.map(({ f, est, res, apo, idEquivocado, otraPersona }) => {
      const fila = { nombre: f.nombre, ident: f.cuit || f.dni, resumen: res.texto || '', monto_hasta: f.monto_hasta, puntos: [] };
      if (idEquivocado) fila.puntos.push({ punto: 'Documento', ok: null, resumen: String(f.cuit || f.dni || ''),
        poder: idEquivocado.quien.advertencia ? `No coincide con el documento de ${idEquivocado.apo.nombre_completo} en el poder` : `El documento es de ${idEquivocado.quien.nombre_completo}`,
        detalle: 'el CUIT/DNI del resumen no corresponde a este nombre: se controló por nombre; corregir el dato en el resumen' });
      // Es apoderado de un poder vigente pero ningún uso de firma lo incluye (la estructura del poder nombra solo apellidos o
      // grupos que no se pudieron leer): no está revocado, hay que revisar cómo lo lee el poder.
      if (!est.length && !f.revocado && !otraPersona && ((cliente && cliente.otrosApoderados) || []).some(a => firmanteDe(a, [f]))) {
        fila.sinPoder = false;
        fila.puntos.push({ punto: 'Poder', ok: null, resumen: res.texto || '—', poder: 'Figura como apoderado de un poder vigente, pero ningún uso de firma lo incluye',
          detalle: 'revisar la estructura de firma del poder: puede nombrar a las personas solo por apellido o con grupos que no se pudieron leer' });
        return fila;
      }
      // Presidente o gerente (socio gerente) según el acta o el estatuto: firma individual y representa a la sociedad aunque no
      // figure como apoderado. Si el resumen lo pone solo en conjunta es más restrictivo (revisar), no una diferencia.
      const cargo = !est.length && !f.revocado ? datosOnboarding(f, actas) : null;
      if (cargo && cargo.presidente) {
        const soloConj = /CONJUNTA/.test(String(res.tipo || '')) && !/INDIVIDUAL|INDISTINTA/.test(String(res.tipo || '') + ' ' + (res.tipos || []).join(' '));
        fila.sinPoder = false; fila.presidente = true;
        fila.puntos.push({ punto: 'Poder', ok: soloConj ? null : true, resumen: res.texto || '—', poder: `${textoOnboarding(cargo)}: firma individual`,
          detalle: soloConj ? 'el resumen lo pone en conjunta; por su cargo podría firmar solo' : '' });
        return fila;
      }
      if (!est.length) {
        fila.sinPoder = true;
        fila.onboarding = datosOnboarding(f, actas);
        const candidatos = (unico.apoderados || []).filter(a => !a.advertencia).concat((cliente && cliente.otrosApoderados) || []);
        const tipeo = f.revocado ? null : mismoConDocTipeado(f, candidatos);
        fila.puntos.push(f.revocado ? { punto: 'Poder', ok: true, resumen: 'REVOCADO', poder: 'Sin poder vigente (revocado)' }
          : { punto: 'Poder', ok: tipeo ? null : false, resumen: res.texto || '—', poder: (r => r ? `Revocado: ${r}. No figura en los poderes vigentes` : 'No figura como apoderado en los poderes')(revocacionDe(f, revocados)) + (fila.onboarding ? '. ' + textoOnboarding(fila.onboarding) : ''),
            detalle: otraPersona ? `El CUIT/DNI del resumen es de ${otraPersona.nombre_completo}, que sí figura en el poder: corregir el documento` : tipeo ? `Es ${tipeo.nombre_completo}: el documento del resumen difiere en un solo dígito del de Complif (${tipeo.numero_de_identificacion != null ? tipeo.numero_de_identificacion : tipeo.dni}); corregir el dato en el que esté mal` : parecidoEnPoderes(f, candidatos) });
        return fila;
      }
      if (f.revocado) fila.puntos.push({ punto: 'Poder', ok: false, resumen: 'REVOCADO', poder: 'Tiene un poder vigente', detalle: 'el resumen lo da por revocado pero el poder sigue vigente' });
      // Figura solo en poderes anteriores que siguen vigentes aunque un poder posterior (revocatorio en Complif) no lo menciona.
      {
        const idsM = [f.cuit, f.dni].filter(Boolean).map(x => String(Number(String(x).replace(/\D/g, ''))));
        const enPoderes = ((cliente && cliente.jsonsPoderes) || []).filter(j => (j.apoderados || []).some(x => firmanteDe({ nombre_completo: x.nombre_completo }, [f]) || (x.numero_de_identificacion && idsM.includes(String(x.numero_de_identificacion)))));
        if (enPoderes.length && enPoderes.every(j => (j.mantenidoPese || []).length)) {
          fila.puntos.push({ punto: 'Poder', ok: null, resumen: res.texto || '—', poder: `Vigente en su poder: el poder del ${enPoderes[0].mantenidoPese[0]}, marcado como revocatorio en Complif, no lo menciona`,
            detalle: 'revisar si ese poder posterior lo revoca (no figura en su lista de apoderados)' });
        }
      }
      if (f.revocaPendiente) fila.puntos.push({ punto: 'Poder', ok: null, resumen: f.textoRevocacion || 'revocación pendiente', poder: 'Tiene un poder vigente', detalle: 'el resumen anota una revocación todavía no formalizada: el poder sigue vigente' });
      // Presidente según el acta, sin uso de firma en los poderes: se toma como apoderado (firma individual, todas las facultades).
      if (f.presidentePorActa && !f.revocado) { const o = datosOnboarding(f, actas);
        // Mandato vencido según el acta (fecha + plazo, o vencimiento de Complif): no se contradice con el resumen (sigue en el cargo
        // hasta que lo reemplacen), pero hay que pedir el acta nueva: queda "a revisar".
        const vto = f.presidentePorActa.vencimiento, vencido = !!(vto && vto < claveDia((cliente && cliente.hoy) || new Date()));
        fila.puntos.push({ punto: 'Poder', ok: vencido ? null : true, resumen: res.texto || '—', poder: `${f.presidentePorActa.rol} según el ${o ? o.documento + (o.fecha ? ' del ' + o.fecha : '') : 'acta'}: se toma como apoderado, grupo ${f.presidentePorActa.grupo}, firma individual con todas las facultades`
          + (vencido ? ` (mandato vencido el ${vto.split('-').reverse().join('/')})` : ''), ...(vencido ? { detalle: 'el mandato del acta está vencido: pedir el acta de designación de autoridades vigente' } : {}) }); }
      // "D" / "(Presidente)" en el resumen: el presidente firma con todas las facultades aunque también sea apoderado.
      const dicePres = /\bpresident[ea]\b/i.test(textoDe(f, res));
      const presActa = presidentes.some(p => firmanteDe(p, [f]));
      // Presidente de la última acta que el resumen pone con firma INDIVIDUAL aunque sus poderes solo le den firma conjunta:
      // la firma individual viene del acta (representación legal), no del poder.
      const presDelActa = actasPres.find(p => presidenteSinDudas(p, f, firmantes));
      const resTiposP = res.tipos && res.tipos.length ? res.tipos : res.tipo ? [res.tipo] : [];
      const individualPorActa = !!presDelActa && resTiposP.includes('INDIVIDUAL') && !est.some(e => !e.firma_conjunta);
      const vtoPres = presDelActa && presDelActa.vencimiento, presVencido = !!(vtoPres && vtoPres < claveDia((cliente && cliente.hoy) || new Date()));
      let presIndiv = null;
      const notaPres = presVencido ? ` (mandato vencido el ${vtoPres.split('-').reverse().join('/')}: pedir el acta vigente)` : '';
      if (individualPorActa && est.some(e => e.grupo === res.grupo)) {
        // Mismo grupo que en el poder: se controla como cualquier firmante, pero la individual la da el acta.
        presIndiv = { ok: presVencido ? null : true, resumen: resTiposP.join(' / '), poder: `CONJUNTA en los poderes; INDIVIDUAL como ${presDelActa.rol || 'presidente'} según el acta` + notaPres };
      }
      // (Solo si el grupo del resumen no coincide con el de los poderes; si coincide, se controla como a cualquier firmante.)
      if ((res.grupo === 'D' || dicePres || individualPorActa) && (presActa || dicePres) && !est.some(e => e.grupo === res.grupo)) {
        if (individualPorActa && !(res.grupo === 'D' || dicePres)) {
          fila.presidente = true;
          fila.puntos.push({ punto: 'Uso de firma', ok: presVencido ? null : true, resumen: resTiposP.join(' / '), poder: `INDIVIDUAL como ${presDelActa.rol || 'presidente'} según el acta (en los poderes: ${[...new Set(est.map(e => e.tipo_de_firma).filter(Boolean))].join(' / ') || 'CONJUNTA'})` + notaPres });
          fila.puntos.push({ punto: 'Grupo', ok: presVencido ? null : true, resumen: res.grupo || '—', poder: `${presDelActa.rol || 'Presidente'} según el acta: todas las facultades; en los poderes: grupo ${[...new Set(est.map(e => e.grupo))].join(', ')}` });
          return fila;
        }
        fila.presidente = true;
        fila.puntos.push({ punto: 'Grupo', ok: presActa ? true : null, resumen: res.grupo || 'Presidente',
          poder: presActa ? 'Presidente (o socio gerente) según el acta o el resumen: todas las facultades' : 'Presidente según el resumen (no está en las actas de Complif); en los poderes: grupo ' + [...new Set(est.map(e => e.grupo))].join(', ') });
        return fila;
      }
      const tipos = [...new Set(est.map(e => e.tipo_de_firma).filter(Boolean))];
      const grupos = [...new Set(est.map(e => e.grupo))];
      // Combinaciones que da el poder, también las que hoy no tienen firmantes en la planilla (B+C sin nadie del grupo C).
      // (Un grupo de una sola persona con "dos cualesquiera" firma con cada otro grupo; y los otros firman con él.)
      const delSolo = est.filter(e => e.firma_conjunta && grupoSolo.has(e.grupo));
      // (Otro grupo = tiene alguna persona que no es la del grupo de una sola persona.)
      const otrosGrupos = g => { const suyos = new Set(unico.estructuras_de_firma.filter(e => e.grupo === g).flatMap(e => e.apoderados));
        return [...new Set(unico.estructuras_de_firma.filter(e => e.grupo !== g && e.apoderados.some(id => !suyos.has(id))).map(e => e.grupo).filter(Boolean))]; };
      const combos = [...new Set(est.filter(e => e.firma_conjunta).flatMap(e => (e.combinaciones || []).filter(c => c.includes('+')))
        .flatMap(c => delSolo.length && new Set(c.split('+')).size === 1 && grupoSolo.has(c.split('+')[0]) ? [c].concat(otrosGrupos(c.split('+')[0]).map(o => [c.split('+')[0], o].sort().join('+'))) : [c])
        .concat([...grupoSolo].filter(L => !est.some(e => e.grupo === L)).flatMap(L => [...new Set(est.map(e => e.grupo))].filter(g => g && g !== L && otrosGrupos(L).includes(g)).map(g => [L, g].sort().join('+')))))].sort();
      const combosSinFirmantes = [...new Set(est.filter(e => e.firma_conjunta).flatMap(e => (e.combinaciones_sin_firmantes || []).filter(c => c.includes('+'))))];
      // El límite se controla sobre la firma individual (en la conjunta no aplica).
      const estLim = est.some(e => !e.firma_conjunta) ? est.filter(e => !e.firma_conjunta) : est;
      const limites = [...new Set(estLim.map(e => e.limitaciones).filter(Boolean))];
      fila.poder = { tipos, grupos, combos, limites };
      // Tipos del resumen: puede dar los dos ("A INDIVIDUAL h/ $2.000.000 * A CONJUNTA A+A").
      const resTipos = res.tipos && res.tipos.length ? res.tipos : res.tipo ? [res.tipo] : [];
      const faltaTipo = resTipos.filter(t => !tipos.includes(t));
      // Si el poder le da firma individual, también puede firmar en conjunto: un resumen conjunto es más restrictivo.
      const masRestrictivo = faltaTipo.length === 1 && faltaTipo[0] === 'CONJUNTA' && tipos.includes('INDIVIDUAL');
      // El poder le da una firma individual restringida ("solo endoso para depósito", E-BANVAL) que quedó como limitación.
      const restringida = faltaTipo.length === 1 && faltaTipo[0] === 'INDIVIDUAL' && est.some(e => /Firma individual restringida/.test(e.limitaciones || ''));
      fila.puntos.push(presIndiv && faltaTipo.length === 1 && faltaTipo[0] === 'INDIVIDUAL' ? Object.assign({ punto: 'Uso de firma' }, presIndiv)
        : restringida ? { punto: 'Uso de firma', ok: null, resumen: resTipos.join(' / '), poder: tipos.join(' / '), detalle: 'el poder solo le da una firma individual restringida (ver limitaciones)' }
        : masRestrictivo ? { punto: 'Uso de firma', ok: null, resumen: resTipos.join(' / '), poder: tipos.join(' / '), detalle: 'el poder le da firma individual; el resumen (conjunta) es más restrictivo' }
        : { punto: 'Uso de firma', ok: !resTipos.length ? null : !faltaTipo.length, resumen: resTipos.join(' / ') || '—', poder: tipos.join(' / ') || '—' });
      // Si el poder no asigna grupos, la letra la pone la página (por las facultades): no se compara.
      const grupoAuto = est.every(e => e.grupoAutomatico);
      // Grupos "propios" del firmante en el poder: tienen solo a él ("Bartolucci (B) con cualquiera del grupo A", o un poder
      // solo para él sin grupos). El resumen suele ponerlo en el grupo con el que firma ("A CONJUNTA A+A"): su B+A es A+A.
      const propiosPoder = res.grupo ? grupos.filter(g => grupoComparable(g) !== grupoComparable(res.grupo) && unaPersona(g)) : [];
      if (res.grupo) {
        const usados = grupos.filter(g => equiv[g] && equiv[g] !== g);
        const otros = apo && unico.otrosGrupos && unico.otrosGrupos[apo.numero_de_identificacion] ? [...unico.otrosGrupos[apo.numero_de_identificacion]] : [];
        const okOtro = !grupos.map(trad).includes(grupoComparable(res.grupo)) && otros.map(trad).includes(grupoComparable(res.grupo));
        const ok = grupos.includes(res.grupo) || grupos.map(trad).includes(grupoComparable(res.grupo)) || grupos.map(grupoComparable).includes(grupoComparable(res.grupo)) || okOtro;
        fila.puntos.push(grupoAuto ? { punto: 'Grupo', ok: null, resumen: res.grupo, poder: `No aplica: el poder no asigna grupos (letra ${grupos.join(', ')} puesta según las facultades)` }
          : !ok && propiosPoder.length === grupos.length ? { punto: 'Grupo', ok: null, resumen: res.grupo, poder: grupos.join(', '),
            detalle: `en el poder tiene un grupo propio (solo él: ${grupos.join(', ')}); el resumen lo pone en el grupo ${res.grupo}` }
          : ok && usados.length && !grupos.includes(res.grupo) ? { punto: 'Grupo', ok: /^[A-Z]$/.test(usados[0]) ? null : true, resumen: res.grupo, poder: grupos.join(', '),
            detalle: 'el resumen nombra ' + usados.map(g => `"${equiv[g]}" al grupo ${g} del poder`).join(' y ') }
          : okOtro ? { punto: 'Grupo', ok: true, resumen: res.grupo, poder: grupos.join(', ') + ' (y ' + otros.join(', ') + ' en otro poder)' }
          // También está en un poder que no asigna grupos (letra puesta por la página): la letra del resumen puede ser esa.
          : !ok && est.some(e => e.grupoAutomatico) ? { punto: 'Grupo', ok: null, resumen: res.grupo, poder: grupos.join(', '),
            detalle: 'uno de sus poderes no asigna grupos (letra ' + est.filter(e => e.grupoAutomatico).map(e => e.grupo).join(', ') + ' puesta según las facultades)' }
          : { punto: 'Grupo', ok, resumen: res.grupo, poder: grupos.join(', ') });
      }
      // Combinaciones: se controlan cuando el resumen da firma conjunta y las lista.
      if (!masRestrictivo && res.combinaciones.length) {
        // Grupos automáticos: no importa la letra sino la forma de la combinación (dos del mismo grupo o de grupos distintos).
        const forma = c => new Set(c.split('+')).size === 1 ? 'dos del mismo grupo' : 'de grupos distintos';
        // El resumen puede listar todas las combinaciones de la empresa: se miran las que incluyen el grupo del firmante.
        const propios = new Set([grupoComparable(res.grupo), ...grupos.map(trad)].filter(Boolean));
        const delFirmante = res.combinaciones.filter(c => comboComparable(c).split('+').some(x => propios.has(x)));
        const resLista = (grupoAuto && !(delSolo.length && est.every(e => grupoSolo.has(e.grupo) || !e.firma_conjunta))) || !delFirmante.length ? res.combinaciones : delFirmante;
        const resC = grupoAuto ? [...new Set(resLista.map(forma))] : [...new Set(resLista.map(comboComparable))];
        // Se compara con y sin la equivalencia de letras, y vale la lectura que menos diferencias da.
        const podT = grupoAuto ? [...new Set(combos.map(forma))] : [...new Set(combos.map(tradCombo))];
        const podD = grupoAuto ? podT : [...new Set(combos.map(comboComparable))];
        const difs = pc => resC.filter(c => !pc.includes(c)).length;
        // Con sus grupos propios leídos como el grupo del resumen (B+A → A+A).
        const como = x => propiosPoder.includes(x) ? grupoComparable(res.grupo) : propioComo[x] || trad(x);
        const podP = !grupoAuto && combos.some(c => c.split('+').some(x => propiosPoder.includes(x) || propioComo[x])) ? [...new Set(combos.map(c => c.split('+').map(como).sort().join('+')))] : null;
        let podC = difs(podD) < difs(podT) ? podD : podT;
        // Categoría E renombrada en el Excel (en otro sistema "E" significa otra cosa): el E del poder puede ser cualquier letra
        // del resumen que el poder no explica (E+E del poder = C+C del resumen). Vale la letra que menos diferencias deja.
        let eComo = '';
        if (!grupoAuto && combos.some(c => c.split('+').map(grupoComparable).includes('E')) && !resC.some(c => c.split('+').includes('E'))) {
          [...new Set(resC.filter(c => !podC.includes(c)).flatMap(c => c.split('+')))].filter(x => x !== 'E').forEach(x => {
            const pe = [...new Set(combos.map(c => c.split('+').map(y => (grupoComparable(y) === 'E' ? x : trad(y))).sort().join('+')))];
            if (difs(pe) < difs(podC)) { podC = pe; eComo = x; }
          });
        }
        const extra = pc => pc.filter(c => !resC.includes(c)).length;
        if (podP && (difs(podP) < difs(podC) || (difs(podP) === difs(podC) && extra(podP) < extra(podC)))) podC = podP;
        // Lo que el poder da aunque hoy no haya firmantes para armarlo (B+C sin nadie del grupo C) no es un "sobrante".
        const podNo = grupoAuto || eComo ? [] : podC === podP ? [] : combosSinFirmantes.map(podC === podD ? comboComparable : tradCombo);
        // Una persona puede estar en grupos distintos de poderes que siguen vigentes (B en uno, A en otro): lo que le da cada poder
        // con su propia letra también vale ("B+B" de la escritura donde es grupo B, aunque en el JSON único quede en el A).
        const propias = new Set();
        const idsF = [f.cuit, f.dni].filter(Boolean).map(x => String(Number(String(x).replace(/\D/g, ''))));
        ((cliente && cliente.jsonsPoderes) || []).forEach(j => {
          const a = (j.apoderados || []).find(x => firmanteDe({ nombre_completo: x.nombre_completo }, [f]) || (x.numero_de_identificacion && idsF.includes(String(x.numero_de_identificacion))));
          const l = a && letraGrupo(a.grupo);
          if (!l) return;
          (j.estructuras_de_firma || []).forEach(e => { if (/CONJUNTA/.test(e.tipo_de_firma || '') && (e.apoderados || []).includes(a.numero_de_identificacion)) (e.combinaciones || []).forEach(c => { if (String(c).split('+').includes(l)) propias.add(c); }); });
        });
        const sobran = resC.filter(c => !podC.includes(c) && !podNo.includes(c) && !propias.has(c)), faltan = podC.filter(c => !resC.includes(c));
        // Que el poder dé más combinaciones que las que lista el resumen no es un error: el resumen es más restrictivo.
        fila.puntos.push({ punto: 'Firmas conjuntas', ok: sobran.length ? false : faltan.length ? null : true, resumen: res.combinaciones.join('; ') || '—',
          poder: (combos.join('; ') || '—') + (grupoAuto && combos.length ? ` (${podC.join(', ')}; letra puesta según las facultades)` : ''),
          detalle: [sobran.length ? 'el resumen incluye ' + sobran.join(', ') + ' que el poder no da' : '', faltan.length ? (sobran.length ? 'el poder también da ' : 'el resumen es más restrictivo: el poder también da ') + faltan.join(', ') : '',
            eComo ? `categoría E del poder = ${eComo} en el resumen (la E se renombra en el Excel para no chocar con otro sistema)` : '',
            podC === podP ? 'grupo de una sola persona leído como el grupo donde la pone el resumen: ' + [...new Set(combos.flatMap(c => c.split('+')).filter(x => propiosPoder.includes(x) || propioComo[x]))].map(x => x + ' = ' + (propiosPoder.includes(x) ? grupoComparable(res.grupo) : propioComo[x])).join(', ') : ''].filter(Boolean).join('; ') });
      }
      // Firma conjunta: el límite del poder es para la firma individual, así que no se controla.
      const limiteRes = f.monto_hasta && f.monto_hasta < 99999999 ? f.monto_hasta : res.limite || null;
      if (resTipos.length ? !resTipos.includes('INDIVIDUAL') : (tipos.length && tipos.every(t => t === 'CONJUNTA'))) {
        fila.puntos.push({ punto: 'Límite', ok: null, resumen: limiteRes ? (res.limiteTexto || String(limiteRes)) : 'sin límite', poder: 'No aplica: firma conjunta (el límite es para la firma individual)' });
        return fila;
      }
      const sinLimite = !limiteRes;
      // Frases de límite que valen para este firmante: no las de la firma conjunta ni las que nombran a otro apoderado
      // ("Jorge Martín Amar tiene límite de $200.000").
      const otros = (unico.apoderados || []).filter(a => a !== apo && a.nombre_completo && !firmanteDe({ nombre_completo: a.nombre_completo }, [f]));
      const nombra = (x, nombre) => { const ps = palabrasNombre(nombre), t = ' ' + normalizar(x) + ' '; return ps.length >= 2 && ps.every(w => t.includes(' ' + w + ' ')); };
      const aplica = x => fraseConLimite(x) && !/conjunt/i.test(x) && (nombra(x, f.nombre) || !otros.some(a => nombra(x, a.nombre_completo)));
      const frasesLim = [...new Set(limites.flatMap(l => frasesDe(l).filter(aplica)))];
      const conLimite = frasesLim.length > 0;
      fila.puntos.push({ punto: 'Límite', ok: sinLimite === !conLimite ? true : (sinLimite ? false : null), resumen: sinLimite ? 'sin límite' : (res.limiteTexto || String(limiteRes)),
        poder: conLimite ? frasesLim.join(' | ') : 'sin límite en el poder' });
      return fila;
    });
  }

  function leerPoderesOcr(lineas) {
    const L = lineas.map(l => String(l || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const inicios = [];
    L.forEach((l, i) => { if (/^acreditaci[oó]n de poderes$/i.test(l)) inicios.push(i); });
    const finSeccion = l => /^(acreditaci[oó]n de poderes|balance|dictamen\b)/i.test(l);
    const valor = (bloque, etiqueta) => { const re = new RegExp('^' + etiqueta + '\\s*:\\s*(.*)$', 'i'); const l = bloque.find(x => re.test(x)); return l ? l.match(re)[1].trim() : ''; };
    return inicios.map(ini => {
      let fin = L.length;
      for (let j = ini + 1; j < L.length; j++) if (finSeccion(L[j])) { fin = j; break; }
      const b = L.slice(ini, fin).filter(l => l !== '<<PAGINA>>');
      const io = b.findIndex(l => /^otorgante$/i.test(l));
      const otorg = io > -1 ? b.slice(io) : b;
      const poder = {
        razon_social: valor(b, 'Raz[oó]n Social'), cuit_empresa: valor(b, 'CUIT').replace(/\D/g, ''), fecha_emision: valor(b, 'Fecha de Emisi[oó]n'),
        otorgante: { nombre_completo: valor(otorg, 'Nombre Completo'), dni: valor(otorg, 'Numero de Identificaci[oó]n').replace(/\D/g, ''), fecha_nacimiento: valor(otorg, 'Fecha de Nacimiento') || null },
        apoderados: [], usos: [],
      };
      // Apoderados: entre "Resumen de Apoderadores" y "Uso de Firmas" (nombre y número en la misma línea o en líneas seguidas).
      const ia = b.findIndex(l => /^resumen de apoderad/i.test(l)), iu = b.findIndex(l => /^uso de firmas?$/i.test(l));
      if (ia > -1) {
        let nombre = '';
        b.slice(ia + 1, iu > -1 ? iu : undefined).forEach(l => {
          if (/^(nombre completo|identificaci[oó]n|grupo)(\s|$)/i.test(l)) return;
          const m = l.match(/^(.*?)\s*(\d{6,9})(?:\s+(.+))?$/);
          if (m) {
            const n = (nombre + ' ' + m[1]).trim();
            poder.apoderados.push({ nombre_completo: n, dni: m[2], grupo: m[3] ? m[3].trim() : null });
            nombre = '';
          } else if (/^\D+\s[A-Z]{1,2}$/.test(l) && l.split(' ').length > 2) {
            // Sin número de identificación: nombre y grupo.
            const g = l.match(/^(.*)\s([A-Z]{1,2})$/);
            poder.apoderados.push({ nombre_completo: (nombre + ' ' + g[1]).trim(), dni: '', grupo: g[2] });
            nombre = '';
          } else nombre = (nombre + ' ' + l).trim();
        });
      }
      // Usos de firma: descripción, tipo, limitaciones y la tabla de facultades (una columna Si/No por uso).
      const iUsos = [];
      b.forEach((l, i) => { if (/^uso de firma \d+$/i.test(l)) iUsos.push(i); });
      const iFac = b.findIndex(l => /^facultades otorgadas$/i.test(l));
      iUsos.forEach((i, k) => {
        const hasta = k + 1 < iUsos.length ? iUsos[k + 1] : (iFac > -1 && iFac > i ? iFac : b.length);
        const tramo = b.slice(i + 1, hasta);
        const texto = (et, corte) => {
          const p = tramo.findIndex(x => new RegExp('^' + et + '\\s*:', 'i').test(x));
          if (p < 0) return '';
          const partes = [tramo[p].replace(new RegExp('^' + et + '\\s*:\\s*', 'i'), '')];
          for (let q = p + 1; q < tramo.length && !corte.test(tramo[q]); q++) partes.push(tramo[q]);
          return partes.join(' ').replace(/\s+/g, ' ').trim();
        };
        poder.usos.push({
          descripcion: texto('Descripci[oó]n', /^(tipo de firma|limitaciones|facultades otorgadas)\s*:?/i),
          tipo: (texto('Tipo de Firma', /^(limitaciones|facultades otorgadas|descripci)/i) || '').toUpperCase(),
          limitaciones: texto('Limitaciones', /^(facultades otorgadas|uso de firma|descripci|tipo de firma)/i) || null,
          facultades: {},
        });
      });
      if (!poder.usos.length) poder.usos.push({ descripcion: '', tipo: '', limitaciones: null, facultades: {} });
      poder.usos = poder.usos.flatMap(usoCompleto);
      // Tabla de facultades: grupos (Cuentas Corrientes, Cheques…) y renglones "texto Si/No"; los textos largos pueden
      // venir partidos en dos renglones con el Si/No en el medio.
      if (iFac > -1) {
        let grupo = '', buf = [], pend = null;
        const asignar = (texto, vals) => {
          const k = claveFacultadOcr(grupo, texto);
          if (!k) return false;
          poder.usos.forEach((u, n) => { const v = vals[Math.min(n, vals.length - 1)]; u.facultades[k] = /^s/i.test(v); });
          return true;
        };
        for (const l of b.slice(iFac + 1)) {
          if (/^conclusi[oó]n/i.test(l)) break;
          if (/^facultad(\s+\d+)*$/i.test(l) || /^\d+(\s+\d+)*$/.test(l)) continue;
          const m = l.match(/^(.*?)\s*((?:\b(?:Si|Sí|No)\b\s*)+)$/i);
          if (m) {
            const vals = m[2].trim().split(/\s+/);
            const texto = [...buf, m[1]].join(' ').trim();
            buf = [];
            if (texto && asignar(texto, vals)) { pend = null; continue; }
            pend = { texto, vals };
            continue;
          }
          if (pend) {
            const texto = (pend.texto + ' ' + l).trim();
            if (asignar(texto, pend.vals)) { pend = null; continue; }
            pend.texto = texto;
            continue;
          }
          if (!buf.length && GRUPOS_OCR.includes(normalizar(l))) { grupo = l; continue; }
          buf.push(l);
        }
      }
      return poder;
    });
  }

  // Planilla del cliente: firmantes (CUIT y nombre), CUIT de la empresa, escrituras (fecha y número) y las marcas "X".
  const MARCAS_BASTANTEO = [
    ['apertura de cuenta', ['abrir_cuentas_corrientes', 'abrir_caja_de_ahorro']], ['cierre de cuenta', ['cerrar_cuentas_corrientes', 'cerrar_caja_de_ahorro']],
    ['transferencias', ['transferencias_entre_cuentas_de_la_empresa', 'transferencias_a_cuentas_de_terceros']], ['endoso cheques', ['endosar_cheques']],
    ['retirar cheque rechazado', ['retirar_cheques_rechazados']], ['cobrar y percibir', ['cobrar_cheques', 'percibir_importes_de_creditos']],
    ['librar cheques', ['firmar_cheques']], ['girar en descubierto', ['girar_descubierto_dentro_limites']],
    ['tomar prestamos pesos', ['tomar_credito_en_pesos']], ['tomar prestamos me', ['tomar_credito_en_moneda_extranjera']],
    ['efectuar op de exterior y cambio', ['operaciones_cambio_moneda']], ['firma digital', ['firma_digital']],
    ['celebrar contratos fideico', ['celebrar_contratos_fideicomiso']], ['celebrar contratos colocac', ['celebrar_contratos_colocacion']],
    ['celebrar contratos under', ['celebrar_contratos_underwriting']], ['constituir pf', ['constituir_plazo_fijo']],
    ['apertura caja de seguridad', ['abrir_caja_de_seguridad']], ['cierre de caja de seguridad', ['cerrar_caja_de_seguridad']],
    ['homebanking', ['firmar_contratos_de_banca_electronica']], ['interbanking', ['firmar_contratos_de_banca_electronica']],
  ];
  // "B CONJUNTA B+B; B+C" → { grupo: 'B', tipo: 'CONJUNTA', combinaciones: ['B+B', 'B+C'] }.
  // "B CONJUNTA B+B; B+C" → { grupo: 'B', tipo: 'CONJUNTA', tipos: ['CONJUNTA'], combinaciones: ['B+B', 'B+C'] }.
  // "* A INDIVIDUAL H/ $2.000.000 * A CONJUNTA A+A" → tipos INDIVIDUAL y CONJUNTA, límite 2.000.000 (de la individual).
  function usoDelResumen(texto) {
    const t = String(texto || '').toUpperCase().trim();
    if (!t) return null;
    const tipos = [...new Set((t.match(/\b(INDIVIDUAL|CONJUNTA|INDISTINTA)\b/g) || []).map(x => (x === 'INDISTINTA' ? 'INDIVIDUAL' : x)))];
    const pre = t.split(/\b(?:INDIVIDUAL|CONJUNTA|INDISTINTA)\b/)[0].replace(/^[\s*•\-]+|[\s:*\-]+$/g, '').replace(/^GRUPO\s+/, '').trim();
    // El grupo es la letra sola que abre el texto. Si el texto sigue en otros renglones ("B ⏎ *B INDISTINTA H/ USD 12.000.000
    // ⏎ * B+C H/ 12.000.000"), la letra es el primer renglón entero y no lo que hay antes de la primera palabra de uso.
    const primera = t.split(/\r?\n/)[0].replace(/^[\s*•\-]+|[\s:*\-]+$/g, '').replace(/^GRUPO\s+/, '');
    const grupo = /^[A-Z]{1,3}$/.test(pre) ? pre : (/\n/.test(t) && /^[A-Z]{1,3}$/.test(primera) ? primera : '');
    const combinaciones = [...new Set((t.match(/\b[A-Z]{1,3}(?:\s*\+\s*[A-Z]{1,3})+\b/g) || []).map(c => c.replace(/\s/g, '').split('+').sort().join('+')))].sort();
    // Una combinación (B+C) es firma conjunta aunque la palabra falte o esté mal escrita ("CONJUNTS").
    if (combinaciones.length && !tipos.includes('CONJUNTA')) tipos.push('CONJUNTA');
    // Límite escrito en el texto de la firma individual ("H/ $ 50.000.000", "HASTA USD 50.000").
    let limite = null, limiteTexto = '';
    const ind = t.match(/\b(?:INDIVIDUAL|INDISTINTA)\b([^*;]*?)(?=\bCONJUNTA\b|\b[A-Z]{1,3}\s*\+|\*|;|$)/);
    const RE_HASTA = /(?:\bH\s*\/|\bHASTA\b)\s*(?:LA SUMA DE\s*)?(U\$S|USD|US\$|\$)?\s*([\d.,]+\d)/;
    // Si el texto solo habla de firma individual, el "hasta" puede estar antes ("A) Hasta USD 600.000 de forma indistinta").
    const m = (ind && !/SIN L[IÍ]MITE/.test(ind[1]) && ind[1].match(RE_HASTA)) || (tipos.length === 1 && tipos[0] === 'INDIVIDUAL' && !/SIN L[IÍ]MITE/.test(t) && t.match(RE_HASTA));
    if (m) { limite = Number(m[2].replace(/\.(?=\d{3}\b)/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '')) || null; limiteTexto = `${m[1] || ''} ${m[2]}`.trim(); }
    const tipo = tipos[0] || '';
    return { grupo, tipo, tipos, combinaciones, limite, limiteTexto, texto: String(texto).trim() };
  }

  function leerClienteBastanteo(hojas) {
    const r = { cliente: '', cuit: '', firmantes: [], escrituras: [], marcas: {}, presidentes: [] };
    const iso = v => {
      if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${ceros(v.getMonth() + 1, 2)}-${ceros(v.getDate(), 2)}`;
      if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return `${d.getUTCFullYear()}-${ceros(d.getUTCMonth() + 1, 2)}-${ceros(d.getUTCDate(), 2)}`; }
      return '';
    };
    const vistos = new Set(), nombreDe = new Map();
    const clausBloque = new Set(bloquesDelResumen(hojas).bloques.flatMap(b => b.clausulas.map(c => c.texto)));
    hojas.forEach(h => {
      const t = h.filas || [];
      t.forEach((fila, i) => {
        const f = (fila || []).map(c => (c == null ? '' : c));
        const n = f.map(c => normalizar(c));
        // Datos del cliente.
        // El valor de cada rótulo es la primera celda con dato a su derecha. Algunos resúmenes tienen el encabezado cruzado
        // ("CLIENTE 30716908816 … CUIT ACA VALORES SA"): el número de 11 dígitos es el CUIT y el texto, la razón social.
        // Un rol ("PRESIDENTE / REPRESENTANTE LEGAL", "SOCIO GERENTE") nunca es la razón social.
        const ES_ROL = /^(presidente|vicepresidente|socio|gerente|representante|apoderad|director|mandato|acta|cuit|cdi|cuentas)\b/;
        const valorDe = k => { const v = f.slice(k + 1).map(c => String(c).trim()).find(Boolean); return v == null ? '' : v; };
        const tomar = v => {
          const d = String(v).replace(/[\s.-]/g, '');
          if (/^\d{11}$/.test(d)) { if (!r.cuit) r.cuit = d; return; }
          if (!r.cliente && v && !/^\d+$/.test(d) && !ES_ROL.test(normalizar(v))) r.cliente = String(v).trim();
        };
        const ic = n.indexOf('cliente');
        if (ic > -1) tomar(valorDe(ic));
        // Encabezado del resumen: "PRESIDENTE", "PRESIDENTE / REPRESENTANTE LEGAL", "SOCIO GERENTE", "REPRESENTANTE LEGAL"
        // y al lado el nombre: esa persona firma como presidente (todas las facultades).
        if (!r.firmantes.length) n.forEach((c, k) => {
          if (!/^(presidente|socio gerente|gerente|representante legal)\b/.test(c)) return;
          const v = f.slice(k + 1).map(x => String(x).trim()).find(x => x && /^[A-Za-zÁÉÍÓÚÑáéíóúñ¥.'\s-]+$/.test(x) && x.split(/\s+/).length >= 2 && !/^(cuit|mandato|acta|cuentas)\b/i.test(x));
          if (v && !r.presidentes.includes(v)) r.presidentes.push(v);
        });
        const icu = n.indexOf('cuit') > -1 ? n.indexOf('cuit') : n.indexOf('cdi');
        // (Una fila de encabezado de firmantes también tiene "Cuit": esa no es el dato del cliente.)
        if (icu > -1 && !n.some(c => /firmante|nombre/.test(c))) {
          tomar(valorDe(icu));
          if (!r.cuit) { const v = f.slice(icu + 1).map(c => String(c).replace(/\D/g, '')).find(c => c.length === 11); if (v) r.cuit = v; }
        }
        // Encabezado de firmantes: una columna de identificación ("Cuit", "CUIL", "DNI / CUIL"…) y una de nombre.
        const iNom = n.findIndex(c => /nombre/.test(c) && /firmante|apellido|nombre/.test(c));
        // Identificación: CUIT, CUIL, DNI o, para extranjeros, CI / cédula / CDI / pasaporte ("CI URUGUAY").
        const iId = n.findIndex(c => /\b(cuit|cuil|dni|cdi|ci|cedula|pasaporte|documento)\b/.test(c) && c.length <= 20);
        // Sin columna CUIT/DNI ("Ente | Rol | Nombre y Apellido firmante | …"): se lee igual, por número de ente y nombre.
        const sinId = iId < 0 && iNom > -1 && n.includes('ente') && n.some(c => /observaci|monto hasta|rol/.test(c));
        if ((iId > -1 || sinId) && iNom > -1) {
          const icu = iId;
          // La columna CUIT a veces trae el DNI (7 u 8 dígitos): queda como DNI y el CUIT se busca después en la base
          // de entes (por número de ente o por DNI).
          const iEnte = n.indexOf('ente');
          const iHasta = n.findIndex(c => /monto hasta/.test(c));
          let vacias = 0;
          for (const g of t.slice(i + 1)) {
            const fila = g || [];
            // El dato puede estar corrido una columna (filas con una marca adelante): se busca alrededor de la columna.
            const cand = icu < 0 ? [] : [icu, icu + 1, icu - 1].map(k => String(fila[k] == null ? '' : fila[k]).replace(/\D/g, ''));
            const num = cand.find(x => x.length === 11) || cand.find(x => x.length >= 7 && x.length <= 8) || '';
            const nombre = repararEnie(fila[iNom] || fila[iNom + 1] || '').trim();
            const enteVal = [iEnte, iEnte + 1].map(k => (k > -1 ? String(fila[k] == null ? '' : fila[k]).trim() : '')).find(x => /^\d{2,7}$/.test(x)) || '';
            // Uso de firma del resumen ("B CONJUNTA B+B; B+C") y monto hasta (puede venir corrido una columna).
            const despues = fila.slice(iNom + 1).map(c => (c == null ? '' : String(c).trim()));
            // Las notas por facultad ("PRÉSTAMOS: ⏎ B+B; B+C H/ USD 30.000.000") comparten fila con los firmantes pero no son de ellos.
            const deBloque = c => clausBloque.has(String(c).replace(/\s+/g, ' ').trim());
            const observacion = despues.find(c => /\b(individual|conjunta|indistinta)\b/i.test(c) && !deBloque(c)) || '';
            const porFacultad = !observacion && despues.some(c => /\bver\b[^()]{0,40}\bfacultad/i.test(c));
            // Sin CUIT/DNI se acepta igual si tiene nombre y ente u observación (el CUIT sale después de la base de entes).
            if (!nombre || /^\d+$/.test(nombre) || !(num || enteVal || observacion)) {
              if (fila.some(c => c != null && String(c).trim())) { if (r.firmantes.length) break; } else if (r.firmantes.length && ++vacias > 1) break;
              continue;
            }
            vacias = 0;
            let clave = num || (enteVal ? 'e:' + enteVal : 'n:' + normalizar(nombre));
            // Mismo CUIT con el nombre de otra persona (el Excel repite el CUIT de otro firmante): son dos firmantes.
            if (num && vistos.has(clave)) {
              const previo = nombreDe.get(clave), a = palabrasNombre(nombre), b = palabrasNombre(previo);
              if (previo && a.length >= 2 && b.length >= 2 && a.filter(w => b.includes(w)).length < 2 && !nombresParecidos(nombre, previo)) clave = num + '|' + normalizar(nombre);
            }
            if (vistos.has(clave)) continue;
            vistos.add(clave); nombreDe.set(clave, nombre);
            // El monto puede venir corrido una columna, pero nunca de una columna de fechas ("monto desde" con 14/04/2082 daba un "límite" de
            // 66.580, el número de serie de la fecha) ni de una fecha. Si la celda del monto dice algo ("ILIMITADO"), manda lo que dice.
            const celdaMonto = iHasta > -1 ? fila[iHasta] : null;
            const propia = celdaMonto != null && String(celdaMonto).trim() !== '';
            const vecina = k => k > -1 && !/desde|fecha|inicio|final/.test(n[k] || '') && !(fila[k] instanceof Date);
            const montos = (iHasta > -1 ? [celdaMonto].concat(propia ? [] : [vecina(iHasta + 1) ? fila[iHasta + 1] : null, vecina(iHasta - 1) ? fila[iHasta - 1] : null]) : [])
              .filter(c => !(c instanceof Date)).map(c => Number(String(c == null ? '' : c).replace(/[^\d.]/g, ''))).filter(x => x > 0);
            // "REVOCADO" en cualquier celda de la fila: el firmante figura como revocado en el resumen.
            // ("REVOCADO. FALTA REVO FISICA", "REVOCADA ESPERAR REVOCACION": la revocación todavía no está formalizada, el poder sigue vigente.)
            const pendiente = c => /\b(?:falta\w*|esperar\w*|espera\w*|pendiente\w*|aguard\w*|a la espera)\b[^.;]{0,30}\brevo/i.test(c) || /\brevoc\w*\s+(?:pendiente|sin\s+formalizar)/i.test(c);
            const revocado = despues.some(c => /\brevoc/i.test(c) && !pendiente(c));
            const revocaPendiente = !revocado && despues.some(c => /\brevoc/i.test(c));
            const extra = { observacion, porFacultad: porFacultad || undefined, monto_hasta: montos.length ? Math.max(...montos) : null, uso: usoDelResumen(observacion), revocado, revocaPendiente: revocaPendiente || undefined, textoRevocacion: revocaPendiente ? despues.find(c => /\brevoc/i.test(c)) : undefined };
            r.firmantes.push(Object.assign(num.length === 11 ? { cuit: num, dni: num.slice(2, 10).replace(/^0+/, ''), ente: enteVal, nombre }
              : { cuit: '', dni: num, ente: enteVal, nombre }, extra));
          }
        }
        // Escrituras: encabezado con "escritura" (fecha y número debajo).
        const ie = n.findIndex(c => /^escritura/.test(c));
        if (ie > -1) {
          const iF = n.findIndex(c => c === 'fecha');
          for (const g of t.slice(i + 1)) {
            const fecha = iso((g || [])[iF > -1 ? iF : ie - 1]), num = (g || [])[ie];
            if (!fecha || num == null || !/^\d+$/.test(String(num).trim())) { if (r.escrituras.length) break; continue; }
            if (!r.escrituras.some(e => e.fecha === fecha && e.numero === String(num))) r.escrituras.push({ fecha, numero: String(num).trim() });
          }
        }
        // Marcas "X" al lado de un concepto.
        f.forEach((c, k) => {
          const txt = normalizar(c);
          if (!txt || txt === 'x') return;
          const sig = f.slice(k + 1).find(x => String(x).trim() !== '');
          if (sig == null || normalizar(sig) !== 'x') return;
          const m = MARCAS_BASTANTEO.find(([et]) => txt === et || txt.startsWith(et));
          if (m) m[1].forEach(cl => { r.marcas[cl] = true; });
        });
      });
    });
    r.facultades = bloquesDelResumen(hojas);
    r.grilla = grillaDelResumen(hojas);
    return r;
  }

  // ------------------------------------------------------------ GRILLA DE OPERACIONES DEL RESUMEN
  // Debajo de cada tabla de firmantes el resumen estándar trae una grilla "CUENTAS | PRESTAMOS | CAMBIOS | Otros" con un valor al
  // lado de cada operación: "X", "NO", "PUEDEN INDIVIDUALMENTE", "SOLO A +A", "VER PODER" o vacío. En el bastanteo cargado en el
  // sistema las operaciones marcadas con X van en las reglas de esos firmantes aunque el poder no las nombre (Turbodisel,
  // Glycinemax, Droguería del Sud): la grilla es la declaración del cliente. Acá solo se leen; completarConGrilla las agrega.
  const GRILLA_OPERACIONES = [
    ['apertura de cuenta', ['abrir_cuentas_corrientes', 'abrir_caja_de_ahorro']], ['cierre de cuenta', ['cerrar_cuentas_corrientes', 'cerrar_caja_de_ahorro']],
    ['transferencias', ['transferencias_entre_cuentas_de_la_empresa', 'transferencias_a_cuentas_de_terceros']],
    ['endoso cheques', ['endosar_cheques', 'endosar_para_deposito']], ['retirar cheque rechazado', ['retirar_cheques_rechazados']],
    ['cobrar y percibir', ['cobrar_cheques', 'percibir_importes_de_creditos']], ['librar cheques', ['firmar_cheques']],
    ['girar en descubierto', ['girar_descubierto_dentro_limites']],
    ['tomar prestamos pesos', ['tomar_credito_en_pesos']], ['tomar prestamos me', ['tomar_credito_en_moneda_extranjera']],
    ['efectuar op de exterior', ['operaciones_cambio_moneda', 'solicitar_apertura_carta_credito_importacion', 'solicitar_prefinanciacion_de_exportaciones']],
    ['efectuar op cambio', ['operaciones_cambio_moneda']], ['compra de moneda extranjera', ['operaciones_cambio_moneda']],
    ['constituir pf', ['constituir_plazo_fijo', 'cobrar_plazo_fijo']],
    ['apertura caja de seguridad', ['abrir_caja_de_seguridad', 'acceder_caja_de_seguridad']], ['cierre de caja de seguridad', ['cerrar_caja_de_seguridad']],
    ['firma digital', ['firma_digital']], ['celebrar contratos fideico', ['celebrar_contratos_fideicomiso']],
    ['contratos de cesion de credito', ['ceder_credito_en_garantia']],
  ];
  // Devuelve [{ ids: ['20206355442', …] (CUIT o DNI de los firmantes de la tabla de arriba), items: [{ operacion, valor, circuitos, combo }] }].
  // valor: 'x' (la pueden hacer), 'individual' ("PUEDEN INDIVIDUALMENTE"), 'combo' ("SOLO A +A": combo ['A','A']) o 'no'.
  function grillaDelResumen(hojas) {
    const bloques = [];
    (hojas || []).forEach(h => {
      let ids = [], grilla = null;
      const cerrar = () => { if (grilla && grilla.items.length) bloques.push(grilla); grilla = null; ids = []; };
      (h.filas || []).forEach(fila => {
        const f = (fila || []).map(c => (c == null ? '' : c));
        const n = f.map(c => normalizar(c));
        if (n.includes('cuentas') && n.includes('prestamos')) { if (grilla) cerrar(); grilla = { ids: [...new Set(ids)], items: [] }; return; }
        if (grilla && n.some(c => /^protocolizacion\b|^firmantes$/.test(c) || c === 'denominacion')) cerrar();
        if (!grilla) {
          // El CUIT del cliente (fila "CUIT | 30…") no es de un firmante.
          if (n.some(c => /^(cliente|cuit|cdi)$/.test(c))) return;
          f.forEach(c => { const d = String(c).replace(/\D/g, ''); if ((d.length === 11 && /^[23]/.test(d)) || (/^\d{7,8}$/.test(String(c).replace(/[\s.]/g, '')))) ids.push(d); });
          return;
        }
        n.forEach((c, k) => {
          const op = GRILLA_OPERACIONES.find(([et]) => c === et || c.startsWith(et + ' ') || (et.length > 12 && c.startsWith(et)));
          if (!op || grilla.items.some(x => x.operacion === op[0])) return;
          const v = n[k + 1] || '';
          if (GRILLA_OPERACIONES.some(([et]) => v.startsWith(et))) return;
          const combo = v.match(/^solo ([a-z]) ([a-z])$/);
          const valor = v === 'x' ? 'x' : v === 'no' ? 'no' : /\bindividual/.test(v) ? 'individual' : combo ? 'combo' : '';
          if (!valor) return;
          const circuitos = [...new Set(op[1].flatMap(k2 => (CIRCUITO_DE_CLAVE[k2] ? circuitosConGemelos(CIRCUITO_DE_CLAVE[k2]) : [])))].sort();
          grilla.items.push(Object.assign({ operacion: op[0], valor, circuitos }, combo ? { combo: [combo[1].toUpperCase(), combo[2].toUpperCase()].sort() } : {}));
        });
      });
      cerrar();
    });
    return bloques;
  }
  // Agrega a cada regla las operaciones que la grilla del resumen les marca a TODOS sus firmantes y que la regla no tiene. Nunca
  // saca nada. "X" es "con su uso de firma": va en las reglas de dos o más firmas y en las de una sola firma solo si el uso de
  // todos sus firmantes en el resumen es individual ("A CONJUNTA A+A; A+B" no firma solo); "PUEDEN INDIVIDUALMENTE" va solo en
  // las reglas de una firma; "SOLO A +A", solo en la regla de esa combinación. Un firmante que no está en ninguna tabla de la
  // grilla deja la regla como está. Las reglas que una nota por facultad del resumen ya ajustó (delResumen) y las facultades que
  // esas notas reglamentan ("PRÉSTAMOS: B+B…") no se tocan: manda la nota.
  function completarConGrilla(lista, cliente, delResumen) {
    const bloques = (cliente && cliente.grilla) || [];
    if (!bloques.length) return [];
    const dig = x => String(x == null ? '' : x).replace(/\D/g, '');
    const reclamados = new Set(((cliente.facultades && cliente.facultades.bloques) || []).flatMap(b => b.circuitos));
    const firmante = cuit => {
      const d = dig(cuit);
      return (cliente.firmantes || []).find(f => (f.cuit && dig(f.cuit) === d) || (!f.cuit && f.dni && d.length === 11 && d.slice(2, 10) === String(f.dni).padStart(8, '0')));
    };
    const firmaSolo = cuit => { const f = firmante(cuit); return !!(f && f.uso && (f.uso.tipos || []).includes('INDIVIDUAL')); };
    const deFirmante = cuit => {
      const d = dig(cuit);
      const bs = bloques.filter(b => b.ids.some(x => x === d || (x.length <= 8 && d.length === 11 && d.slice(2, 10) === x.padStart(8, '0'))));
      // Un solo bloque sin CUIT/DNI legibles: es de todos los firmantes.
      return bs.length || bloques.length > 1 || bloques[0].ids.length ? bs : bloques;
    };
    const notas = [];
    lista.forEach(r => {
      if (!Array.isArray(r.circuitos) || !r.circuitos.length) return;
      const part = r._participantes || [];
      if (!part.length || (delResumen && delResumen.has(r))) return;
      const grupos = r.grupos || [];
      const unaFirma = r.tipo === 'Individual' || (r.quorum === 1 && (r.tipo === 'ConjuntaIndistinta' || grupos.length === 1));
      const combo = grupos.length === 1 && r.quorum === 2 ? [grupos[0], grupos[0]] : r.tipo === 'Conjunta' && r.quorum === 1 && grupos.length === 2 ? grupos.slice().sort() : null;
      const conSuUso = !unaFirma || part.every(firmaSolo);
      const vale = it => (it.valor === 'x' && conSuUso) || (it.valor === 'individual' && unaFirma) || (it.valor === 'combo' && combo && it.combo.join('+') === combo.join('+'));
      // Operaciones que valen para todos los firmantes de la regla (por operación: la misma X en la tabla de cada uno).
      let comun = null;
      for (const p of part) {
        const m = new Map(deFirmante(p).flatMap(b => b.items.filter(vale).map(it => [it.operacion, it])));
        comun = comun ? new Map([...comun].filter(([op]) => m.has(op))) : m;
        if (!comun.size) return;
      }
      const tiene = new Set(r.circuitos);
      // Las X completan una regla general, no una que el poder dio para algo puntual: la regla ya tiene que traer al menos la
      // mitad de las operaciones marcadas con X (Ledesma D+D y B+D, solo transferencias y banca electrónica, quedan como están).
      const equis = [...comun.values()].filter(it => it.valor === 'x');
      const general = equis.filter(it => it.circuitos.some(c => tiene.has(c))).length * 2 >= equis.length;
      const nuevos = [...new Set([...comun.values()].filter(it => it.valor !== 'x' || general).flatMap(it => it.circuitos))]
        .filter(c => !tiene.has(c) && !reclamados.has(c)).sort();
      if (!nuevos.length) return;
      r.circuitos = [...new Set(r.circuitos.concat(nuevos))].sort();
      notas.push(`${r.descripcion}: se agregan ${nuevos.join(', ')} (marcadas en la grilla de operaciones del resumen; el poder no las nombra para esta firma).`);
    });
    return notas;
  }

  // ------------------------------------------------------------ COMPLETAR CON EL JSON DEL SISTEMA
  // Las facultades del bastanteo de Complif son el mínimo de cada regla; el JSON cargado en el sistema (referencia) puede traer
  // en la misma regla facultades que el poder no nombra (cargadas por el operador) o tener de menos. Se agregan a cada regla las
  // que la regla equivalente del sistema tiene y la nuestra no; nunca se saca nada. Regla equivalente: la misma firma (una firma
  // / conjunta de cada grupo / N firmas del grupo), el mismo quórum, las mismas personas (por DNI, sin importar la letra del
  // grupo) y el mismo tope (o los dos sin tope). Devuelve los avisos; las reglas del sistema sin equivalente se informan.
  function completarConReferencia(reglas, apoderados, referencia) {
    if (!referencia || !Array.isArray(referencia.reglasFirma)) return [];
    const dni = x => { const d = String(x == null ? '' : x).replace(/\D/g, ''); return d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d.replace(/^0+/, ''); };
    const idDe = a => dni(a.cuitCuil != null ? a.cuitCuil : a.numero_de_identificacion);
    const personas = (r, apods) => {
      if (r.tipo === 'Individual') return new Set((r.firmantes || []).map(dni).filter(Boolean));
      return new Set((apods || []).filter(a => (a.grupos || []).some(g => (r.grupos || []).includes(g))).map(idDe).filter(Boolean));
    };
    // Conjunta de un solo grupo y ConjuntaIndistinta de un solo grupo son la misma firma.
    const forma = r => (r.tipo === 'Individual' ? 'I' : r.tipo === 'Conjunta' && (r.grupos || []).length > 1 ? 'C' : 'CI');
    const enRef = new Set(referencia.apoderados.map(idDe));
    // Se comparan solo las personas que están en los dos JSON (una persona que el sistema tiene y el bastanteo no, o al revés, no
    // impide reconocer la regla).
    const enMio = new Set((apoderados || []).map(idDe));
    const mismaGente = (a, b) => { const x = [...a].filter(d => enRef.has(d)), y = [...b].filter(d => enMio.has(d)); return x.length > 0 && x.length === y.length && x.every(d => b.has(d)); };
    const mismoTope = (a, b) => (a.monto == null && b.monto == null) || (a.monto != null && b.monto != null && a.moneda === b.moneda && Math.abs(Number(a.monto) - Number(b.monto)) < 1);
    const notas = [], usadas = new Set();
    const ref = referencia.reglasFirma.map(r => ({ r, gente: personas(r, referencia.apoderados) }));
    reglas.forEach(r => {
      if (!Array.isArray(r.circuitos) || !r.circuitos.length) return;
      const gente = personas(r, apoderados);
      // De una sola firma: cada persona firma sola, así que la regla del sistema vale para cualquier parte de su gente (el sistema
      // tiene un grupo A con todos y nosotros A y B separados por facultades: las dos se completan con la del A del sistema).
      const sola = x => x.tipo === 'Individual' || (Number(x.quorum) === 1 && forma(x) === 'CI');
      const enParte = (a, b) => { const x = [...a].filter(d => enRef.has(d)); return x.length > 0 && x.every(d => b.has(d)); };
      const par = ref.filter(x => Number(x.r.quorum) === Number(r.quorum) && mismoTope(x.r, r) &&
        (sola(r) && sola(x.r) ? enParte(gente, x.gente) : forma(x.r) === forma(r) && mismaGente(gente, x.gente)));
      if (!par.length) return;
      par.forEach(x => usadas.add(x.r));
      const tiene = new Set(r.circuitos);
      const nuevos = [...new Set(par.flatMap(x => x.r.circuitos || []))].filter(c => !tiene.has(c)).sort();
      if (!nuevos.length) return;
      r.circuitos = [...tiene, ...nuevos].sort();
      notas.push(`${r.descripcion}: se agregan ${nuevos.join(', ')} (están en la misma regla del JSON del sistema y no en el poder).`);
    });
    referencia.reglasFirma.filter(r => !usadas.has(r)).forEach(r => notas.push(`La regla del sistema ${r.tipo} [${(r.grupos || []).join(', ')}] quórum ${r.quorum}${r.monto ? ` hasta ${r.moneda} ${Number(r.monto).toLocaleString('es-AR')}` : ''} no tiene una regla igual en el bastanteo: sus facultades no se agregaron (revisar a mano).`));
    return notas;
  }

  // ------------------------------------------------------------ CONTROL POR FACULTAD
  // Algunos resúmenes no dan el uso de firma por firmante sino por facultad: un bloque de notas con el título de la facultad
  // ("PRÉSTAMOS:") y debajo las firmas que la ejercen ("B+B; B+C; B+D H/ USD 30.000.000", "B INDISTINTA", "LOBIANCO INDIVIDUAL
  // H/ USD 100.000"). Se lee ese bloque y se controla, facultad por facultad, contra las reglas del JSON de bastanteo.
  const RE_COTIZ = /\bcot\.?\s*(?:dolar|usd)[^=]*=\s*\$\s*([\d.,]+)/i;
  const numeroDeTexto = s => Number(String(s).replace(/\.(?=\d{3}\b)/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '')) || null;
  // Circuitos de una facultad por su título: tabla de frases de los poderes + frases propias de los títulos de un resumen.
  const FRASES_TITULO = [
    [/cobrar y percibir/, ['cobrar_cheques', 'percibir_importes_de_creditos']],
    [/fideicomis/, ['celebrar_contratos_fideicomiso']],
    [/plazos? fijos?|inversiones? financieras?/, ['constituir_plazo_fijo']],
    [/\bfci\b|fondos? comunes?/, ['constituir_plazo_fijo']],
  ];
  function circuitosDeTitulo(titulo) {
    const n = normalizar(titulo);
    const claves = [...new Set(FRASES_FACULTADES.concat(FRASES_TITULO).filter(([re]) => re.test(n)).flatMap(([, ks]) => ks))];
    return [...new Set(claves.flatMap(k => (CIRCUITO_DE_CLAVE[k] ? circuitosConGemelos(CIRCUITO_DE_CLAVE[k]) : [])))].sort();
  }
  // Una línea del bloque → firmas que nombra y su límite. "B+B; B+C H/ USD 30.000.000" → combos [B+B, B+C], límite USD 30000000.
  function clausulaDeFacultad(texto) {
    const t = String(texto).toUpperCase().replace(/\s+/g, ' ').trim();
    const m = t.match(/(?:\bH\s*\/|\bHASTA\b)\s*(?:LA SUMA DE\s*)?(U\$S|USD|US\$|\$)?\s*([\d.,]*\d)/);
    const limite = m ? { monto: numeroDeTexto(m[2]), moneda: /USD|U\$S|US\$/.test(m[1] || '') ? 'USD' : 'ARS' } : null;
    const sinLim = m ? t.slice(0, m.index) : t;
    const combos = [...new Set((sinLim.match(/\b[A-Z]\s*\+\s*[A-Z]\b/g) || []).map(c => c.replace(/\s/g, '').split('+').sort().join('+')))];
    const individuales = [...new Set([...sinLim.matchAll(/\b([A-Z])\s+(?:INDISTINTA|INDIVIDUAL)\b/g)].map(x => x[1]))];
    const personas = [];
    const pi = sinLim.match(/^([A-ZÁÉÍÓÚÑ ,.]+?)\s+(?:INDIVIDUAL|INDISTINTA)\b/);
    if (pi && !individuales.length) pi[1].split(/\s+(?:O|Y|E)\s+|,/).map(x => x.trim()).filter(Boolean).forEach(x => personas.push(x));
    return { texto: String(texto).replace(/\s+/g, ' ').trim(), combos, individuales, personas, limite };
  }
  function bloquesDelResumen(hojas) {
    const bloques = []; let cotizacion = null;
    (hojas || []).forEach(h => {
      const t = h.filas || [];
      t.forEach((fila, i) => (fila || []).forEach((c, k) => {
        if (typeof c !== 'string') return;
        const tit = c.replace(/\s+/g, ' ').trim();
        if (tit.length < 6 || !/:$/.test(tit) || tit !== tit.toUpperCase() || !circuitosDeTitulo(tit).length && !/operaciones bancarias/.test(normalizar(tit))) return;
        const clausulas = [];
        for (const g of t.slice(i + 1)) {
          const x = (g || [])[k];
          if (typeof x !== 'string' || !x.trim()) break;
          if (/:\s*$/.test(x.trim()) && x.trim() === x.trim().toUpperCase()) break;
          if (/cotizaci|\bcot\.?\s*dolar/i.test(x)) break;
          const cl = clausulaDeFacultad(x);
          if (cl.combos.length || cl.individuales.length || cl.personas.length || cl.limite) clausulas.push(cl);
        }
        if (clausulas.length) bloques.push({ titulo: tit.replace(/:$/, ''), circuitos: circuitosDeTitulo(tit), clausulas });
      }));
      t.forEach(fila => (fila || []).forEach(c => { if (!cotizacion && typeof c === 'string') { const m = c.match(RE_COTIZ); if (m) cotizacion = numeroDeTexto(m[1]); } }));
    });
    return { bloques, cotizacion };
  }
  const montoIgualResumen = (r, lim, tc) => {
    if (!lim) return r.monto == null;
    const u = r.monto == null ? null : r.moneda === 'USD' ? r.monto : (tc && r.moneda === 'ARS' ? r.monto / tc : null);
    const e = lim.moneda === 'USD' ? lim.monto : (tc ? lim.monto / tc : null);
    return u != null && e != null && Math.abs(u - e) <= Math.max(1, e * 0.01);
  };
  const grupoDePersonaEn = apoderados => nom => {
    const pal = normalizar(nom).split(' ').filter(w => w.length > 1);
    const a = (apoderados || []).find(x => pal.length && pal.every(w => normalizar(`${x.nombre} ${x.apellido}`).split(' ').includes(w)));
    return a ? (a.grupos || [])[0] : null;
  };
  // Firmas que pide una cláusula del resumen, cada una con la función que dice si una regla del JSON la cumple (sin mirar el monto).
  function pedidasDeClausula(cl, grupoDePersona) {
    const pedidas = [];
    cl.combos.forEach(c => pedidas.push({ etq: c, buscar: r => { const [a, z] = c.split('+'); const gs = r.grupos || []; return a === z ? r.tipo === 'ConjuntaIndistinta' && r.quorum >= 2 && gs.includes(a) : r.tipo === 'Conjunta' && gs.includes(a) && gs.includes(z); } }));
    cl.individuales.forEach(g => pedidas.push({ etq: `${g} individual`, buscar: r => r.quorum === 1 && r.tipo !== 'Conjunta' && (r.grupos || []).includes(g) }));
    cl.personas.forEach(p => { const g = grupoDePersona(p); pedidas.push({ etq: `${p} individual`, buscar: r => r.quorum === 1 && r.tipo !== 'Conjunta' && (g ? (r.grupos || []).includes(g) : (r.firmantes || []).length > 0) }); });
    if (!pedidas.length) pedidas.push({ etq: cl.texto, buscar: () => false });
    return pedidas;
  }
  // El resumen da los límites por facultad: una regla con monto que coincide con una cláusula del resumen (firma y límite) ejerce solo
  // las facultades de ese bloque. Las reglas que el resumen no nombra quedan como están (el control por facultad las marca).
  function restringirPorFacultadesDelResumen(lista, cliente, apoderados, tc, delResumen) {
    const info = cliente && cliente.facultades;
    if (!info || !info.bloques.length) return [];
    const cotiz = info.cotizacion || tc || null;
    const grupoDePersona = grupoDePersonaEn(apoderados);
    const reclamados = new Set(info.bloques.flatMap(b => b.circuitos));
    const notas = [];
    lista.forEach(r => {
      if (!Array.isArray(r.circuitos)) return;
      const permitidos = new Set();
      let coincide = false;
      info.bloques.forEach(b => b.clausulas.forEach(cl => {
        if (!pedidasDeClausula(cl, grupoDePersona).some(p => p.buscar(r)) || !montoIgualResumen(r, cl.limite, cotiz)) return;
        coincide = true;
        (b.circuitos.length ? b.circuitos : r.circuitos.filter(c => !reclamados.has(c))).forEach(c => permitidos.add(c));
      }));
      if (!coincide) return;
      if (delResumen) delResumen.add(r);
      const antes = r.circuitos.length;
      r.circuitos = r.circuitos.filter(c => permitidos.has(c));
      if (r.circuitos.length < antes) notas.push(`${r.descripcion}: solo las facultades del resumen con ese límite (${r.circuitos.length} de ${antes} circuitos).`);
    });
    return notas;
  }
  // Una regla con tope no aporta nada si otra con la misma firma y el mismo vencimiento tiene un tope mayor (o ninguno) y todas sus
  // facultades (el circuito gemelo cuenta como el principal): se descarta quitándole todos los circuitos (lo filtra quien llama).
  function quitarDominadas(lista) {
    const mismaFirma = (x, y) => x.tipo === y.tipo && x.quorum === y.quorum && JSON.stringify(x.grupos || []) === JSON.stringify(y.grupos || []) && JSON.stringify(x.firmantes || []) === JSON.stringify(y.firmantes || []) && (x._vto || '') === (y._vto || '');
    const mayorTope = (g, x) => g.monto == null ? x.monto != null : (x.monto != null && g.moneda === x.moneda && g.monto > x.monto);
    const norm = r => new Set(circuitosNormales(r.circuitos));
    const notas = [];
    lista.filter(x => x.monto && Array.isArray(x.circuitos) && x.circuitos.length).forEach(x => {
      const cx = norm(x);
      if (!lista.some(g => g !== x && Array.isArray(g.circuitos) && g.circuitos.length && mismaFirma(g, x) && mayorTope(g, x) && [...cx].every(c => norm(g).has(c)))) return;
      notas.push(`Se descarta la regla ${x.descripcion.split(' · ')[0]} hasta ${x.moneda} ${x.monto.toLocaleString('es-AR')}: otra regla con la misma firma y las mismas facultades tiene un tope mayor.`);
      x.circuitos = [];
    });
    return notas;
  }
  // Compara cada cláusula del resumen con las reglas del JSON que ejercen esa facultad.
  // json: { apoderados, reglasFirma }. Devuelve [{ facultad, filas: [{ excel, bastanteo, ok, detalle }] }].
  function controlPorFacultad(json, cliente) {
    const info = cliente && cliente.facultades;
    if (!info || !info.bloques.length || !json) return [];
    const reglas = json.reglasFirma || [];
    const tc = info.cotizacion || null;
    const circDe = r => new Set((r.circuitos || []).map(c => (typeof c === 'string' ? c : c.circuito || c.codigo)));
    const montoIgual = (r, lim) => montoIgualResumen(r, lim, tc);
    const txtMonto = r => (r.monto == null ? 'sin límite' : `${r.moneda === 'USD' ? 'USD' : '$'} ${r.monto.toLocaleString('es-AR')}`);
    const grupoDePersona = grupoDePersonaEn(json.apoderados);
    // Facultades generales: los circuitos que no reclama ninguna otra facultad.
    const todos = new Set(reglas.flatMap(r => [...circDe(r)]));
    const reclamados = new Set(info.bloques.flatMap(b => b.circuitos));
    return info.bloques.map(b => {
      const circ = b.circuitos.length ? b.circuitos : [...todos].filter(c => !reclamados.has(c));
      const rs = reglas.filter(r => circ.some(c => circDe(r).has(c)));
      const usadas = new Set();
      const filas = [];
      b.clausulas.forEach(cl => {
        const pedidas = pedidasDeClausula(cl, grupoDePersona);
        pedidas.forEach(p => {
          const lim = cl.limite ? ` H/ ${cl.limite.moneda === 'USD' ? 'USD' : '$'} ${cl.limite.monto.toLocaleString('es-AR')}` : ' sin límite';
          const hallada = rs.find(r => p.buscar(r) && montoIgual(r, cl.limite));
          const mismaFirma = rs.filter(r => p.buscar(r));
          if (hallada) usadas.add(hallada);
          mismaFirma.forEach(r => { if (montoIgual(r, cl.limite)) usadas.add(r); });
          filas.push({ excel: p.etq + lim, bastanteo: hallada ? `${hallada.referencia}: ${txtMonto(hallada)}` : (mismaFirma.length ? mismaFirma.map(r => `${r.referencia}: ${txtMonto(r)}`).join(' · ') : 'no hay regla'), ok: !!hallada,
            detalle: hallada ? '' : mismaFirma.length ? 'la firma está pero con otro límite' : 'falta la regla de esta firma para esta facultad' });
        });
      });
      const sobran = rs.filter(r => !usadas.has(r));
      if (sobran.length) filas.push({ excel: '—', bastanteo: sobran.map(r => `${r.referencia} (${(r.grupos || []).join('+')}${r.quorum > 1 ? ' ×' + r.quorum : ''} ${txtMonto(r)})`).join(' · '), ok: false, detalle: 'reglas con esta facultad que el resumen no nombra para ella' });
      return { facultad: b.titulo, circuitos: circ, filas };
    });
  }

  const formatoCuit = c => { const d = String(c || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : (c || null); };
  // CUIT que contiene el DNI (posiciones 3 a 10): primero los firmantes de la planilla, después la lista extra.
  function cuitPorDni(dni, ...listas) {
    const d = String(dni || '').replace(/\D/g, '');
    if (!d) return '';
    const d8 = d.padStart(8, '0');
    for (const l of listas) {
      const c = (l || []).map(x => String(x.cuit || x).replace(/\D/g, '')).find(x => x.length === 11 && x.slice(2, 10) === d8);
      if (c) return c;
    }
    return '';
  }

  // CUIT/CUIL con dígito verificador válido (11 dígitos, módulo 11).
  function cuitValido(c) {
    const d = String(c || '').replace(/\D/g, '');
    if (d.length !== 11) return false;
    const s = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((t, k, i) => t + k * Number(d[i]), 0);
    const v = 11 - (s % 11);
    return (v === 11 ? 0 : v === 10 ? 9 : v) === Number(d[10]);
  }
  // CUIL de una persona en los documentos "Dorso de DNI" de Complif (raw_ocr_data.tax_id_number): el que contiene el DNI
  // y tiene verificador válido; primero los documentos aprobados. Si hay dos CUIL distintos, no se elige ninguno.
  function cuilDeDorsoDni(docs, dni) {
    const d8 = String(dni || '').replace(/\D/g, '').padStart(8, '0');
    const de = doc => String(((doc || {}).raw_ocr_data || {}).tax_id_number || '').replace(/\D/g, '');
    const ok = (docs || []).filter(x => /dorso de dni/i.test(x.type || '') && cuitValido(de(x)) && de(x).slice(2, 10) === d8);
    const aprobados = ok.filter(x => x.status === 'APPROVED');
    const cuils = [...new Set((aprobados.length ? aprobados : ok).map(de))];
    return cuils.length === 1 ? cuils[0] : '';
  }

  // Firmante de la planilla que corresponde a una persona del PDF: por el DNI dentro del CUIT y, si no, por el nombre
  // (mismas palabras en cualquier orden, sin acentos).
  function firmanteDe(persona, firmantes) {
    const lista = firmantes || [];
    const d8 = String(persona.dni || '').replace(/\D/g, '').padStart(8, '0');
    const porDni = persona.dni && lista.find(f => (f.dni && String(f.dni).padStart(8, '0') === d8)
      || (String(f.cuit || '').replace(/\D/g, '').length === 11 && String(f.cuit).replace(/\D/g, '').slice(2, 10) === d8));
    if (porDni) return porDni;
    const palabras = t => normalizar(t).split(' ').filter(Boolean).sort().join(' ');
    const n = palabras(persona.nombre_completo);
    if (!n) return null;
    const exacto = lista.find(f => palabras(f.nombre) === n);
    if (exacto) return exacto;
    // Nombre parecido (uno de los dos más corto o con una letra distinta): "Sandra Alejandra VELAZQUEZ" / "Sandra Velázquez",
    // "ANGEL REY LOPEZ (H)" / "Angel REY LOPEZ (Hijo)", "CANALE" / "CANALES". Solo si no tienen documentos distintos y hay
    // un único candidato.
    const doc = x => { const c = String(x.cuit || '').replace(/\D/g, ''); return x.dni ? String(x.dni).replace(/\D/g, '').padStart(8, '0') : c.length === 11 ? c.slice(2, 10) : ''; };
    const dp = doc(persona);
    const cands = lista.filter(f => { const df = doc(f); return !(dp && df && dp !== df) && nombresParecidos(persona.nombre_completo, f.nombre); });
    return cands.length === 1 ? cands[0] : null;
  }
  const NOMBRE_VACIAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'h', 'hijo', 'jr', 'vda', 'venezolana', 'venezolano', 'venez']);
  const palabrasNombre = t => normalizar(String(t || '').replace(/\([^)]*\)/g, ' ')).split(' ').filter(w => w.length > 1 && !NOMBRE_VACIAS.has(w)).map(w => (w === 'ma' ? 'maria' : w));
  function casiIgual(a, b) {
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
    // Distancia de edición ≤ 1.
    let i = 0, j = 0, dif = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++dif > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return dif + (a.length - i) + (b.length - j) <= 1;
  }
  function nombresParecidos(x, y) {
    let a = palabrasNombre(x), b = palabrasNombre(y);
    if (a.length > b.length) [a, b] = [b, a];
    if (a.length < 2) return false;
    return a.every(w => b.some(v => casiIgual(w, v))) && a.some(w => w.length >= 4 && b.includes(w));
  }
  // Revocatorias: un poder que revoca (alcance "revoke" de Complif, o el texto del poder: "revoca los poderes…") anula los
  // poderes anteriores de la empresa. Si solo revoca (no es nuevo ni complementario), tampoco otorga facultades.
  const TEXTO_REVOCA = /\brevoc(a|an|ando|ase)\s+(expresamente\s+|en todos sus t[eé]rminos\s+)?(el|los|todo|todos|la|las)\s+(poder|poderes|mandato)/i;
  function revocaPoder(p) {
    const a = p.alcance || {};
    if (a.revoke === true) return true;
    return (p.usos || []).some(u => TEXTO_REVOCA.test(`${u.descripcion || ''} ${u.limitaciones || ''}`));
  }
  // Alcance de una revocatoria:
  //  - parcial ("revocación parcial", "únicamente con respecto a: (i) Ariel IBACETA (DNI …)"): solo saca de los poderes
  //    anteriores a las personas que nombra (por DNI o por nombre) cerca de la palabra "revoca";
  //  - de un poder E-BANVAL / banca electrónica: anula solo los poderes anteriores de ese tipo;
  //  - si no: anula todos los poderes anteriores de la empresa.
  const RE_EBANVAL = /e[.\-\s]?banval|banca electr[oó]nica/i;
  const textoPoder = p => (p.usos || []).map(u => `${u.descripcion || ''} ${u.limitaciones || ''}`).join(' ');
  function textoRevocatorio(p) {
    const t = textoPoder(p);
    const partes = [];
    for (const m of t.matchAll(/revoc/gi)) partes.push(t.slice(Math.max(0, m.index - 80), m.index + 900));
    return partes.join(' ');
  }
  function nombradoEn(a, texto) {
    const digitos = texto.replace(/(\d)\.(?=\d{3}\b)/g, '$1');
    const dni = String(a.dni || '').replace(/\D/g, '').replace(/^0+/, '');
    if (dni.length >= 7 && new RegExp(`\\b0*${dni}\\b`).test(digitos)) return true;
    // El nombre completo tiene que estar junto en el texto (en cualquier orden): no vale juntar palabras sueltas de otras personas
    // ("Carlos Alberto GIL" y "Tomás HONIG" no nombran a Carlos Alberto HONIG; "julio" de una fecha no hace a Julio César Bruni).
    const ps = palabrasNombre(a.nombre_completo);
    if (ps.length < 2) return false;
    const tk = palabrasNombre(texto.replace(/\d/g, ' '));
    for (let i = 0; i + ps.length <= tk.length; i++) {
      const ventana = tk.slice(i, i + ps.length);
      if (ps.every(w => ventana.includes(w))) return true;
    }
    return false;
  }
  // Una revocatoria solo alcanza a los poderes de la misma empresa (Complif vincula poderes de varias empresas).
  function mismaEmpresa(a, b) {
    const ca = complifNumero(a.cuit_empresa), cb = complifNumero(b.cuit_empresa);
    if (ca.length === 11 && cb.length === 11) return ca === cb;
    const ra = razonClave(a.razon_social), rb = razonClave(b.razon_social);
    return !ra || !rb || ra === rb || razonParecida(ra, rb);
  }
  const otorga = p => (p.usos || []).some(u => u.tipo || String(u.descripcion || '').trim());
  // Poder complementario que incorpora apoderados a un grupo de un poder anterior ("es incorporada como integrante del
  // Grupo B … con las mismas facultades"): hereda los usos de firma del poder anterior en los que participa ese grupo.
  function heredarComplementarios(vigentes) {
    vigentes.forEach(p => {
      const a = p.alcance || {};
      if (!(a.complementary === true || /\bincorporad[oa]s?\b|\bse\s+incorpora|mismas\s+facultades/i.test(textoPoder(p)))) return;
      const gs = [...new Set(p.apoderados.map(x => letraGrupo(x.grupo)).filter(Boolean))];
      if (!gs.length) return;
      const vistas = new Set(p.usos.map(u => (u.tipo || '') + '|' + (u.combinaciones || []).join(',')));
      vigentes.filter(q => q !== p && !q.complementarioDe && mismaEmpresa(p, q) && q.fecha_emision && p.fecha_emision && q.fecha_emision < p.fecha_emision)
        .forEach(q => q.usos.forEach(u => {
          const toca = (u.combinaciones || []).some(c => c.split('+').some(x => gs.includes(x))) || (u.grupos || []).some(x => gs.includes(x));
          const k = (u.tipo || '') + '|' + (u.combinaciones || []).join(',');
          if (!toca || vistas.has(k)) return;
          vistas.add(k);
          p.usos.push(Object.assign({}, u, { heredadoDe: q.fecha_emision }));
        }));
      p.complementarioDe = true;
    });
  }
  // opciones.ignorar: claves (claveRevocatoria) de poderes cuya revocatoria no se aplica (excepción cargada a mano, por
  // ejemplo cuando Complif marca como revocatorio un poder que no lo es).
  // "Se revocan todos los poderes previamente otorgados a: 1) Fulano…" es una revocación de esas personas, no de todos los poderes.
  const RE_TODOS_PODERES = /todos\s+los\s+poderes(?!\s+(?:previamente\s+|anteriormente\s+)?(?:otorgados|conferidos)\s+(?:a|en\s+favor\s+de)\b)|la\s+totalidad|cualquier\s+poder|sin\s+excepci[oó]n/i;
  const claveRevocatoria = p => `${p.fecha_emision || ''}|${String(p.deed_number || '').replace(/\D/g, '')}`;
  // Fechas (dd/mm/aaaa) de los poderes que una revocatoria enumera ("revocar los poderes otorgados: 1- con fecha 18/05/1998 …").
  // Con tres o más fechas anteriores a la revocatoria es una lista: solo revoca los poderes de esas fechas.
  function fechasEnumeradas(r) {
    const t = textoPoder(r);
    const set = new Set();
    for (const m of t.matchAll(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\b/g)) {
      const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      if (!r.fecha_emision || iso < r.fecha_emision) set.add(iso);
    }
    return set.size >= 3 ? set : null;
  }
  function aplicarRevocatorias(poderes, opciones = {}) {
    const ignorar = new Set(opciones.ignorar || []);
    // Se puede volver a correr con otras excepciones: cada poder recupera los apoderados que tenía antes de las
    // revocaciones parciales.
    poderes.forEach(p => {
      if (!p._apoderadosOriginales) Object.defineProperty(p, '_apoderadosOriginales', { value: (p.apoderados || []).slice(), writable: true, enumerable: false });
      else p.apoderados = p._apoderadosOriginales.slice();
      if (p.mantenidoPese) p.mantenidoPese.length = 0;
    });
    const ignorados = poderes.filter(p => revocaPoder(p) && ignorar.has(claveRevocatoria(p)));
    const revocan = poderes.filter(p => revocaPoder(p) && !ignorar.has(claveRevocatoria(p)));
    // Poderes vencidos (vencimiento de Complif anterior a hoy): no se usan. Igual revocan a los anteriores.
    const hoy = claveDia(opciones.hoy || new Date());
    const vencido = p => !!(p.vencimiento && p.vencimiento < hoy);
    const sacarVencidos = (vigentes, anulados) => {
      vigentes.filter(vencido).forEach(p => anulados.push({ poder: p, vencido: true, motivo: `vencido el ${p.vencimiento.split('-').reverse().join('/')}` }));
      return vigentes.filter(p => !vencido(p));
    };
    if (!revocan.length) { const anulados = []; const vigentes = sacarVencidos(poderes.slice(), anulados); heredarComplementarios(vigentes); return { vigentes, anulados, quitados: [], avisos: [], revocan, ignorados }; }
    const anulados = [], quitados = [], avisos = [];
    const vigentes = poderes.filter(p => {
      for (const r of revocan) {
        if (r === p || !r.fecha_emision || !p.fecha_emision || !(p.fecha_emision < r.fecha_emision) || !mismaEmpresa(r, p)) continue;
        // Un poder que se remite al anterior como vigente ("quedan sometidos a … la Escritura Matriz N° 415 … mientras
        // subsista el Poder Matriz") lo complementa: no lo revoca.
        const tRev = textoPoder(r);
        if (/sometid[oa]s?\s+a|se\s+remite|por\s+reproducida|mientras\s+subsista|poder\s+matriz|escritura\s+matriz/i.test(tRev)
          && (!p.deed_number || new RegExp(`\\b${String(p.deed_number).replace(/\D/g, '')}\\b`).test(tRev) || /matriz/i.test(tRev))) continue;
        // Revocación estructurada de Complif ("revocations": escritura y fecha del poder revocado): si apunta a este poder, lo revoca
        // sin depender de que el texto del poder diga "revoca" (el poder que revoca y otorga a la vez no se leía como revocación).
        const enumeradas = fechasEnumeradas(r);
        // Una revocatoria que enumera los poderes por fecha no alcanza a un poder cuya fecha no está en la lista (aunque coincida el número de escritura).
        if (enumeradas && !enumeradas.has(p.fecha_emision)) continue;
        const dirigida = (r.revocaciones || []).filter(x => (x.deed && x.deed === String(p.deed_number || '').replace(/\D/g, '') && (!x.fecha || !p.fecha_emision || x.fecha === p.fecha_emision)) || (!x.deed && x.fecha && x.fecha === p.fecha_emision));
        // Revocatoria que solo lista personas (sin otorgar facultades) y no incluye a todos los apoderados de este poder:
        // aunque Complif la marque como "poder entero", revoca solo a las personas listadas (se resuelve más abajo).
        const soloListados = !(r.usos || []).some(u => u.tipo) && r.apoderados.length > 0 && p.apoderados.length > 0
          && p.apoderados.some(a => !r.apoderados.some(x => firmanteDe(x, [{ nombre: a.nombre_completo, dni: a.dni, cuit: a.cuit }])))
          && !RE_TODOS_PODERES.test(textoRevocatorio(r));
        if (soloListados && dirigida.some(x => x.alcance === 'WHOLE_POWER' || !x.agentes.length)) {
          const aSacar = p.apoderados.filter(a => r.apoderados.some(x => firmanteDe(x, [{ nombre: a.nombre_completo, dni: a.dni, cuit: a.cuit }])));
          aSacar.forEach(a => quitados.push({ apoderado: a, poder: p, revocante: r, motivo: `revocado por el poder del ${r.fecha_emision}` }));
          p.apoderados = p.apoderados.filter(a => !aSacar.includes(a));
          continue;
        }
        if (dirigida.length) {
          const entera = dirigida.some(x => x.alcance === 'WHOLE_POWER' || !x.agentes.length);
          if (entera) { anulados.push({ poder: p, revocante: r, motivo: `revocado por el poder del ${r.fecha_emision} (esc. ${r.deed_number || 's/n'})` }); return false; }
          const aSacar = p.apoderados.filter(a => dirigida.some(x => x.agentes.some(g => firmanteDe(g, [{ nombre: a.nombre_completo, dni: a.dni, cuit: a.cuit }]))));
          if (aSacar.length) {
            aSacar.forEach(a => quitados.push({ apoderado: a, poder: p, revocante: r, motivo: `revocado por el poder del ${r.fecha_emision}` }));
            p.apoderados = p.apoderados.filter(a => !aSacar.includes(a));
            if (!p.apoderados.length) { anulados.push({ poder: p, revocante: r, motivo: `revocación parcial del ${r.fecha_emision}: no le quedan apoderados` }); return false; }
          }
          continue;
        }
        // El revocante sin apoderados leídos (el OCR no los trajo): no se puede saber a quién designa, así que no deja a
        // los anteriores sin poder. Queda el aviso para revisarlo.
        if (!r.apoderados.length && (r.usos || []).some(u => u.tipo)) { if (!avisos.some(a => a.poder === r)) avisos.push({ poder: r, motivo: 'revoca los poderes anteriores, pero no trae apoderados (revisar el OCR): se mantienen los anteriores' }); continue; }
        const tr = textoRevocatorio(r);
        // Una revocación sin usos de firma que lista apoderados (Complif pone ahí a los revocados) es parcial: solo ellos.
        const listados = !otorga(r) && r.apoderados.length ? p.apoderados.filter(a => r.apoderados.some(x => firmanteDe(x, [{ nombre: a.nombre_completo, dni: a.dni, cuit: a.cuit }]))) : [];
        const nombrados = [...new Set(p.apoderados.filter(a => nombradoEn(a, tr)).concat(listados))];
        // Una revocatoria que solo lista a otras personas (Complif pone ahí a los revocados) y ninguna es apoderada de este poder
        // ("Los poderes otorgados a favor de Maximiliano CUNTO quedan sin efecto"): no lo toca, salvo que revoque todos los poderes.
        const todos = RE_TODOS_PODERES.test(tr);
        // Revocación sin apoderados leídos ni usos de firma que nombra a una persona con su DNI ("REVOCACIÓN de los poderes otorgados a
        // Diego Martín García Pettinari (DNI 24.496.713)"): es de esa persona; no anula los poderes de las demás.
        const revocaNombrados = !r.apoderados.length && !(r.usos || []).some(u => u.tipo) && /\bd\.?\s?n\.?\s?i\.?\b|\bc\.?\s?u\.?\s?i\.?\s?[lt]\b/i.test(tr) && !todos;
        const deOtros = !(r.usos || []).some(u => u.tipo) && (r.apoderados.length > 0 || revocaNombrados) && !listados.length && !nombrados.length && p.apoderados.length > 0 && !todos;
        if (deOtros) continue;
        const parcial = revocaNombrados || /parcial|[uú]nicamente\s+(con\s+)?respecto|s[oó]lo\s+(con\s+)?respecto|en\s+cuanto\s+a/i.test(tr) || listados.length > 0 || (nombrados.length && nombrados.length < p.apoderados.length);
        if (parcial) {
          if (!nombrados.length) continue;
          nombrados.forEach(a => quitados.push({ apoderado: a, poder: p, revocante: r, motivo: `revocado por el poder del ${r.fecha_emision}` }));
          p.apoderados = p.apoderados.filter(a => !nombrados.includes(a));
          if (!p.apoderados.length) { anulados.push({ poder: p, revocante: r, motivo: `revocación parcial del ${r.fecha_emision}: no le quedan apoderados` }); return false; }
          continue;
        }
        // Un poder posterior que Complif marca como revocatorio pero que otorga sus propias facultades reemplaza solo a las personas
        // que vuelve a listar (nombra de nuevo): a las que no menciona no las toca (revisión legal: siguen vigentes en su escritura).
        // Si no vuelve a listar a ninguna, el poder anterior sigue vigente; si lista a algunas, quedan las demás.
        // (Solo si el poder posterior no trae NINGUNA cláusula de revocación en su texto: "revoca", "deja sin efecto", "anula"… —sin contar
        // el "revocar autorizaciones de usuarios" de los poderes de banca electrónica—. Con una cláusula de revocación, el anterior queda revocado.)
        const sinBoiler = String(tr || '').replace(/revocar\s+(?:e\s+informar\s+)?(?:a\s+los\s+bancos\s+)?(?:las\s+)?(?:autorizaci\w+|funcionari\w+|usuari\w+|el\s+nombre)[^.;]*/gi, ' ').replace(/revocaci[oó]n\s+de\s+(?:las\s+)?autorizaci\w+/gi, ' ').replace(/anexo\s*8/gi, ' ');
        const clausulaRevoca = /revoc(?:a|an|ase|aci[oó]n|ados?|adas?|amos)\b|d[eé]j(?:a|an|ase|amos)\s+sin\s+efecto|sin\s+efecto|quedan?\s+sin\s+valor|anul(?:a|an|ase|aci[oó]n)\b|todos\s+los\s+poderes|la\s+totalidad|cualquier\s+poder|sin\s+excepci[oó]n|todo\s+poder/i.test(sinBoiler);
        if (otorga(r) && p.apoderados.length && !clausulaRevoca) {
          const relistados = p.apoderados.filter(a => r.apoderados.some(x => firmanteDe(x, [{ nombre: a.nombre_completo, dni: a.dni, cuit: a.cuit }])));
          if (relistados.length < p.apoderados.length) {
            if (!Object.getOwnPropertyDescriptor(p, 'mantenidoPese')) Object.defineProperty(p, 'mantenidoPese', { value: [], writable: true, enumerable: false });
            p.mantenidoPese.push(r);
            if (relistados.length) {
              relistados.forEach(a => quitados.push({ apoderado: a, poder: p, revocante: r, motivo: `reemplazado por el poder del ${r.fecha_emision}` }));
              p.apoderados = p.apoderados.filter(a => !relistados.includes(a));
            }
            if (!avisos.some(a => a.poder === p && a.revocante === r)) avisos.push({ poder: p, revocante: r, motivo: `el poder del ${r.fecha_emision} figura como revocatorio en Complif pero no menciona a todos los apoderados de este poder: se mantienen los no mencionados (revisar)` });
            continue;
          }
        }
        if (RE_EBANVAL.test(textoPoder(r)) && !RE_EBANVAL.test(textoPoder(p))) continue;
        anulados.push({ poder: p, revocante: r, motivo: `revocado por el poder del ${r.fecha_emision}` });
        return false;
      }
      const a = p.alcance || {};
      // Solo revoca (no tiene usos de firma propios): no otorga facultades. Si trae usos, otorga aunque Complif diga "new: false".
      if (revocaPoder(p) && !ignorar.has(claveRevocatoria(p)) && !otorga(p)) { anulados.push({ poder: p, motivo: 'revocatoria: no otorga facultades' }); return false; }
      return true;
    });
    const sinVencidos = sacarVencidos(vigentes, anulados);
    heredarComplementarios(sinVencidos);
    return { vigentes: sinVencidos, anulados, quitados, avisos, revocan, ignorados };
  }

  // Un firmante sin poder vigente que figuraba en un poder revocado (anulado entero o revocación parcial que lo quitó):
  // "figuraba en el poder del 2019-07-31 (esc. 132), revocado por el poder del 2024-12-17". revocados = { anulados, quitados }.
  function revocacionDe(f, revocados) {
    if (!revocados) return '';
    const etq = p => `${p.fecha_emision || 's/f'}${p.deed_number ? ' (esc. ' + p.deed_number + ')' : ''}`;
    const casos = [];
    (revocados.quitados || []).forEach(q => { if (q.apoderado && firmanteDe(q.apoderado, [f])) casos.push({ p: q.poder, motivo: q.motivo }); });
    (revocados.anulados || []).forEach(a => { if (a.poder && (a.poder.apoderados || []).some(x => firmanteDe(x, [f]))) casos.push({ p: a.poder, motivo: a.motivo }); });
    if (!casos.length) return '';
    casos.sort((x, y) => String(y.p.fecha_emision || '').localeCompare(String(x.p.fecha_emision || '')));
    // El más reciente: es el que lo dejó sin poder.
    return `figuraba en el poder del ${etq(casos[0].p)}, ${casos[0].motivo || 'revocado'}`;
  }

  // Firmantes de la planilla que no aparecen como apoderados en ningún poder.
  // Datos de los documentos onboardeados (acta de designación y estatuto de Complif, o del PDF) de un firmante de la planilla
  // que no figura en ningún poder: cargo, documento y de qué documento sale. Se toma el acta más reciente en la que aparece.
  function datosOnboarding(f, actas) {
    const l = [].concat(actas || []).filter(a => a && a.autoridades).sort((x, y) => String(y.fecha || '').localeCompare(String(x.fecha || '')));
    for (const a of l) {
      const au = a.autoridades.find(x => firmanteDe(x, [f]));
      if (au) return { nombre: au.nombre_completo, rol: au.rol || '', dni: au.dni || '', documento: a.estatuto ? 'Estatuto' : 'Acta de designación de autoridades', fecha: a.fecha || '', presidente: esPresidente(au.rol) };
    }
    return null;
  }
  const textoOnboarding = o => o ? `Figura en el ${o.documento}${o.fecha ? ' del ' + o.fecha : ''}${o.rol ? ' como ' + o.rol : ''}${o.dni ? ' (DNI ' + o.dni + ')' : ''}` : '';
  function firmantesSinPoder(poderes, firmantes) {
    // Un firmante repetido en la planilla (con CUIT y con DNI) cuenta como usado si cualquiera de sus renglones coincide.
    const aps = poderes.flatMap(p => p.apoderados);
    return (firmantes || []).filter(f => !aps.some(a => firmanteDe(a, [f])));
  }

  // Poder con apoderados en grupos con letra (A, B, C) y usos de firma que hablan de "Grupo 1 / Grupo 2" (Complif):
  // el 1 es la primera letra, el 2 la segunda… ("2 apoderados del GRUPO 1" = A+A). Si los apoderados ya tienen grupos
  // con número, no se toca.
  function alinearGruposNumerados(poder) {
    const letras = [...new Set((poder.apoderados || []).map(a => letraGrupo(a.grupo)).filter(Boolean))].sort();
    if (!letras.length || letras.some(l => /^\d+$/.test(l))) return poder.usos;
    const cambia = x => (/^\d+$/.test(x) && letras[Number(x) - 1] ? letras[Number(x) - 1] : x);
    const tieneNumeros = u => [u.grupo, ...(u.grupos || []), ...(u.combinaciones || []).flatMap(c => String(c).split('+'))].some(x => /^\d+$/.test(String(x || '')));
    return (poder.usos || []).map(u => (!tieneNumeros(u) ? u : Object.assign({}, u, {
      grupo: u.grupo ? cambia(String(u.grupo)) : u.grupo,
      grupos: u.grupos ? u.grupos.map(x => cambia(String(x))) : u.grupos,
      combinaciones: u.combinaciones ? [...new Set(u.combinaciones.map(c => String(c).split('+').map(cambia).sort().join('+')))] : u.combinaciones,
    })));
  }

  // Arma el JSON de un poder. edicion: { deed_number, board_resolution_power_attorney, power_attorney_type, cuits: {dni: cuit} }.
  // Poder complementario: Complif lo marca (complementary) o el texto dice que incorpora personas "con las mismas facultades".
  const esComplementario = p => !!(p && ((p.alcance && p.alcance.complementary === true) || /\bincorporad[oa]s?\b|\bse\s+incorpora|mismas\s+facultades/i.test(textoPoder(p))));
  // DNI (7-8 dígitos) de un CUIT/CUIL de 11 dígitos o de un DNI: sirve para cruzar personas entre fuentes.
  const dniDeCuit = x => { const d = String(x == null ? '' : x).replace(/\D/g, ''); return d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d.replace(/^0+/, ''); };
  // El CUIT/CUIL tiene que contener el DNI (posiciones 3 a 10). Si el CUIT de una fuente es de otra persona, no se usa para este DNI.
  const cuitCoincideConDni = (cuit, dni) => { const c = String(cuit || '').replace(/\D/g, ''), d = String(dni || '').replace(/\D/g, ''); return !d || c.length !== 11 || c.slice(2, 10) === d.padStart(8, '0'); };
  function jsonPoder(poder, cliente, edicion = {}) {
    const cuits = edicion.cuits || {};
    const firmantes = cliente && cliente.firmantes && cliente.firmantes.length ? cliente.firmantes : null;
    const ident = (dni, persona) => {
      const f = firmantes && persona ? firmanteDe(persona, firmantes) : null;
      const c = cuits[dni] || [f && f.cuit, persona && persona.cuit].find(x => x && cuitCoincideConDni(x, dni)) || cuitPorDni(dni, firmantes);
      return c ? Number(String(c).replace(/\D/g, '')) : (dni ? Number(dni) : null);
    };
    // Con planilla: solo van los apoderados que están en ella.
    // (edicion.todosApoderados: van todos los del poder, también los que no están en la planilla.)
    let apoderados = firmantes && !edicion.todosApoderados ? poder.apoderados.filter(a => firmanteDe(a, firmantes)) : poder.apoderados;
    // edicion.soloDnis: solo las personas que ya están cargadas en el sistema (JSON de referencia), por DNI.
    if (edicion.soloDnis) apoderados = apoderados.filter(a => edicion.soloDnis.has(dniDeCuit(a.dni)));
    const marcas = (cliente && cliente.marcas) || {};
    const json = {
      deed_number: edicion.deed_number || null,
      incorporation_date: null,
      incorporation_resolution_number: null,
      board_resolution_power_attorney: edicion.board_resolution_power_attorney || null,
      power_attorney_type: edicion.power_attorney_type || 'Poder Especial para Operaciones Bancarias',
      power_attorney_scope: Object.assign({ new: true, revoke: false, complementary: false }, edicion.scope || {}),
      fecha_emision: poder.fecha_emision || null,
      razon_social: poder.razon_social || null,
      cuit_empresa: formatoCuit(poder.cuit_empresa),
      otorgante: { numero_de_identificacion: ident(poder.otorgante.dni), nombre_completo: poder.otorgante.nombre_completo || null, fecha_nacimiento: poder.otorgante.fecha_nacimiento || null },
      apoderados: apoderados.map(a => ({ numero_de_identificacion: ident(a.dni, a), nombre_completo: a.nombre_completo, grupo: a.grupo || null })),
      estructuras_de_firma: alinearGruposNumerados(poder).map((u, n) => Object.defineProperty((() => {
        const ed = (edicion.facultades || [])[n] || {};
        // Si el uso es de un grupo y el poder asigna grupos, el uso vale solo para los apoderados de ese grupo.
        const comb = expandirComodines(u.combinaciones && u.combinaciones.length ? u.combinaciones : combinacionesPorGrupos(u, poder.apoderados), poder.apoderados);
        const conComodin = (u.combinaciones || []).some(c => /[*?]/.test(c));
        // Grupos del uso: los que nombra y también los de sus combinaciones ("A+A, A+B" con grupo A también es del B).
        const gruposUso = conComodin ? [] : [...new Set((u.grupos && u.grupos.length ? u.grupos : u.grupo ? [u.grupo] : [])
          .concat((u.combinaciones || []).flatMap(c => String(c).split('+'))).filter(Boolean))];
        // Si ningún apoderado del poder tiene una letra (grupos escritos como descripción), el uso vale para todos.
        const mapea = gruposUso.length && poder.apoderados.some(a => letraGrupo(a.grupo));
        const delUso = mapea ? apoderados.filter(a => gruposUso.includes(letraGrupo(a.grupo))) : apoderados;
        return {
          grupo: u.grupo || null,
          combinaciones: comb && comb.length ? comb : null,
          con_presidente: u.conPresidente || undefined,
          apoderados: delUso.map(a => ident(a.dni, a)),
          tipo_de_firma: u.tipo || null,
          estructura_de_firma: u.descripcion || null,
          firma_individual: /INDIVIDUAL|INDISTINTA/.test(u.tipo),
          firma_conjunta: /CONJUNTA/.test(u.tipo),
          facultades: Object.fromEntries(BASTANTEO_CLAVES.map(k => [k, k in ed ? !!ed[k] : k in u.facultades ? u.facultades[k] : !!marcas[k]])),
          limitaciones: u.limitaciones || null,
          limite_de_operacion: null,
        };
      })(), 'vencimiento', { value: poder.vencimiento || null, enumerable: false })),
    };
    // Poder anterior que sigue vigente pese a un poder posterior marcado como revocatorio que no menciona a todos sus apoderados.
    Object.defineProperty(json, 'mantenidoPese', { value: (poder.mantenidoPese || []).map(r => `${r.fecha_emision || 's/f'}${r.deed_number ? ' (esc. ' + r.deed_number + ')' : ''}`), enumerable: false });
    // Poder complementario (incorpora personas a grupos de un poder anterior): sus usos de firma valen para todo el grupo.
    Object.defineProperty(json, 'complementario', { value: esComplementario(poder), enumerable: false });
    Object.defineProperty(json, 'origenActa', { value: !!(poder.porActa || poder.porFirmanteD), enumerable: false });
    return json;
  }

  // Un solo JSON con todos los poderes: cada apoderado junta sus facultades (si tiene varios poderes con el mismo tipo de
  // firma, vale lo que le dé cualquiera de ellos). Si el poder asigna un grupo al apoderado, se respeta; si no, los
  // apoderados con el mismo tipo de firma y las mismas facultades van al mismo grupo (A, B, C…, sin repetir los que ya
  // traen los poderes). Hay una estructura de firma por grupo. jsons = los JSON de cada poder (ya revisados).
  // Letra de grupo de un apoderado: "A", "b", "Grupo C" → "A"/"B"/"C"; una descripción ("Grupo Aeromar") → ''.
  // También "CATEGORÍA A", "CLASE B", "TIPO DE FIRMA C", "GRUPO DE FIRMAS CLASE A", "GRUPO II - CONJUNTA",
  // "GRUPO A - APODERADO AUTORIZADOR". Con dos rótulos ("GRUPO 1 - CATEGORIA A") o "CLASE A DE LIQUIDACIONES" (distinta de
  // "CLASE A DE PATRIMONIO") no hay una sola letra: queda como descripción.
  function letraGrupo(g) {
    const t = String(g == null ? '' : g).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/^ESQUEMA GENERICO\s*-\s*/, '');
    const m = t.match(/^(?:(?:GRUPO(?:\s+DE\s+FIRMAS?)?|CLASE|CATEGORIA|TIPO(?:\s+DE\s+FIRMA)?|FIRMA)\s+)*([A-Z0-9]{1,2}|I{3}|VI{2,3})(?:\s*[-–(:]\s*(.*))?$/);
    if (!m || (m[2] && /\b(GRUPO|CLASE|CATEGORIA|TIPO)\s+[A-Z0-9]{1,3}\b/.test(m[2]))) return '';
    return m[1];
  }
  // Firma conjunta que no nombra grupos ("Dos apoderados conjuntamente", "con otro apoderado", "dos de distinta
  // clase"): las combinaciones salen de los grupos que el poder les da a sus apoderados.
  // Combinaciones con comodín ("A+*" = A con uno de cualquier otro grupo; "?" = de cualquier grupo): se completan con
  // los grupos que el poder les da a sus apoderados.
  function expandirComodines(combos, apoderados) {
    if (!combos || !combos.some(c => /[*?]/.test(c))) return combos;
    const gs = [...new Set((apoderados || []).map(a => letraGrupo(a.grupo)).filter(Boolean))].sort();
    const out = new Set();
    combos.forEach(c => {
      let r = [[]];
      c.split('+').forEach(x => {
        r = r.flatMap(p => (x === '*' || x === '?' ? gs.filter(g => x === '?' || !p.includes(g)) : [x]).map(g => [...p, g]));
      });
      // "*" también tiene que ser distinto de los grupos fijos que vienen después.
      r.filter(p => c.split('+').every((x, i) => x !== '*' || p.filter((y, j) => j !== i && y === p[i]).length === 0)).forEach(p => out.add(p.slice().sort().join('+')));
    });
    return [...out].sort();
  }
  function combinacionesPorGrupos(u, apoderados) {
    if (!/CONJUNTA/.test(u.tipo || '')) return null;
    const gs = [...new Set((apoderados || []).map(a => letraGrupo(a.grupo)).filter(Boolean))].sort();
    if (!gs.length) return null;
    const d = String(u.descripcion || '');
    const n = Math.min(Math.max(cuantosDe(d) || 2, 2), 4);
    const distintos = /distint|diferente|otro grupo|de otra clase/i.test(d);
    const multis = (ls, k, desde = 0) => k === 0 ? [[]] : ls.slice(desde).flatMap((x, i) => multis(ls, k - 1, desde + i).map(r => [x, ...r]));
    const r = multis(gs, n).filter(c => !distintos || new Set(c).size === c.length).map(c => c.join('+'));
    return r.length && r.length <= 30 ? r : null;
  }
  const USO_RESTRINGIDO = /(\bs[oó]lo (para|a)\b|[uú]nicamente|exclusivamente|endoso para dep[oó]sito|e-?banval)/i;
  // Firma individual que solo habilita operaciones de bajo riesgo (depositar, cobrar, percibir, pedir saldos o chequeras, retirar valores): en un
  // poder con firma conjunta no es una regla de firma aparte, igual que la "restringida" por texto. Se mira por las facultades habilitadas, no solo
  // por las palabras del texto. "Endosar cheques" cuenta solo si el texto lo limita al depósito.
  const FAC_BAJO_RIESGO = new Set(['depositar_echeqs', 'depositar_valores_negociables', 'endosar_para_deposito', 'solicitar_chequeras', 'retirar_chequeras', 'solicitar_saldo_de_cuentas',
    'retirar_valores_negociables', 'acceder_caja_de_seguridad', 'cobrar_cheques', 'percibir_importes_de_creditos', 'constituir_plazo_fijo', 'retirar_cheques_rechazados']);
  const soloBajoRiesgo = e => {
    const ks = Object.keys(e.facultades || {}).filter(k => e.facultades[k]);
    const texto = `${e.estructura_de_firma || ''} ${e.limitaciones || ''}`;
    return ks.length > 0 && ks.every(k => FAC_BAJO_RIESGO.has(k) || (k === 'endosar_cheques' && /dep[oó]sito/i.test(texto)));
  };
  const usoRestringido = e => USO_RESTRINGIDO.test(`${e.estructura_de_firma || ''} ${e.limitaciones || ''}`) || soloBajoRiesgo(e);
  function jsonBastanteoUnico(jsons, cliente) {
    jsons = jsons.map(j => Object.defineProperty(Object.assign({}, j), 'origenActa', { value: !!j.origenActa, enumerable: false }));
    const letra = n => { let s = ''; n++; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
    const personas = new Map(); // id + tipo → datos
    // Uso individual de alcance restringido ("solo para endoso para depósito", "E-BANVAL") en un poder que tiene firma
    // conjunta: no es un grupo individual aparte; queda como limitación de la firma conjunta.
    const restringidas = [];
    jsons.forEach(j => {
      if (!j.estructuras_de_firma.some(e => e.firma_conjunta)) return;
      j.estructuras_de_firma = j.estructuras_de_firma.filter(e => {
        const r = e.firma_individual && !e.firma_conjunta && usoRestringido(e);
        if (r) restringidas.push(e.estructura_de_firma);
        return !r;
      });
    });
    jsons.forEach(j => j.estructuras_de_firma.forEach(e => (e.apoderados ? j.apoderados.filter(a => e.apoderados.includes(a.numero_de_identificacion)) : j.apoderados).forEach(a => {
      // Grupo del poder: un carácter ("A", "Grupo B"). Si es una descripción ("Grupo Aeromar"), cada descripción distinta
      // es un grupo propio con letra puesta por la página (como un poder sin asignación de grupos).
      const grupoPoder = letraGrupo(a.grupo) || e.grupo || '';
      const grupoDesc = !grupoPoder && a.grupo ? normalizar(a.grupo) : '';
      const k = a.numero_de_identificacion + '|' + (e.tipo_de_firma || '') + '|' + grupoPoder + '|' + grupoDesc;
      if (!personas.has(k)) personas.set(k, { apoderado: a, grupoPoder, grupoDesc, tipo: e.tipo_de_firma, deActa: !!j.origenActa, individual: e.firma_individual, conjunta: e.firma_conjunta,
        facultades: Object.fromEntries(BASTANTEO_CLAVES.map(c => [c, false])), limitaciones: new Set(), escrituras: new Set(), estructuras: new Set(), combinaciones: new Set() });
      const p = personas.get(k);
      if ((j.fecha_emision || '') > (p.fecha || '')) p.fecha = j.fecha_emision;
      // Solo las combinaciones donde aparece el grupo del apoderado (B en "A+A; A+B" → A+B).
      (e.combinaciones || []).filter(c => !grupoPoder || c.split('+').includes(grupoPoder)).forEach(c => p.combinaciones.add(c));
      if (e.con_presidente) p.conPresidente = true;
      BASTANTEO_CLAVES.forEach(c => { if (e.facultades[c]) p.facultades[c] = true; });
      if (e.limitaciones) p.limitaciones.add(e.limitaciones);
      if (j.deed_number) p.escrituras.add(String(j.deed_number));
      if (e.estructura_de_firma) p.estructuras.add(e.estructura_de_firma);
    })));
    // Una persona en varios grupos de los poderes (A, B, C…): vale la asignación del poder más reciente (por fecha de emisión;
    // si no la tiene, o hay empate, la primera letra) y se descartan las demás.
    const primera = new Map();
    // (La firma del presidente por el acta no compite con la del poder: se suma.)
    personas.forEach(p => {
      if (!p.grupoPoder || p.deActa) return;
      const id = p.apoderado.numero_de_identificacion, g = primera.get(id);
      if (!g || (p.fecha || '') > g.fecha || ((p.fecha || '') === g.fecha && p.grupoPoder < g.grupo)) primera.set(id, { grupo: p.grupoPoder, fecha: p.fecha || '' });
    });
    const descartados = {};
    personas.forEach((p, k) => {
      const id = p.apoderado.numero_de_identificacion;
      if (p.grupoPoder && !p.deActa && p.grupoPoder !== (primera.get(id) || {}).grupo) { (descartados[id] = descartados[id] || new Set()).add(p.grupoPoder); personas.delete(k); }
    });
    const grupos = new Map();
    // Con letras en la planilla del cliente, las letras de los poderes se renombran con las de la planilla: ahí los grupos sin letra
    // siguen armándose por facultades (con letra libre) y no se juntan en A.
    const conLetrasPlanilla = !!(cliente && (cliente.firmantes || []).some(f => f.uso && f.uso.grupo));
    personas.forEach(p => {
      // Sin letra en el poder (ni descripción de grupo): como en el sistema de VALO, todos van al grupo A, aunque sean de poderes
      // distintos y con facultades distintas (en los 74 bastanteos del sistema, 11 de 14 empresas con varios poderes sin letra los juntan en A;
      // los que quedan separados salen de la planilla del cliente).
      const k = p.grupoPoder ? 'G|' + p.grupoPoder + '|' + (p.tipo || '') : p.grupoDesc ? 'D|' + p.grupoDesc + '|' + (p.tipo || '')
        : conLetrasPlanilla ? (p.tipo || '') + '|' + BASTANTEO_CLAVES.map(c => (p.facultades[c] ? 1 : 0)).join('') : 'G|A|' + (p.tipo || '');
      if (!grupos.has(k)) grupos.set(k, { nombre: p.grupoPoder || (p.grupoDesc || conLetrasPlanilla ? '' : 'A'), tipo: p.tipo, individual: p.individual, conjunta: p.conjunta,
        facultades: Object.assign({}, p.facultades), personas: [], limitaciones: new Set(), escrituras: new Set(), combinaciones: new Set() });
      const g = grupos.get(k);
      // Grupo indicado por el poder: valen las facultades que tenga cualquiera de sus integrantes.
      BASTANTEO_CLAVES.forEach(c => { if (p.facultades[c]) g.facultades[c] = true; });
      g.personas.push(p);
      p.limitaciones.forEach(x => g.limitaciones.add(x));
      p.escrituras.forEach(x => g.escrituras.add(x));
      p.combinaciones.forEach(x => g.combinaciones.add(x));
      if (p.conPresidente) g.conPresidente = true;
    });
    const lista = [...grupos.values()].sort((a, b) => b.personas.length - a.personas.length);
    if (restringidas.length) lista.filter(g => g.conjunta).forEach(g => restringidas.forEach(x => g.limitaciones.add('Firma individual restringida (no es un grupo aparte): ' + x)));
    // Automático = ninguna de sus personas trae letra en el poder.
    lista.forEach(g => { if (g.personas.every(p => !p.grupoPoder) && !g.personas.some(p => p.grupoDesc)) g.auto = true; });
    const usados = new Set(lista.filter(g => g.nombre).map(g => g.nombre));
    let n = 0;
    lista.forEach(g => {
      if (!g.nombre) { while (usados.has(letra(n))) n++; g.nombre = letra(n); usados.add(g.nombre); g.auto = true; }
      g.grupo = g.nombre;
      g.personas.forEach(p => { p.grupo = g.grupo; });
    });
    // Un apoderado puede quedar en más de un grupo (por ejemplo, firma individual en uno y conjunta en otro).
    const apoderados = new Map();
    personas.forEach(p => {
      const id = p.apoderado.numero_de_identificacion;
      if (!apoderados.has(id)) apoderados.set(id, { numero_de_identificacion: id, nombre_completo: p.apoderado.nombre_completo, grupo: [] });
      apoderados.get(id).grupo.push(p.grupo);
    });
    const otorgantes = [...new Map(jsons.map(j => [j.otorgante.numero_de_identificacion, j.otorgante])).values()];
    const fechas = jsons.map(j => j.fecha_emision).filter(Boolean).sort();
    const nombres = g => g.personas.map(p => p.apoderado.nombre_completo).join(', ');
    // Combinaciones posibles con los apoderados que quedaron (B+B necesita dos del grupo B; B+C, uno de cada uno).
    const integrantes = {};
    // (Una letra puede tener un grupo individual y uno conjunto: se cuentan las personas de todos.)
    const porLetra = {};
    lista.forEach(g => g.personas.forEach(p => (porLetra[g.grupo] = porLetra[g.grupo] || new Set()).add(p.apoderado.numero_de_identificacion)));
    Object.keys(porLetra).forEach(l => { integrantes[l] = porLetra[l].size; });
    const posible = c => { const n = {}; c.split('+').forEach(x => { n[x] = (n[x] || 0) + 1; }); return Object.keys(n).every(x => (integrantes[x] || 0) >= n[x]); };
    // Poder sin grupos y firma conjunta ("dos cualesquiera de los apoderados"): dos del mismo grupo (armado por facultades).
    const totalApoderados = new Set(lista.flatMap(g => g.personas.map(p => p.apoderado.numero_de_identificacion))).size;
    // Con el presidente sin letra de grupo en el poder: la letra del grupo + D.
    lista.forEach(g => { if (g.conPresidente && ![...g.combinaciones].some(c => c.endsWith('+D'))) g.combinaciones.add([g.grupo, 'D'].sort().join('+')); });
    lista.forEach(g => { if (g.auto && g.conjunta && !g.combinaciones.size) g.combinaciones.add(g.grupo + '+' + g.grupo); });
    lista.forEach(g => {
      const t = [...g.combinaciones].sort();
      // Con grupos automáticos la combinación vale con cualquier otro apoderado del poder.
      const ok = c => (g.auto ? totalApoderados >= 2 : posible(c));
      g.combOk = t.filter(ok); g.combNo = t.filter(c => !ok(c));
    });
    const descGrupo = g => `Grupo ${g.grupo} - ${g.conjunta ? 'firma conjunta' : 'firma individual / indistinta'}` +
      (g.conjunta && g.combOk.length ? ' ' + g.combOk.join('; ') : '') + ` (${nombres(g)})`;
    return {
      deed_number: [...new Set(jsons.map(j => j.deed_number).filter(Boolean))].join(', ') || null,
      incorporation_date: null,
      incorporation_resolution_number: null,
      board_resolution_power_attorney: [...new Set(jsons.map(j => j.board_resolution_power_attorney).filter(Boolean))].join(', ') || null,
      power_attorney_type: [...new Set(jsons.map(j => j.power_attorney_type).filter(Boolean))].join(' / ') || null,
      power_attorney_scope: { new: true, revoke: false, complementary: false },
      fecha_emision: fechas.length ? fechas[fechas.length - 1] : null,
      razon_social: (cliente && cliente.cliente) || (jsons[0] && jsons[0].razon_social) || null,
      cuit_empresa: formatoCuit((cliente && cliente.cuit) || (jsons[0] && jsons[0].cuit_empresa)),
      otorgante: otorgantes.length === 1 ? otorgantes[0] : otorgantes,
      apoderados: [...apoderados.values()].map(a => Object.assign(a, { grupo: a.grupo.join(', ') }))
        .concat(((cliente && cliente.sinPoder) || []).filter(f => !apoderados.has(Number(f.cuit || f.dni))).map(f => ({ numero_de_identificacion: Number(f.cuit || f.dni || (f.onboarding && f.onboarding.dni) || 0) || null,
          nombre_completo: f.nombre, grupo: null, advertencia: 'Está en la planilla del cliente pero no figura en ningún poder' + (f.onboarding ? '. ' + textoOnboarding(f.onboarding) : ''),
          rol_en_documentos: f.onboarding ? (f.onboarding.rol || null) : undefined, documento_onboarding: f.onboarding ? f.onboarding.documento : undefined }))),
      estructuras_de_firma: lista.map(g => Object.defineProperty({
        grupo: g.grupo,
        tipo_de_firma: g.tipo || null,
        estructura_de_firma: descGrupo(g),
        combinaciones: g.combOk.length ? g.combOk : null,
        combinaciones_sin_firmantes: g.combNo.length ? g.combNo : undefined,
        firma_individual: !!g.individual,
        firma_conjunta: !!g.conjunta,
        apoderados: g.personas.map(p => p.apoderado.numero_de_identificacion),
        escrituras: [...g.escrituras],
        facultades: g.facultades,
        limitaciones: [...g.limitaciones].join(' | ') || null,
        limite_de_operacion: null,
      // Letra puesta por la página (el poder no asigna grupos): no se exporta en el JSON.
      }, 'grupoAutomatico', { value: !!g.auto, enumerable: false })),
      // Grupos que la persona tiene en otros poderes (descartados por la regla de la primera letra): el control los acepta.
      get otrosGrupos() { return descartados; },
      poderes: jsons.map(j => ({ deed_number: j.deed_number, fecha_emision: j.fecha_emision, razon_social: j.razon_social, cuit_empresa: j.cuit_empresa,
        power_attorney_type: j.power_attorney_type, board_resolution_power_attorney: j.board_resolution_power_attorney,
        apoderados: j.apoderados.map(a => a.numero_de_identificacion), estructuras: j.estructuras_de_firma.map(e => e.estructura_de_firma) })),
    };
  }

  // ------------------------------------------------------------ JSON DE BASTANTEO (formato 1.0: empresa / apoderados / reglasFirma)
  // Se arma desde el JSON único. Grupos: los que designa la planilla del cliente (letra del uso de firma del resumen,
  // "B CONJUNTA B+B; B+C"); con opciones.fuente = 'complif', los de los poderes (Complif / PDF). Sin letra en el poder, los
  // grupos ya vienen armados por agrupamiento (mismo tipo de firma y facultades). Reglas:
  // (Como en producción: en ConjuntaIndistinta el quorum es el total de firmas; en Conjunta, las firmas de cada grupo.)
  //  - firma individual de un grupo → ConjuntaIndistinta [A], quorum 1; de varios grupos ("A y/o B") → [A, B], quorum 1;
  //    de una persona sin grupo → Individual con su CUIT en firmantes, quorum 1 (no juega);
  //  - dos cualesquiera de un grupo (A+A) → ConjuntaIndistinta [A], quorum 2;
  //  - dos cualesquiera de varios grupos (A+A, A+B y B+B) → ConjuntaIndistinta [A, B], quorum 2;
  //  - uno de cada grupo (A+B) → Conjunta [A, B], quorum 1; A+A+B+B → Conjunta, quorum 2.
  // Circuitos = códigos del catálogo de cada facultad.
  const CIRCUITO_DE_CLAVE = Object.fromEntries(BASTANTEO_CATALOGO.map(c => [c[2], c[0]]));
  // Circuitos que el sistema de destino tiene con dos códigos (van los dos juntos).
  // FIRMAR_CHEQUES no es gemelo de ECHEQ_FIRMAR: en el sistema solo va con ECHEQ_FIRMAR en 47 de 112 reglas (en 41 de 65 empresas no está), así que no se agrega solo.
  const CIRCUITOS_GEMELOS = { TRF_ENTRE_CTAS_EMP: ['TRF_ENTRE_CUENTAS_EM'] };
  // Facultades que se dan junto con otra (circuitos distintos): en el bastanteo cargado en el sistema (74 empresas) la pre y la
  // posfinanciación de exportaciones van siempre juntas (66 de 66 reglas), y abrir / cerrar cuenta corriente va con abrir / cerrar
  // caja de ahorro ("abrir todo tipo de cuentas"; 115 de 122 y 114 de 119 reglas); y girar en descubierto con solicitar acuerdo en descubierto (93 de 108 reglas).
  const CIRCUITOS_ACOMPANANTES = { COMEX_PREFIN_EXPORT: ['COMEX_POSTFIN_EXPORT'], COMEX_POSTFIN_EXPORT: ['COMEX_PREFIN_EXPORT'], CC_ABRIR: ['CA_ABRIR'], CC_CERRAR: ['CA_CERRAR'], CC_GIRAR_DESC: ['CC_SOL_ACUERDO_DESC'] };
  const circuitosConGemelos = c => [c].concat(CIRCUITOS_GEMELOS[c] || [], CIRCUITOS_ACOMPANANTES[c] || []).flatMap(x => [x].concat(CIRCUITOS_GEMELOS[x] || []));
  const PARTICULAS_APELLIDO = /^(DE|DEL|LA|LAS|LOS|DI|DA|VAN|VON|MC|MAC|SAN|SANTA)$/;
  // Nombres de pila frecuentes: en "CARLOS MODESTO AGUIAR MARTINEZ" los primeros que son nombres van a nombre y el resto
  // (aunque sean dos palabras) a apellido.
  const NOMBRES_PILA = new Set(('adrian adriana agustin agustina alan alberto alejandra alejandro alfredo alicia ana andrea andres angel angela angeles ' +
    'anibal antonio ariel armando augusto aurora beatriz belen benjamin bernardo blanca bruno camila carina carla carlos carmen carolina catalina ' +
    'cecilia cesar claudia claudio clara constanza cristian cristina dalma damian daniel daniela dario david debora diana diego dolores domingo ' +
    'eduardo elena elias eliana elisa elsa emanuel emilia emiliano emilio enrique ernesto esteban estefania eugenia eugenio evangelina ezequiel ' +
    'fabian fabiana fabio facundo federico felipe fernanda fernando florencia francisco franco gabriel gabriela gaston gerardo german gisela ' +
    'gonzalo graciela guadalupe guillermo gustavo hector hernan horacio hugo ignacio ines irene isabel ismael ivan jaime javier jesus joaquin ' +
    'jorge jose josefina juan juana julia julian juliana julieta julio karina laura leandro leonardo leonel lorena lourdes lucas lucia luciana ' +
    'luciano lucila luis luisa lujan magdalena manuel marcela marcelo marcos marco margarita maria mariana mariano maricel marina mario marta ' +
    'martin martina matias mauricio maximiliano melisa mercedes micaela miguel milagros miriam modesto monica natalia nelson nicolas noelia norberto ' +
    'norma octavio omar oscar osvaldo pablo pamela patricia patricio paula paulina pedro pilar rafael ramiro ramon raquel raul ricardo roberto ' +
    'rocio rodolfo rodrigo rolando romina rosa rosana ruben sabrina salvador samuel sandra sandro santiago sebastian sergio silvia silvina ' +
    'sofia solange soledad sonia susana tatiana teresa tomas valentin valeria vanesa veronica vicente victor victoria virginia virignia walter ' +
    'yamila ximena martha marta oriana irena clotilde justo fortunato analia veronica estefania gisella nahuel thiago tobias bautista valentina').split(' '));
  const esNombrePila = w => NOMBRES_PILA.has(normalizar(w));
  // "BREA, RICARDO CESAR JOSE" → apellido BREA; sin coma, el apellido es la primera palabra (con "DE LA", "DEL"…).
  // otro: el mismo nombre en otro orden (la planilla suele traer "APELLIDO NOMBRE" y el poder "NOMBRE APELLIDO"): el
  // apellido son las últimas palabras de uno que son las primeras del otro.
  function separarNombre(completo, otro) {
    const t = String(completo || '').replace(/\s+/g, ' ').trim();
    if (!t) return { apellido: '', nombre: '', seguro: false };
    if (t.includes(',')) { const [a, ...n] = t.split(','); return { apellido: a.trim(), nombre: n.join(',').trim(), seguro: true }; }
    const p = t.split(' ');
    const o = String(otro || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    // El otro trae el apellido en mayúsculas ("Estefania DE ROSA"): esas palabras, juntas en este nombre, son el apellido.
    const may = w => /[A-ZÁÉÍÓÚÑ]{2}/.test(w) && w === w.toUpperCase();
    if (o.some(w => /[a-záéíóúñ]/.test(w)) && o.some(may)) {
      const ap = o.filter(may).map(normalizar).join(' ');
      for (let i = 0; i < p.length; i++) for (let k = p.length; k > i; k--) {
        if (p.slice(i, k).map(normalizar).join(' ') === ap && (i === 0 || k === p.length) && k - i < p.length)
          return { apellido: p.slice(i, k).join(' '), nombre: p.slice(0, i).concat(p.slice(k)).join(' '), seguro: true };
      }
    }
    if (o.length === p.length && normalizar(o.join(' ')) !== normalizar(t)) {
      for (let k = p.length - 1; k >= 1; k--) {
        const fin = p.slice(k).map(normalizar).join(' ');
        // (Si lo que queda como apellido son nombres de pila y el nombre no tiene ninguno, el orden es el otro.)
        if (normalizar(o.slice(0, p.length - k).join(' ')) === fin && !(p.slice(k).every(esNombrePila) && !p.slice(0, k).some(esNombrePila)))
          return { apellido: p.slice(k).join(' '), nombre: p.slice(0, k).join(' '), seguro: true };
      }
    }
    // "Eduardo Fortunato AMIRANTE": el apellido es lo que está en mayúsculas al final.
    const mayus = w => /[A-ZÁÉÍÓÚÑ]{2}/.test(w) && w === w.toUpperCase();
    if (p.some(w => !mayus(w) && /[a-záéíóúñ]/.test(w)) && mayus(p[p.length - 1])) {
      let i = p.length - 1;
      while (i > 0 && (mayus(p[i - 1]) || PARTICULAS_APELLIDO.test(p[i - 1].toUpperCase()))) i--;
      if (i > 0) return { apellido: p.slice(i).join(' '), nombre: p.slice(0, i).join(' '), seguro: true };
    }
    // Nombres de pila al principio ("ADRIÁN ALBERTO FANTÍN"): el resto es el apellido; al final ("ZAPATA JUAN CARLOS"):
    // lo de adelante es el apellido.
    let ini = 0;
    while (ini < p.length - 1 && esNombrePila(p[ini])) ini++;
    if (ini > 0) return { apellido: p.slice(ini).join(' '), nombre: p.slice(0, ini).join(' '), seguro: true };
    let fin = p.length;
    while (fin > 1 && esNombrePila(p[fin - 1])) fin--;
    if (fin < p.length) return { apellido: p.slice(0, fin).join(' '), nombre: p.slice(fin).join(' '), seguro: true };
    // "Sebastian Roig" (nombre y apellido en ese orden): el apellido es la última palabra (con "de la", "del"…).
    if (p.length > 1 && p.every(w => !mayus(w))) {
      let i = p.length - 1;
      while (i > 1 && PARTICULAS_APELLIDO.test(p[i - 1].toUpperCase())) i--;
      return { apellido: p.slice(i).join(' '), nombre: p.slice(0, i).join(' '), seguro: p.length === 2 };
    }
    let k = 0;
    while (k < p.length - 2 && PARTICULAS_APELLIDO.test(p[k].toUpperCase())) k++;
    return { apellido: p.slice(0, k + 1).join(' '), nombre: p.slice(k + 1).join(' '), seguro: p.length <= 1 };
  }
  // Reglas de negocio del sistema de destino: Conjunta / ConjuntaIndistinta con quorum entero > 0; ConjuntaIndistinta con
  // al menos 1 grupo; Conjunta con al menos 2; Individual con un firmante. Grupos y firmantes tienen que existir.
  function validarJsonBastanteo(j) {
    const errores = [];
    const grupos = new Set((j.apoderados || []).flatMap(a => a.grupos || []));
    const cuits = new Set((j.apoderados || []).map(a => a.cuitCuil));
    (j.reglasFirma || []).forEach(r => {
      const q = `${r.referencia} (${r.tipo})`;
      if (!['Individual', 'Conjunta', 'ConjuntaIndistinta'].includes(r.tipo)) errores.push(`${q}: tipo desconocido.`);
      if (/Conjunta/.test(r.tipo) && !(Number.isInteger(r.quorum) && r.quorum > 0)) errores.push(`${q}: el quorum tiene que ser un entero mayor a 0.`);
      if (r.tipo === 'ConjuntaIndistinta' && !(r.grupos || []).length) errores.push(`${q}: tiene que tener al menos 1 grupo.`);
      if (r.tipo === 'Conjunta' && (r.grupos || []).length < 2) errores.push(`${q}: tiene que tener al menos 2 grupos.`);
      if (r.tipo === 'Individual' && (r.firmantes || []).length !== 1) errores.push(`${q}: tiene que tener un firmante.`);
      (r.grupos || []).filter(g => !grupos.has(g)).forEach(g => errores.push(`${q}: el grupo ${g} no tiene apoderados.`));
      (r.firmantes || []).filter(c => !cuits.has(c)).forEach(c => errores.push(`${q}: el firmante ${c} no está entre los apoderados.`));
      if (!(r.circuitos || []).length) errores.push(`${q}: no tiene circuitos.`);
    });
    if (!(j.apoderados || []).length) errores.push('No hay apoderados.');
    (j.apoderados || []).filter(a => !a.cuitCuil).forEach(a => errores.push(`${a.apellido}, ${a.nombre}: sin CUIT/CUIL.`));
    (j.apoderados || []).filter(a => a.cuitCuil && String(a.cuitCuil).replace(/\D/g, '').length !== 11)
      .forEach(a => errores.push(`${a.apellido}, ${a.nombre}: tiene el DNI (${a.cuitCuil}) en lugar del CUIT/CUIL.`));
    return errores;
  }
  // Monto de una estructura de firma, leído del texto del poder ("en operaciones que no excedan la suma de U$S 500.000",
  // "hasta $ 10.000.000", "≤U$S500.000"): { monto, moneda }. "que excedan U$S 500.000" / "más de" es la regla para montos
  // mayores: no tiene tope (null). Sin monto en el texto: null.
  function montoDeTexto(texto) {
    const t = String(texto || '').replace(/\s+/g, ' ');
    const re = /(U\$S|U\$D|USD|US\$|D[OÓ]LARES|\$|ARS|PESOS)\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?(?!\d)|[\d][\d.]*(?:,\d{1,2})?)(\s*(?:MILLONES|MILL\.?))?/gi;
    let m;
    while ((m = re.exec(t))) {
      const antes = t.slice(Math.max(0, m.index - 70), m.index).toLowerCase();
      // "1,000,000" (comas de miles, como escribe a veces el OCR) vale un millón, no 1.
      let valor = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(m[2]) ? Number(m[2].replace(/,/g, '')) : Number(m[2].replace(/\./g, '').replace(',', '.'));
      if (m[3]) valor *= 1e6;
      if (!(valor > 0)) continue;
      const moneda = /\$/.test(m[1]) && !/U\$|US\$/i.test(m[1]) || /ARS|PESOS/i.test(m[1]) ? 'ARS' : 'USD';
      // Lo último que se dice antes del importe decide: "no excedan", "hasta", "≤" (tope) o "excedan", "más de", ">" (sin tope).
      const ultimo = (re2 => { let x, u = null; while ((x = re2.exec(antes))) u = x[0]; return u; })(/no\s+(?:exced|super|sobrepas)\w*|hasta|≤|<=|menor\w*|inferior\w*|no\s+mayor\w*|exced\w*|super\w*|mayor\w*|m[aá]s\s+de|>/g);
      if (!ultimo) continue;
      if (/^no\s|hasta|≤|<=|menor|inferior/.test(ultimo)) return { monto: valor, moneda };
      return { monto: null, moneda: null, desde: valor };
    }
    return { monto: null, moneda: null };
  }

  // Monto de un uso de firma con varias oraciones "Para operaciones hasta … actuará …": las de una persona con nombre ("actuará en forma
  // individual el señor Gabriel Lobianco") no son del uso de grupos y su tope no le toca; vale el primer tope de las demás.
  function montoDeUso(texto) {
    const oraciones = String(texto || '').replace(/\s+/g, ' ').split(RE_CORTE_PARA);
    if (oraciones.length > 1) {
      const deGrupos = oraciones.filter(o => !(/\bindividual/i.test(o) && !/\b(?:grupo|clase)\b/i.test(o)));
      for (const o of deGrupos.length ? deGrupos : oraciones) { const m = montoDeTexto(o); if (m.monto) return m; }
      return montoDeTexto(deGrupos.join('. '));
    }
    return montoDeTexto(texto);
  }
  // ¿El texto de un uso de firma nombra también la otra moneda ("pesos o dólares", "o su equivalente en pesos")? Sin eso, el tope vale
  // solo en la moneda en que está escrito: no se agrega la regla gemela al tipo de cambio.
  function nombraOtraMoneda(moneda, texto) {
    const t = String(texto || '');
    return moneda === 'USD' ? /pesos|\bARS\b|moneda nacional|moneda de curso legal|equivalente/i.test(t) || /\$\s*\d/.test(t.replace(/U\$S|US\$|U\$D/gi, ''))
      : /d[oó]lar|\bUSD\b|U\$S|US\$|U\$D|moneda extranjera|equivalente/i.test(t);
  }
  // Uso de firma que Complif no extrajo del poder (se agrega a mano): combinaciones ("D+D", "B+B; B+D"), texto de límite/condición y las
  // facultades de otro uso del mismo poder. Devuelve un uso con la misma forma que los de poderDesdeComplif, o null si falta la combinación.
  function usoManual({ combinaciones, limitaciones, facultades, descripcion } = {}) {
    const combos = [...new Set(String(combinaciones || '').toUpperCase().replace(/\s*\+\s*/g, '+').split(/[;,\s]+/).map(c => c.replace(/[^A-Z0-9+]/g, '')).filter(c => /^[A-Z0-9]+(\+[A-Z0-9]+)*$/.test(c))
      .map(c => c.split('+').sort().join('+')))].sort();
    if (!combos.length) return null;
    const grupos = [...new Set(combos.flatMap(c => c.split('+')))];
    const individual = combos.every(c => !c.includes('+')) && combos.length === 1;
    return { descripcion: descripcion || `${combos.join(', ')} (agregado a mano)`, tipo: individual ? 'INDIVIDUAL' : 'CONJUNTA', limitaciones: String(limitaciones || '').trim(),
      limite_de_operacion: null, facultades: Object.assign({}, facultades || {}), grupo: grupos[0], grupos, combinaciones: individual ? [] : combos, manual: true };
  }
  // Usos de un poder con los agregados a mano; un uso agregado reemplaza al que ya tenía exactamente las mismas combinaciones
  // (por ejemplo el heredado de un poder anterior por ser complementario).
  function usosConManuales(usos, extras) {
    const clave = u => [...(u.combinaciones || [])].sort().join('|');
    const nuevos = (extras || []).map(x => usoManual(Object.assign({}, x, { facultades: x.facultades || ((usos[x.copiarDe] || usos[0] || {}).facultades || {}) }))).filter(Boolean);
    const reemplazadas = new Set(nuevos.map(clave).filter(Boolean));
    return (usos || []).filter(u => !reemplazadas.has(clave(u))).concat(nuevos);
  }

  // Uso de firma con varios montos según la operación ("(1) Para transferencias a proveedores y cheques: hasta $3.800.000.000; (2) … sueldos …
  // $1.000.000.000; (3) Para disposición de fondos, préstamos y descubierto: hasta $6.100.000.000"). Cada cláusula con su monto pasa a ser
  // una regla con las facultades que nombra. Tabla de frase → facultades (se revisa con legales; lo que no se pueda asignar se avisa):
  const FRASES_FACULTADES = [
    [/proveedor/, ['transferencias_a_cuentas_de_terceros']],
    [/sueldo/, ['transferencias_a_cuentas_de_terceros']],
    [/\bcheques?\b/, ['firmar_cheques', 'endosar_cheques', 'cobrar_cheques', 'depositar_echeqs', 'endosar_para_deposito', 'proveedores_firmar_cheques']],
    [/descuento de cheques|descontar cheques/, ['descontar_cheques', 'descontar_cheques_pagos_diferidos']],
    [/disposicion de fondos/, ['extraer_fondos']],
    [/inversiones? bancarias?/, ['constituir_plazo_fijo', 'cobrar_plazo_fijo', 'endosar_plazo_fijo', 'ceder_plazo_fijo']],
    [/bursatil|valores negociables/, ['depositar_valores_negociables', 'retirar_valores_negociables', 'ordenar_compra_valores_negociables', 'ordenar_venta_valores_negociables',
      'alquilar_valores_negociables', 'caucionar_valores_negociables', 'operar_en_bolsas', 'abrir_cuentas_alyc']],
    [/cuentas propias/, ['transferencias_entre_cuentas_de_la_empresa']],
    [/prestamos?|creditos?/, ['tomar_credito_en_pesos', 'tomar_credito_en_moneda_extranjera']],
    [/descubierto/, ['girar_descubierto_dentro_limites', 'solicitar_acuerdo_descubierto', 'sobregiro_de_fci']],
  ];
  const FRASES_SIN_FACULTAD = /afip|impuestos?/;
  function variantesPorClausulas(e) {
    const texto = `${e.estructura_de_firma || ''} ${e.limitaciones || ''}`.replace(/\s+/g, ' ');
    const trozos = texto.split(/\s*(?:\(\d+\)|;|\.\s+(?=Para\b)|(?<=\S)\s+(?=Para\s+operaciones\b))\s*/i).filter(t => /\bpara\b/i.test(t));
    const gruposUso = new Set((e.combinaciones || []).flatMap(c => String(c).split('+')));
    const cl = trozos.map(t => {
      const n = normalizar(t);
      const general = /operaciones generales/.test(n);
      const sinParentesis = normalizar(t.replace(/\([^)]*\)/g, ' '));
      const claves = general ? [] : [...new Set(FRASES_FACULTADES.filter(([re]) => re.test(sinParentesis)).flatMap(([, ks]) => ks))];
      const otrosGrupos = [...t.matchAll(/\b[Cc]lase\s+([A-Z])\b|\b[Gg]rupo\s+([A-Z])\b/g)].map(m => m[1] || m[2]).filter(g => !gruposUso.has(g));
      const m = montoDeTexto(t);
      return { texto: t, general, claves, otrosGrupos, monto: m.monto ? { monto: m.monto, moneda: m.moneda } : null,
        noFacultada: !m.monto && /no\s+est[aá]\s+facultad|no\s+habilitad|no\s+actu/i.test(t), sinFacultad: FRASES_SIN_FACULTAD.test(sinParentesis) };
    }).filter(c => c.claves.length || c.general || c.sinFacultad);
    if (cl.filter(c => c.monto).length < 2) return null;
    const verdaderas = Object.keys(e.facultades || {}).filter(k => e.facultades[k]);
    const reclamadas = new Set(), por = [], notas = [];
    cl.forEach(c => {
      c.propias = c.claves.filter(k => !reclamadas.has(k));
      c.claves.forEach(k => reclamadas.add(k));
      if (c.otrosGrupos.length) { notas.push(`la cláusula "${c.texto.slice(0, 90)}" pide también la clase ${c.otrosGrupos.join(', ')} (va en la regla de esa combinación)`); return; }
      if (c.noFacultada) { notas.push(`"${c.texto.slice(0, 90)}": sin facultad para esta combinación`); return; }
      if (c.sinFacultad && !c.claves.length) notas.push(`"${c.texto.slice(0, 90)}": el catálogo no tiene una facultad para eso (no se asigna)`);
      if (c.monto && (c.propias.length || c.general)) por.push(c);
    });
    if (por.length < 2 && !por.some(c => c.general)) return null;
    // Lo que ninguna cláusula nombra: va con la cláusula de "operaciones generales" si hay; si no, con el menor monto (criterio conservador).
    const sobrantes = verdaderas.filter(k => !reclamadas.has(k));
    const general = por.find(c => c.general);
    const menor = por.slice().sort((a, b) => a.monto.monto - b.monto.monto)[0];
    if (sobrantes.length) {
      const destino = general || menor;
      if (destino) { destino.propias = destino.propias.concat(sobrantes); if (!general) notas.push(`${sobrantes.length} ${sobrantes.length === 1 ? 'facultad que el texto no nombra se informa' : 'facultades que el texto no nombra se informan'} con el menor monto (${destino.monto.monto.toLocaleString('es-AR')})`); }
    }
    const out = por.map(c => ({ monto: c.monto, facultades: Object.fromEntries(verdaderas.filter(k => c.propias.includes(k)).map(k => [k, true])), texto: c.texto })).filter(v => Object.keys(v.facultades).length);
    return out.length > 1 || (out.length === 1 && out[0].monto) ? { variantes: out, notas } : null;
  }

  // Tipo de cambio escrito en la planilla del cliente: "TIPO DE CAMBIO AL 11/01/2024: 834.5000", "TC: 9/11/2022 $166,50",
  // "(según fecha 2/9/2026 - cotización $1511 - …)". Devuelve { tc, fecha (aaaa-mm-dd o ''), texto } o null.
  function tcDePlanilla(hojas) {
    const num = v => {
      let t = String(v).trim();
      if (/,/.test(t) && /\./.test(t)) t = t.replace(/\./g, '').replace(',', '.');
      else if (/,/.test(t)) t = t.replace(',', '.');
      else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
      return Number(t);
    };
    const iso = f => { const m = String(f || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${ceros(m[2], 2)}-${ceros(m[1], 2)}` : ''; };
    const pats = [
      /TIPO\s+DE\s+CAMBIO(?:\s+(?:AL|DEL)?\s*(\d{1,2}\/\d{1,2}\/\d{4}))?\s*[:=]?\s*\$?\s*(\d[\d.,]*)/i,
      /\bT\.?\s?C\.?\s*[:=]?\s*(\d{1,2}\/\d{1,2}\/\d{4})?\s*\$?\s*(\d[\d.,]*)/i,
      /cotizaci[oó]n\s*(?:de\s*)?\$?\s*(\d[\d.,]*)/i,
    ];
    for (const h of hojas || []) for (const fila of h.filas || []) for (const c of fila || []) {
      const t = String(c == null ? '' : c);
      if (t.length < 4 || t.length > 2000) continue;
      for (let k = 0; k < pats.length; k++) {
        const m = t.match(pats[k]);
        if (!m) continue;
        const valor = num(k === 2 ? m[1] : m[2]);
        if (!(valor > 1 && valor < 100000)) continue;
        const fecha = k === 2 ? iso((t.match(/fecha\s*(\d{1,2}\/\d{1,2}\/\d{4})/i) || [])[1]) : iso(m[1]);
        return { tc: valor, fecha, texto: t.trim().slice(0, 160) };
      }
    }
    return null;
  }

  // Optimización de reglas: se juntan las que, con los mismos circuitos, el mismo vencimiento y el mismo monto, dicen lo
  // mismo con otra forma:
  //  1. grupos con exactamente los mismos integrantes → un solo grupo (la primera letra);
  //  2. misma regla (tipo, quorum, grupos, firmante) repetida → una, con los circuitos de todas;
  //  3. una firma de A y una firma de B (ConjuntaIndistinta [A] q1 + [B] q1) → ConjuntaIndistinta [A, B] q1;
  //  4. A+A, B+B y A+B (ConjuntaIndistinta [A] q2 + [B] q2 + Conjunta [A, B] q1) con el mismo monto y vencimiento →
  //     ConjuntaIndistinta [A, B] q2 con los circuitos de las tres (aunque cada una tenga otros circuitos);
  //  5. una regla cuyas firmas ya alcanzan para otra menos exigente que tiene todos sus circuitos (A+A cuando existe
  //     "dos cualesquiera de A y/o B" con esos circuitos) sobra: se saca. Mismo vencimiento y mismo monto (la regla con
  //     tope y la sin tope quedan las dos).
  // Devuelve { lista, notas } (notas: qué se unificó, para la pantalla).
  // Datos internos de una regla del JSON 1.0 (no se exportan): _vto (vencimiento del poder), _participantes (CUIT/CUIL de
  // los firmantes que, según los poderes, participan de la regla) y _gemelaDe (regla de la que es el equivalente en la
  // otra moneda). copiaRegla arma una regla nueva desde otras: mismo _vto y _gemelaDe, y la unión de los participantes.
  function ocultarEnRegla(r, datos) {
    Object.entries(datos).forEach(([k, v]) => Object.defineProperty(r, k, { value: v, writable: true, enumerable: false, configurable: true }));
    return r;
  }
  const unirParticipantes = (...rs) => [...new Set(rs.flatMap(r => (r && r._participantes) || []))].sort();
  function copiaRegla(base, cambios, ...otras) {
    return ocultarEnRegla(Object.assign({}, base, cambios), { _vto: base._vto || '', _participantes: unirParticipantes(base, ...otras), _gemelaDe: base._gemelaDe || null });
  }
  function optimizarReglas(lista, apoderados) {
    const notas = [];
    // 1. Grupos con los mismos integrantes.
    const miembros = {};
    (apoderados || []).forEach(a => (a.grupos || []).forEach(g => (miembros[g] = miembros[g] || new Set()).add(a.cuitCuil)));
    const firma = g => [...(miembros[g] || [])].sort().join(',');
    const alias = {};
    Object.keys(miembros).sort().forEach(g => {
      const igual = Object.keys(miembros).sort().find(h => h < g && !alias[h] && firma(h) && firma(h) === firma(g));
      if (igual) { alias[g] = igual; notas.push(`Los grupos ${igual} y ${g} tienen los mismos integrantes: quedan como ${igual}.`); }
    });
    if (Object.keys(alias).length) {
      (apoderados || []).forEach(a => { a.grupos = [...new Set(a.grupos.map(g => alias[g] || g))].sort(); });
      lista.forEach(r => { r.grupos = [...new Set(r.grupos.map(g => alias[g] || g))].sort(); });
    }
    // 2. Reglas idénticas (también las que quedaron iguales por el paso 1).
    const clave = r => [r.tipo, r.quorum, r.grupos.join(','), (r.firmantes || []).join(','), r.monto || '', r.moneda || '', r._vto || ''].join('|');
    const juntar = l => {
      const m = new Map();
      l.forEach(r => {
        const k = clave(r);
        if (!m.has(k)) { m.set(k, r); return; }
        const x = m.get(k);
        x.circuitos = [...new Set(x.circuitos.concat(r.circuitos))].sort();
        x._participantes = unirParticipantes(x, r);
        notas.push(`Se juntaron dos reglas ${r.tipo} [${r.grupos.join(', ')}] quorum ${r.quorum} iguales.`);
      });
      return [...m.values()];
    };
    lista = juntar(lista);
    // 3 y 4. Mismos circuitos, vencimiento y monto.
    const base = r => [r.circuitos.join(','), r._vto || '', r.monto || '', r.moneda || ''].join('|');
    const porBase = new Map();
    lista.forEach(r => { const k = base(r); (porBase.get(k) || porBase.set(k, []).get(k)).push(r); });
    const quitar = new Set(), nuevas = [];
    porBase.forEach(rs => {
      // 3. Firma individual de varios grupos.
      const ind = rs.filter(r => r.tipo === 'ConjuntaIndistinta' && r.quorum === 1 && !quitar.has(r));
      if (ind.length > 1) {
        const gs = [...new Set(ind.flatMap(r => r.grupos))].sort();
        ind.forEach(r => quitar.add(r));
        nuevas.push(copiaRegla(ind[0], { grupos: gs, descripcion: `Grupo ${gs.join(' y/o ')} - firma individual` }, ...ind));
        notas.push(`Firma individual de ${ind.map(r => r.grupos.join('/')).join(', ')} con los mismos circuitos: una sola regla ConjuntaIndistinta [${gs.join(', ')}] quorum 1.`);
      }
    });
    // 4. Dos cualesquiera de varios grupos: todas las parejas presentes con el mismo monto y vencimiento.
    const porMonto = new Map();
    lista.filter(r => !quitar.has(r)).forEach(r => { const k = [r._vto || '', r.monto || '', r.moneda || ''].join('|'); (porMonto.get(k) || porMonto.set(k, []).get(k)).push(r); });
    porMonto.forEach(rs => {
      const dobles = rs.filter(r => r.tipo === 'ConjuntaIndistinta' && r.quorum === 2 && r.grupos.length === 1 && !quitar.has(r));
      const gs = dobles.map(r => r.grupos[0]).sort();
      if (gs.length > 1) {
        const cruces = gs.flatMap((a, i) => gs.slice(i + 1).map(b => rs.find(r => r.tipo === 'Conjunta' && r.quorum === 1 && r.grupos.join(',') === [a, b].join(',') && !quitar.has(r))));
        if (cruces.every(Boolean)) {
          const todas = dobles.concat(cruces);
          const circuitos = [...new Set(todas.flatMap(r => r.circuitos))].sort();
          const distintos = todas.some(r => r.circuitos.join() !== circuitos.join());
          // Solo se juntan si todas tienen exactamente las mismas facultades: si no, la regla unificada le daría a cada combinación facultades que el
          // poder le da a otra (p. ej. a C+C las de una estructura donde C+C no figura). Cada combinación queda con su regla y sus facultades.
          if (distintos) return;
          todas.forEach(r => quitar.add(r));
          nuevas.push(copiaRegla(dobles[0], { grupos: gs, quorum: 2, circuitos, descripcion: `Firma conjunta: dos cualesquiera de ${gs.join(' y/o ')}` }, ...todas));
          notas.push(`${gs.map(g => g + '+' + g).join(', ')} y ${cruces.map(r => r.grupos.join('+')).join(', ')}${dobles[0].monto ? ` (hasta ${dobles[0].moneda} ${dobles[0].monto})` : ' (sin tope)'}: una sola regla ConjuntaIndistinta [${gs.join(', ')}] quorum 2` +
            (distintos ? ` con los circuitos de todas (${circuitos.length}); antes cada combinación tenía los suyos.` : '.'));
        }
      }
    });
    lista = juntar(lista.filter(r => !quitar.has(r)).concat(nuevas));
    // 5. Reglas cubiertas por otra menos exigente.
    const firmasMinimas = r => { // conjuntos mínimos de firmas (lista de grupos) que cumplen la regla
      if (r.tipo === 'Conjunta') return [r.grupos.flatMap(g => Array(r.quorum).fill(g))];
      if (r.tipo !== 'ConjuntaIndistinta' || r.quorum > 4 || r.grupos.length > 6) return null;
      const out = [], arma = (desde, acc) => { if (acc.length === r.quorum) { out.push(acc); return; } r.grupos.slice(desde).forEach((g, i) => arma(desde + i, acc.concat(g))); };
      arma(0, []);
      return out;
    };
    const cumple = (firmas, r) => r.tipo === 'ConjuntaIndistinta' ? firmas.filter(g => r.grupos.includes(g)).length >= r.quorum
      : r.tipo === 'Conjunta' ? r.grupos.every(g => firmas.filter(x => x === g).length >= r.quorum) : false;
    const cubre = (grande, chica) => grande !== chica && (grande._vto || '') === (chica._vto || '') && chica.circuitos.every(c => grande.circuitos.includes(c))
      && (grande.monto || null) === (chica.monto || null) && (grande.moneda || null) === (chica.moneda || null)
      && (firmasMinimas(chica) || [null]).every(f => f && cumple(f, grande))
      // Solo sobra si todos los que participan de la regla chica ya participan de la grande: si no, quien queda afuera (p. ej. uno del B que firma con uno
      // del A) perdería su combinación, y pasarlo a la regla grande le daría una firma individual que el poder no le da.
      && (chica._participantes || []).every(p => (grande._participantes || []).includes(p));
    const sobran = new Set();
    lista.forEach(r => {
      const g = lista.find(x => !sobran.has(x) && cubre(x, r));
      if (g) { sobran.add(r); g._participantes = unirParticipantes(g, r); notas.push(`${r.descripcion.split(' · ')[0]} (${r.tipo} [${r.grupos.join(', ')}] quorum ${r.quorum}) ya está cubierta por "${g.descripcion.split(' · ')[0]}", que tiene todos sus circuitos: se saca.`); }
    });
    lista = lista.filter(r => !sobran.has(r));
    return { lista, notas };
  }
  function jsonBastanteoV1(unico, cliente, opciones = {}) {
    const fuente = opciones.fuente === 'complif' ? 'complif' : 'planilla';
    const firmantes = (cliente && cliente.firmantes) || [];
    const avisos = [];
    const idTexto = id => String(id == null ? '' : id).replace(/\D/g, '');
    const firmanteDeId = a => {
      const d = idTexto(a.numero_de_identificacion);
      return firmanteDe({ dni: d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d, cuit: d.length === 11 ? d : '', nombre_completo: a.nombre_completo }, firmantes);
    };
    const apoderadosU = (unico.apoderados || []).filter(a => a.grupo);
    const planillaDe = new Map(apoderadosU.map(a => [a.numero_de_identificacion, firmanteDeId(a)]));
    // Letra del poder → letra de la planilla: todos los integrantes del grupo que están en la planilla con una letra
    // tienen que coincidir; si no, queda la del poder y se avisa.
    const renombre = {};
    if (fuente === 'planilla') {
      const porGrupo = {};
      (unico.estructuras_de_firma || []).forEach(e => (e.apoderados || []).forEach(id => {
        const f = planillaDe.get(id), l = f && f.uso && f.uso.grupo;
        if (l) (porGrupo[e.grupo] = porGrupo[e.grupo] || new Set()).add(l);
      }));
      Object.entries(porGrupo).forEach(([g, ls]) => {
        if (ls.size === 1) renombre[g] = [...ls][0];
        else avisos.push(`El grupo ${g} de los poderes tiene en la planilla firmantes de los grupos ${[...ls].sort().join(', ')}: cada uno va con la letra de la planilla y las reglas quedan con la del poder.`);
      });
    }
    // Grupos numerados en el poder ("1", "2"…): el sistema de VALO los pasa a letras en orden (1 → A, 2 → B), si la letra no está tomada.
    {
      const nombres = new Set((unico.estructuras_de_firma || []).map(e => String(e.grupo || '')).concat(Object.values(renombre)));
      [...nombres].filter(g => /^[1-9]$/.test(g) && !renombre[g]).sort().forEach(g => {
        const l = String.fromCharCode(64 + Number(g));
        if (!nombres.has(l)) { renombre[g] = l; nombres.add(l); }
      });
    }
    const ren = g => renombre[g] || g;
    const reglas = new Map();
    // Con los JSON de cada poder (opciones.jsons) y todos los usos conjuntos con combinaciones, cada regla sale del uso
    // de firma exacto del poder (sus circuitos y sus combinaciones). Si no, de los grupos del JSON único.
    // Firma individual restringida ("únicamente verificar saldos y endosar cheques", "solo para endoso para depósito",
    // E-BANVAL) en un poder con firma conjunta: no es una regla aparte (igual que en el JSON único); se avisa.
    // Letra de cada persona en el poder MÁS RECIENTE en que figura (los grupos de un poder viejo no valen para quien cambió de letra en uno posterior).
    const ultimaLetra = new Map();
    [...(opciones.jsons || [])].filter(j => !j.origenActa).sort((x, y) => String(x.fecha_emision || '').localeCompare(String(y.fecha_emision || ''))).forEach(j =>
      (j.apoderados || []).forEach(a => { const l = letraGrupo(a.grupo); if (l) ultimaLetra.set(a.numero_de_identificacion, l); }));
    const porUso = (opciones.jsons || []).flatMap(j => {
      const conConjunta = (j.estructuras_de_firma || []).some(e => e.firma_conjunta);
      return (j.estructuras_de_firma || []).map(e => {
        // Firma individual restringida: va como una regla de "cualquiera de todos los grupos" con las facultades concretas del uso, si las tiene.
        return conConjunta && e.firma_individual && !e.firma_conjunta && usoRestringido(e) ? Object.assign({}, e, { _restringida: true }) : e;
      }).map(e => Object.assign({}, e, { _fecha: j.fecha_emision || '', _deed: j.deed_number || '', _complementario: !!j.complementario, _deActa: !!j.origenActa, vencimiento: j.origenActa ? (e.vencimiento || '') : '',
        _letraEnPoder: new Map((j.apoderados || []).map(a => [a.numero_de_identificacion, letraGrupo(a.grupo)])) }));
    });
    // Control de lectura: si el texto de un uso conjunto nombra un grupo ("con Firma B", "un Tipo de Firma C") que las
    // combinaciones leídas no usan, la lectura pudo quedar incompleta: se avisa para revisar (no cambia el resultado).
    porUso.filter(e => e.firma_conjunta && (e.combinaciones || []).length).forEach(e => {
      const texto = `${e.estructura_de_firma || ''} ${e.limitaciones || ''}`;
      const nombrados = new Set([...texto.matchAll(/\b(?:tipo\s+de\s+)?(?:firma|grupo|clase|categor[ií]a)\s+([A-Z])\b/gi)].filter(m => m[1] === m[1].toUpperCase()).map(m => m[1]));
      const leidos = new Set((e.combinaciones || []).flatMap(c => String(c).split('+')));
      const faltan = [...nombrados].filter(g => !leidos.has(g)).sort();
      if (faltan.length) avisos.push(`El texto del uso de firma nombra el grupo ${faltan.join(', ')} pero la lectura (${e.combinaciones.join(', ')}) no lo usa: revisar "${String(e.estructura_de_firma || '').slice(0, 120)}".`);
    });
    const exacto = porUso.length && porUso.every(e => !e.firma_conjunta || (e.combinaciones || []).length);
    // Apoderados del poder que no están en el JSON único (grupos sin usos de firma, p. ej. un grupo C): van igual.
    if (opciones.jsons) {
      const ya = new Set(apoderadosU.map(a => a.numero_de_identificacion));
      opciones.jsons.flatMap(j => j.apoderados || []).forEach(a => {
        if (ya.has(a.numero_de_identificacion) || !letraGrupo(a.grupo)) return;
        ya.add(a.numero_de_identificacion);
        apoderadosU.push({ numero_de_identificacion: a.numero_de_identificacion, nombre_completo: a.nombre_completo, grupo: letraGrupo(a.grupo) });
        planillaDe.set(a.numero_de_identificacion, firmanteDeId(a));
      });
    }
    // Facultades distintas dentro de un mismo grupo: personas de la misma letra cuya firma individual sale de poderes con distintas
    // facultades (Marsilio en la esc. 46 puede tomar préstamos; Rivera y Dias, en la esc. 296, no). Una regla vale para todo el grupo,
    // así que no se juntan: cada conjunto de facultades va en su propio grupo (letra libre) y se avisa.
    const reasignado = new Map(), subgruposDe = {};
    {
      const circuitosDe = e => [...new Set(Object.entries(e.facultades || {}).filter(([k, v]) => v && CIRCUITO_DE_CLAVE[k])
        .flatMap(([k]) => circuitosConGemelos(CIRCUITO_DE_CLAVE[k])))].sort();
      // Sin letra en el poder ni en la planilla (grupo A puesto por la página): como en el sistema de VALO, no se separa por facultades.
      const idsConLetra = new Set((unico.estructuras_de_firma || []).filter(e => !e.grupoAutomatico).flatMap(e => e.apoderados || []));
      const letraDe = id => { const f = planillaDe.get(id), a = apoderadosU.find(x => x.numero_de_identificacion === id);
        const dePlanilla = fuente === 'planilla' && f && f.uso && f.uso.grupo;
        if (!dePlanilla && !idsConLetra.has(id)) return '';
        return dePlanilla || (a && ren(String(a.grupo).split(',')[0].trim())) || ''; };
      const porPersona = new Map();
      (exacto ? porUso : unico.estructuras_de_firma || []).filter(e => e.firma_individual && !e.firma_conjunta && !e._restringida).forEach(e => {
        const c = circuitosDe(e);
        (e.apoderados || []).forEach(id => { if (letraDe(id)) porPersona.set(id, [...new Set((porPersona.get(id) || []).concat(c))].sort()); });
      });
      const porLetra = {};
      porPersona.forEach((c, id) => { (porLetra[letraDe(id)] = porLetra[letraDe(id)] || []).push([id, c]); });
      const usadas = new Set(apoderadosU.flatMap(a => String(a.grupo).split(',').map(x => ren(x.trim()))).concat(firmantes.map(f => f.uso && f.uso.grupo)).filter(Boolean));
      Object.entries(porLetra).forEach(([letra, personas]) => {
        const firmas = new Map();
        personas.forEach(([id, c]) => { const k = c.join(','); if (!firmas.has(k)) firmas.set(k, []); firmas.get(k).push([id, c]); });
        if (firmas.size < 2) return;
        // El grupo D de la planilla es el del presidente (o quien actúa con todas las facultades): no se separa por facultades;
        // el sistema de VALO lo carga como un solo grupo.
        if (letra === 'D' && fuente === 'planilla') return;
        const subgrupos = [...firmas.values()].sort((a, b) => b.length - a.length);
        const base = new Set(subgrupos[0][0][1]);
        // Cada conjunto de facultades distinto toma la letra siguiente a la del grupo (A → B); si hay más, la siguiente a la última
        // tomada (B → C) y, si esa ya es de otro grupo, la que sigue.
        let ultima = letra;
        subgrupos.slice(1).forEach(sg => {
          let c = ultima.charCodeAt(0) + 1;
          while (c <= 90 && usadas.has(String.fromCharCode(c))) c++;
          let nueva = String.fromCharCode(c);
          if (c > 90) { let n = 2; while (usadas.has(letra + n)) n++; nueva = letra + n; }
          usadas.add(nueva);
          ultima = nueva.length === 1 ? nueva : ultima;
          subgruposDe[nueva] = letra;
          sg.forEach(([id]) => reasignado.set(id, nueva));
          const quita = [...base].filter(c => !sg[0][1].includes(c)), suma = sg[0][1].filter(c => !base.has(c));
          const nombres = sg.map(([id]) => { const a = apoderadosU.find(x => x.numero_de_identificacion === id); return a ? a.nombre_completo : String(id); });
          avisos.push(`${nombres.join(', ')} tiene${sg.length > 1 ? 'n' : ''} facultades distintas al resto del grupo ${letra} según sus poderes${quita.length ? ` (sin: ${quita.join(', ')})` : ''}${suma.length ? ` (con: ${suma.join(', ')})` : ''}: va${sg.length > 1 ? 'n' : ''} en el grupo ${nueva}.`);
        });
      });
    }
    // Presidente por el acta que la planilla pone en la letra de otros apoderados (A con firma conjunta): su firma individual con
    // todas las facultades no puede ser una regla de todo ese grupo. Va con la letra de su presidencia (D) y se avisa.
    if (fuente === 'planilla') porUso.filter(e => e._deActa && e.firma_individual && !e.firma_conjunta).forEach(e => (e.apoderados || []).forEach(id => {
      const propia = e._letraEnPoder && e._letraEnPoder.get(id), f = planillaDe.get(id), l = f && f.uso && f.uso.grupo;
      if (!propia || !l || l === propia || reasignado.has(id)) return;
      const otros = apoderadosU.some(x => x.numero_de_identificacion !== id && (() => { const g = planillaDe.get(x.numero_de_identificacion); return g && g.uso && g.uso.grupo === l; })());
      if (!otros) return;
      reasignado.set(id, propia);
      const a = apoderadosU.find(x => x.numero_de_identificacion === id);
      avisos.push(`${(a && a.nombre_completo) || id}: presidente según el acta con firma individual y todas las facultades; la planilla lo pone en el grupo ${l} con otros apoderados, así que va en el grupo ${propia} (si no, la firma individual valdría para todo el grupo ${l}).`);
    }));
    // Usos con varios montos según la operación: una regla por cláusula (cada una con su monto y sus facultades).
    const usosAProcesar = (exacto ? porUso : unico.estructuras_de_firma || []).flatMap(e => {
      const v = exacto ? variantesPorClausulas(e) : null;
      if (!v) return [e];
      avisos.push(`El uso de firma ${String(e.estructura_de_firma || '').slice(0, 60)}${e._deed ? ' (esc. ' + e._deed + ')' : ''} tiene varios montos según la operación: ${v.variantes.length} regla${v.variantes.length > 1 ? 's' : ''} (${v.variantes.map(x => (x.monto.moneda === 'USD' ? 'USD ' : '$ ') + x.monto.monto.toLocaleString('es-AR') + ' → ' + Object.keys(x.facultades).length + (Object.keys(x.facultades).length === 1 ? ' facultad' : ' facultades')).join('; ')})${v.notas.length ? '. Revisar: ' + v.notas.join('; ') : ''}.`);
      return v.variantes.map(x => Object.assign({}, e, { facultades: x.facultades, _monto: x.monto }));
    });
    usosAProcesar.forEach(e => {
      let circuitos = [...new Set(Object.entries(e.facultades || {}).filter(([k, v]) => v && CIRCUITO_DE_CLAVE[k])
        .flatMap(([k]) => circuitosConGemelos(CIRCUITO_DE_CLAVE[k])))].sort();
      const mt = e._monto || montoDeUso(`${e.estructura_de_firma || ''} ${e.limitaciones || ''}`);
      const delTexto = mt.monto ? { monto: mt.monto, moneda: mt.moneda } : {};
      // PARTICIPACIÓN: los firmantes a los que el uso de firma les da la regla (CUIT/CUIL como en apoderados).
      const participantesDe = ids => [...new Set((ids || []).map(id => { const f = planillaDe.get(id), d = idTexto(id) || idTexto(f && f.cuit); return d.length === 11 ? formatoCuit(d) : d; }).filter(Boolean))].sort();
      const agregar = (tipo, quorum, grupos, extra0 = {}, combo = '', firmantes = [], ids = e.apoderados) => {
        const extra = Object.assign({}, delTexto, extra0);
        // Una combinación toma solo a los apoderados del uso cuyo grupo (el del poder o el de la planilla) está en ella:
        // de "A+A, A+C, B+C" la regla A+C no lleva a los del grupo B.
        // Un uso de un poder complementario vale para todos los del grupo, no solo para quienes ese poder incorpora.
        if (e._complementario && grupos.length) ids = apoderadosU.map(a => a.numero_de_identificacion);
        const participantes = participantesDe(grupos.length ? (ids || []).filter(id => {
          const a = apoderadosU.find(x => x.numero_de_identificacion === id), f = planillaDe.get(id);
          if (reasignado.has(id)) return grupos.includes(reasignado.get(id));
          const delPoder = a ? String(a.grupo).split(',').map(x => ren(x.trim())) : [];
          return delPoder.some(g => grupos.includes(g)) || (fuente === 'planilla' && f && f.uso && grupos.includes(f.uso.grupo));
        }) : ids);
        // Misma regla (tipo, quorum, grupos, firmante, monto y vencimiento del poder) desde varios usos: se juntan los circuitos.
        const vto = e.vencimiento || '';
        const k = [tipo, quorum, grupos.join(','), firmantes.join(','), extra.monto || '', extra.moneda || '', vto].join('|');
        if (reglas.has(k)) { const r = reglas.get(k); r.circuitos = [...new Set(r.circuitos.concat(circuitos))].sort(); r._participantes = [...new Set(r._participantes.concat(participantes))].sort(); if ((e._fecha || '') > (r._fecha || '')) { r._fecha = e._fecha; r._deed = e._deed; } if (nombraOtraMoneda(extra.moneda, `${e.estructura_de_firma || ''} ${e.limitaciones || ''}`)) r._otraMoneda = true; return; }
        const descripcion = tipo === 'Individual' ? `Firma individual - ${combo}`
          : tipo === 'ConjuntaIndistinta' ? (combo === 'individual' ? `Grupo ${grupos.join(' y/o ')} - firma individual` : grupos.length > 1 ? `Firma conjunta: ${combo}` : `Grupo ${grupos[0]} - firma conjunta ${combo}`) : `Firma conjunta ${combo}`;
        reglas.set(k, ocultarEnRegla(Object.assign({ tipo, quorum, moneda: null, monto: null, descripcion, circuitos, grupos, firmantes }, extra), { _vto: vto, _participantes: participantes, _gemelaDe: null, _fecha: e._fecha || '', _deed: e._deed || '', _otraMoneda: nombraOtraMoneda(extra.moneda, `${e.estructura_de_firma || ''} ${e.limitaciones || ''}`) }));
      };
      if (e._restringida) {
        // Entre grupos no entran consulta de saldos, depósitos ni chequeras: no autorizan movimiento de fondos.
        const SIN_MOVIMIENTO = ['CONS_SOLICITAR_SALDO', 'ECHEQ_DEPOSITAR', 'VN_DEPOSITAR', 'ECHEQ_SOL_CHEQUERAS', 'ECHEQ_RET_CHEQUERAS', 'VN_RETIRAR'];
        circuitos = circuitos.filter(c => !SIN_MOVIMIENTO.includes(c));
        const todos = [...new Set(apoderadosU.flatMap(a => String(a.grupo).split(',').map(x => ren(x.trim()))).filter(Boolean))].sort();
        const texto = String(e.estructura_de_firma || e.limitaciones || '').slice(0, 140);
        if (circuitos.length && todos.length) {
          agregar('ConjuntaIndistinta', 1, todos, {}, 'individual', [], apoderadosU.map(a => a.numero_de_identificacion));
          avisos.push(`Firma individual restringida${e._deed ? ' (esc. ' + e._deed + ')' : ''}: va como una regla de cualquiera de los grupos ${todos.join(', ')} con sus ${circuitos.length} circuitos: "${texto}".`);
        } else avisos.push(`No va como regla la firma individual restringida del poder${e._deed ? ' esc. ' + e._deed : ''} (sin facultades concretas): "${texto}".`);
        return;
      }
      if (e.firma_individual && !e.firma_conjunta) {
        // Quien en un poder posterior pasó a otra letra no puede validarse con la firma individual de un poder más viejo que lo tenía en otra.
        // (La firma del presidente por el acta no es de un poder viejo: se suma a la del poder.)
        if (e._letraEnPoder && !e._deActa) {
          const cambioDeLetra = id => { const propia = e._letraEnPoder.get(id), ultima = ultimaLetra.get(id); return !!(propia && ultima && propia !== ultima); };
          const quedan = (e.apoderados || []).filter(id => !cambioDeLetra(id));
          if (quedan.length < (e.apoderados || []).length) {
            const fuera = (e.apoderados || []).filter(cambioDeLetra).map(id => (apoderadosU.find(x => x.numero_de_identificacion === id) || {}).nombre_completo || id);
            avisos.push(`La firma individual "${String(e.estructura_de_firma || '').slice(0, 80)}"${e._deed ? ' (esc. ' + e._deed + ')' : ''} no se aplica a ${fuera.join(', ')}: en un poder posterior tienen otra letra y no se puede validar el poder anterior.`);
            e = Object.assign({}, e, { apoderados: quedan });
            if (!quedan.length) return;
          }
        }
        // Límite de la firma individual escrito en la planilla ("H/ $ 50.000.000"), si es el mismo para todo el grupo.
        const lim = fuente === 'planilla' ? [...new Set((e.apoderados || []).map(id => { const f = planillaDe.get(id); return f && f.uso && f.uso.limite ? `${f.uso.limite}|${f.uso.limiteTexto}` : ''; }))] : [];
        const extra = lim.length === 1 && lim[0] ? { monto: Number(lim[0].split('|')[0]), moneda: /U\$S|USD|US\$/.test(lim[0]) ? 'USD' : 'ARS' } : {};
        // Firma individual de un grupo: ConjuntaIndistinta con quorum 1 (una firma de cualquiera del grupo). Las personas
        // sin grupo van como Individual con su CUIT (el sistema pide un firmante en la regla individual).
        const grupoDe = id => { const f = planillaDe.get(id), a = apoderadosU.find(x => x.numero_de_identificacion === id);
          return reasignado.get(id) || (fuente === 'planilla' && f && f.uso && f.uso.grupo) || (a && ren(String(a.grupo).split(',')[0].trim())) || ''; };
        const conGrupo = [...new Set((e.apoderados || []).map(grupoDe).filter(Boolean))].sort();
        if (conGrupo.length) agregar('ConjuntaIndistinta', 1, conGrupo, extra, 'individual', [], (e.apoderados || []).filter(id => grupoDe(id)));
        (e.apoderados || []).filter(id => !grupoDe(id)).forEach(id => {
          const a = apoderadosU.find(x => x.numero_de_identificacion === id);
          if (!a) return;
          const f = planillaDe.get(id), d = idTexto(id) || idTexto(f && f.cuit);
          if (!d) return;
          agregar('Individual', 1, [], extra, a.nombre_completo, [d.length === 11 ? formatoCuit(d) : d], [id]);
        });
        return;
      }
      let combos = [...new Map((e.combinaciones && e.combinaciones.length ? e.combinaciones : [`${e.grupo}+${e.grupo}`])
        .map(c => c.split('+').map(ren).sort()).map(ls => [ls.join('+'), ls])).values()];
      // Todas las parejas posibles entre los grupos (A+A, A+B, B+B): dos cualesquiera de esos grupos.
      const gs = [...new Set(combos.flat())].sort();
      const parejas = gs.flatMap((a, i) => gs.slice(i).map(b => `${a}+${b}`));
      const claves = new Set(combos.map(ls => ls.join('+')));
      if (gs.length > 1 && parejas.every(p => claves.has(p))) {
        agregar('ConjuntaIndistinta', 2, gs, {}, `dos cualesquiera de ${gs.join(' y/o ')}`);
        combos = combos.filter(ls => ls.length !== 2);
      }
      combos.forEach(ls => {
        const unicos = [...new Set(ls)].sort();
        if (unicos.length === 1) {
          // Grupo armado por la página (el poder no asigna grupos: "dos cualesquiera apoderados") con una sola persona: la
          // segunda firma es la de otro apoderado del poder. Va como Conjunta con cada otro grupo (A+B, A+C…), no como A+A.
          const letrasDe = x => String(x.grupo).split(',').map(l => ren(l.trim())).filter(Boolean);
          const otros = [...new Set(apoderadosU.flatMap(letrasDe).filter(g => g !== unicos[0]))].sort();
          if (e.grupoAutomatico && ls.length === 2 && new Set(e.apoderados || []).size < 2 && otros.length) {
            otros.forEach(o => { const gs2 = [unicos[0], o].sort(); agregar('Conjunta', 1, gs2, {}, gs2.join('+'), [], (e.apoderados || []).concat(apoderadosU.filter(x => letrasDe(x).includes(o)).map(x => x.numero_de_identificacion))); });
            avisos.push(`El poder no asigna grupos y el grupo ${unicos[0]} tiene una sola persona: "dos cualesquiera" va con otro apoderado (${otros.map(o => [unicos[0], o].sort().join('+')).join(', ')}).`);
            return;
          }
          agregar('ConjuntaIndistinta', ls.length, unicos, {}, ls.join('+'));
          return;
        }
        // Uno (o n) de cada grupo: quorum = firmas por grupo.
        const cuenta = unicos.map(g => ls.filter(x => x === g).length);
        if (new Set(cuenta).size > 1) avisos.push(`La combinación ${ls.join('+')} pide distinta cantidad de firmas por grupo: va como Conjunta con quorum ${Math.max(...cuenta)} (revisar).`);
        agregar('Conjunta', Math.max(...cuenta), unicos, {}, ls.join('+'));
      });
    });
    const apoderados = apoderadosU.map(a => {
      const f = planillaDe.get(a.numero_de_identificacion);
      // Nombre de Complif / del poder; el del Excel ayuda a saber cuál es el apellido.
      const n = a.nombre_completo ? separarNombre(a.nombre_completo, f && f.nombre) : separarNombre(f && f.nombre);
      if (!n.seguro) avisos.push(`${a.nombre_completo}: apellido "${n.apellido}" (revisar).`);
      const id = idTexto(a.numero_de_identificacion) || idTexto(f && f.cuit);
      if (!id) avisos.push(`${a.nombre_completo}: sin CUIT/CUIL.`);
      // Con la planilla, la letra que le da a la persona manda; si no tiene, la del poder (o la del agrupamiento).
      const propia = reasignado.get(a.numero_de_identificacion) || (fuente === 'planilla' && f && f.uso && f.uso.grupo);
      // Vencimiento de la persona: el del poder más reciente en que figura (los poderes de actas llevan el vencimiento en la regla).
      const delPoder = [...(opciones.jsons || [])].filter(j => !j.origenActa && (j.apoderados || []).some(x => x.numero_de_identificacion === a.numero_de_identificacion))
        .sort((x, y) => String(y.fecha_emision || '').localeCompare(String(x.fecha_emision || '')))[0];
      const vtoPersona = delPoder && (delPoder.estructuras_de_firma || [])[0] ? (delPoder.estructuras_de_firma[0].vencimiento || null) : null;
      return { cuitCuil: id.length === 11 ? formatoCuit(id) : id, nombre: n.nombre, apellido: n.apellido, estado: 'Activa', fechaVencimiento: vtoPersona,
        grupos: propia ? [propia] : [...new Set(String(a.grupo).split(',').map(x => ren(x.trim())).filter(Boolean))].sort() };
    });
    // Una regla que no se puede cumplir con los firmantes que quedaron (A+A con una sola persona en A; una combinación
    // con un grupo vacío) no se informa: el modelo la marcaría como ERROR DE AGRUPAMIENTO. Se avisa cuál y por qué.
    const miembrosDe = g => new Set(apoderados.filter(x => x.grupos.includes(g)).map(x => x.cuitCuil));
    const cumplible = r => {
      if (r.tipo === 'Individual' || !r.grupos.length) return { ok: true };
      const part = new Set(r._participantes), n = r.grupos.map(g => [...miembrosDe(g)].filter(c => part.has(c)).length);
      return { ok: r.tipo === 'ConjuntaIndistinta' ? n.reduce((t, x) => t + x, 0) >= r.quorum : n.every(x => x >= r.quorum), n };
    };
    // Superposición de poderes: la misma combinación de firma (tipo, quórum, grupos) en poderes de distinta fecha con distintos montos:
    // se toma la del poder más reciente.
    {
      const porCombo = new Map();
      [...reglas.entries()].forEach(([k, r]) => { const c = [r.tipo, r.quorum, r.grupos.join(','), (r.firmantes || []).join(',')].join('|'); if (!porCombo.has(c)) porCombo.set(c, []); porCombo.get(c).push([k, r]); });
      porCombo.forEach(lista => {
        const fechas = [...new Set(lista.map(([, r]) => r._fecha || ''))];
        if (fechas.length < 2) return;
        const ultima = fechas.sort().pop();
        const viejas = lista.filter(([, r]) => (r._fecha || '') < ultima);
        const nueva = lista.find(([, r]) => (r._fecha || '') === ultima)[1];
        // Los participantes son la unión: un poder más nuevo que solo nombra a otra persona (Robles) y usa las clases C/B de manera
        // genérica no deja sin firmantes a la combinación que el poder anterior le daba a Degli y Decanio.
        nueva._participantes = [...new Set(lista.flatMap(([, r]) => r._participantes || []))].sort();
        viejas.forEach(([k, r]) => reglas.delete(k));
        avisos.push(`${nueva.descripcion.replace(/^Grupo [A-Z]+ - /, '').replace(/^./, c => c.toUpperCase())} está en poderes de distinta fecha con distintos montos: se toma el del poder más reciente (${nueva._deed ? 'esc. ' + nueva._deed + ', ' : ''}${ultima.split('-').reverse().join('/')}).`);
      });
    }
    const cumplibles = [...reglas.values()].filter(r => {
      // Sin facultades (circuitos) la regla no otorga nada: el sistema de destino la rechaza (ERROR DE REGLA).
      if (!r.circuitos.length) { avisos.push(`No va la regla "${r.descripcion}": el poder no le da facultades.`); return false; }
      // Un grupo de la regla sin ningún firmante entre los que participan (ConjuntaIndistinta: "una firma de cualquiera de los
      // grupos A y B" con nadie del B en la planilla) no es un agrupamiento: se saca de la regla y se avisa.
      if (r.tipo === 'ConjuntaIndistinta' && r.grupos.length > 1) {
        const part = new Set(r._participantes), vacios = r.grupos.filter(g => ![...miembrosDe(g)].some(c => part.has(c)));
        if (vacios.length && vacios.length < r.grupos.length) {
          const antes = r.grupos.join(' y/o '), quedan = r.grupos.filter(g => !vacios.includes(g));
          r.grupos = quedan; r.descripcion = r.descripcion.split(antes).join(quedan.join(' y/o '));
          avisos.push(`La regla "${r.descripcion}" queda sin el grupo ${vacios.join(', ')}: no tiene firmantes entre los que participan.`);
        }
      }
      const c = cumplible(r);
      if (!c.ok) avisos.push(`No va la regla "${r.descripcion}": pide ${r.quorum} firma${r.quorum > 1 ? 's' : ''}${r.tipo === 'Conjunta' ? ' de cada grupo' : ''} y entre los grupos ${r.grupos.join(', ')} hay ${r.tipo === 'Conjunta' ? c.n.join(' y ') : c.n.reduce((t, x) => t + x, 0)} firmante${c.n.reduce((t, x) => t + x, 0) === 1 ? '' : 's'} (planilla y poderes).`);
      return c.ok;
    });
    const opt = optimizarReglas(cumplibles, apoderados);
    const delResumen = new Set();
    restringirPorFacultadesDelResumen(opt.lista, cliente, apoderados, opciones.tc && opciones.tc.tc, delResumen).forEach(n => avisos.push(n));
    opt.lista = opt.lista.filter(r => !Array.isArray(r.circuitos) || r.circuitos.length);
    completarConGrilla(opt.lista, cliente, delResumen).forEach(n => avisos.push(n));
    if (opciones.referencia) completarConReferencia(opt.lista, apoderados, opciones.referencia).forEach(n => avisos.push(n));
    quitarDominadas(opt.lista).forEach(n => avisos.push(n));
    opt.lista = opt.lista.filter(r => !Array.isArray(r.circuitos) || r.circuitos.length);
    // Tope en las dos monedas: cada regla con monto va también en la otra moneda al tipo de cambio Com. A 3500
    // (opciones.tc = { tc, fecha }). Sin tipo de cambio, solo la del poder (y se avisa).
    const conMonto = opt.lista.filter(r => r.monto && (r.moneda === 'USD' || r.moneda === 'ARS'));
    const conTope = conMonto.filter(r => r._otraMoneda), sinOtraMoneda = conMonto.filter(r => !r._otraMoneda);
    if (sinOtraMoneda.length) avisos.push(`${sinOtraMoneda.length === 1 ? 'La regla' : 'Las reglas'} con tope ${[...new Set(sinOtraMoneda.map(r => r.descripcion.split(' · ')[0]))].join(', ')} ${sinOtraMoneda.length === 1 ? 'está' : 'están'} solo en ${[...new Set(sinOtraMoneda.map(r => r.moneda === 'USD' ? 'dólares' : 'pesos'))].join(' y ')}: el poder no nombra la otra moneda, así que no se agrega la regla al tipo de cambio.`);
    if (conTope.length && !(opciones.tc && opciones.tc.tc > 0)) avisos.push('Hay reglas con tope: falta el tipo de cambio (Com. A 3500) para agregar la misma regla en la otra moneda.');
    if (conTope.length && opciones.tc && opciones.tc.tc > 0) {
      const tc = opciones.tc.tc, fTc = String(opciones.tc.fecha || '').split('-').reverse().join('/');
      const fmt = (n, d) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
      conTope.forEach(r => {
        const otra = r.moneda === 'USD' ? 'ARS' : 'USD';
        const monto = round2(r.moneda === 'USD' ? r.monto * tc : r.monto / tc);
        const gemela = copiaRegla(r, { moneda: otra, monto,
          descripcion: `${r.descripcion} · equivale a ${r.moneda} ${fmt(r.monto, 2)} al TC Com. A 3500${fTc ? ' del ' + fTc : ''} (${fmt(tc, 4)})` });
        gemela._gemelaDe = r;
        opt.lista.splice(opt.lista.indexOf(r) + 1, 0, gemela);
      });
    }
    const hoy = claveDia(opciones.hoy || new Date());
    opt.lista.forEach(r => { if (r._vto) r.descripcion = `${r.descripcion} · vence ${r._vto.split('-').reverse().join('/')}`; });
    [...new Set(opt.lista.filter(r => r._vto && r._vto < hoy).map(r => r._vto))].forEach(v => avisos.push(`Hay reglas de un poder vencido el ${v.split('-').reverse().join('/')} (vencimiento en Complif): revisar si sigue vigente.`));
    const json = {
      version: '1.0',
      empresa: { cuit: formatoCuit(unico.cuit_empresa), razonSocial: unico.razon_social || null, estado: 'Activa' },
      apoderados,
      // Orden: conjuntas indistintas, conjuntas e individuales.
      reglasFirma: opt.lista.sort((a, b) => ['ConjuntaIndistinta', 'Conjunta', 'Individual'].indexOf(a.tipo) - ['ConjuntaIndistinta', 'Conjunta', 'Individual'].indexOf(b.tipo))
        .map((r, i) => ocultarEnRegla(Object.assign({ referencia: `regla-${i + 1}` }, r, { fechaVencimiento: r._vto || null }), { _vto: r._vto || '', _participantes: r._participantes || [], _gemelaDe: r._gemelaDe || null, _origen: r })),
    };
    // La regla equivalente en la otra moneda apunta a la regla ya numerada.
    json.reglasFirma.forEach(r => { if (r._gemelaDe) r._gemelaDe = json.reglasFirma.find(x => x._origen === r._gemelaDe) || null; });
    // Avisos y grupos renombrados: para la pantalla, no se exportan.
    Object.defineProperty(json, 'avisos', { value: [...new Set(avisos)], enumerable: false });
    Object.defineProperty(json, 'renombre', { value: renombre, enumerable: false });
    Object.defineProperty(json, 'subgrupos', { value: subgruposDe, enumerable: false }); // grupo nuevo → letra de la planilla de la que salió
    Object.defineProperty(json, 'unificaciones', { value: opt.notas, enumerable: false });
    return json;
  }

  // ------------------------------------------------------------ MODELO RELACIONAL DEL BASTANTEO
  // Entidades: GRUPO, FIRMANTE, AGRUPAMIENTO y REGLA. Relaciones (no son entidades): PERTENENCIA (GRUPO ↔ FIRMANTE),
  // PARTICIPACIÓN (FIRMANTE ↔ AGRUPAMIENTO) y APLICACIÓN (AGRUPAMIENTO ↔ REGLA).
  //   GRUPO 1:N PERTENENCIA N:1 FIRMANTE · GRUPO 1:N AGRUPAMIENTO · FIRMANTE N:N AGRUPAMIENTO (PARTICIPACIÓN)
  //   · AGRUPAMIENTO 1:N REGLA (APLICACIÓN).
  // Integridad: todo firmante que participa en un agrupamiento tiene una pertenencia al grupo de ese agrupamiento.
  // La pertenencia sale solo de apoderados[].grupos; nunca se deduce de la participación.
  // Participación: la de los poderes (_participantes de cada regla del JSON 1.0 armado por VALO); en un JSON leído de
  // afuera, que no la trae, la que el JSON implica (todos los firmantes del grupo, o los firmantes de la regla).
  // Una regla entre grupos (A+B) se aplica a un agrupamiento de cada grupo: una APLICACIÓN por agrupamiento.
  const TIPOS_DE_ERROR_BASTANTEO = ['ERROR DE GRUPO', 'ERROR DE PERTENENCIA', 'ERROR DE PARTICIPACIÓN', 'ERROR DE AGRUPAMIENTO', 'ERROR DE REGLA', 'ERROR DE APLICACIÓN'];
  const grupoNormal = g => letraGrupo(g) || String(g == null ? '' : g).trim().toUpperCase();
  const CIRCUITO_PRINCIPAL = Object.fromEntries(Object.entries(CIRCUITOS_GEMELOS).flatMap(([p, gs]) => gs.map(g => [g, p])));
  const NOMBRE_CIRCUITO = Object.fromEntries(BASTANTEO_CATALOGO.map(c => [c[0], c[1]]));
  // Facultades en forma normal: el código gemelo pasa al principal y se ordenan.
  const circuitosNormales = cs => [...new Set((cs || []).map(c => CIRCUITO_PRINCIPAL[c] || c))].sort();
  function modeloBastanteo(json) {
    const errores = [];
    const err = (tipo, detalle, ref = {}, nivel = 'error') => errores.push(Object.assign({ tipo, nivel, detalle }, ref));
    const firmantes = [], pertenencias = [];
    const nombreDe = id => { const f = firmantes.find(x => x.id === id); return f ? f.nombre : id; };
    (json.apoderados || []).forEach((a, i) => {
      const id = String(a.cuitCuil || '').trim() || `sin-id-${i + 1}`;
      if (firmantes.some(f => f.id === id)) { err('ERROR DE PERTENENCIA', `Firmante repetido: ${id}.`, { firmante_id: id }); return; }
      const f = { id, nombre: [a.apellido, a.nombre].filter(Boolean).join(', ') || id };
      firmantes.push(f);
      if (!a.cuitCuil) err('ERROR DE PERTENENCIA', `${f.nombre}: sin CUIT/CUIL.`, { firmante_id: id });
      [...new Set((a.grupos || []).map(grupoNormal).filter(Boolean))].forEach(g => pertenencias.push({ id: `P${pertenencias.length + 1}`, grupo_id: g, firmante_id: id }));
    });
    const miembros = g => new Set(pertenencias.filter(p => p.grupo_id === g).map(p => p.firmante_id));
    const gruposDe = id => pertenencias.filter(p => p.firmante_id === id).map(p => p.grupo_id);
    const reglasJson = json.reglasFirma || [];
    const ids = new Set([...pertenencias.map(p => p.grupo_id), ...reglasJson.flatMap(r => (r.grupos || []).map(grupoNormal))]);
    const grupos = [...ids].filter(Boolean).sort().map(g => ({ id: g, nombre: `Grupo ${g}` }));
    grupos.filter(g => !miembros(g.id).size).forEach(g => err('ERROR DE GRUPO', `El grupo ${g.id} se usa en reglas pero ningún firmante pertenece a él.`, { grupo_id: g.id }));
    const agrupamientos = [], participaciones = [], aplicaciones = [], reglas = [];
    const agrupamientoDe = (g, part) => {
      const clave = `${g}|${part.slice().sort().join(',')}`;
      let a = agrupamientos.find(x => x._clave === clave);
      if (!a) {
        a = Object.defineProperty({ id: `${g}${agrupamientos.filter(x => x.grupo_id === g).length + 1}`, grupo_id: g }, '_clave', { value: clave, enumerable: false });
        agrupamientos.push(a);
        part.slice().sort().forEach(fid => participaciones.push({ agrupamiento_id: a.id, firmante_id: fid }));
      }
      return a;
    };
    reglasJson.forEach((r, i) => {
      const regla = { id: r.referencia || `regla-${i + 1}`, tipo: r.tipo, quorum: r.quorum, moneda: r.moneda || null, monto: r.monto == null ? null : r.monto,
        circuitos: circuitosNormales(r.circuitos), descripcion: r.descripcion || null, vencimiento: r._vto || r.fechaVencimiento || null,
        equivalente_de: r._gemelaDe ? (r._gemelaDe.referencia || `regla-${reglasJson.indexOf(r._gemelaDe) + 1}`) : null };
      reglas.push(regla);
      const q = `${regla.id} (${regla.tipo})`;
      // Condiciones de la REGLA.
      if (!['Individual', 'Conjunta', 'ConjuntaIndistinta'].includes(r.tipo)) err('ERROR DE REGLA', `${q}: tipo desconocido.`, { regla_id: regla.id });
      if (/Conjunta/.test(r.tipo) && !(Number.isInteger(r.quorum) && r.quorum > 0)) err('ERROR DE REGLA', `${q}: el quorum tiene que ser un entero mayor a 0.`, { regla_id: regla.id });
      if (r.tipo === 'Conjunta' && (r.grupos || []).length < 2) err('ERROR DE REGLA', `${q}: una Conjunta tiene que tener al menos 2 grupos (con un solo grupo es ConjuntaIndistinta).`, { regla_id: regla.id });
      if (r.tipo === 'Individual' && (r.firmantes || []).length !== 1) err('ERROR DE REGLA', `${q}: tiene que tener un firmante.`, { regla_id: regla.id });
      if ((r.monto != null) !== (r.moneda != null) || (r.moneda && !['USD', 'ARS'].includes(r.moneda))) err('ERROR DE REGLA', `${q}: monto y moneda van juntos (USD o ARS).`, { regla_id: regla.id });
      if (!regla.circuitos.length) err('ERROR DE REGLA', `${q}: no tiene facultades (circuitos).`, { regla_id: regla.id });
      regla.circuitos.filter(c => !NOMBRE_CIRCUITO[c]).forEach(c => err('ERROR DE REGLA', `${q}: facultad desconocida ${c}.`, { regla_id: regla.id }));
      // PARTICIPACIÓN conocida: la de los poderes o los firmantes de la regla; si no, todo el grupo.
      const fijos = (r.firmantes || []).map(String);
      const conocidos = fijos.length ? fijos : Array.isArray(r._participantes) ? r._participantes : null;
      fijos.filter(fid => !firmantes.some(f => f.id === fid)).forEach(fid => err('ERROR DE APLICACIÓN', `${q}: el firmante ${fid} no está entre los apoderados.`, { regla_id: regla.id, firmante_id: fid }));
      let gruposRegla = [...new Set((r.grupos || []).map(grupoNormal).filter(Boolean))];
      if (!gruposRegla.length && fijos.length) {
        gruposRegla = [...new Set(fijos.flatMap(gruposDe))];
        fijos.filter(fid => firmantes.some(f => f.id === fid) && !gruposDe(fid).length).forEach(fid =>
          err('ERROR DE PERTENENCIA', `${q}: ${nombreDe(fid)} firma individualmente pero no pertenece a ningún grupo (todo agrupamiento es de un grupo).`, { regla_id: regla.id, firmante_id: fid }));
      }
      if (!gruposRegla.length) { err('ERROR DE APLICACIÓN', `${q}: la regla no se aplica a ningún agrupamiento.`, { regla_id: regla.id }); return; }
      const porGrupo = {};
      gruposRegla.sort().forEach(g => {
        const m = miembros(g);
        const part = conocidos ? conocidos.filter(fid => m.has(fid)) : [...m];
        const a = agrupamientoDe(g, part);
        aplicaciones.push({ agrupamiento_id: a.id, regla_id: regla.id });
        porGrupo[g] = part;
        if (!part.length) err('ERROR DE AGRUPAMIENTO', `${q}: el agrupamiento ${a.id} del grupo ${g} no tiene firmantes.`, { regla_id: regla.id, agrupamiento_id: a.id });
        else if (conocidos && !fijos.length && part.length < m.size) err('ERROR DE AGRUPAMIENTO', `${q}: el JSON aplica la regla a todo el grupo ${g}, pero según los poderes participan solo ${part.map(nombreDe).join(', ')}; también la tomarían ${[...m].filter(fid => !part.includes(fid)).map(nombreDe).join(', ')}.`, { regla_id: regla.id, agrupamiento_id: a.id }, 'aviso');
      });
      // Participantes cuya pertenencia no es a ningún grupo de la regla: no entran a sus agrupamientos.
      (conocidos || []).filter(fid => !gruposRegla.some(g => miembros(g).has(fid))).forEach(fid => {
        const gs = gruposDe(fid);
        err(gs.length ? 'ERROR DE PARTICIPACIÓN' : 'ERROR DE PERTENENCIA', gs.length
          ? `${q}: según los poderes ${nombreDe(fid)} participa de la regla del grupo ${gruposRegla.join('/')}, pero pertenece al grupo ${gs.join('/')}: no se lo incluye en el agrupamiento.`
          : `${q}: ${nombreDe(fid)} participa de la regla pero no pertenece a ningún grupo.`, { regla_id: regla.id, firmante_id: fid });
      });
      // ¿Alcanzan los firmantes para la combinación?
      if (r.tipo === 'ConjuntaIndistinta' && Number.isInteger(r.quorum) && Object.values(porGrupo).reduce((t, p) => t + p.length, 0) < r.quorum)
        err('ERROR DE AGRUPAMIENTO', `${q}: pide ${r.quorum} firmas y entre los grupos ${gruposRegla.join(', ')} hay ${Object.values(porGrupo).reduce((t, p) => t + p.length, 0)} firmante(s).`, { regla_id: regla.id });
      if (r.tipo === 'Conjunta' && Number.isInteger(r.quorum)) Object.entries(porGrupo).filter(([, p]) => p.length && p.length < r.quorum).forEach(([g, p]) =>
        err('ERROR DE AGRUPAMIENTO', `${q}: pide ${r.quorum} firma(s) del grupo ${g} y hay ${p.length}.`, { regla_id: regla.id }));
    });
    // Integridad, revisada sobre el modelo armado: participación ⇒ pertenencia al grupo del agrupamiento.
    participaciones.forEach(p => {
      const a = agrupamientos.find(x => x.id === p.agrupamiento_id);
      if (!pertenencias.some(x => x.firmante_id === p.firmante_id && x.grupo_id === a.grupo_id))
        err('ERROR DE PARTICIPACIÓN', `${nombreDe(p.firmante_id)} participa en el agrupamiento ${a.id} sin pertenecer al grupo ${a.grupo_id}.`, { agrupamiento_id: a.id, firmante_id: p.firmante_id });
    });
    agrupamientos.filter(a => !grupos.some(g => g.id === a.grupo_id)).forEach(a => err('ERROR DE GRUPO', `El agrupamiento ${a.id} es de un grupo inexistente (${a.grupo_id}).`, { agrupamiento_id: a.id }));
    reglas.filter(rg => !aplicaciones.some(x => x.regla_id === rg.id)).forEach(rg => { if (!errores.some(e => e.regla_id === rg.id && e.tipo === 'ERROR DE APLICACIÓN')) err('ERROR DE APLICACIÓN', `${rg.id}: sin agrupamiento.`, { regla_id: rg.id }); });
    errores.sort((x, y) => TIPOS_DE_ERROR_BASTANTEO.indexOf(x.tipo) - TIPOS_DE_ERROR_BASTANTEO.indexOf(y.tipo));
    return { grupos, firmantes, pertenencias, agrupamientos, participaciones, reglas, aplicaciones, errores };
  }

  // Condición de firma en palabras (semántica, no el código del tipo).
  function condicionDeFirma(regla, grupos, nombres = []) {
    const lista = gs => gs.length > 1 ? `${gs.slice(0, -1).join(', ')} y ${gs[gs.length - 1]}` : gs[0];
    if (regla.tipo === 'Individual') return `Firma individual${nombres.length ? ' de ' + nombres.join(', ') : ''}`;
    if (regla.tipo === 'ConjuntaIndistinta') {
      if (regla.quorum === 1) return grupos.length > 1 ? `Una firma de cualquiera de los grupos ${lista(grupos)}` : `Una firma del grupo ${grupos[0]}`;
      // Se nombran las combinaciones (A+A, A+C…): "cualquier combinación" sola no deja ver que la firma de dos del mismo grupo está incluida.
      const combos = firmasMinimasDe('ConjuntaIndistinta', regla.quorum, grupos);
      const detalle = combos && combos.length <= 21 ? combos.map(c => c.join('+')).join(', ') : '';
      return grupos.length > 1 ? `${regla.quorum} firmas entre los grupos ${lista(grupos)} (cualquier combinación${detalle ? ': ' + detalle : ''})`
        : `${regla.quorum} firmas del grupo ${grupos[0]}${detalle ? ` (${detalle})` : ''}`;
    }
    if (regla.tipo === 'Conjunta') return `${regla.quorum === 1 ? 'Una firma' : regla.quorum + ' firmas'} de cada grupo: ${lista(grupos)}`;
    return `${regla.tipo} (quorum ${regla.quorum})`;
  }

  // Vista agrupada: una fila por unidad lógica AGRUPAMIENTO(S) + REGLA. Una regla entre grupos es una sola fila (con
  // el agrupamiento de cada grupo). La misma regla expresada en otra moneda (equivalente_de) va en la misma fila, y
  // dos reglas iguales después de normalizar (grupos, firmantes, condición, facultades, límites y vencimiento)
  // también; si difieren en algo, son filas distintas.
  function vistaAgrupada(modelo) {
    const fmt = n => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const unidades = new Map();
    modelo.reglas.forEach(rg => {
      const u = rg.equivalente_de || rg.id;
      if (!unidades.has(u)) unidades.set(u, []);
      unidades.get(u).push(rg);
    });
    const filas = new Map();
    unidades.forEach(rs => {
      const rg = rs.find(x => !x.equivalente_de) || rs[0];
      const agrs = modelo.aplicaciones.filter(a => a.regla_id === rg.id).map(a => modelo.agrupamientos.find(x => x.id === a.agrupamiento_id)).filter(Boolean)
        .sort((a, b) => a.grupo_id.localeCompare(b.grupo_id) || a.id.localeCompare(b.id));
      const grupos = [...new Set(agrs.map(a => a.grupo_id))];
      const firmantesDe = a => modelo.participaciones.filter(p => p.agrupamiento_id === a.id).map(p => (modelo.firmantes.find(f => f.id === p.firmante_id) || { nombre: p.firmante_id }).nombre).sort();
      const limites = rs.filter(x => x.monto != null).map(x => ({ moneda: x.moneda, monto: x.monto })).sort((a, b) => a.moneda.localeCompare(b.moneda));
      const circuitos = circuitosNormales(rs.flatMap(x => x.circuitos));
      const individuales = rg.tipo === 'Individual' ? agrs.flatMap(firmantesDe) : [];
      // "Una firma de cualquiera de los grupos B, C y F" (ConjuntaIndistinta con quórum 1) no es una combinación B+C+F: es la firma
      // individual de cada grupo. Va en una fila por grupo. Con quórum 2 o más, la combinación entre grupos sí es real y va junta.
      const separar = rg.tipo === 'ConjuntaIndistinta' && rg.quorum === 1 && agrs.length > 1;
      (separar ? agrs.map(a => [a]) : [agrs]).forEach(parte => {
        const gs = [...new Set(parte.map(a => a.grupo_id))];
        const clave = [parte.map(a => a.id).join(','), rg.tipo, rg.quorum, circuitos.join(','), rg.vencimiento || '', limites.map(l => `${l.moneda}${l.monto}`).join(',')].join('|');
        if (filas.has(clave)) { filas.get(clave).reglas.push(...rs.map(x => x.id)); return; }
        filas.set(clave, {
          grupo: gs.join(' + ') || '—',
          agrupamiento: parte.map(a => a.id).join(' + ') || '—',
          firmantes: parte.map(a => ({ agrupamiento: a.id, grupo: a.grupo_id, nombres: firmantesDe(a) })),
          condicion: condicionDeFirma(rg, gs, individuales),
          monedas: limites.length ? [...new Set(limites.map(l => l.moneda))] : [],
          limites: limites.length ? limites.map(l => `${l.moneda} ${fmt(l.monto)}`) : ['Sin tope'],
          facultades: circuitos.map(c => NOMBRE_CIRCUITO[c] || c),
          vencimiento: rg.vencimiento || null,
          reglas: rs.map(x => x.id),
        });
      });
    });
    return [...filas.values()].sort((a, b) => a.grupo.localeCompare(b.grupo) || a.agrupamiento.localeCompare(b.agrupamiento) || a.condicion.localeCompare(b.condicion));
  }

  // ChatContext (bastanteo/razonamiento.mts) de un agrupamiento de una fila de la Vista agrupada: su grupo, los firmantes
  // que pertenecen a ese grupo, el agrupamiento con sus participaciones y la regla de la fila. Solo copia datos del
  // modelo; la validación la hace parseChatContext.
  function chatContextBastanteo(modelo, fila, agrupamientoId, { bastanteoId, version }) {
    const a = modelo.agrupamientos.find(x => x.id === agrupamientoId);
    if (!a) return null;
    const grupo = modelo.grupos.find(g => g.id === a.grupo_id) || { id: a.grupo_id, nombre: `Grupo ${a.grupo_id}` };
    const pertenencias = modelo.pertenencias.filter(p => p.grupo_id === a.grupo_id).map(p => ({ id: p.id, grupoId: p.grupo_id, firmanteId: p.firmante_id }));
    const ids = new Set(pertenencias.map(p => p.firmanteId));
    const participaciones = modelo.participaciones.filter(p => p.agrupamiento_id === a.id).map(p => ({ agrupamientoId: p.agrupamiento_id, firmanteId: p.firmante_id }));
    participaciones.forEach(p => ids.add(p.firmanteId));
    const c = { bastanteoId, grupoId: a.grupo_id, agrupamientoId: a.id, version, grupo: { id: grupo.id, nombre: grupo.nombre },
      firmantes: modelo.firmantes.filter(f => ids.has(f.id)).map(f => ({ id: f.id, nombre: f.nombre })), pertenencias,
      agrupamiento: { id: a.id, grupoId: a.grupo_id, nombre: fila.agrupamiento }, participaciones };
    if (fila.reglas.length) c.regla = { id: fila.reglas[0], agrupamientoId: a.id, descripcion: [fila.condicion, fila.limites.join(' / ')].join(' · ') };
    return c;
  }

  // Combinaciones mínimas de firmas (lista de grupos) que cumplen una regla: ConjuntaIndistinta [A, B] q2 = A+A, A+B,
  // B+B; Conjunta [A, B] q1 = A+B. null si no se puede expandir (quorum o grupos de más).
  function firmasMinimasDe(tipo, quorum, grupos) {
    if (tipo === 'Conjunta') return [grupos.flatMap(g => Array(quorum).fill(g)).sort()];
    if (tipo !== 'ConjuntaIndistinta' || !(quorum > 0) || quorum > 4 || grupos.length > 6) return null;
    const gs = [...new Set(grupos)].sort(), out = [];
    const arma = (desde, acc) => { if (acc.length === quorum) { out.push(acc); return; } gs.slice(desde).forEach((g, i) => arma(desde + i, acc.concat(g))); };
    arma(0, []);
    return out;
  }
  // Clave de una persona para cruzar dos JSON: el DNI (el CUIT/CUIL lo contiene en las posiciones 3 a 10).
  const claveFirmante = id => { const d = String(id || '').replace(/\D/g, ''); return d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d.replace(/^0+/, '') || String(id || ''); };

  // Comparación de dos JSON 1.0 (generado contra esperado, p. ej. el de producción), en el orden GRUPO → PERTENENCIA →
  // AGRUPAMIENTO / PARTICIPACIÓN → REGLA / APLICACIÓN. La equivalencia es semántica: cada regla se expande en las
  // combinaciones mínimas de firmas que habilita (ConjuntaIndistinta [A,B] q2 = A+A, A+B, B+B; una Conjunta de un solo
  // grupo es la ConjuntaIndistinta de ese grupo), y por cada combinación y límite se comparan las facultades (los
  // códigos gemelos de una facultad son la misma) y los firmantes a los que se aplica.
  // ------------------------------------------------------------ Control del bastanteo contra el Excel del cliente
  const ContraExcel = (() => {
  // Control de un bastanteo (JSON 1.0) contra el resumen de poder (Excel del cliente), firmante por firmante, y equivalencia
  // de letras entre grupos. Lo usa revisar.js (--excel) y lo prueban valo/tests/bastanteo-excel.test.js. No toca el motor:
  // lee el modelo (M.modeloBastanteo) y el Excel ya leído (M.leerClienteBastanteo) y los compara con las mismas
  // categorías de error del skill.
  //
  // Cada firmante del Excel tiene cinco puntos; el estado de cada uno es 'ok', 'rev' (no es un error: hay que mirarlo),
  // 'dif' (diferencia) o 'na' (no se controla):
  //   pertenencia   ¿está en el bastanteo? ¿figura revocado en el resumen y el bastanteo lo incluye?
  //   grupo         letra del resumen contra el grupo del bastanteo (con equivalencia de letras)
  //   uso           INDIVIDUAL / CONJUNTA del resumen contra las reglas en las que participa
  //   combinaciones A+A, A+B… del resumen contra las combinaciones mínimas que habilitan sus reglas
  //   limite        solo firma individual: el límite del resumen contra el tope de la regla
  // Igual que el control de resúmenes (control-resumenes-review): que el bastanteo dé más que el resumen es REV (aviso);
  // que el resumen pida algo que el bastanteo no da es DIF (error).

  const ORDEN_DE_TIPOS = ['ERROR DE GRUPO', 'ERROR DE PERTENENCIA', 'ERROR DE PARTICIPACIÓN', 'ERROR DE AGRUPAMIENTO', 'ERROR DE REGLA', 'ERROR DE APLICACIÓN', 'AVISO DEL EXCEL'];
  // Dónde mirar primero (ver "Cómo razonar un caso" en SKILL.md). Es una pista, no un veredicto.
  const ORIGEN_POR_TIPO = {
    'ERROR DE GRUPO': 'Agrupación', 'ERROR DE PERTENENCIA': 'Datos (Excel, Complif u OCR)', 'ERROR DE PARTICIPACIÓN': 'Agrupación',
    'ERROR DE AGRUPAMIENTO': 'Combinación', 'ERROR DE REGLA': 'Regla', 'ERROR DE APLICACIÓN': 'Combinación', 'AVISO DEL EXCEL': 'Datos (Excel)',
  };

  // Firma individual: la regla Individual (una persona) o la ConjuntaIndistinta de una sola firma (una de cualquiera del grupo).
    const esIndividual = r => r.tipo === 'Individual' || (r.tipo === 'ConjuntaIndistinta' && r.quorum === 1);
    const digitos = v => String(v == null ? '' : v).replace(/\D/g, '');
  // Persona: el CUIT/CUIL y el DNI son lo mismo (el DNI son las posiciones 3 a 10 del CUIT).
  const dniDe = id => { const d = digitos(id); return d.length === 11 ? d.slice(2, 10).replace(/^0+/, '') : d.replace(/^0+/, ''); };
  const palabras = t => normalizar(String(t || '')).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  const miles = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const unicos = a => [...new Set(a)];

  // Combinaciones mínimas de firmas que habilita una regla (null si no se pueden calcular).
  //   ConjuntaIndistinta [A, B] q2 = A+A, A+B, B+B · Conjunta [A, B] q1 = A+B · Conjunta de un solo grupo = ConjuntaIndistinta.
  function combosMinimos(tipo, quorum, grupos) {
    const gs = unicos(grupos).sort();
    if (!gs.length || !Number.isInteger(quorum) || quorum < 1) return null;
    if (tipo === 'Conjunta' && gs.length > 1) return [gs.flatMap(g => Array(quorum).fill(g)).sort().join('+')];
    if (quorum > 4) return null;
    const out = [];
    const rec = (desde, acum) => {
      if (acum.length === quorum) { out.push(acum.join('+')); return; }
      for (let i = desde; i < gs.length; i++) rec(i, acum.concat(gs[i]));
    };
    rec(0, []);
    return out;
  }

  // pares: [letra de origen, letras de destino posibles de una persona]. Devuelve el renombre origen → destino.
  // consistente = false si una misma letra apunta a dos grupos distintos o dos letras al mismo grupo: no hay equivalencia.
  function mapaDeLetras(pares) {
    const cand = new Map();
    pares.forEach(([l, dest]) => {
      const s = new Set(dest);
      cand.set(l, cand.has(l) ? new Set([...cand.get(l)].filter(x => s.has(x))) : s);
    });
    const mapa = {};
    let consistente = true;
    [...cand.keys()].sort().forEach(l => {
      const c = [...cand.get(l)].sort();
      if (!c.length) { consistente = false; return; }
      mapa[l] = c.includes(l) ? l : c[0];
    });
    if (new Set(Object.values(mapa)).size !== Object.keys(mapa).length) consistente = false;
    return consistente ? { mapa, consistente } : { mapa: {}, consistente };
  }

  // Equivalencia de letras entre dos modelos de bastanteo: renombre de las letras de B a las de A, según en qué grupo
  // está la misma persona en cada uno. Sirve para comparar dos JSON que nombran distinto los mismos grupos.
  function equivalenciaDeLetras(mA, mB) {
    const gruposDe = (m, fid) => m.pertenencias.filter(p => p.firmante_id === fid).map(p => p.grupo_id);
    const enA = new Map();
    mA.firmantes.forEach(f => { enA.set(dniDe(f.id) || `n:${palabras(f.nombre)}`, f); enA.set(`n:${palabras(f.nombre)}`, f); });
    const pares = [];
    mB.firmantes.forEach(f => {
      const fa = enA.get(dniDe(f.id)) || enA.get(`n:${palabras(f.nombre)}`);
      const gB = gruposDe(mB, f.id), gA = fa ? gruposDe(mA, fa.id) : [];
      if (gB.length === 1 && gA.length) pares.push([gB[0], gA]);
    });
    return mapaDeLetras(pares);
  }

  // Copia del JSON con las letras de los grupos renombradas (apoderados y reglas), todas a la vez (A↔B no se pisa).
  function renombrarGrupos(json, mapa) {
    const copia = JSON.parse(JSON.stringify(json));
    const ren = g => { const l = String(g == null ? '' : g).trim().toUpperCase().replace(/^GRUPO\s+/, ''); return Object.prototype.hasOwnProperty.call(mapa, l) ? mapa[l] : g; };
    (copia.apoderados || []).forEach(a => { if (Array.isArray(a.grupos)) a.grupos = a.grupos.map(ren); });
    (copia.reglasFirma || []).forEach(r => { if (Array.isArray(r.grupos)) r.grupos = r.grupos.map(ren); });
    return copia;
  }

  // Qué reglas del modelo alcanzan a un firmante y en qué grupos participa en cada una.
  function datosDeFirmante(m, fid) {
    const grupos = m.pertenencias.filter(p => p.firmante_id === fid).map(p => p.grupo_id).sort();
    const reglas = [];
    m.reglas.forEach(rg => {
      const ags = m.aplicaciones.filter(a => a.regla_id === rg.id).map(a => m.agrupamientos.find(x => x.id === a.agrupamiento_id)).filter(Boolean);
      const mios = unicos(ags.filter(a => m.participaciones.some(p => p.agrupamiento_id === a.id && p.firmante_id === fid)).map(a => a.grupo_id));
      if (mios.length) reglas.push({ regla: rg, grupos: unicos(ags.map(a => a.grupo_id)).sort(), mios });
    });
    return { grupos, reglas };
  }

  function compararConExcel(json, cliente) {
    const m = modeloBastanteo(json);
    const diferencias = [];
    const agregar = (tipo, nivel, detalle, firmante) => diferencias.push({ tipo, nivel, detalle, firmante: firmante || null });
    const error = (tipo, detalle, f) => agregar(tipo, 'error', detalle, f);
    const aviso = (tipo, detalle, f) => agregar(tipo, 'aviso', detalle, f);
    const P = (estado, detalle = '') => ({ estado, detalle });
    const exFirmantes = (cliente && cliente.firmantes) || [];
    const salida = { firmantes: [], diferencias, equivalenciaLetras: {} };
    const cerrar = () => {
      diferencias.sort((x, y) => (x.nivel === y.nivel ? 0 : x.nivel === 'error' ? -1 : 1) || ORDEN_DE_TIPOS.indexOf(x.tipo) - ORDEN_DE_TIPOS.indexOf(y.tipo));
      return salida;
    };

    // Datos de la empresa.
    const cuitEx = digitos(cliente && cliente.cuit), cuitJs = digitos(json.empresa && json.empresa.cuit);
    if (cuitEx && cuitJs && cuitEx !== cuitJs) aviso('AVISO DEL EXCEL', `El CUIT de la empresa del resumen (${cuitEx}) no es el del bastanteo (${cuitJs}).`);
    const razonEx = palabras(cliente && cliente.cliente), razonJs = palabras(json.empresa && json.empresa.razonSocial);
    if (razonEx && razonJs && !razonEx.split(' ').some(p => p.length >= 3 && razonJs.split(' ').includes(p)))
      aviso('AVISO DEL EXCEL', `La razón social del resumen (${cliente.cliente}) no se parece a la del bastanteo (${json.empresa.razonSocial}).`);
    if (!exFirmantes.length) {
      aviso('AVISO DEL EXCEL', 'El Excel no tiene firmantes (no se encontró la tabla): no se puede controlar firmante por firmante.');
      return cerrar();
    }

    // Cada firmante del Excel con su firmante del bastanteo: por CUIT, por DNI y, si no, por el nombre en cualquier orden.
    const porId = new Map(), porDni = new Map(), porNombre = new Map();
    m.firmantes.forEach(f => { porId.set(digitos(f.id), f); if (dniDe(f.id)) porDni.set(dniDe(f.id), f); porNombre.set(palabras(f.nombre), f); });
    const usados = new Set();
    const resolver = x => {
      const dni = String(x.dni || '').replace(/^0+/, '');
      const f = (x.cuit && porId.get(digitos(x.cuit))) || (dni && porDni.get(dni)) || porNombre.get(palabras(x.nombre)) || null;
      if (f) usados.add(f.id);
      return f;
    };
    const pares = exFirmantes.map(x => [x, resolver(x)]);

    // Equivalencia de letras: la del resumen puede nombrar con otra letra el mismo grupo.
    const eq = mapaDeLetras(pares.filter(([x, f]) => f && x.uso && x.uso.grupo).map(([x, f]) => {
      const gs = datosDeFirmante(m, f.id).grupos;
      return [x.uso.grupo, gs.length === 1 ? gs : []];
    }).filter(([, gs]) => gs.length));
    const mapa = eq.mapa;
    const aL = l => mapa[l] || l;
    Object.entries(mapa).filter(([a, b]) => a !== b).forEach(([a, b]) => { salida.equivalenciaLetras[a] = b; });
    const cambios = Object.entries(salida.equivalenciaLetras);
    if (cambios.length) aviso('ERROR DE PERTENENCIA', `Las letras de los grupos del resumen no son las del bastanteo, pero son equivalentes (por las personas de cada grupo): ${cambios.map(([a, b]) => `${a} del resumen = ${b} del bastanteo`).join(', ')}.`);

    pares.forEach(([x, f]) => {
      const nombre = x.nombre;
      const puntos = { pertenencia: P('na'), grupo: P('na'), uso: P('na'), combinaciones: P('na'), limite: P('na') };
      if (!f) {
        error('ERROR DE PERTENENCIA', `${nombre} está en el resumen (grupo ${(x.uso && x.uso.grupo) || '—'}) y no está en el bastanteo.`, nombre);
        puntos.pertenencia = P('dif', 'no está en el bastanteo');
        salida.firmantes.push({ id: digitos(x.cuit) || x.dni || `n:${nombre}`, nombre, presente: false, puntos });
        return;
      }
      const dat = datosDeFirmante(m, f.id);
      const uso = x.uso || null;
      salida.firmantes.push({ id: f.id, nombre, presente: true, puntos });

      // Pertenencia.
      if (x.revocado) {
        error('ERROR DE PERTENENCIA', `${nombre} figura como revocado en el resumen y el bastanteo lo incluye.`, nombre);
        puntos.pertenencia = P('dif', 'revocado en el resumen');
      } else puntos.pertenencia = P('ok');

      // Grupo.
      const L = uso && uso.grupo;
      if (!L) {
        puntos.grupo = P('rev', 'el resumen no indica el grupo');
        aviso('ERROR DE PERTENENCIA', `El resumen no indica el grupo de ${nombre}.`, nombre);
      } else if (dat.grupos.some(g => g === aL(L) || (json.subgrupos && json.subgrupos[g] === aL(L)))) puntos.grupo = P('ok'); // subgrupo de la letra de la planilla por facultades distintas
      else {
        puntos.grupo = P('dif', `grupo ${L} en el resumen y ${dat.grupos.join('/') || '—'} en el bastanteo`);
        error('ERROR DE PERTENENCIA', `${nombre}: grupo ${L} en el resumen y ${dat.grupos.join('/') || '—'} en el bastanteo.`, nombre);
      }

      // Uso de firma.
      const tiposEx = (uso && uso.tipos) || [];
      const tiposJs = unicos(dat.reglas.map(rg => (esIndividual(rg.regla) ? 'INDIVIDUAL' : 'CONJUNTA')));
      if (!tiposEx.length) {
        puntos.uso = P('rev', 'el resumen no indica el uso de firma');
        aviso('ERROR DE REGLA', `El resumen no indica el uso de firma de ${nombre}.`, nombre);
      } else {
        const falta = tiposEx.filter(t => !tiposJs.includes(t)), sobra = tiposJs.filter(t => !tiposEx.includes(t));
        const palabra = t => (t === 'INDIVIDUAL' ? 'firma individual' : 'firma conjunta');
        if (falta.length) {
          puntos.uso = P('dif', `el resumen da ${falta.map(palabra).join(' y ')} y el bastanteo no`);
          error('ERROR DE REGLA', `${nombre}: el resumen da ${falta.map(palabra).join(' y ')} y el bastanteo no.`, nombre);
        } else if (sobra.length) {
          puntos.uso = P('rev', `el bastanteo da también ${sobra.map(palabra).join(' y ')}`);
          aviso('ERROR DE REGLA', `${nombre}: el bastanteo da también ${sobra.map(palabra).join(' y ')}; el resumen es más restrictivo.`, nombre);
        } else puntos.uso = P('ok');
      }

      // Firmas conjuntas.
      const exComb = unicos(((uso && uso.combinaciones) || []).map(c => c.split('+').map(aL).sort().join('+'))).sort();
      const sinCalcular = [];
      const jsComb = unicos(dat.reglas.filter(rg => !esIndividual(rg.regla)).flatMap(rg => {
        const cs = combosMinimos(rg.regla.tipo, rg.regla.quorum, rg.grupos);
        if (!cs) { sinCalcular.push(rg.regla.id); return []; }
        return cs.filter(c => c.includes('+') && c.split('+').some(l => rg.mios.includes(l)));
      })).sort();
      sinCalcular.forEach(id => aviso('ERROR DE REGLA', `${nombre}: no se pueden calcular las combinaciones de la regla ${id} (quorum o grupos fuera de rango).`, nombre));
      if (!exComb.length && !tiposEx.includes('CONJUNTA')) puntos.combinaciones = P('ok', 'no aplica');
      else if (!exComb.length) {
        puntos.combinaciones = jsComb.length ? P('rev', 'el resumen no indica las combinaciones') : P('ok');
        if (jsComb.length) aviso('ERROR DE AGRUPAMIENTO', `El resumen no indica las combinaciones de ${nombre}; el bastanteo da ${jsComb.join(', ')}.`, nombre);
      } else {
        const falta = exComb.filter(c => !jsComb.includes(c)), sobra = jsComb.filter(c => !exComb.includes(c));
        if (falta.length) {
          puntos.combinaciones = P('dif', `el resumen da ${falta.join(', ')} y el bastanteo no`);
          error('ERROR DE AGRUPAMIENTO', `${nombre}: el resumen da ${falta.join(', ')} y el bastanteo no.`, nombre);
        } else if (sobra.length) puntos.combinaciones = P('rev', `el bastanteo da también ${sobra.join(', ')}`);
        else puntos.combinaciones = P('ok');
        if (sobra.length) aviso('ERROR DE AGRUPAMIENTO', `${nombre}: el bastanteo da también ${sobra.join(', ')} y el resumen no.`, nombre);
      }

      // Límite (solo firma individual).
      const indivs = dat.reglas.filter(rg => esIndividual(rg.regla)).map(rg => rg.regla);
      if (!tiposEx.includes('INDIVIDUAL') || !indivs.length) puntos.limite = P('ok', 'no aplica');
      else {
        const exLim = uso.limite != null ? uso.limite : (x.monto_hasta > 0 && x.monto_hasta < 99999999 ? x.monto_hasta : null); // 999.999.999.999.999 = sin límite
        const txt = uso.limiteTexto || '';
        const exMon = /U\$S|USD|US\$/i.test(txt) ? 'USD' : /\$/.test(txt) ? 'ARS' : null;
        const topes = indivs.filter(r => r.monto != null);
        const lista = topes.map(r => `${r.moneda} ${miles(r.monto)}`).join(' / ');
        if (exLim != null) {
          const coincide = topes.some(r => Number(r.monto) === Number(exLim) && (!exMon || r.moneda === exMon));
          if (coincide) puntos.limite = P('ok');
          else {
            const dTxt = `${nombre}: el resumen tiene límite individual ${exMon || ''} ${miles(exLim)}`.replace('  ', ' ') + (topes.length ? ` y el bastanteo tiene tope ${lista}.` : ' y el bastanteo no tiene tope.');
            puntos.limite = P('dif', topes.length ? `límite ${miles(exLim)} en el resumen y tope ${lista} en el bastanteo` : `límite ${miles(exLim)} en el resumen y sin tope en el bastanteo`);
            error('ERROR DE REGLA', dTxt, nombre);
          }
        } else if (topes.length) {
          if (/SIN\s+L[IÍ]MITE/i.test(uso.texto || '')) {
            puntos.limite = P('dif', `el resumen dice sin límite y el bastanteo tiene tope ${lista}`);
            error('ERROR DE REGLA', `${nombre}: el resumen dice sin límite y el bastanteo tiene tope ${lista}.`, nombre);
          } else {
            puntos.limite = P('rev', `el bastanteo tiene tope ${lista} y el resumen no dice el límite`);
            aviso('ERROR DE REGLA', `${nombre}: el bastanteo tiene tope ${lista} y el resumen no dice el límite.`, nombre);
          }
        } else puntos.limite = P('ok');
      }
    });

    // Apoderados del bastanteo que no están en el resumen.
    m.firmantes.filter(f => !usados.has(f.id)).forEach(f =>
      aviso('ERROR DE PERTENENCIA', `${f.nombre} está en el bastanteo (grupo ${datosDeFirmante(m, f.id).grupos.join('/') || '—'}) y no está en el resumen.`, f.nombre));

    // Facultades marcadas con "X" en el resumen: alguna regla del bastanteo tiene que darlas. Al revés no se controla: el
    // resumen marca solo algunas facultades.
    const marcas = Object.keys((cliente && cliente.marcas) || {});
    if (marcas.length) {
      const claveDe = Object.fromEntries(BASTANTEO_CATALOGO.map(c => [c[0], c[2]]));
      const dadas = new Set(m.reglas.flatMap(r => r.circuitos).map(c => claveDe[c]).filter(Boolean));
      // "Apertura de cuenta" / "Cierre de cuenta" genéricos: alcanza con que el poder dé cuenta corriente O caja de ahorro
      // (la X no distingue el tipo de cuenta). Si ninguna de las dos está dada, se marca cada una.
      const ALTERNATIVAS = [['abrir_cuentas_corrientes', 'abrir_caja_de_ahorro'], ['cerrar_cuentas_corrientes', 'cerrar_caja_de_ahorro']];
      marcas.filter(k => !dadas.has(k)
        && !ALTERNATIVAS.some(g => g.includes(k) && g.some(o => o !== k && dadas.has(o) && marcas.includes(o)))).forEach(k => {
        const nom = (BASTANTEO_CATALOGO.find(c => c[2] === k) || [])[1];
        error('ERROR DE REGLA', `La facultad ${k}${nom ? ` (${nom})` : ''} está marcada con X en el resumen y ninguna regla del bastanteo la da.`);
      });
    }
    return cerrar();
  }
  return { compararConExcel, equivalenciaDeLetras, renombrarGrupos, combosMinimos, mapaDeLetras, ORIGEN_POR_TIPO, ORDEN_DE_TIPOS };
  })();
  const { compararConExcel, equivalenciaDeLetras, renombrarGrupos, ORIGEN_POR_TIPO: ORIGEN_ERROR_EXCEL } = ContraExcel;

  function compararBastanteos(generado, esperado) {
    const dif = [];
    const d = (tipo, detalle) => dif.push({ tipo, detalle });
    const mg = modeloBastanteo(generado), me = modeloBastanteo(esperado);
    const gG = mg.grupos.map(g => g.id), gE = me.grupos.map(g => g.id);
    gE.filter(g => !gG.includes(g)).forEach(g => d('ERROR DE GRUPO', `El grupo ${g} está en el esperado y no en el generado.`));
    gG.filter(g => !gE.includes(g)).forEach(g => d('ERROR DE GRUPO', `El grupo ${g} está en el generado y no en el esperado.`));
    const pert = m => new Map(m.firmantes.map(f => [claveFirmante(f.id), { nombre: f.nombre, grupos: m.pertenencias.filter(p => p.firmante_id === f.id).map(p => p.grupo_id).sort() }]));
    const pG = pert(mg), pE = pert(me);
    pE.forEach((v, k) => { if (!pG.has(k)) d('ERROR DE PERTENENCIA', `${v.nombre} está en el esperado (grupo ${v.grupos.join('/') || '—'}) y no en el generado.`); });
    pG.forEach((v, k) => {
      if (!pE.has(k)) { d('ERROR DE PERTENENCIA', `${v.nombre} está en el generado (grupo ${v.grupos.join('/') || '—'}) y no en el esperado.`); return; }
      if (pE.get(k).grupos.join() !== v.grupos.join()) d('ERROR DE PERTENENCIA', `${v.nombre}: grupo ${v.grupos.join('/') || '—'} en el generado y ${pE.get(k).grupos.join('/') || '—'} en el esperado.`);
    });
    // Combinación mínima + límite → { circuitos, firmantes }.
    const expandir = m => {
      const out = new Map(), sin = [];
      m.reglas.forEach(rg => {
        const agrs = m.aplicaciones.filter(a => a.regla_id === rg.id).map(a => m.agrupamientos.find(x => x.id === a.agrupamiento_id)).filter(Boolean);
        const grupos = [...new Set(agrs.map(a => a.grupo_id))].sort();
        const partDe = gs => [...new Set(agrs.filter(a => gs.includes(a.grupo_id)).flatMap(a => m.participaciones.filter(p => p.agrupamiento_id === a.id).map(p => claveFirmante(p.firmante_id))))].sort();
        const part = partDe(grupos);
        const lim = rg.monto == null ? 'sin tope' : `${rg.moneda} ${rg.monto}`;
        const combos = rg.tipo === 'Individual' ? [[`firmante ${part.join(',')}`]] : firmasMinimasDe(rg.tipo, rg.quorum, grupos);
        if (!combos) { sin.push(rg.id); return; }
        combos.forEach(c => {
          const k = `${c.join('+')} | ${lim}`;
          const x = out.get(k) || { circuitos: new Set(), firmantes: new Set(), reglas: [] };
          rg.circuitos.forEach(z => x.circuitos.add(z)); (rg.tipo === 'Individual' ? part : partDe(c)).forEach(z => x.firmantes.add(z)); x.reglas.push(rg.id);
          out.set(k, x);
        });
      });
      return { out, sin };
    };
    const xG = expandir(mg), xE = expandir(me);
    [...xG.sin, ...xE.sin].forEach(id => d('ERROR DE REGLA', `${id}: no se puede comparar (quorum o grupos fuera de rango).`));
    const nombre = c => NOMBRE_CIRCUITO[c] || c;
    xE.out.forEach((v, k) => { if (!xG.out.has(k)) d('ERROR DE AGRUPAMIENTO', `La combinación ${k} está en el esperado (${v.reglas.join(', ')}) y no en el generado.`); });
    xG.out.forEach((v, k) => { if (!xE.out.has(k)) d('ERROR DE AGRUPAMIENTO', `La combinación ${k} está en el generado (${v.reglas.join(', ')}) y no en el esperado.`); });
    xE.out.forEach((ve, k) => {
      const vg = xG.out.get(k);
      if (!vg) return;
      const ce = circuitosNormales([...ve.circuitos]), cg = circuitosNormales([...vg.circuitos]);
      const falta = ce.filter(x => !cg.includes(x)), sobra = cg.filter(x => !ce.includes(x));
      if (falta.length || sobra.length) d('ERROR DE REGLA', `${k}: facultades distintas.` + (falta.length ? ` Solo en el esperado: ${falta.map(nombre).join(', ')}.` : '') + (sobra.length ? ` Solo en el generado: ${sobra.map(nombre).join(', ')}.` : ''));
      const fe = [...ve.firmantes].sort(), fg = [...vg.firmantes].sort();
      const fFalta = fe.filter(x => !fg.includes(x)), fSobra = fg.filter(x => !fe.includes(x));
      const nom = (m, k2) => (m.firmantes.find(f => claveFirmante(f.id) === k2) || { nombre: k2 }).nombre;
      if (fFalta.length || fSobra.length) d('ERROR DE APLICACIÓN', `${k}: se aplica a firmantes distintos.` + (fFalta.length ? ` Solo en el esperado: ${fFalta.map(x => nom(me, x)).join(', ')}.` : '') + (fSobra.length ? ` Solo en el generado: ${fSobra.map(x => nom(mg, x)).join(', ')}.` : ''));
    });
    dif.sort((x, y) => TIPOS_DE_ERROR_BASTANTEO.indexOf(x.tipo) - TIPOS_DE_ERROR_BASTANTEO.indexOf(y.tipo));
    return { diferencias: dif, generado: mg.errores, esperado: me.errores };
  }
  // Análisis del bastanteo para la pantalla (máquina de estados de bastanteo/estado.mts): junta los errores del modelo, las
  // reglas del sistema (validarJsonBastanteo) y, si hay un JSON de referencia (p. ej. el de producción), las diferencias con
  // él. status 'ERROR' = hay observaciones que bloquean (no es un error técnico); los avisos van como hallazgos sin bloquear.
  function analizarBastanteo(json, modelo = modeloBastanteo(json), referencia = null) {
    const bloquean = [], avisan = [];
    modelo.errores.forEach(e => (e.nivel === 'error' ? bloquean : avisan).push(`${e.tipo} · ${e.detalle}`));
    validarJsonBastanteo(json).forEach(e => bloquean.push(`REGLA DEL SISTEMA · ${e}`));
    const dif = referencia ? compararBastanteos(json, referencia).diferencias : [];
    dif.forEach(x => bloquean.push(`${x.tipo} (contra la referencia) · ${x.detalle}`));
    (json.avisos || []).forEach(a => avisan.push(`AVISO · ${a}`));
    const cuenta = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
    const summary = (bloquean.length ? `${cuenta(bloquean.length, 'observación', 'observaciones')} a revisar` : 'Sin observaciones') +
      (referencia ? (dif.length ? ` (${cuenta(dif.length, 'diferencia', 'diferencias')} con la referencia)` : ' · coincide con la referencia') : '') +
      (avisan.length ? ` · ${cuenta(avisan.length, 'aviso', 'avisos')}` : '') + '.';
    return { status: bloquean.length ? 'ERROR' : 'OK', summary, findings: [...bloquean, ...avisan] };
  }
  // ------------------------------------------------------------ TXT NO COBIS
  // Diseño (hoja "NO COBIS" del archivo de inventario Payway), 156 caracteres por línea, una por ente (MIS):
  // código cliente = MIS (10, ceros a la izq.) · tipo de crédito CCASR (10, espacios a la der.) · tasa 0100000000 (10)
  // · saldo de capital = valor a descuento × 100 (14, ceros) · saldo interés (12 ceros) · saldo OCIF (12 ceros)
  // · moneda 080 · módulo "NO COBIS" (64, espacios) · fecha concesión dd/mm/aaaa · fecha vencimiento dd/mm/aaaa · operación ajustada 1.
  const NO_COBIS = { tipoCredito: 'CCASR', tasa: 100000000, tasaApi: 1, moneda: 80, modulo: 'NO COBIS', operacionAjustada: 1 };
  const ceros = (v, n) => String(v).padStart(n, '0');
  const fechaBarra = d => ceros(d.getDate(), 2) + '/' + ceros(d.getMonth() + 1, 2) + '/' + d.getFullYear();
  const claveDia = d => d.getFullYear() + '-' + ceros(d.getMonth() + 1, 2) + '-' + ceros(d.getDate(), 2);

  // Último día hábil (lunes a viernes, sin feriados) del mes de 'fecha' + 'desplazamiento' meses.
  // feriados: lista opcional de fechas 'aaaa-mm-dd'.
  function ultimoDiaHabil(fecha, desplazamiento = 0, feriados = []) {
    const f = new Set(feriados);
    const d = new Date(fecha.getFullYear(), fecha.getMonth() + desplazamiento + 1, 0);
    while (d.getDay() === 0 || d.getDay() === 6 || f.has(claveDia(d))) d.setDate(d.getDate() - 1);
    return d;
  }

  // Concesión = hoy; vencimiento = último día hábil del mes, o del mes siguiente si hoy ya es ese día.
  function fechasNoCobis(hoy = new Date(), feriados = []) {
    const concesion = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    let vencimiento = ultimoDiaHabil(concesion, 0, feriados);
    // Si hoy es el último día hábil (o ya pasó, p. ej. un sábado 31), vence el último día hábil del mes siguiente.
    if (claveDia(vencimiento) <= claveDia(concesion)) vencimiento = ultimoDiaHabil(concesion, 1, feriados);
    return { concesion, vencimiento };
  }

  function lineaNoCobis(mis, importe, fechas, tipoCredito = NO_COBIS.tipoCredito) {
    const centavos = Math.round(Number(importe) * 100);
    const codigo = String(mis).replace(/\D/g, '');
    if (!codigo || codigo.length > 10) throw new Error(`MIS inválido: ${mis}`);
    if (!(centavos >= 0) || String(centavos).length > 14) throw new Error(`Importe fuera de rango para el MIS ${mis}: ${importe}`);
    return ceros(codigo, 10) + String(tipoCredito).slice(0, 10).padEnd(10, ' ') + ceros(NO_COBIS.tasa, 10) + ceros(centavos, 14)
      + ceros(0, 12) + ceros(0, 12) + ceros(NO_COBIS.moneda, 3) + NO_COBIS.modulo.padEnd(64, ' ')
      + fechaBarra(fechas.concesion) + fechaBarra(fechas.vencimiento) + NO_COBIS.operacionAjustada;
  }

  // grupos: resultado de agruparCartera (usa g.mis y g.valor). bancosMeli: tabla Bancos MELI.
  // Van todos los MIS de Bancos MELI: con el valor a descuento si hay cartera para ese banco, si no con 0.
  // Los titulares sin MIS quedan afuera (aviso); un valor negativo se informa en 0 (aviso).
  function txtNoCobis(grupos, hoy = new Date(), feriados = [], bancosMeli = []) {
    const fechas = fechasNoCobis(hoy, feriados);
    const limpiar = v => String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    const porMis = new Map(), nombres = new Map();
    const sinMis = [], negativos = [], bancosSinMis = [];
    (bancosMeli || []).forEach(b => {
      const mis = limpiar(b.mis);
      if (!mis) { bancosSinMis.push(b); return; }
      if (!porMis.has(mis)) { porMis.set(mis, 0); nombres.set(mis, b.nombre || b.cobis || ''); }
    });
    const conDatos = new Set();
    grupos.forEach(g => {
      const mis = limpiar(g.mis);
      if (!mis) { sinMis.push(g); return; }
      conDatos.add(mis);
      if (!nombres.has(mis)) nombres.set(mis, g.ente || '');
      porMis.set(mis, round2((porMis.get(mis) || 0) + (Number(g.valor) || 0)));
    });
    const filas = [...porMis.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([mis, valor]) => {
      if (valor < 0) negativos.push(mis);
      const v = valor > 0 ? valor : 0;
      return { mis, nombre: nombres.get(mis) || '', valor: v, conDatos: conDatos.has(mis), linea: lineaNoCobis(mis, v, fechas) };
    });
    return {
      fechas, filas, sinMis, negativos, bancosSinMis,
      conDatos: filas.filter(f => f.conDatos).length,
      total: round2(filas.reduce((t, f) => t + f.valor, 0)),
      texto: filas.map(f => f.linea).join('\r\n') + (filas.length ? '\r\n' : ''),
      nombre: 'NoCobis' + fechaBarra(fechas.concesion).replace(/\//g, '').replace(/(\d{4})(\d{2})(\d{2})$/, '$1$3') + '.txt',
    };
  }


  // ------------------------------------------------ NO COBIS FCIC MELI (reporte de cupones + patrimonio del fondo)
  // Reemplaza la planilla "No Cobis" (Power Query sobre el reporte de cupones + cubo FCIAbiertos) y la "Copia de
  // 03-MARZO" (solapas PEGAR DATOS, DG y TXT DE NO COBIS): el saldo contable de la cuenta 121049010 (cubo SaldosContables,
  // día ayer hábil) se reparte entre los bancos según el peso de sus cheques en la cartera (importe actual) y se informa
  // por CUIT de la lista DG.
  const FCIC_MELI_INICIAL = {
    fondo: 'MELIFCIC', cuentaContable: '121049010', tipoCredito: 'FCICMELI',
    // Solapa DG: CUIT, ente COBIS (Hoja3), nombre.
    dg: [
      ["30500010912", "1216", "BANCO DE LA NACION ARGENTINA"],
      ["30500003193", "2520", "BANCO BBVA ARGENTINA S.A."],
      ["30500008454", "911", "BANCO SANTANDER RIO S.A."],
      ["30500010084", "2526", "BANCO MACRO S.A"],
      ["30685376349", "16724", "TARJETA NARANJA SAU"],
      ["33999242109", "2505", "BANCO DE LA PROVINCIA DE BUENOS AIRES"],
      ["30500001735", "909", "BANCO DE GALICIA Y BUENOS AIRES S.A"],
      ["30500006613", "2899", "BANCO PATAGONIA S.A"],
      ["30709447846", "13614", "INDUSTRIAL AND COMERCIAL BANK OF CHINA (ARGENTINA) S.A.U"],
      ["30999228565", "8859", "BANCO DE LA PROVINCIA DE CORDOBA S.A"],
      ["30999032083", "644", "BANCO DE LA CIUDAD DE BS AS"],
      ["33500005179", "1217", "BANCO SUPERVIELLE S.A."],
      ["30692432661", "12374", "NUEVO BANCO DE SANTA FE SA"],
      ["30590360763", "630", "Cencosud"],
      ["30500012516", "9442", "BANCO DE LA PAMPA SA"],
      ["30500011072", "2121", "BANCO HIPOTECARIO S.A."],
      ["30500014047", "10492", "BANCO PROVINCIA DEL NEUQUEN S.A."],
      ["30670157799", "9441", "NUEVO BANCO DEL CHACO SA"],
      ["30500010602", "9608", "BANCO DE CORRIENTES SA"],
      ["30571421352", "9695", "BANCO CREDICOOP COOPERATIVO LTDO"],
      ["30500012990", "15670", "BANCO DEL  CHUBUT S.A."],
      ["30500009442", "3001", "BANCO DE SAN JUAN S.A."],
      ["33707995519", "8147", "NUEVO BANCO DE ENTRE RIOS SA"],
      ["30697265895", "16996", "BANCO DE SERVICIOS FINANCIEROS CARREFOUR S.A.U"],
      ["30604731018", "2493", "BANCO COMAFI SA"],
      ["30671375900", "2993", "BANCO DE FORMOSA S.A."],
      ["30575655781", "2494", "BANCO PROVINCIA DE TIERRA DEL FUEGO"],
      ["30500098801", "11553", "BANCO DE SANTA CRUZ S.A."],
      ["33999181819", "2533", "BANCO MUNICIPAL DE ROSARIO"],
      ["30704960995", "11153", "BANCO DE SERVICIOS Y TRANSACCIONES S.A"],
      ["30712331239", "17001", "BANCO BICA S.A"],
      ["30677937560", "2509", "BANCO DEL SOL S.A."],
      ["30685029959", "9670", "BANCO INDUSTRIAL S.A."],
      ["30714195960", "17002", "BANCO COINAG S.A"],
      ["33686664649", "3958", "BANCO DE SANTIAGO DEL ESTERO S.A"],
      ["30534487491", "2524", "BANCO MERIDIAN S.A."],
      ["30535610440", "2539", "BANCO ROELA SA"],
      ["30542033637", "2986", "BANCO DE COMERCIO S.A"]
    ].map(([cuit, ente, nombre]) => ({ cuit, ente, nombre })),
    // Nombre del banco en el reporte de cupones → CUIT (columnas H:I de la planilla No Cobis).
    bancos: [
      ["Banco de la Nacion Argentina", "30500010912"],
      ["BBVA BANCO FRANCES S.A.", "30500003193"],
      ["BANCO SANTANDER RIO S.A.", "30500008454"],
      ["Banco Macro S.A.", "30500010084"],
      ["NARANJA", "30685376349"],
      ["BANCO DE LA PROV.DE BS.AS.", "33999242109"],
      ["BANCO DE GALICIA Y BUENOS AIRE", "30500001735"],
      ["Banco Patagonia S.A.", "30500006613"],
      ["ICBC", "30709447846"],
      ["Banco de la Provincia de Córdoba S.A.", "30999228565"],
      ["BANCO DE LA CIUDAD DE BS.AS.", "30999032083"],
      ["Banco Supervielle S.A.", "33500005179"],
      ["Nuevo Banco de Santa Fe S.A.", "30692432661"],
      ["Cencosud", "30590360763"],
      ["BANCO DE LA PAMPA SOC DE ECONO", "30500012516"],
      ["Banco Hipotecario S.A.", "30500011072"],
      ["BANCO PCIA DE NEUQUEN S.A.", "30500014047"],
      ["NUEVO BCO.DEL CHACO S.A.", "30670157799"],
      ["Banco de Corrientes S.A.", "30500010602"],
      ["BANCO CREDICOOP COOP LIMITADO", "30571421352"],
      ["BANCO DE CHUBUT S.A.", "30500012990"],
      ["Banco de San Juan S.A.", "30500009442"],
      ["NUEVO BCO.ENTRE RIOS S.A.", "33707995519"],
      ["BANCO DE SERVICIOS FINANCIEROS", "30697265895"],
      ["Banco Comafi S.A.", "30604731018"],
      ["Banco de Formosa S.A.", "30671375900"],
      ["BCO PCIA DE TIERRA DEL FUEGO", "30575655781"],
      ["Banco de Santa Cruz S.A.", "30500098801"],
      ["Banco Municipal de Rosario", "33999181819"],
      ["Banco de Servicios y Transacciones S.A.", "30704960995"],
      ["Banco Bica S.A.", "30712331239"],
      ["Banco del Sol", "30677937560"],
      ["Banco Industrial S.A.", "30685029959"],
      ["Banco Coinag S.A.", "30714195960"],
      ["BANCO DE SANTIAGO DEL ESTERO SA", "33686664649"],
      ["Banco Meridian", "30534487491"],
      ["Banco Roela", "30535610440"],
      ["Banco de Comercio S.A.", "30542033637"],
      ["BANCO DE LA PROV. DE CORDOBA", "30999228565"]
    ].map(([nombre, cuit]) => ({ nombre, cuit })),
  };
  // Feriados nacionales (aaaa-mm-dd) para los días hábiles.
  const FERIADOS_AR = ['2026-01-01', '2026-02-16', '2026-02-17', '2026-03-23', '2026-03-24', '2026-04-02', '2026-04-03', '2026-05-01', '2026-05-25',
    '2026-06-15', '2026-06-20', '2026-07-09', '2026-07-10', '2026-08-17', '2026-10-12', '2026-11-23', '2026-12-07', '2026-12-08', '2026-12-25',
    '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-24', '2027-03-25', '2027-03-26', '2027-04-02', '2027-05-01', '2027-05-25', '2027-06-20',
    '2027-07-09', '2027-12-08', '2027-12-25'];
  const esHabil = (d, feriados) => d.getDay() !== 0 && d.getDay() !== 6 && !(feriados || FERIADOS_AR).includes(claveDia(d));
  function diaHabilAnterior(fecha, feriados = FERIADOS_AR) {
    const d = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() - 1);
    while (!esHabil(d, feriados)) d.setDate(d.getDate() - 1);
    return d;
  }
  // Concesión = día hábil anterior a hoy; vencimiento = último día hábil de ese mes, o del mes siguiente si coinciden.
  function fechasFcicMeli(hoy = new Date(), feriados = FERIADOS_AR) {
    return fechasNoCobis(diaHabilAnterior(hoy, feriados), feriados);
  }
  const claveBanco = t => normalizar(String(t || '')).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  // Reporte de cupones (Reporte de Cheques de Pago Diferido, .xls): Fondo | Moneda | Descripción | Banco | Vencimiento |
  // Fecha | Importe Nominal | Importe Actual | … Se toman las filas del fondo y se suma el importe actual por banco.
  function leerReporteCupones(filas, fondo = 'MELIFCIC') {
    const num = v => typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/,/g, ''));
    let iBanco = 3, iImporte = 7, iFecha = 5;
    const enc = (filas || []).slice(0, 6).find(f => (f || []).some(c => /^banco$/i.test(String(c || '').trim())) && (f || []).some(c => /importe actual/i.test(String(c || ''))));
    if (enc) { iBanco = enc.findIndex(c => /^banco$/i.test(String(c || '').trim())); iImporte = enc.findIndex(c => /importe actual/i.test(String(c || ''))); }
    // Día de una celda (fecha de Excel, número de serie o texto dd/mm/aaaa) como 'aaaa-mm-dd'; '' si no es una fecha.
    const diaDe = v => {
      if (v instanceof Date) return isNaN(v) ? '' : v.getFullYear() + '-' + ceros(v.getMonth() + 1, 2) + '-' + ceros(v.getDate(), 2);
      if (typeof v === 'number') return v > 20000 && v < 80000 ? new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10) : '';
      const m = String(v == null ? '' : v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      return m ? m[3] + '-' + ceros(+m[2], 2) + '-' + ceros(+m[1], 2) : '';
    };
    // Columna "Compra" con la fecha de compra (hay otra "Compra" con la tasa: vale la que trae fechas).
    let iCompra = -1;
    if (enc) {
      const iF = enc.findIndex(c => /^fecha$/i.test(String(c || '').trim()));
      if (iF >= 0) iFecha = iF;
      const prim = (filas || []).find(f => f && String(f[0] || '').trim().toUpperCase() === String(fondo).toUpperCase());
      // El encabezado puede ser de dos filas ("Compra" arriba y "Fecha Concertación" abajo): se juntan las filas anteriores a los datos.
      const iPrim = (filas || []).indexOf(prim);
      const cab = i => (filas || []).slice(Math.max(0, iPrim - 4), Math.max(0, iPrim)).map(f => String((f || [])[i] || '')).join(' ');
      iCompra = prim ? enc.findIndex((c, i) => /compra|concertaci/i.test(cab(i)) && diaDe(prim[i])) : -1;
    }
    const porBanco = new Map();
    let total = 0, cheques = 0, fecha = null, excluidos = 0;
    (filas || []).forEach(f => {
      if (!f || String(f[0] || '').trim().toUpperCase() !== String(fondo).toUpperCase()) return;
      const v = num(f[iImporte]);
      if (!isFinite(v)) return;
      // Fecha igual a la fecha de compra: el cheque se compró el mismo día del reporte; no entra.
      if (iCompra >= 0 && diaDe(f[iFecha]) && diaDe(f[iFecha]) === diaDe(f[iCompra])) { excluidos++; return; }
      const banco = String(f[iBanco] || '').trim();
      porBanco.set(banco, (porBanco.get(banco) || 0) + v);
      total += v; cheques++;
      if (!fecha && f[iFecha] != null && f[iFecha] !== '') fecha = f[iFecha];
    });
    const grupos = [...porBanco].map(([banco, monto]) => ({ banco, monto, porcentaje: total ? monto / total : 0 })).sort((a, b) => b.monto - a.monto);
    return { grupos, total, cheques, fecha, fondo, excluidos };
  }
  // Arma la solapa DG y el TXT. base = saldo de la cuenta 121049010. cfg = { dg, bancos, tipoCredito }.
  function armarNoCobisFcic(rep, base, fechas, cfg = FCIC_MELI_INICIAL) {
    const cuitDe = new Map((cfg.bancos || []).map(b => [claveBanco(b.nombre), String(b.cuit).replace(/\D/g, '')]));
    const porCuit = new Map(), sinCuit = [];
    rep.grupos.forEach(g => {
      const cuit = cuitDe.get(claveBanco(g.banco));
      if (!cuit) { sinCuit.push(g); return; }
      const x = porCuit.get(cuit) || { porcentaje: 0, monto: 0, bancos: [] };
      x.porcentaje += g.porcentaje; x.monto += g.monto; x.bancos.push(g.banco);
      porCuit.set(cuit, x);
    });
    const enDg = new Set((cfg.dg || []).map(x => String(x.cuit).replace(/\D/g, '')));
    // Bancos con cheques que no están en la lista DG: en la planilla quedaban afuera sin aviso.
    const fueraDg = [...porCuit].filter(([c]) => !enDg.has(c)).map(([cuit, x]) => ({ cuit, bancos: x.bancos, monto: x.monto, saldo: round2(x.porcentaje * base) }));
    const tipo = cfg.tipoCredito || 'FCICMELI';
    const filas = (cfg.dg || []).map(x => {
      const cuit = String(x.cuit).replace(/\D/g, ''), g = porCuit.get(cuit);
      // Sin cheques de ese banco: saldo 0 (el SI.ERROR(…;0) de la columna C de DG).
      const saldo = g ? round2(g.porcentaje * base) : 0;
      const ente = String(x.ente || '').replace(/\D/g, '');
      return { cuit, ente, nombre: x.nombre || (g ? g.bancos.join(', ') : ''), porcentaje: g ? g.porcentaje : 0, monto: g ? g.monto : 0, saldo, conDatos: !!g,
        linea: ente ? lineaNoCobis(ente, saldo, fechas, tipo) : '' };
    });
    const validas = filas.filter(f => f.linea);
    return { fechas, base, filas, sinCuit, fueraDg, sinEnte: filas.filter(f => !f.ente),
      total: round2(validas.reduce((t, f) => t + f.saldo, 0)),
      // Como el TXT que se sube a COBIS: líneas separadas por CRLF, sin salto después de la última.
      texto: validas.map(f => f.linea).join('\r\n') };
  }
  // ------------------------------------------------ NO COBIS por API (Orquestador de Riesgos)
  // Mismo contenido que el TXT, en el formato del endpoint POST /v1/nocobis/ingreso (una operación por MIS).
  function loteApiNoCobis(t) {
    const op = f => ({
      cliente: Number(f.mis), banco: f.nombre, tipoCredito: NO_COBIS.tipoCredito, moneda: NO_COBIS.moneda,
      saldoCapital: f.valor, saldoInteres: 0, saldoOcif: 0,
      fechaConcesion: fechaBarra(t.fechas.concesion), fechaVencimiento: fechaBarra(t.fechas.vencimiento), tasaInteres: NO_COBIS.tasaApi,
    });
    return {
      tipo: 'VALO NO COBIS', generado: new Date().toISOString(),
      fechaConcesion: fechaBarra(t.fechas.concesion), fechaVencimiento: fechaBarra(t.fechas.vencimiento),
      total: t.total, operaciones: t.filas.map(op),
    };
  }

  // Verificación contra la API NO COBIS (GET /v1/nocobis/operacion?cliente=): ¿la operación que me pasaron está vigente y su saldo de capital
  // es el que cargué? esperados: [{ cliente, banco, saldo, numeroOp }]; consultas: [{ cliente, http, operaciones: [...], error }] (una por cliente).
  // Con número de operación se busca esa operación entre las vigentes del cliente; sin número se toman las del tipo de crédito del lote.
  function compararOperacionesApi(esperados, consultas, tipoCredito, tolerancia = 0.005) {
    const porCliente = new Map();
    (consultas || []).forEach(c => { if (c && c.cliente != null) porCliente.set(String(c.cliente).trim(), c); });
    const num = v => (v === '' || v == null || !isFinite(Number(v)) ? null : Number(v));
    const tipo = String(tipoCredito || NO_COBIS.tipoCredito);
    return (esperados || []).map(e => {
      const cliente = String(e.cliente == null ? '' : e.cliente).trim(), saldo = num(e.saldo), nOp = num(e.numeroOp);
      const fila = { cliente, banco: e.banco || '', numeroOp: nOp, saldoCargado: saldo, estado: '', detalle: '', operacion: null, saldoApi: null, diferencia: null, otras: [] };
      const c = porCliente.get(cliente);
      if (!c) { fila.estado = 'sin_consulta'; fila.detalle = 'No se consultó este cliente.'; return fila; }
      if (c.error || (c.http != null && Number(c.http) !== 200 && Number(c.http) !== 404)) { fila.estado = 'error'; fila.detalle = String(c.error || ('HTTP ' + c.http)); return fila; }
      const ops = Array.isArray(c.operaciones) ? c.operaciones : (c.operaciones && typeof c.operaciones === 'object' ? [c.operaciones] : []);
      fila.otras = ops.map(o => ({ numeroOperacion: o.numeroOperacion, tipoCredito: o.tipoCredito, saldoCapital: num(o.saldoCapital), fechaVencimiento: o.fechaVencimiento || '' }));
      let candidatas;
      if (nOp != null) {
        candidatas = ops.filter(o => Number(o.numeroOperacion) === nOp);
        if (!candidatas.length) { fila.estado = 'no_vigente'; fila.detalle = ops.length ? `La operación ${nOp} no figura entre las vigentes del cliente (vigentes: ${ops.map(o => o.numeroOperacion).join(', ')}).` : `El cliente no tiene operaciones vigentes: la ${nOp} no está vigente.`; return fila; }
      } else {
        candidatas = ops.filter(o => String(o.tipoCredito || '').trim() === tipo);
        if (!candidatas.length && saldo === 0) { fila.estado = 'ok'; fila.detalle = 'Saldo cargado en 0 y sin operación vigente de ese tipo: coincide.'; return fila; }
        if (!candidatas.length) { fila.estado = 'sin_vigentes'; fila.detalle = ops.length ? `No hay operaciones vigentes de tipo ${tipo} (hay ${ops.length} de otros tipos).` : 'El cliente no tiene operaciones vigentes.'; return fila; }
      }
      // Si hay varias candidatas se prefiere la que coincide en saldo.
      const ok = candidatas.find(o => saldo != null && num(o.saldoCapital) != null && Math.abs(num(o.saldoCapital) - saldo) < tolerancia);
      const op = ok || candidatas[0];
      fila.operacion = op.numeroOperacion; fila.saldoApi = num(op.saldoCapital); fila.vencimiento = op.fechaVencimiento || ''; fila.tipoCredito = op.tipoCredito || '';
      // Con N° de operación también se controla el producto: tiene que ser del tipo de crédito del lote.
      if (nOp != null && String(op.tipoCredito || '').trim() !== tipo.trim()) {
        fila.diferencia = saldo == null || fila.saldoApi == null ? null : Math.round((fila.saldoApi - saldo) * 100) / 100;
        fila.estado = 'producto_distinto';
        fila.detalle = `La operación ${nOp} está vigente pero es de tipo ${op.tipoCredito || '(sin tipo)'} y no ${tipo}.` + (saldo != null && fila.diferencia !== 0 ? ' El saldo tampoco coincide.' : '');
        return fila;
      }
      if (saldo == null) { fila.estado = 'vigente'; fila.detalle = 'Vigente (no se cargó saldo para comparar).'; return fila; }
      fila.diferencia = Math.round((fila.saldoApi - saldo) * 100) / 100;
      if (ok) { fila.estado = 'ok'; fila.detalle = candidatas.length > 1 && nOp == null ? `Vigente y con el mismo saldo (hay ${candidatas.length} operaciones de ese tipo).` : 'Vigente y con el mismo saldo.'; }
      else { fila.estado = 'saldo_distinto'; fila.detalle = candidatas.length > 1 ? `Hay ${candidatas.length} operaciones vigentes y ninguna tiene el saldo cargado.` : 'Vigente, pero el saldo de capital es distinto del cargado.'; }
      return fila;
    });
  }

  // Script de PowerShell que envía el lote a la API desde una PC de la red de VALO.
  // El client_secret NO va en la página ni en el script: se pide la primera vez y queda cifrado en esa PC (DPAPI).
  function scriptPowerShellNoCobis(cfg = {}) {
    const base = cfg.baseUrl || 'http://gateway-api-microservicios-core-test.apps.closdesa.bvsa.local/riesgos';
    const token = cfg.tokenUrl || 'https://ssohomo.valo.ar/auth/realms/COBIS-TEST/protocol/openid-connect/token';
    const clientId = cfg.clientId || 'apiriesgos';
    return `# VALO - EPORTFOLIO · Envío de NO COBIS a la API del Orquestador de Riesgos (POST /v1/nocobis/ingreso)
# Uso (PowerShell, desde una PC de la red de VALO):
#   .\\nocobis-api.ps1                       -> SIMULA: valida el lote y el catálogo, muestra qué se enviaría. No envía nada.
#   .\\nocobis-api.ps1 -Enviar               -> envía las operaciones con saldo > 0 (pide confirmación).
#   .\\nocobis-api.ps1 -Enviar -Reemplazar   -> antes de ingresar, cancela las operaciones vigentes del mismo tipo de crédito de cada cliente.
#   -Archivo <ruta>  lote NoCobis_*.json descargado de la página (por defecto el más nuevo de esta carpeta o de Descargas).
#   -TipoCredito X   usa otro código del catálogo NOCOBIS en lugar del que trae el lote.
#   -OlvidarClave    borra la clave guardada y la vuelve a pedir.
# Deja NoCobis_resultado_<fecha>.csv con el resultado de cada operación (número de operación, avisos o error).
param(
  [string]$Archivo = '',
  [switch]$Enviar,
  [switch]$Reemplazar,
  [switch]$Confirmado,
  [switch]$OlvidarClave,
  [string]$TipoCredito = '',
  [string]$BaseUrl = '${base}',
  [string]$TokenUrl = '${token}',
  [string]$ClientId = '${clientId}'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Proxy de la red (p. ej. McAfee Web Gateway): se autentica con el usuario de Windows, como el navegador.
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
$Carpeta = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }

# --- lote
if (-not $Archivo) {
  $cand = @(Get-ChildItem -Path $Carpeta, (Join-Path $HOME 'Downloads') -Filter 'NoCobis*.json' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  if (-not $cand.Count) { throw 'No encontré ningún NoCobis*.json. Descargalo desde la pestaña Cartera o indicá -Archivo.' }
  $Archivo = $cand[0].FullName
}
$Lote = [IO.File]::ReadAllText($Archivo, [Text.Encoding]::UTF8) | ConvertFrom-Json
if ($Lote.tipo -ne 'VALO NO COBIS') { throw "El archivo $Archivo no es un lote NO COBIS de la página." }
$Ops = @($Lote.operaciones)
if ($TipoCredito) { foreach ($o in $Ops) { $o.tipoCredito = $TipoCredito } }
Write-Host "Lote: $Archivo"
Write-Host ("Concesión {0} · vencimiento {1} · {2} operaciones · total {3:N2}" -f $Lote.fechaConcesion, $Lote.fechaVencimiento, $Ops.Count, [double]$Lote.total)

# --- credencial (client_secret) guardada cifrada para este usuario de Windows
$ArchivoClave = Join-Path $Carpeta 'nocobis-credencial.txt'
if ($OlvidarClave -and (Test-Path $ArchivoClave)) { Remove-Item $ArchivoClave }
if (Test-Path $ArchivoClave) { $Seguro = Get-Content $ArchivoClave | ConvertTo-SecureString }
else {
  $Seguro = Read-Host "client_secret de '$ClientId' (se guarda cifrado en $ArchivoClave)" -AsSecureString
  $Seguro | ConvertFrom-SecureString | Set-Content $ArchivoClave
}
$Secreto = (New-Object System.Net.NetworkCredential('', $Seguro)).Password

# --- token OAuth2 (client credentials), reutilizado hasta que esté por vencer
$script:Token = $null; $script:Vence = [DateTime]::MinValue
function Obtener-Token([switch]$Forzar) {
  if (-not $Forzar -and $script:Token -and (Get-Date) -lt $script:Vence) { return $script:Token }
  $cuerpo = @{ client_id = $ClientId; client_secret = $Secreto; grant_type = 'client_credentials' }
  try { $r = Invoke-RestMethod -Method Post -Uri $TokenUrl -Body $cuerpo -ContentType 'application/x-www-form-urlencoded' }
  catch {
    $d = Detalle-Error $_
    throw ("No se pudo obtener el token (HTTP {0}: {1}). Si la clave es incorrecta, ejecutá con -OlvidarClave." -f $d.codigo, $d.texto)
  }
  $script:Token = $r.access_token
  $script:Vence = (Get-Date).AddSeconds([Math]::Max(30, [int]$r.expires_in - 30))
  return $script:Token
}
function Detalle-Error($e) {
  $cod = 0; $txt = $e.Exception.Message
  if ($e.Exception.Response) { try { $cod = [int]$e.Exception.Response.StatusCode } catch {} }
  if ($e.ErrorDetails -and $e.ErrorDetails.Message) { $txt = $e.ErrorDetails.Message }
  elseif ($e.Exception.Response -and $e.Exception.Response.GetResponseStream) {
    try { $txt = (New-Object IO.StreamReader($e.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
  }
  if ($cod -eq 407) { $txt = 'el proxy de internet de la red (McAfee Web Gateway) pide autenticación y no aceptó el usuario de Windows: pedile a sistemas que habiliten este sitio para PowerShell' }
  elseif ($txt -match '<html') { $txt = $txt -replace '<[^>]+>', ' ' }
  if ($txt.Length -gt 300) { $txt = $txt.Substring(0, 300) + '...' }
  return @{ codigo = $cod; texto = (($txt -replace '\\s+', ' ').Trim()) }
}
# Llama a la API; ante 401 renueva el token y reintenta una sola vez.
function Llamar-Api([string]$Metodo, [string]$Ruta, $Cuerpo = $null) {
  for ($i = 0; $i -lt 2; $i++) {
    $h = @{ Authorization = 'Bearer ' + (Obtener-Token -Forzar:($i -gt 0)) }
    try {
      if ($Cuerpo -ne $null) {
        $json = $Cuerpo | ConvertTo-Json -Depth 5 -Compress
        $r = Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $h -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
      } else { $r = Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $h }
      # Un array JSON sale elemento por elemento (PowerShell 7 lo devuelve como un solo objeto).
      if ($r -is [array]) { return $r } else { return ,$r }
    } catch {
      $d = Detalle-Error $_
      if ($d.codigo -eq 401 -and $i -eq 0) { continue }
      throw ("HTTP {0}: {1}" -f $d.codigo, $d.texto)
    }
  }
}

# --- catálogo: el tipo de crédito tiene que existir
$Catalogo = @(Llamar-Api 'Get' '/v1/nocobis/catalogo')
$Tipos = @($Catalogo | ForEach-Object { $_.tipoCredito })
$Faltan = @($Ops | ForEach-Object { $_.tipoCredito } | Sort-Object -Unique | Where-Object { $Tipos -notcontains $_ })
if ($Faltan.Count) {
  Write-Host ''
  Write-Host ("El tipo de crédito {0} no está en el catálogo NOCOBIS. Tipos disponibles:" -f ($Faltan -join ', ')) -ForegroundColor Red
  foreach ($c in $Catalogo) { Write-Host ("  {0,-12} {1}  ({2})" -f $c.tipoCredito, $c.descripcion, $c.producto) }
  throw 'Volvé a ejecutar con -TipoCredito <código correcto>.'
}

$AIngresar = @($Ops)
$ConCartera = @($Ops | Where-Object { [double]$_.saldoCapital -gt 0 }).Count
Write-Host ("Se envían {0} operaciones, igual que el TXT NO COBIS ({1} con cartera, {2} en 0)." -f $AIngresar.Count, $ConCartera, ($AIngresar.Count - $ConCartera))
foreach ($o in $Ops) { Write-Host ("  cliente {0,-6} {1,-40} {2,-10} {3,20:N2}" -f $o.cliente, $o.banco, $o.tipoCredito, [double]$o.saldoCapital) }

# Operaciones vigentes del cliente con ese tipo de crédito (la API responde 404 "Sin operaciones" cuando no hay).
function Vigentes($o) {
  try { return @(Llamar-Api 'Get' ('/v1/nocobis/operacion?cliente=' + $o.cliente) | Where-Object { $_.tipoCredito -eq $o.tipoCredito }) }
  catch { if ($_.Exception.Message -match '^HTTP 404') { return }; throw }
}
if ($Reemplazar) {
  Write-Host 'Operaciones vigentes que se cancelarían DESPUÉS de ingresar la nueva (si el ingreso falla, no se cancelan):'
  foreach ($o in $Ops) {
    $vig = @(Vigentes $o)
    foreach ($v in $vig) { Write-Host ("  cliente {0} · operación {1} · saldo {2:N2}" -f $o.cliente, $v.numeroOperacion, [double]$v.saldoCapital) }
    $o | Add-Member -NotePropertyName vigentes -NotePropertyValue $vig -Force
  }
}

if (-not $Enviar) { Write-Host ''; Write-Host 'SIMULACIÓN: no se envió nada. Para enviar, ejecutá con -Enviar.' -ForegroundColor Yellow; return }
if (-not $Confirmado) {
  $resp = Read-Host ("Escribí SI para enviar {0} operaciones a {1}" -f $AIngresar.Count, $BaseUrl)
  if ($resp -ne 'SI') { Write-Host 'Cancelado.'; return }
}

# --- envío (sin reintentos automáticos: ante un error se registra y se sigue con la próxima)
$Resultado = @()
foreach ($o in $Ops) {
  $fila = [ordered]@{ cliente = $o.cliente; banco = $o.banco; tipoCredito = $o.tipoCredito; saldoCapital = $o.saldoCapital; canceladas = ''; operacion = ''; resultado = ''; avisos = ''; error = '' }
  try {
    # Primero se ingresa la nueva; recién si sale bien se cancelan las vigentes anteriores.
    if ([double]$o.saldoCapital -ge 0) {  # todas las líneas, como el TXT (también las de saldo 0)
      $cuerpo = [ordered]@{
        cliente = [long]$o.cliente; tipoCredito = [string]$o.tipoCredito; moneda = [int]$o.moneda
        saldoCapital = [decimal]$o.saldoCapital; saldoInteres = [decimal]$o.saldoInteres; saldoOcif = [decimal]$o.saldoOcif
        fechaConcesion = [string]$o.fechaConcesion; fechaVencimiento = [string]$o.fechaVencimiento; tasaInteres = [decimal]$o.tasaInteres
      }
      $r = Llamar-Api 'Post' '/v1/nocobis/ingreso' $cuerpo
      $fila.operacion = $r.operacion; $fila.resultado = $r.resultado; $fila.avisos = (@($r.avisos) -join ' | ')
      Write-Host ("OK   cliente {0}: operación {1} {2}" -f $o.cliente, $r.operacion, $fila.avisos) -ForegroundColor Green
    } else { $fila.resultado = 'saldo 0: no se ingresa' }
    if ($Reemplazar) {
      $canc = @()
      foreach ($v in @($o.vigentes)) {
        try { $rc = Llamar-Api 'Post' '/v1/nocobis/cancelar' @{ cliente = [long]$o.cliente; numeroOp = [long]$v.numeroOperacion }; $canc += $rc.operacion }
        catch { $fila.error = ('Ingresada, pero no se pudo cancelar la operación {0}: {1}' -f $v.numeroOperacion, $_.Exception.Message) }
      }
      $fila.canceladas = ($canc -join ' ')
    }
  } catch {
    $fila.error = $_.Exception.Message
    Write-Host ("ERROR cliente {0}: {1}" -f $o.cliente, $fila.error) -ForegroundColor Red
  }
  $Resultado += New-Object PSObject -Property $fila
}
$Salida = Join-Path $Carpeta ('NoCobis_resultado_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.csv')
$Resultado | Export-Csv -Path $Salida -NoTypeInformation -Delimiter ';' -Encoding UTF8
Write-Host ''
Write-Host ("Listo: {0} ingresadas, {1} con error. Detalle en {2}" -f @($Resultado | Where-Object { $_.operacion }).Count, @($Resultado | Where-Object { $_.error }).Count, $Salida)
`;
  }

  // Agente de la cola NO COBIS: corre en una PC de la red de VALO (Programador de tareas), toma los envíos pendientes que
  // deja la página en la base compartida (Supabase), los ingresa en la API y guarda el resultado. Ver scriptPowerShellNoCobis.
  function scriptPowerShellAgenteNoCobis(cfg = {}) {
    const base = cfg.baseUrl || 'http://gateway-api-microservicios-core-test.apps.closdesa.bvsa.local/riesgos';
    const token = cfg.tokenUrl || 'https://ssohomo.valo.ar/auth/realms/COBIS-TEST/protocol/openid-connect/token';
    const clientId = cfg.clientId || 'apiriesgos';
    return `# VALO - EPORTFOLIO · Agente NO COBIS (cola de envíos de la página -> API del Orquestador de Riesgos)
# Corre en una PC de la red de VALO con salida a internet. Toma los envíos "pendientes" que deja la página,
# se loguea en la API, ingresa las operaciones y deja el resultado en la página. Si hay varias PCs con el agente,
# cada envío lo toma una sola.
# Primera vez (a mano):   powershell -ExecutionPolicy Bypass -File nocobis-agente.ps1 -Configurar
#   pide el usuario del sitio para el agente (ej. robot@valo.ar), su contraseña y el client_secret de la API;
#   quedan cifrados para este usuario de Windows en agente-credenciales.xml.
# Programado (cada 5 min): ver el comando schtasks en la página. Cada ejecución procesa los pendientes y termina.
# Registro: agente.log en esta carpeta.
param(
  [switch]$Configurar,
  [string]$Agente = '',
  [string]$SupabaseUrl = '${cfg.supabaseUrl || ''}',
  [string]$SupabaseKey = '${cfg.supabaseKey || ''}',
  [string]$BaseUrl = '${base}',
  [string]$TokenUrl = '${token}',
  [string]$ClientId = '${clientId}'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Proxy de la red (p. ej. McAfee Web Gateway): se autentica con el usuario de Windows, como el navegador.
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
$Carpeta = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$Log = Join-Path $Carpeta 'agente.log'
if (-not $Agente) { $Agente = [Environment]::MachineName }
function Anotar([string]$Texto) {
  $l = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Texto
  Add-Content -Path $Log -Value $l -Encoding UTF8
  Write-Host $l
}
function Ahora { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Detalle-Error($e) {
  $cod = 0; $txt = $e.Exception.Message
  if ($e.Exception.Response) { try { $cod = [int]$e.Exception.Response.StatusCode } catch {} }
  if ($e.ErrorDetails -and $e.ErrorDetails.Message) { $txt = $e.ErrorDetails.Message }
  elseif ($e.Exception.Response -and $e.Exception.Response.GetResponseStream) {
    try { $txt = (New-Object IO.StreamReader($e.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
  }
  if ($cod -eq 407) { $txt = 'el proxy de internet de la red (McAfee Web Gateway) pide autenticación y no aceptó el usuario de Windows: pedile a sistemas que habiliten este sitio para PowerShell' }
  elseif ($txt -match '<html') { $txt = $txt -replace '<[^>]+>', ' ' }
  if ($txt.Length -gt 300) { $txt = $txt.Substring(0, 300) + '...' }
  return ("HTTP {0}: {1}" -f $cod, (($txt -replace '\\s+', ' ').Trim()))
}

# --- credenciales (cifradas con DPAPI para el usuario de Windows que ejecuta el agente)
$ArchCred = Join-Path $Carpeta 'agente-credenciales.xml'
if ($Configurar) {
  $u = Read-Host 'Usuario del sitio para el agente (ej. robot@valo.ar)'
  $p = Read-Host 'Contraseña de ese usuario' -AsSecureString
  $s = Read-Host "client_secret de la API ('$ClientId')" -AsSecureString
  New-Object PSObject -Property @{ usuario = $u.Trim(); clave = ($p | ConvertFrom-SecureString); secreto = ($s | ConvertFrom-SecureString) } | Export-Clixml $ArchCred
  Write-Host 'Credenciales guardadas. Se prueba la conexión...'
}
if (-not (Test-Path $ArchCred)) { Anotar 'Falta configurar: ejecutá una vez nocobis-agente.ps1 -Configurar'; exit 1 }
$Cred = Import-Clixml $ArchCred
function Plano($Cifrado) { (New-Object System.Net.NetworkCredential('', ($Cifrado | ConvertTo-SecureString))).Password }
if (-not $SupabaseUrl -or -not $SupabaseKey) { Anotar 'Falta la conexión con la base (SupabaseUrl / SupabaseKey): descargá el agente desde el sitio.'; exit 1 }

# --- base compartida (Supabase): login del agente y llamadas REST
$script:SbToken = $null
function Sb-Login {
  $b = @{ email = $Cred.usuario; password = (Plano $Cred.clave) } | ConvertTo-Json -Compress
  try { $r = Invoke-RestMethod -Method Post -Uri ($SupabaseUrl + '/auth/v1/token?grant_type=password') -Headers @{ apikey = $SupabaseKey } -Body ([Text.Encoding]::UTF8.GetBytes($b)) -ContentType 'application/json' }
  catch { throw ('No se pudo iniciar sesión en el sitio con ' + $Cred.usuario + ' (' + (Detalle-Error $_) + '). Revisá el usuario o volvé a ejecutar con -Configurar.') }
  $script:SbToken = $r.access_token
}
function Sb([string]$Metodo, [string]$Ruta, $Cuerpo = $null, [string]$Prefer = '') {
  $h = @{ apikey = $SupabaseKey; Authorization = 'Bearer ' + $script:SbToken }
  if ($Prefer) { $h['Prefer'] = $Prefer }
  $u = $SupabaseUrl + '/rest/v1' + $Ruta
  try {
    if ($Cuerpo -ne $null) {
      $json = $Cuerpo | ConvertTo-Json -Depth 20 -Compress
      $r = Invoke-RestMethod -Method $Metodo -Uri $u -Headers $h -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
    } else { $r = Invoke-RestMethod -Method $Metodo -Uri $u -Headers $h }
  } catch { throw ('Base compartida: ' + (Detalle-Error $_)) }
  if ($r -is [array]) { return $r } else { return ,$r }
}
function Actualizar-Envio([string]$Path, $Cambios) { Sb 'Post' '/rpc/doc_update' @{ p_path = $Path; p_patch = $Cambios } | Out-Null }

# --- API NO COBIS: token OAuth2 (client credentials) y llamadas, renovando el token ante un 401
$script:Token = $null; $script:Vence = [DateTime]::MinValue
function Obtener-Token([switch]$Forzar) {
  if (-not $Forzar -and $script:Token -and (Get-Date) -lt $script:Vence) { return $script:Token }
  $cuerpo = @{ client_id = $ClientId; client_secret = (Plano $Cred.secreto); grant_type = 'client_credentials' }
  try { $r = Invoke-RestMethod -Method Post -Uri $TokenUrl -Body $cuerpo -ContentType 'application/x-www-form-urlencoded' }
  catch { throw ('No se pudo obtener el token de la API (' + (Detalle-Error $_) + ').') }
  $script:Token = $r.access_token
  $script:Vence = (Get-Date).AddSeconds([Math]::Max(30, [int]$r.expires_in - 30))
  return $script:Token
}
function Llamar-Api([string]$Metodo, [string]$Ruta, $Cuerpo = $null) {
  for ($i = 0; $i -lt 2; $i++) {
    $h = @{ Authorization = 'Bearer ' + (Obtener-Token -Forzar:($i -gt 0)) }
    try {
      if ($Cuerpo -ne $null) {
        $json = $Cuerpo | ConvertTo-Json -Depth 5 -Compress
        $r = Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $h -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
      } else { $r = Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $h }
      if ($r -is [array]) { return $r } else { return ,$r }
    } catch {
      $cod = 0; if ($_.Exception.Response) { try { $cod = [int]$_.Exception.Response.StatusCode } catch {} }
      if ($cod -eq 401 -and $i -eq 0) { continue }
      throw (Detalle-Error $_)
    }
  }
}
# Operaciones vigentes del cliente con ese tipo de crédito (la API responde 404 "Sin operaciones" cuando no hay).
function Vigentes($o) {
  try { return @(Llamar-Api 'Get' ('/v1/nocobis/operacion?cliente=' + $o.cliente) | Where-Object { $_.tipoCredito -eq $o.tipoCredito }) }
  catch { if ($_.Exception.Message -match '^HTTP 404') { return }; throw }
}

# --- procesar la cola
try {
  Sb-Login
  # señal de vida para la página ("Agente activo")
  Sb 'Post' '/docs' @{ path = 'maestros/agenteNoCobis'; coleccion = 'maestros'; data = @{ ultimaVez = (Ahora); agente = $Agente; usuario = $Cred.usuario } } 'resolution=merge-duplicates,return=minimal' | Out-Null
  if ($Configurar) { Obtener-Token | Out-Null; Write-Host 'OK: sesión en el sitio y token de la API correctos. Ya se puede programar la tarea.' -ForegroundColor Green }
  $Pendientes = @(Sb 'Get' '/docs?coleccion=eq.envios&data->>estado=eq.pendiente&select=path,data&order=path.asc')
} catch { Anotar ('ERROR ' + $_.Exception.Message); exit 1 }
if (-not $Pendientes.Count) { exit 0 }

foreach ($Envio in $Pendientes) {
  $Path = $Envio.path
  $tomado = $false
  try { $tomado = [bool]((Sb 'Post' '/rpc/tomar_envio' @{ p_path = $Path; p_agente = $Agente })[0]) } catch { Anotar ("ERROR al tomar $Path : " + $_.Exception.Message); continue }
  if (-not $tomado) { continue }   # lo tomó otro agente
  $Ops = @($Envio.data.lote.operaciones)
  $Reemplazar = [bool]$Envio.data.reemplazar
  Anotar ("Envío $Path : {0} operaciones (reemplazar: {1})" -f $Ops.Count, $Reemplazar)
  $Res = New-Object System.Collections.ArrayList
  $Fatal = $null
  try { Obtener-Token | Out-Null } catch { $Fatal = $_.Exception.Message }
  if (-not $Fatal) {
    foreach ($o in $Ops) {
      $fila = [ordered]@{ cliente = $o.cliente; banco = $o.banco; saldoCapital = $o.saldoCapital }
      try {
        # Primero se ingresa la nueva; recién si sale bien se cancelan las vigentes anteriores.
        $vig = @(); if ($Reemplazar) { $vig = @(Vigentes $o) }
        if ([double]$o.saldoCapital -ge 0) {  # todas las líneas, como el TXT (también las de saldo 0)
          $cuerpo = [ordered]@{
            cliente = [long]$o.cliente; tipoCredito = [string]$o.tipoCredito; moneda = [int]$o.moneda
            saldoCapital = [decimal]$o.saldoCapital; saldoInteres = [decimal]$o.saldoInteres; saldoOcif = [decimal]$o.saldoOcif
            fechaConcesion = [string]$o.fechaConcesion; fechaVencimiento = [string]$o.fechaVencimiento; tasaInteres = [decimal]$o.tasaInteres
          }
          $r = (Llamar-Api 'Post' '/v1/nocobis/ingreso' $cuerpo)[0]
          $fila.operacion = $r.operacion; $fila.resultado = $r.resultado; $fila.avisos = @($r.avisos)
        } elseif (-not $Reemplazar) { continue }
        if ($Reemplazar) {
          $canc = @(); $errC = @()
          foreach ($v in $vig) {
            try { $rc = Llamar-Api 'Post' '/v1/nocobis/cancelar' @{ cliente = [long]$o.cliente; numeroOp = [long]$v.numeroOperacion }; $canc += $rc[0].operacion }
            catch { $errC += ('no se pudo cancelar la operación {0}: {1}' -f $v.numeroOperacion, $_.Exception.Message) }
          }
          $fila.canceladas = $canc
          if ($errC.Count) { $fila.error = 'Ingresada, pero ' + ($errC -join ' | ') }
        }
      } catch { $fila.error = $_.Exception.Message }
      [void]$Res.Add($fila)
    }
  }
  $ing = @($Res | Where-Object { $_.operacion }).Count
  $err = @($Res | Where-Object { $_.error }).Count
  $cambios = @{ estado = $(if ($Fatal) { 'error' } else { 'terminado' }); terminado = (Ahora); resultados = $Res.ToArray(); ingresadas = $ing; conError = $err }
  if ($Fatal) { $cambios.error = $Fatal }
  try { Actualizar-Envio $Path $cambios } catch { Anotar ("ERROR al guardar el resultado de $Path : " + $_.Exception.Message) }
  Anotar ("Envío $Path terminado: {0} ingresadas, {1} con error{2}" -f $ing, $err, $(if ($Fatal) { ' · ' + $Fatal } else { '' }))
}
`;
  }

  // Archivo de envío en un solo paso: un .cmd (doble clic) con el lote adentro. Ingresa en la API desde la PC
  // (conectada a la red de VALO / VPN), muestra el resultado y, si viene con datos de la base, lo deja en la página.
  // cfg: { lote, envioPath, supabaseUrl, supabaseKey, token, baseUrl, tokenUrl, clientId }
  function cmdEnvioNoCobis(cfg) {
    const base = cfg.baseUrl || 'http://gateway-api-microservicios-core-test.apps.closdesa.bvsa.local/riesgos';
    const tokenUrl = cfg.tokenUrl || 'https://ssohomo.valo.ar/auth/realms/COBIS-TEST/protocol/openid-connect/token';
    const clientId = cfg.clientId || 'apiriesgos';
    const lit = v => "'" + String(v == null ? '' : v).replace(/'/g, "''") + "'";
    const lote = JSON.stringify(cfg.lote).replace(/\r?\n/g, ' ');
    const ps = `
# VALO - EPORTFOLIO · Envío NO COBIS a la API (generado ${new Date().toISOString().slice(0, 16).replace('T', ' ')})
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Proxy de la red (p. ej. McAfee Web Gateway): se autentica con el usuario de Windows, como el navegador.
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
try { $Host.UI.RawUI.WindowTitle = 'VALO - Envío NO COBIS' } catch {}
$BaseUrl = ${lit(base)}
$TokenUrl = ${lit(tokenUrl)}
$ClientId = ${lit(clientId)}
$SbUrl = ${lit(cfg.supabaseUrl)}
$SbKey = ${lit(cfg.supabaseKey)}
$SbToken = ${lit(cfg.token)}
$EnvioPath = ${lit(cfg.envioPath)}
$Lote = @'
${lote}
'@ | ConvertFrom-Json
function Detalle-Error($e) {
  $cod = 0; $txt = $e.Exception.Message
  if ($e.Exception.Response) { try { $cod = [int]$e.Exception.Response.StatusCode } catch {} }
  if ($e.ErrorDetails -and $e.ErrorDetails.Message) { $txt = $e.ErrorDetails.Message }
  elseif ($e.Exception.Response -and $e.Exception.Response.GetResponseStream) {
    try { $txt = (New-Object IO.StreamReader($e.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
  }
  if ($cod -eq 407) { $txt = 'el proxy de internet de la red (McAfee Web Gateway) pide autenticación y no aceptó el usuario de Windows: pedile a sistemas que habiliten este sitio para PowerShell' }
  elseif ($txt -match '<html') { $txt = $txt -replace '<[^>]+>', ' ' }
  if ($txt.Length -gt 300) { $txt = $txt.Substring(0, 300) + '...' }
  if ($cod) { return ("HTTP {0}: {1}" -f $cod, (($txt -replace '\\s+', ' ').Trim())) }
  return (($txt -replace '\\s+', ' ').Trim())
}
function Sb([string]$Ruta, $Cuerpo) {
  $json = $Cuerpo | ConvertTo-Json -Depth 20 -Compress
  $r = Invoke-RestMethod -Method Post -Uri ($SbUrl + '/rest/v1' + $Ruta) -Headers @{ apikey = $SbKey; Authorization = 'Bearer ' + $SbToken } -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
  if ($r -is [array]) { return $r } else { return ,$r }
}
function Ahora { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }

Write-Host ''
Write-Host '  VALO - EPORTFOLIO · Envío NO COBIS a la API' -ForegroundColor Cyan
$Ops = @($Lote.operaciones)   # todas las líneas, igual que el TXT NO COBIS
$ConCartera = @($Ops | Where-Object { [double]$_.saldoCapital -gt 0 }).Count
Write-Host ("  {0} operaciones ({1} con cartera, {2} en 0) · total {3:N2} · concesión {4} · vencimiento {5}" -f $Ops.Count, $ConCartera, ($Ops.Count - $ConCartera), [double]$Lote.total, $Lote.fechaConcesion, $Lote.fechaVencimiento)
Write-Host ''

# 1) que nadie lo haya enviado ya (doble clic dos veces, otro usuario...)
$Informar = [bool]($SbUrl -and $EnvioPath)
if ($Informar) {
  try { $tomado = [bool]((Sb '/rpc/tomar_envio' @{ p_path = $EnvioPath; p_agente = ($env:USERNAME + '@' + [Environment]::MachineName) })[0]) }
  catch {
    $d = Detalle-Error $_
    Write-Host ('  No se pudo verificar el envío en la página (' + $d + ').') -ForegroundColor Red
    if ($d -match '^HTTP 401') { Write-Host '  El archivo venció (vale una hora): en la página tocá "Descargar de nuevo" en la lista de envíos.' }
    exit 1
  }
  if (-not $tomado) { Write-Host '  Este envío ya se procesó o se canceló: no se envía de nuevo. Mirá el resultado en la página.' -ForegroundColor Yellow; exit 0 }
}

# 2) clave de la API: se pide la primera vez y queda cifrada para este usuario de Windows
$Dir = Join-Path $env:APPDATA 'VALO'
$ArchClave = Join-Path $Dir 'nocobis-credencial.txt'
function Pedir-Clave {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  $s = Read-Host "  Primera vez: pegá el client_secret de la API ('$ClientId')" -AsSecureString
  $s | ConvertFrom-SecureString | Set-Content $ArchClave
  return $s
}
$Seguro = if (Test-Path $ArchClave) { Get-Content $ArchClave | ConvertTo-SecureString } else { Pedir-Clave }

# 3) login (token) e ingreso, operación por operación
$Res = New-Object System.Collections.ArrayList
$Fatal = $null
$Token = $null
for ($intento = 0; $intento -lt 2 -and -not $Token; $intento++) {
  $sec = (New-Object System.Net.NetworkCredential('', $Seguro)).Password
  try {
    $t = Invoke-RestMethod -Method Post -Uri $TokenUrl -Body @{ client_id = $ClientId; client_secret = $sec; grant_type = 'client_credentials' } -ContentType 'application/x-www-form-urlencoded'
    $Token = $t.access_token
    Write-Host '  Login OK' -ForegroundColor Green
  } catch {
    $d = Detalle-Error $_
    if ($intento -eq 0 -and $d -match 'invalid_client|Invalid client') { Write-Host '  La clave guardada no es válida.' -ForegroundColor Yellow; $Seguro = Pedir-Clave }
    else { $Fatal = 'No se pudo hacer el login en la API: ' + $d }
  }
}
if ($Token) {
  $script:Token = $Token
  # Llamada a la API; si el token venció (401) se pide otro y se reintenta una vez.
  function Api([string]$Metodo, [string]$Ruta, $Cuerpo = $null) {
    for ($i = 0; $i -lt 2; $i++) {
      $hh = @{ Authorization = 'Bearer ' + $script:Token }
      try {
        if ($Cuerpo -ne $null) {
          $json = $Cuerpo | ConvertTo-Json -Depth 5 -Compress
          return Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $hh -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
        }
        return Invoke-RestMethod -Method $Metodo -Uri ($BaseUrl + $Ruta) -Headers $hh
      } catch {
        $c = 0; if ($_.Exception.Response) { try { $c = [int]$_.Exception.Response.StatusCode } catch {} }
        if ($c -eq 401 -and $i -eq 0) {
          $sec = (New-Object System.Net.NetworkCredential('', $Seguro)).Password
          $script:Token = (Invoke-RestMethod -Method Post -Uri $TokenUrl -Body @{ client_id = $ClientId; client_secret = $sec; grant_type = 'client_credentials' } -ContentType 'application/x-www-form-urlencoded').access_token
          continue
        }
        throw
      }
    }
  }
  # Operaciones vigentes del cliente con ese tipo de crédito (la API responde 404 "Sin operaciones" cuando no hay).
  function Vigentes($o) {
    try { return @(Api 'Get' ('/v1/nocobis/operacion?cliente=' + $o.cliente) | ForEach-Object { $_ } | Where-Object { $_.tipoCredito -eq $o.tipoCredito }) }
    catch { $c = 0; if ($_.Exception.Response) { try { $c = [int]$_.Exception.Response.StatusCode } catch {} }; if ($c -eq 404) { return }; throw }
  }
  foreach ($o in $Ops) {
    $fila = [ordered]@{ cliente = $o.cliente; banco = $o.banco; saldoCapital = $o.saldoCapital }
    try {
      # Primero se ingresa la nueva; recién si sale bien se cancelan las vigentes anteriores.
      $vig = @(); if ($Lote.reemplazar) { $vig = @(Vigentes $o) }
      if ([double]$o.saldoCapital -ge 0) {  # todas las líneas, como el TXT (también las de saldo 0)
        $cuerpo = [ordered]@{
          cliente = [long]$o.cliente; tipoCredito = [string]$o.tipoCredito; moneda = [int]$o.moneda
          saldoCapital = [decimal]$o.saldoCapital; saldoInteres = [decimal]$o.saldoInteres; saldoOcif = [decimal]$o.saldoOcif
          fechaConcesion = [string]$o.fechaConcesion; fechaVencimiento = [string]$o.fechaVencimiento; tasaInteres = [decimal]$o.tasaInteres
        }
        $r = Api 'Post' '/v1/nocobis/ingreso' $cuerpo
        $fila.operacion = $r.operacion; $fila.resultado = $r.resultado; $fila.avisos = @($r.avisos)
        Write-Host ("  OK     {0,-6} {1,-38} operación {2}" -f $o.cliente, $o.banco, $r.operacion) -ForegroundColor Green
      }
      if ($Lote.reemplazar) {
        $canc = @(); $errC = @()
        foreach ($v in $vig) {
          try {
            $rc = Api 'Post' '/v1/nocobis/cancelar' @{ cliente = [long]$o.cliente; numeroOp = [long]$v.numeroOperacion }
            $canc += $rc.operacion
            Write-Host ("         {0,-6} {1,-38} cancelada la anterior {2}" -f $o.cliente, $o.banco, $v.numeroOperacion)
          } catch { $errC += ('no se pudo cancelar la operación {0}: {1}' -f $v.numeroOperacion, (Detalle-Error $_)) }
        }
        $fila.canceladas = $canc
        if ($errC.Count) { $fila.error = 'Ingresada, pero ' + ($errC -join ' | '); Write-Host ("  AVISO  {0,-6} {1,-38} {2}" -f $o.cliente, $o.banco, $fila.error) -ForegroundColor Yellow }
      }
    } catch {
      $fila.error = Detalle-Error $_
      Write-Host ("  ERROR  {0,-6} {1,-38} {2}" -f $o.cliente, $o.banco, $fila.error) -ForegroundColor Red
      if ($fila.error -match 'could not be resolved|remote name|No such host|Name or service not known|resolver el nombre|Unable to connect|No es posible conectar|actively refused|denegó') {
        $Fatal = 'No se llega a la API: conectate a la red de VALO o a la VPN y volvé a ejecutar el archivo.'
        [void]$Res.Add($fila); break
      }
    }
    [void]$Res.Add($fila)
  }
}
$ing = @($Res | Where-Object { $_.operacion }).Count
$err = @($Res | Where-Object { $_.error }).Count

# 4) resultado a la página
if ($Informar) {
  # Si no se ingresó nada por un problema de conexión o de login, vuelve a quedar pendiente para reintentar con el mismo archivo.
  $cambios = @{ estado = $(if ($Fatal -and -not $ing) { 'pendiente' } else { 'terminado' }); terminado = (Ahora); resultados = $Res.ToArray(); ingresadas = $ing; conError = $err }
  $cambios.error = $(if ($Fatal) { $Fatal } else { '' })
  try { Sb '/rpc/doc_update' @{ p_path = $EnvioPath; p_patch = $cambios } | Out-Null }
  catch { Write-Host ('  No se pudo dejar el resultado en la página (' + (Detalle-Error $_) + ').') -ForegroundColor Yellow }
}
Write-Host ''
if ($Fatal) { Write-Host ('  ' + $Fatal) -ForegroundColor Red }
Write-Host ("  Listo: {0} operaciones ingresadas, {1} con error." -f $ing, $err) -ForegroundColor $(if ($err -or $Fatal) { 'Yellow' } else { 'Green' })
`;
    // Cabecera de .cmd: para cmd es una etiqueta; para PowerShell, un comentario. Ejecuta el resto con PowerShell.
    const cab = `<# :
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); Invoke-Expression $f"
echo.
pause
exit /b
#>`;
    return (cab + ps).replace(/\r?\n/g, '\r\n');
  }

  // Verificación en la API en un solo paso, igual que el envío: un .cmd (doble clic, PC en la red de VALO / VPN) con las filas adentro. Solo CONSULTA
  // (GET /v1/nocobis/operacion) y deja las operaciones vigentes de cada cliente en la página (verificaciones/<id>), que hace la comparación.
  // cfg: { filas: [{ cliente, banco, saldo, numeroOp }], verifPath, supabaseUrl, supabaseKey, token, baseUrl, tokenUrl, clientId }
  function cmdVerificarNoCobis(cfg) {
    const base = cfg.baseUrl || 'http://gateway-api-microservicios-core-test.apps.closdesa.bvsa.local/riesgos';
    const tokenUrl = cfg.tokenUrl || 'https://ssohomo.valo.ar/auth/realms/COBIS-TEST/protocol/openid-connect/token';
    const clientId = cfg.clientId || 'apiriesgos';
    const lit = v => "'" + String(v == null ? '' : v).replace(/'/g, "''") + "'";
    const datos = JSON.stringify({ filas: cfg.filas || [] }).replace(/\r?\n/g, ' ');
    const ps = `
# VALO - EPORTFOLIO · Verificación NO COBIS en la API, solo consulta (generado ${new Date().toISOString().slice(0, 16).replace('T', ' ')})
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
try { $Host.UI.RawUI.WindowTitle = 'VALO - Verificación NO COBIS' } catch {}
$BaseUrl = ${lit(base)}
$TokenUrl = ${lit(tokenUrl)}
$ClientId = ${lit(clientId)}
$SbUrl = ${lit(cfg.supabaseUrl)}
$SbKey = ${lit(cfg.supabaseKey)}
$SbToken = ${lit(cfg.token)}
$VerifPath = ${lit(cfg.verifPath)}
$Datos = @'
${datos}
'@ | ConvertFrom-Json
function Detalle-Error($e) {
  $cod = 0; $txt = $e.Exception.Message
  if ($e.Exception.Response) { try { $cod = [int]$e.Exception.Response.StatusCode } catch {} }
  if ($e.ErrorDetails -and $e.ErrorDetails.Message) { $txt = $e.ErrorDetails.Message }
  elseif ($e.Exception.Response -and $e.Exception.Response.GetResponseStream) {
    try { $txt = (New-Object IO.StreamReader($e.Exception.Response.GetResponseStream())).ReadToEnd() } catch {}
  }
  if ($cod -eq 407) { $txt = 'el proxy de internet de la red (McAfee Web Gateway) pide autenticación y no aceptó el usuario de Windows: pedile a sistemas que habiliten este sitio para PowerShell' }
  elseif ($txt -match '<html') { $txt = $txt -replace '<[^>]+>', ' ' }
  if ($txt.Length -gt 300) { $txt = $txt.Substring(0, 300) + '...' }
  if ($cod) { return ("HTTP {0}: {1}" -f $cod, (($txt -replace '\\s+', ' ').Trim())) }
  return (($txt -replace '\\s+', ' ').Trim())
}
function Sb([string]$Ruta, $Cuerpo) {
  $json = $Cuerpo | ConvertTo-Json -Depth 20 -Compress
  $r = Invoke-RestMethod -Method Post -Uri ($SbUrl + '/rest/v1' + $Ruta) -Headers @{ apikey = $SbKey; Authorization = 'Bearer ' + $SbToken } -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json; charset=utf-8'
  if ($r -is [array]) { return $r } else { return ,$r }
}
function Ahora { (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }

Write-Host ''
Write-Host '  VALO - EPORTFOLIO · Verificación NO COBIS en la API (solo consulta)' -ForegroundColor Cyan
$Filas = @($Datos.filas)
$Clientes = @($Filas | ForEach-Object { [long]$_.cliente } | Sort-Object -Unique)
Write-Host ("  {0} filas · {1} clientes a consultar" -f $Filas.Count, $Clientes.Count)
Write-Host ''
$Informar = [bool]($SbUrl -and $VerifPath)

# 1) clave de la API: la misma que usa el envío (queda cifrada para este usuario de Windows)
$Dir = Join-Path $env:APPDATA 'VALO'
$ArchClave = Join-Path $Dir 'nocobis-credencial.txt'
function Pedir-Clave {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  $s = Read-Host "  Primera vez: pegá el client_secret de la API ('$ClientId')" -AsSecureString
  $s | ConvertFrom-SecureString | Set-Content $ArchClave
  return $s
}
$Seguro = if (Test-Path $ArchClave) { Get-Content $ArchClave | ConvertTo-SecureString } else { Pedir-Clave }

# 2) login (token)
$Cons = New-Object System.Collections.ArrayList
$Fatal = $null
$Token = $null
for ($intento = 0; $intento -lt 2 -and -not $Token; $intento++) {
  $sec = (New-Object System.Net.NetworkCredential('', $Seguro)).Password
  try {
    $t = Invoke-RestMethod -Method Post -Uri $TokenUrl -Body @{ client_id = $ClientId; client_secret = $sec; grant_type = 'client_credentials' } -ContentType 'application/x-www-form-urlencoded'
    $Token = $t.access_token
    Write-Host '  Login OK' -ForegroundColor Green
  } catch {
    $d = Detalle-Error $_
    if ($intento -eq 0 -and $d -match 'invalid_client|Invalid client') { Write-Host '  La clave guardada no es válida.' -ForegroundColor Yellow; $Seguro = Pedir-Clave }
    else { $Fatal = 'No se pudo hacer el login en la API: ' + $d }
  }
}

# 3) consulta de las operaciones vigentes de cada cliente (la API responde 404 cuando no hay)
if ($Token) {
  $script:Token = $Token
  function Api-Get([string]$Ruta) {
    for ($i = 0; $i -lt 2; $i++) {
      try { return Invoke-RestMethod -Method Get -Uri ($BaseUrl + $Ruta) -Headers @{ Authorization = 'Bearer ' + $script:Token } }
      catch {
        $c = 0; if ($_.Exception.Response) { try { $c = [int]$_.Exception.Response.StatusCode } catch {} }
        if ($c -eq 401 -and $i -eq 0) {
          $sec = (New-Object System.Net.NetworkCredential('', $Seguro)).Password
          $script:Token = (Invoke-RestMethod -Method Post -Uri $TokenUrl -Body @{ client_id = $ClientId; client_secret = $sec; grant_type = 'client_credentials' } -ContentType 'application/x-www-form-urlencoded').access_token
          continue
        }
        throw
      }
    }
  }
  foreach ($c in $Clientes) {
    $fila = [ordered]@{ cliente = $c; http = 200; operaciones = @(); error = '' }
    try {
      $r = @(Api-Get ('/v1/nocobis/operacion?cliente=' + $c) | ForEach-Object { $_ } | Where-Object { $_ -ne $null })
      $fila.operaciones = @($r | ForEach-Object { [ordered]@{ numeroOperacion = $_.numeroOperacion; tipoCredito = $_.tipoCredito; saldoCapital = $_.saldoCapital; fechaVencimiento = $_.fechaVencimiento } })
      $det = ($r | ForEach-Object { '{0} ({1:N2})' -f $_.numeroOperacion, [double]$_.saldoCapital }) -join ' · '
      Write-Host ("  MIS {0,-6} {1} operaciones vigentes {2}" -f $c, $r.Count, $det)
    } catch {
      $cod = 0; if ($_.Exception.Response) { try { $cod = [int]$_.Exception.Response.StatusCode } catch {} }
      if ($cod -eq 404) { $fila.http = 404; Write-Host ("  MIS {0,-6} sin operaciones vigentes" -f $c) }
      else {
        $fila.http = $cod; $fila.error = Detalle-Error $_
        Write-Host ("  ERROR  MIS {0,-6} {1}" -f $c, $fila.error) -ForegroundColor Red
        if ($fila.error -match 'could not be resolved|remote name|No such host|Name or service not known|resolver el nombre|Unable to connect|No es posible conectar|actively refused|denegó') {
          $Fatal = 'No se llega a la API: conectate a la red de VALO o a la VPN y volvé a ejecutar el archivo.'
          [void]$Cons.Add($fila); break
        }
      }
    }
    [void]$Cons.Add($fila)
  }
}

# 4) resultado a la página (ahí se compara con el N° de operación y el saldo cargados)
if ($Informar) {
  $cambios = @{ estado = 'terminado'; terminado = (Ahora); consultas = $Cons.ToArray(); error = $(if ($Fatal) { $Fatal } else { '' }) }
  try { Sb '/rpc/doc_update' @{ p_path = $VerifPath; p_patch = $cambios } | Out-Null; Write-Host ''; Write-Host '  Resultado enviado a la página: volvé a VALO para ver la comparación.' -ForegroundColor Green }
  catch {
    $d = Detalle-Error $_
    Write-Host ('  No se pudo dejar el resultado en la página (' + $d + ').') -ForegroundColor Yellow
    if ($d -match '^HTTP 401') { Write-Host '  El archivo venció (vale una hora): en la página tocá "Verificar" de nuevo.' }
  }
}
Write-Host ''
if ($Fatal) { Write-Host ('  ' + $Fatal) -ForegroundColor Red }
Write-Host ("  Listo: {0} clientes consultados." -f $Cons.Count) -ForegroundColor $(if ($Fatal) { 'Yellow' } else { 'Green' })
`;
    const cab = `<# :
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[IO.File]::ReadAllText('%~f0',[Text.Encoding]::UTF8); Invoke-Expression $f"
echo.
pause
exit /b
#>`;
    return (cab + ps).replace(/\r?\n/g, '\r\n');
  }

  // Prueba de conexión con la API NO COBIS: solo consultas (red, token, catálogo y operaciones de un cliente).
  function scriptPowerShellProbarNoCobis(cfg = {}) {
    const base = cfg.baseUrl || 'http://gateway-api-microservicios-core-test.apps.closdesa.bvsa.local/riesgos';
    const token = cfg.tokenUrl || 'https://ssohomo.valo.ar/auth/realms/COBIS-TEST/protocol/openid-connect/token';
    const clientId = cfg.clientId || 'apiriesgos';
    const tipo = cfg.tipoCredito || NO_COBIS.tipoCredito;
    const cliente = cfg.cliente || 644;
    return `# VALO - EPORTFOLIO · Prueba de conexión con la API NO COBIS (Orquestador de Riesgos)
# SOLO CONSULTA: no ingresa ni cancela operaciones. Clic derecho -> "Ejecutar con PowerShell",
# o: powershell -ExecutionPolicy Bypass -File probar-api-nocobis.ps1
# Usa la misma clave guardada que nocobis-api.ps1 (nocobis-credencial.txt en esta carpeta); si no está, la pide.
param(
  [string]$BaseUrl = '${base}',
  [string]$TokenUrl = '${token}',
  [string]$ClientId = '${clientId}',
  [string]$TipoCredito = '${tipo}',
  [long]$Cliente = ${cliente},
  [switch]$OlvidarClave,
  [switch]$SinPausa
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Proxy de la red (p. ej. McAfee Web Gateway): se autentica con el usuario de Windows, como el navegador.
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
$Carpeta = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$script:Ok = $true
function Paso([string]$Titulo, [scriptblock]$Accion) {
  Write-Host ''
  Write-Host $Titulo -ForegroundColor Cyan
  try { & $Accion; return $true }
  catch {
    $script:Ok = $false
    $m = $_.Exception.Message
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $m = $_.ErrorDetails.Message }
    try { if ($_.Exception.Response) { $m = ('HTTP {0}: {1}' -f [int]$_.Exception.Response.StatusCode, $m) } } catch {}
    Write-Host ('  [ERROR] ' + (($m -replace '\\s+', ' ').Trim())) -ForegroundColor Red
    if ($Titulo -like '3)*') { Write-Host '  Si la clave es incorrecta, volvé a ejecutar con -OlvidarClave para ingresarla de nuevo.' -ForegroundColor DarkYellow }
    return $false
  }
}
function Llega([string]$Url) {
  $u = [Uri]$Url
  $c = New-Object Net.Sockets.TcpClient
  try {
    $t = $c.BeginConnect($u.Host, $u.Port, $null, $null)
    if (-not $t.AsyncWaitHandle.WaitOne(5000)) { throw ('sin respuesta de {0}:{1} (red, VPN o firewall)' -f $u.Host, $u.Port) }
    $c.EndConnect($t)
    Write-Host ('  [OK] {0}:{1} responde' -f $u.Host, $u.Port) -ForegroundColor Green
  } finally { $c.Close() }
}

Write-Host 'Prueba de conexión con la API NO COBIS (solo consulta, no envía datos)' -ForegroundColor Yellow
Write-Host ('API:   ' + $BaseUrl)
Write-Host ('Token: ' + $TokenUrl)

$red1 = Paso '1) Red: servidor de token' { Llega $TokenUrl }
$red2 = Paso '2) Red: servidor de la API' { Llega $BaseUrl }

$Token = $null
if ($red1) {
  Paso '3) Token (OAuth2 client credentials)' {
    $ArchivoClave = Join-Path $Carpeta 'nocobis-credencial.txt'
    if ($OlvidarClave -and (Test-Path $ArchivoClave)) { Remove-Item $ArchivoClave }
    if (Test-Path $ArchivoClave) { $Seguro = Get-Content $ArchivoClave | ConvertTo-SecureString }
    else {
      $Seguro = Read-Host "  client_secret de '$ClientId' (se guarda cifrado en $ArchivoClave)" -AsSecureString
      $Seguro | ConvertFrom-SecureString | Set-Content $ArchivoClave
    }
    $sec = (New-Object System.Net.NetworkCredential('', $Seguro)).Password
    $r = Invoke-RestMethod -Method Post -Uri $TokenUrl -Body @{ client_id = $ClientId; client_secret = $sec; grant_type = 'client_credentials' } -ContentType 'application/x-www-form-urlencoded'
    if (-not $r.access_token) { throw 'el servidor no devolvió access_token' }
    $script:Token = $r.access_token
    Write-Host ('  [OK] token obtenido (vence en {0} segundos)' -f $r.expires_in) -ForegroundColor Green
  } | Out-Null
} else { Write-Host ''; Write-Host '3) Token: no se prueba (no hay red hacia el servidor de token)' -ForegroundColor DarkYellow }

if ($script:Token -and $red2) {
  $h = @{ Authorization = 'Bearer ' + $script:Token }
  Paso '4) API: catálogo NOCOBIS (GET /v1/nocobis/catalogo)' {
    $cat = @(Invoke-RestMethod -Uri ($BaseUrl + '/v1/nocobis/catalogo') -Headers $h | ForEach-Object { $_ })
    Write-Host ('  [OK] {0} tipos de crédito' -f $cat.Count) -ForegroundColor Green
    foreach ($c in $cat) { Write-Host ('       {0,-12} {1}' -f $c.tipoCredito, $c.descripcion) }
    if (@($cat | Where-Object { $_.tipoCredito -eq $TipoCredito }).Count) { Write-Host ('  [OK] el tipo {0} existe en el catálogo' -f $TipoCredito) -ForegroundColor Green }
    else { $script:Ok = $false; Write-Host ('  [ATENCIÓN] el tipo {0} NO está en el catálogo: hay que usar otro código' -f $TipoCredito) -ForegroundColor Red }
  } | Out-Null
  Paso ('5) API: operaciones del cliente {0} (GET /v1/nocobis/operacion)' -f $Cliente) {
    try { $ops = @(Invoke-RestMethod -Uri ($BaseUrl + '/v1/nocobis/operacion?cliente=' + $Cliente) -Headers $h | ForEach-Object { $_ }) }
    catch { $c = 0; if ($_.Exception.Response) { try { $c = [int]$_.Exception.Response.StatusCode } catch {} }; if ($c -eq 404) { $ops = @() } else { throw } }  # 404 = sin operaciones
    Write-Host ('  [OK] {0} operaciones vigentes' -f $ops.Count) -ForegroundColor Green
    foreach ($o in $ops) { Write-Host ('       operación {0} · {1} · saldo {2:N2} · {3} a {4}' -f $o.numeroOperacion, $o.tipoCredito, [double]$o.saldoCapital, $o.fechaAlta, $o.fechaVencimiento) }
  } | Out-Null
} else { Write-Host ''; Write-Host '4-5) API: no se prueba (falta el token o la red hacia la API)' -ForegroundColor DarkYellow }

Write-Host ''
if ($script:Ok) { Write-Host 'RESULTADO: conexión OK. No se envió ningún dato.' -ForegroundColor Green }
else { Write-Host 'RESULTADO: hay problemas (ver los [ERROR] de arriba). No se envió ningún dato.' -ForegroundColor Red }
if (-not $SinPausa) { Read-Host 'Enter para cerrar' | Out-Null }
`;
  }

  // Valores distintos de una columna con su cantidad (para elegir periodo y estados).
  function valoresDistintos(datos, col) {
    const m = new Map();
    datos.forEach(r => { const v = valorTexto(r[col]); m.set(v, (m.get(v) || 0) + 1); });
    return [...m.entries()].map(([valor, cantidad]) => ({ valor, cantidad }))
      .sort((a, b) => (!isNaN(Number(a.valor)) && !isNaN(Number(b.valor)) ? Number(a.valor) - Number(b.valor) : a.valor < b.valor ? -1 : 1));
  }

  // ---------------------------------------------- Extracción automática del BI

  const TABLA_CARTERA = 'CreditoCarteraEspejoDetalleHistorico';
  const IMPORTES_CARTERA = ['ficuo capital', 'ficuo saldo capital', 'ficuo interes', 'ficuo saldo interes',
    'ficuo int deveng calculado vn', 'ficuo saldo valor fideicomitido'];
  const id = c => '`' + String(c).replace(/`/g, '') + '`';
  const lit = v => "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

  // Consultas ClickHouse del último periodo para los negocios de Clientes.
  // Sin columna de negocio definida, el negocio se busca en Serie y en Familia.
  // cfg: { negocios, colNegocio, estadosPagos, importes, colTitular, colTipoDoc, colCredito, colEstado }
  function sqlExtraccionCartera(cfg, tipo) {
    const lista = (cfg.negocios || []).map(lit).join(', ') || "''";
    const filtroNeg = cfg.colNegocio
      ? `toString(${id(cfg.colNegocio)}) IN (${lista})`
      : `(toString(Serie) IN (${lista}) OR toString(Familia) IN (${lista}))`;
    const w = [`periodo = (SELECT max(periodo) FROM ${TABLA_CARTERA})`, filtroNeg];
    if (tipo === 'detalle') return `SELECT * FROM ${TABLA_CARTERA} WHERE ${w.join(' AND ')} FORMAT JSONEachRow`;
    const colEstado = cfg.colEstado || 'Estado Cuota';
    if (cfg.estadosPagos && cfg.estadosPagos.length) w.push(`toString(${id(colEstado)}) NOT IN (${cfg.estadosPagos.map(lit).join(', ')})`);
    const titular = id(cfg.colTitular || 'ficuo doc titular');
    const s = c => `sum(toFloat64(ifNull(${id(c)}, 0)))`;
    const importes = (cfg.importes || []).map(c => `round(${s(c)}, 2) AS ${id('Suma ' + c)}`);
    const calc = cfg.calc || {};
    if (calc.capital && calc.intDto && calc.intDev) {
      importes.unshift(`round(${s(calc.capital)}, 2) AS ${id('Saldo capital')}`, `round(${s(calc.intDto)}, 2) AS ${id('Saldo int a dto')}`,
        `round(${s(calc.intDev)}, 2) AS ${id('Int dev a cobrar')}`,
        `round(${s(calc.capital)} - ${s(calc.intDto)} + ${s(calc.intDev)}, 2) AS ${id('Valor a descuento')}`);
    }
    // Ente y MIS según el CUIT del titular (tabla Bancos MELI; el ente, si no está, de Bancos).
    // cfg.entes: [[cuit, nombre, mis], ...]
    const entes = (cfg.entes || []).filter(e => e[0] && e[1]);
    const cuitTit = `replaceRegexpAll(toString(${titular}), '[^0-9]', '')`;
    const segun = (lista, v) => lista.length ? `multiIf(${lista.map(e => `${cuitTit} = ${lit(e[0])}, ${lit(v(e))}`).join(', ')}, '')` : "''";
    const ente = segun(entes, e => e[1]);
    const mis = segun(entes.filter(e => e[2] != null && e[2] !== ''), e => e[2]);
    return `SELECT toString(${titular}) AS Titular, ${ente} AS Ente, ${mis} AS MIS, ` +
      `count() AS ${id('Cuotas impagas')}${importes.length ? ', ' + importes.join(', ') : ''} ` +
      `FROM ${TABLA_CARTERA} WHERE ${w.join(' AND ')} GROUP BY Titular ORDER BY Titular FORMAT JSONEachRow`;
  }

  // Botón de favoritos: se usa estando en la página del BI (mismo servidor que /clickhouse/).
  function bookmarkletCartera(cfg) {
    const codigo = `(async()=>{
const SQLD=${JSON.stringify(sqlExtraccionCartera(cfg, 'detalle'))};
const SQLA=${JSON.stringify(sqlExtraccionCartera(cfg, 'agrupado'))};
if(!/bi-click/i.test(location.hostname)){alert('VALO Cartera: abrí primero el BI (bi-click-desa...) y después tocá este favorito.');return;}
const q=async s=>{const u=new URL('/clickhouse/',location.origin);u.searchParams.set('database','BI_CLIC');const r=await fetch(u,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:s});if(!r.ok)throw new Error(await r.text());const t=(await r.text()).trim();return t?t.split('\\n').map(JSON.parse):[];};
const csv=f=>{if(!f.length)return '';const h=Object.keys(f[0]);return '\\ufeff'+[h,...f.map(r=>h.map(c=>{const v=r[c];return typeof v==='number'?String(v).replace('.',','):v;}))].map(x=>x.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(';')).join('\\r\\n');};
const bajar=(t,n)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t],{type:'text/csv;charset=utf-8'}));a.download=n;document.body.appendChild(a);a.click();setTimeout(()=>a.remove(),1000);};
try{const[d,g]=await Promise.all([q(SQLD),q(SQLA)]);if(!d.length){alert('VALO Cartera: el BI no devolvió filas para los negocios configurados en el último periodo.');return;}
const p=d[0].periodo||'';bajar(csv(g),'Cartera_por_titular_'+p+'.csv');setTimeout(()=>bajar(csv(d),'Cartera_detalle_'+p+'.csv'),600);
alert('VALO Cartera: periodo '+p+'\\n'+g.length+' titulares, '+d.length+' cuotas.\\nSe descargaron Cartera_por_titular y Cartera_detalle (este último se puede subir en la pestaña Cartera).');}
catch(e){alert('VALO Cartera: no se pudo consultar el BI.\\n'+e.message);}})();`;
    return 'javascript:' + encodeURIComponent(codigo.replace(/\n/g, ''));
  }

  // Script de PowerShell para el Programador de tareas de Windows.
  function scriptPowerShellCartera(cfg, carpeta, endpoint) {
    const aqui = t => t.replace(/'@/g, "' @");
    return `# VALO - EPORTFOLIO · Extracción automática de Cartera desde el BI (CreditoCarteraEspejoDetalle)
# Generado el ${new Date().toISOString().slice(0, 10)}. Negocios: ${(cfg.negocios || []).join(', ')}
# Deja en la carpeta: Cartera_por_titular_<aaaammdd>.csv, Cartera_por_titular_ULTIMO.csv,
# Cartera_detalle_<aaaammdd>.csv (se puede subir en la pestaña Cartera) y registro.log.
$ErrorActionPreference = 'Stop'
$Endpoint = '${endpoint}'
$Carpeta  = '${carpeta.replace(/'/g, "''")}'
$SqlAgrupado = @'
${aqui(sqlExtraccionCartera(cfg, 'agrupado'))}
'@
$SqlDetalle = @'
${aqui(sqlExtraccionCartera(cfg, 'detalle'))}
'@

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Proxy de la red (p. ej. McAfee Web Gateway): se autentica con el usuario de Windows, como el navegador.
try { $px = [Net.WebRequest]::DefaultWebProxy; if ($px) { $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } } catch {}
try { [Net.Http.HttpClient]::DefaultProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}
New-Item -ItemType Directory -Force -Path $Carpeta | Out-Null
$Log = Join-Path $Carpeta 'registro.log'

function Consultar([string]$Sql) {
  $Url = $Endpoint + '?database=BI_CLIC'
  $Cuerpo = [Text.Encoding]::UTF8.GetBytes($Sql)
  $R = Invoke-WebRequest -Uri $Url -Method Post -Body $Cuerpo -ContentType 'text/plain; charset=utf-8' -UseDefaultCredentials -UseBasicParsing
  $Texto = [Text.Encoding]::UTF8.GetString($R.RawContentStream.ToArray())
  $Filas = @()
  foreach ($Linea in ($Texto -split "\`n")) { if ($Linea.Trim()) { $Filas += ($Linea | ConvertFrom-Json) } }
  return ,$Filas
}

# CSV con ';', coma decimal y UTF-8 con BOM (se abre bien en Excel en español).
$Cultura = [Globalization.CultureInfo]::GetCultureInfo('es-AR')
function Guardar($Filas, [string]$Nombre) {
  $Ruta = Join-Path $Carpeta $Nombre
  $Salida = foreach ($F in $Filas) {
    $O = [ordered]@{}
    foreach ($P in $F.PSObject.Properties) {
      $V = $P.Value
      if ($V -is [double] -or $V -is [decimal] -or $V -is [single]) { $V = $V.ToString($Cultura) }
      $O[$P.Name] = $V
    }
    [pscustomobject]$O
  }
  $Lineas = $Salida | ConvertTo-Csv -Delimiter ';' -NoTypeInformation
  [IO.File]::WriteAllLines($Ruta, [string[]]$Lineas, (New-Object Text.UTF8Encoding $true))
  return $Ruta
}

try {
  $Hoy = Get-Date -Format 'yyyyMMdd'
  $Agrupado = Consultar $SqlAgrupado
  $Detalle  = Consultar $SqlDetalle
  if ($Detalle.Count -eq 0) { throw 'El BI no devolvió filas para los negocios configurados.' }
  Guardar $Agrupado "Cartera_por_titular_$Hoy.csv" | Out-Null
  Guardar $Agrupado 'Cartera_por_titular_ULTIMO.csv' | Out-Null
  Guardar $Detalle  "Cartera_detalle_$Hoy.csv" | Out-Null
  Add-Content $Log "$(Get-Date -Format s) OK periodo $($Detalle[0].periodo): $($Agrupado.Count) titulares, $($Detalle.Count) cuotas"
} catch {
  Add-Content $Log "$(Get-Date -Format s) ERROR $($_.Exception.Message)"
  exit 1
}
`;
  }

  function comandoTareaCartera(rutaScript, hora) {
    return `schtasks /Create /F /SC DAILY /ST ${hora} /TN "VALO Cartera BI" /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \\"${rutaScript}\\""`;
  }

  // SQL para consultar el BI directo (tabla del reporte CreditoCarteraEspejoDetalle).
  function sqlCartera(tabla, colNegocio, negocios, periodo, limite, desde) {
    const lista = negocios.map(n => (isNaN(Number(n)) ? `'${String(n).replace(/'/g, "''")}'` : Number(n))).join(', ');
    const w = ['1=1'];
    if (colNegocio && negocios.length) w.push(`\`${colNegocio}\` IN (${lista})`);
    if (periodo) w.push(`periodo=${Number(periodo)}`);
    return `SELECT * FROM ${tabla} WHERE ${w.join(' AND ')} LIMIT ${limite} OFFSET ${desde} FORMAT JSONEachRow`;
  }

  // ------------------------------------------------------------------- Bancos

  // Un banco está completo cuando tiene provincia real, sucursal, CUIT y código de crédito.
  function problemasBanco(b) {
    const p = [];
    if (!b) return ['No existe en la tabla Bancos'];
    if (!b.nombre) p.push('Falta el nombre');
    if (!/^\d{11}$/.test(String(b.cuit || ''))) p.push('CUIT inválido');
    if (!b.jurisdiccion || normalizar(b.jurisdiccion) === 'prueba') p.push('Jurisdicción = Prueba');
    if (b.sucursal == null || b.sucursal === '' || !isFinite(Number(b.sucursal))) p.push('Código Sucursal #N/D');
    return p;
  }

  // Los 3 dígitos del banco en el número de crédito: código con ceros a la izquierda (7 → 007);
  // si el código tiene más de 3 dígitos se toman los 3 últimos (44059 → 059).
  function prefijoBanco(codigo) {
    return String(Math.round(Number(codigo))).padStart(3, '0').slice(-3);
  }

  // Sin ceros adelante: banco 7 → "7" + ddmmaa + secuencia (los ceros de relleno del banco se quitan).
  function numeroCredito(codigoBanco, fechaDDMMYY, secuencia) {
    return (prefijoBanco(codigoBanco) + fechaDDMMYY + String(secuencia)).replace(/^0+(?=\d)/, '');
  }

  // Bancos del lote que comparten los mismos 3 dígitos (darían el mismo número de crédito).
  function prefijosRepetidos(codigos) {
    const por = new Map();
    codigos.forEach(c => {
      const p = prefijoBanco(c);
      if (!por.has(p)) por.set(p, new Set());
      por.get(p).add(Number(c));
    });
    return [...por.entries()].filter(([, set]) => set.size > 1).map(([p, set]) => ({ prefijo: p, bancos: [...set] }));
  }

  function codigoCreditoPorDefecto(codigo) {
    return String(codigo).slice(-4); // =RIGHT(A2,4)
  }

  // Valida que cada COD_BANCO del reporte exista y esté completo (Instrucciones!B8:D8).
  function controlarBancos(reporte, bancos) {
    const porCodigo = new Map(bancos.map(b => [Number(b.codigo), b]));
    const usados = new Map();
    reporte.forEach(r => {
      if (r.COD_BANCO == null) return;
      if (!usados.has(r.COD_BANCO)) usados.set(r.COD_BANCO, { codigo: r.COD_BANCO, nombreArchivo: r.NOMBRE_BANCO, filas: 0, monto: 0 });
      const u = usados.get(r.COD_BANCO);
      u.filas++;
      u.monto += r.MONTO || 0;
    });
    const detalle = [...usados.values()].sort((a, b) => a.codigo - b.codigo).map(u => {
      const banco = porCodigo.get(u.codigo);
      return Object.assign(u, { banco, problemas: problemasBanco(banco) });
    });
    return { detalle, conProblemas: detalle.filter(d => d.problemas.length) };
  }

  // Controles de las filas de origen.
  function controlarReporte(reporte) {
    const errores = [];
    reporte.forEach((r, i) => {
      const fila = i + 2;
      if (r.COD_BANCO == null) errores.push(`Fila ${fila}: COD_BANCO vacío`);
      if (r.FECHA_VENCIMIENTO == null) errores.push(`Fila ${fila}: FECHA_VENCIMIENTO vacía o inválida`);
      if (r.MONTO == null) errores.push(`Fila ${fila}: MONTO no numérico`);
    });
    return errores;
  }

  // ------------------------------------------------------------------ Cuotas

  // params: { tipoAccion, secuencia, lote, periodo, tasa, negocio, cedente }
  // opciones.orden: 'codigo' (GetNet: por código de banco) o 'nombre' (MELI: por nombre de banco, como el conversor MELI).
  function generarCuotas(reporte, bancos, params, hoy, opciones) {
    const porNombre = opciones && opciones.orden === 'nombre';
    const nombreDe = new Map();
    reporte.forEach(r => { if (r.COD_BANCO != null && !nombreDe.has(r.COD_BANCO)) nombreDe.set(r.COD_BANCO, String(r.NOMBRE_BANCO || '').toUpperCase()); });
    const ordenTexto = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const porCodigo = new Map();
    bancos.forEach(b => { if (!porCodigo.has(Number(b.codigo))) porCodigo.set(Number(b.codigo), b); });
    const sufijo = hoyDDMMYY(hoy);

    // SORT(UNIQUE(FILTER(COD_BANCO, FECHA_VENCIMIENTO))) + SUMIFS(MONTO)
    const grupos = new Map();
    reporte.forEach(r => {
      if (r.COD_BANCO == null || r.FECHA_VENCIMIENTO == null) return;
      const k = r.COD_BANCO + '|' + r.FECHA_VENCIMIENTO;
      if (!grupos.has(k)) grupos.set(k, { banco: r.COD_BANCO, fecha: r.FECHA_VENCIMIENTO, suma: 0 });
      grupos.get(k).suma += r.MONTO || 0;
    });
    const orden = [...grupos.values()].sort((a, b) =>
      (porNombre ? ordenTexto(nombreDe.get(a.banco), nombreDe.get(b.banco)) : 0) || a.banco - b.banco || a.fecha - b.fecha);

    let bancoAnterior = null, numero = 0;
    const filas = orden.map(g => {
      numero = g.banco === bancoAnterior ? numero + 1 : 1;
      bancoAnterior = g.banco;
      const b = porCodigo.get(g.banco);
      const suc = b && b.sucursal != null && b.sucursal !== '' ? Number(b.sucursal) : '';
      const cuit = b && b.cuit ? String(b.cuit) : '';
      // Número de crédito: 3 dígitos del banco + fecha ddmmyy + secuencia del lote.
      const credito = b ? numeroCredito(g.banco, sufijo, params.secuencia) : '';
      const m = round2(g.suma);
      return {
        sucursal: suc, tipo: FIJOS.tipoIdentificacion, cuit, credito, cuota: numero,
        fecha: g.fecha, importe: m, factor: 1, capital: m, valor: m, interes: 0,
        codBanco: g.banco,
      };
    });

    const encabezado = {
      tipoArchivo: 'CUOTAS',
      tipoAccion: String(params.tipoAccion || '').toUpperCase(),
      cantidad: filas.length,
      secuencia: params.secuencia,
      cesionario: FIJOS.cesionario,
      negocio: String(params.negocio),
      cedente: String(params.cedente),
      totalCapital: sumaCentavos(filas.map(f => f.capital)),
      totalValor: sumaCentavos(filas.map(f => f.valor)),
      totalInteres: sumaCentavos(filas.map(f => f.interes)),
    };
    return { encabezado, filas };
  }

  // Tasa de descuento: el formulario trae la TNA; el archivo de Créditos lleva la TEA (mismo cálculo que el modelo de desembolso:
  // TEA = ROUND((1 + TNA*30/365)^(365/30) - 1, 4)). Ambas en %, con 2 decimales.
  function tnaATea(tna) {
    const t = Number(tna) / 100;
    return isFinite(t) ? Math.round((Math.pow(1 + t * 30 / 365, 365 / 30) - 1) * 10000) / 100 : NaN;
  }
  function teaATna(tea) {
    const e = Number(tea) / 100;
    return isFinite(e) ? Math.round(((Math.pow(1 + e, 30 / 365) - 1) * 365 / 30) * 10000) / 100 : NaN;
  }

  // ---------------------------------------------------------------- Creditos

  // opciones.nombre: 'recortado' (GetNet: LEFT(nombre,30)) o 'sinComas' (MELI: SUBSTITUTE(nombre,",","")); siempre máx. 30 caracteres.
  function generarCreditos(cuotas, bancos, params, opciones) {
    const sinComas = opciones && opciones.nombre === 'sinComas';
    const grupos = new Map();
    cuotas.filas.forEach(c => {
      if (c.credito === '') return;
      if (!grupos.has(c.credito)) {
        // XLOOKUP devuelve el primer registro del crédito en Cuotas.
        grupos.set(c.credito, { credito: c.credito, cuit: c.cuit, sucursal: c.sucursal, importe: c.importe, fecha: c.fecha, capital: 0, valor: 0, interes: 0, plan: 0 });
      }
      const g = grupos.get(c.credito);
      g.capital += c.capital; g.valor += c.valor; g.interes += c.interes; g.plan++;
    });
    const ordenTexto = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // SORT de textos
    const filas = [...grupos.values()].sort((a, b) => ordenTexto(a.credito, b.credito)).map(g => {
      const banco = bancos.find(b => String(b.cuit) === String(g.cuit));
      const capital = round2(g.capital), valor = round2(g.valor);
      return {
        credito: g.credito, tipo: FIJOS.tipoIdentificacion, cuit: g.cuit,
        nombre: !banco ? '' : sinComas ? String(banco.nombre || '').replace(/,/g, '').slice(0, 30) : String(banco.nombre || '').slice(0, 30),
        capital, plan: g.plan, tna: 0, tnaPunitorio: 0, importe: round2(g.importe),
        fechaAlta: g.fecha, fechaPrimerVto: g.fecha, fechaPrimerImpago: g.fecha,
        cuotasRestantes: g.plan, montoCedido: valor, sucursal: g.sucursal,
        saldoCapital: round2(capital), valorActual: round2(valor), interes: round2(g.interes),
      };
    });
    const encabezado = {
      tipoArchivo: 'CREDITOS',
      tipoAccion: String(params.tipoAccion || '').toUpperCase(),
      motivo: FIJOS.motivo,
      cantidad: filas.length,
      periodo: Number(params.periodo),
      secuencia: params.secuencia,
      lote: params.lote,
      cesionario: String(FIJOS.cesionario),
      negocio: String(params.negocio),
      cedente: String(params.cedente),
      totalCapital: round2(filas.reduce((s, f) => s + f.saldoCapital, 0)),
      tasa: tnaATea(params.tasa), // en TEA (el formulario trae la TNA)
      totalValor: round2(filas.reduce((s, f) => s + f.valorActual, 0)),
      totalInteres: round2(filas.reduce((s, f) => s + f.interes, 0)),
    };
    return { encabezado, filas };
  }

  // ------------------------------------------------------------ Archivos TXT

  const BOM = '﻿';
  const FIN = '\r\n';

  // Emula la inferencia de tipos de pandas por columna al escribir el CSV.
  function formatearColumnaPandas(valores) {
    const hayTexto = valores.some(v => typeof v === 'string');
    const numeros = valores.filter(v => typeof v === 'number');
    if (hayTexto || numeros.length === 0) return valores.map(pyStr);
    const esFloat = valores.some(v => v == null) || numeros.some(v => !Number.isInteger(v));
    return valores.map(v => (v == null ? '' : esFloat ? pyFloat(v) : String(v)));
  }

  // Igual a GenerarCuotas.py: encabezado = fila 2 de Cuotas, detalle desde la fila 6, 13 columnas.
  function txtCuotas(cuotas) {
    const e = cuotas.encabezado;
    const enc = [e.tipoArchivo, e.tipoAccion, e.cantidad, e.secuencia, e.cesionario, e.negocio, e.cedente,
      e.totalCapital, e.totalValor, e.totalInteres, null, null, null];
    const filas = cuotas.filas.map(f => [f.sucursal, f.tipo, f.cuit === '' ? '' : Number(f.cuit), f.credito, f.cuota,
      fechaYYYYMMDD(f.fecha), f.importe, f.factor, f.capital, f.valor, f.interes, null, null]);
    // Los CUIT se imprimen tal cual (11 dígitos) aunque sean números.
    const columnas = enc.map((_, c) => formatearColumnaPandas(filas.map(f => f[c])));
    const lineas = [lineaCsv(enc.map(pyStr))];
    filas.forEach((f, i) => lineas.push(lineaCsv(columnas.map(col => col[i]))));
    return BOM + lineas.join(FIN) + FIN;
  }

  // Igual a GenerarCreditos.py: filas 1, 4 y 7+ de Creditos, 18 columnas.
  function txtCreditos(creditos) {
    const e = creditos.encabezado;
    const ancho = 18;
    const completar = arr => arr.concat(Array(Math.max(0, ancho - arr.length)).fill(null));
    const lineas = [
      completar(['CAP', 'TD', 'CAPADESC', 'INTADESC']),
      completar([e.tipoArchivo, e.tipoAccion, e.motivo, e.cantidad, e.periodo, e.secuencia, e.lote, e.cesionario,
        e.negocio, e.cedente, e.totalCapital, e.tasa, e.totalValor, e.totalInteres]),
    ];
    creditos.filas.forEach(f => lineas.push([f.credito, f.tipo, f.cuit === '' ? '' : Number(f.cuit), f.nombre, f.capital,
      f.plan, f.tna, f.tnaPunitorio, f.importe, fechaDDMMYY(f.fechaAlta), fechaDDMMYY(f.fechaPrimerVto),
      fechaDDMMYY(f.fechaPrimerImpago), f.cuotasRestantes, f.montoCedido, f.sucursal, f.saldoCapital,
      f.valorActual, f.interes]));
    return BOM + lineas.map(l => lineaCsv(l.map(pyStr))).join(FIN) + FIN;
  }

  // Cuotas<Cliente><ddmmaa>.csv / Creditos<Cliente><ddmmaa>.csv (nombre del cliente sin acentos, espacios ni símbolos).
  function nombreArchivo(tipo, hoy, extension, cliente) {
    const nombre = String(cliente || 'GetNet').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '') || 'GetNet';
    return (tipo === 'cuotas' ? 'Cuotas' : 'Creditos') + nombre + hoyDDMMYY(hoy) + '.' + (extension || 'csv');
  }

  // ------------------------------------------------- Carta de cesión (Anexo I)

  const MESES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const montoAR = n => Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // "16 de diciembre de 2026" (unidad 'de') o "16 de diciembre del 2026" (unidad 'del', como en el modelo de la Propuesta).
  function fechaEnLetras(v, de) {
    const serial = aFechaSerial(v);
    if (serial == null) return '[●]';
    const q = serialAPartes(serial);
    return `${q.d} de ${MESES_LARGO[q.m - 1]} ${de === 'del' ? 'del' : 'de'} ${q.y}`;
  }
  const porcentajeAR = t => `${Number(t).toLocaleString('es-AR', { maximumFractionDigits: 4 })}%`;

  // Lee los archivos de cesión ya generados (Cuotas y Créditos, CSV): totales, tasa, secuencia y las fechas de cobro con su monto.
  function leerArchivosCesion(textoCuotas, textoCreditos) {
    const filas = t => String(t || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim() !== '').map(l => l.split(',').map(x => x.trim()));
    const res = { errores: [], fechasPago: [], total: null, tasa: null, secuencia: null, lote: null, cantidadCuotas: 0, cantidadCreditos: 0, cedente: '', negocio: '' };
    const fc = filas(textoCuotas), fr = filas(textoCreditos);
    let capitalCuotas = null;
    if (!fc.length || !/^CUOTAS$/i.test(fc[0][0] || '')) res.errores.push('El archivo de cuotas no empieza con la cabecera CUOTAS.');
    else {
      const h = fc[0];
      res.secuencia = Number(h[3]) || null; res.cedente = h[6] || ''; res.negocio = h[5] || '';
      // El total de la cabecera es el capital; el detalle trae el importe de cada cuota (col. 7) y su capital (col. 9).
      // En los archivos con intereses e IVA (cuota = capital + interés + IVA) el capital y el importe no coinciden.
      capitalCuotas = aNumero(h[7]);
      const porFecha = new Map();
      let sumaCapital = 0, conCapital = true, sumaIva = 0;
      // Archivos con IVA (la primera línea de Créditos nombra IVAINT): la cuota trae capital + interés + IVA (col. 9, 10 y 11).
      // El IVA no es parte del valor que se cede ni de la simulación: el monto de cada fecha es el importe sin IVA.
      const conIva = fr.length > 0 && fr[0].some(x => String(x).toUpperCase() === 'IVAINT');
      fc.slice(1).forEach(f => {
        const serial = aFechaSerial(f[5]);
        const importe = aNumero(f[6]);
        if (serial == null || importe == null) return;
        const iva = conIva ? (aNumero(f[10]) || 0) : 0;
        sumaIva += iva;
        const monto = round2(importe - iva);
        porFecha.set(serial, round2((porFecha.get(serial) || 0) + monto));
        const cap = aNumero(f[8]);
        if (cap == null) conCapital = false; else sumaCapital += cap;
      });
      res.cantidadCuotas = fc.length - 1;
      res.fechasPago = [...porFecha.entries()].sort((a, b) => a[0] - b[0]).map(([serial, monto]) => ({ serial, monto }));
      const suma = round2(res.fechasPago.reduce((x, y) => x + y.monto, 0));
      const sumaCap = conCapital ? round2(sumaCapital) : suma;
      if (capitalCuotas != null && Math.abs(sumaCap - capitalCuotas) > 0.005) res.errores.push(`El total de la cabecera de cuotas ($ ${montoAR(capitalCuotas)}) no coincide con la suma del detalle ($ ${montoAR(sumaCap)}).`);
      res.total = suma; // valor que se cede en las fechas de pago, sin IVA
      res.totalIva = round2(sumaIva); res.totalConIva = round2(suma + sumaIva);
      res.totalCapital = capitalCuotas;
    }
    if (fr.length < 2 || !/^CAP$/i.test(fr[0][0] || '') || !/^CREDITOS$/i.test(fr[1][0] || '')) res.errores.push('El archivo de créditos no tiene las cabeceras esperadas (CAP… / CREDITOS…).');
    else {
      const h = fr[1];
      res.cantidadCreditos = Number(h[3]) || 0; res.lote = Number(h[6]);
      // La primera línea nombra los totales de la cabecera, que empiezan en la columna 11 (CAP, TD, CAPADESC, INTADESC…; con IVA: CAP, INTADEV, IVAINT, CAPADESC, INTADESC, TD).
      const col = nombre => { const i = fr[0].findIndex(x => String(x).toUpperCase() === nombre); return i < 0 ? -1 : 10 + i; };
      const iTd = col('TD'), iCap = col('CAP');
      res.tasaTea = aNumero(h[iTd >= 0 ? iTd : 11]);
      res.tasa = res.tasaTea == null ? null : teaATna(res.tasaTea); // el archivo lleva la TEA; la carta habla de TNA
      const tc = aNumero(h[iCap >= 0 ? iCap : 10]);
      if (capitalCuotas != null && tc != null && Math.abs(tc - capitalCuotas) > 0.005) res.errores.push(`El total de créditos ($ ${montoAR(tc)}) no coincide con el de cuotas ($ ${montoAR(capitalCuotas)}).`);
      if (res.secuencia == null) res.secuencia = Number(h[5]) || null;
    }
    return res;
  }

  // Datos de la carta a partir de las cuotas recién generadas (generarCuotas) y los parámetros del lote.
  // Emisores comprendidos de la carta: los bancos del reporte (nombre de la tabla Bancos si está; si no, el del archivo), sin repetir y en orden alfabético.
  function emisoresDeReporte(reporte, bancos) {
    const tabla = new Map();
    (bancos || []).forEach(b => { if (b && b.codigo != null && !tabla.has(Number(b.codigo)) && String(b.nombre || '').trim()) tabla.set(Number(b.codigo), String(b.nombre).trim()); });
    const nombres = new Map();
    (reporte || []).forEach(r => {
      if (r.COD_BANCO == null || nombres.has(r.COD_BANCO)) return;
      const n = tabla.get(Number(r.COD_BANCO)) || String(r.NOMBRE_BANCO || '').trim();
      if (n) nombres.set(r.COD_BANCO, n);
    });
    const vistos = new Set(), salida = [];
    [...nombres.values()].forEach(n => { const k = normalizar(n); if (!vistos.has(k)) { vistos.add(k); salida.push(n); } });
    return salida.sort((a, b) => a.localeCompare(b, 'es'));
  }
  // Datos de la carta directamente del reporte (sin armar las cuotas ni mirar la tabla de bancos): mismo agrupamiento que las cuotas
  // (suma por banco y fecha, redondeada a centavos) y después por fecha. Sirve para generar la carta sin generar los archivos.
  function datosCartaDesdeReporte(reporte, params) {
    const grupos = new Map();
    (reporte || []).forEach(r => {
      if (r.COD_BANCO == null || r.FECHA_VENCIMIENTO == null) return;
      const k = r.COD_BANCO + '|' + r.FECHA_VENCIMIENTO;
      if (!grupos.has(k)) grupos.set(k, { fecha: r.FECHA_VENCIMIENTO, suma: 0 });
      grupos.get(k).suma += r.MONTO || 0;
    });
    const importes = [...grupos.values()].map(g => ({ fecha: g.fecha, importe: round2(g.suma) }));
    const porFecha = new Map();
    importes.forEach(g => porFecha.set(g.fecha, (porFecha.get(g.fecha) || []).concat(g.importe)));
    return {
      secuencia: params.secuencia, tasa: params.tasa == null || params.tasa === '' ? null : Number(params.tasa), total: sumaCentavos(importes.map(g => g.importe)),
      fechasPago: [...porFecha.entries()].sort((a, b) => a[0] - b[0]).map(([serial, v]) => ({ serial, monto: sumaCentavos(v) })),
    };
  }
  function datosCartaDesdeLote(cuotas, params) {
    const porFecha = new Map();
    cuotas.filas.forEach(f => porFecha.set(f.fecha, round2((porFecha.get(f.fecha) || 0) + f.importe)));
    return {
      secuencia: params.secuencia, tasa: Number(params.tasa), total: cuotas.encabezado.totalCapital,
      fechasPago: [...porFecha.entries()].sort((a, b) => a[0] - b[0]).map(([serial, monto]) => ({ serial, monto })),
    };
  }

  // ---------------------------------------------------------------- Consulta a Claude desde el chat del bastanteo
  // El pedido y el contexto viajan como un "encargo" de SO a la tarea de Claude Code de la cuenta del usuario (consume el plan,
  // no la API). El pedido lleva las instrucciones y la pregunta (máx. 4000 caracteres); el contexto, el bastanteo recortado.
  // Claude solo explica y propone: no modifica nada (los ajustes se aplican en la página, con confirmación).
  const INSTRUCCION_ENCARGO_BASTANTEO = 'Consulta de BASTANTEO de VALO (contexto tipo "bastanteo": JSON, reglas, vista agrupada, errores del modelo, avisos y control contra la planilla). '
    + 'Respondé en "texto", en español rioplatense, claro y breve: primero la respuesta; si hay un problema, decí dónde está (datos, agrupación, combinación o regla). No inventes significado legal; si falta un dato, decilo. Citá firmantes y reglas por nombre o referencia. '
    + 'Vos no modificás nada: para que el usuario aplique cambios con un botón (y los deshaga), agregá AL FINAL de "texto" un bloque ```ajustes-valo con un arreglo JSON (máx. 12) de {"op","motivo",...}. Ops: '
    + 'regla_editar {referencia,cambios:{monto(null=sin tope),moneda USD|ARS,quorum,tipo,grupos[],firmantes[],descripcion,circuitos_agregar[],circuitos_quitar[]}}; regla_quitar {referencia}; regla_agregar {regla:{tipo,quorum,grupos,monto,moneda,descripcion,circuitos[]}}; '
    + 'apoderado_grupos {cuitCuil,grupos[]}; apoderado_quitar {cuitCuil}; apoderado_agregar {cuitCuil,nombre,apellido,grupos[]}; planilla_limite {cuitCuil,limite|null}; '
    + 'control_equivalencia {planilla:"C",bastanteo:"B"} (la planilla llama C a lo que el bastanteo llama B); control_ignorar {tipo:"ERROR DE AGRUPAMIENTO",firmante(opcional),motivo} (falso positivo del control). '
    + 'Si el control marca un error que no lo es, proponé control_equivalencia o control_ignorar. La firma individual de un grupo es ConjuntaIndistinta con quórum 1 (Individual es de UNA persona y pide su CUIT en firmantes). Los circuitos solo de contexto.circuitosValidos (si una facultad no tiene código, no lo inventes: decilo). Solo ajustes que los datos respalden.';
  // Adjuntos del chat: { nombre, tipo, tam, url, texto }. El texto extraído va acotado (40 KB por archivo, 90 KB en total) para que el
  // contexto entre en el límite del encargo (200 KB); el archivo completo lo baja Claude de la URL firmada.
  function acotarAdjuntos(adjuntos, { porArchivo = 40000, total = 90000 } = {}) {   // hasta 10 archivos; el texto se reparte, el archivo completo va por URL
    let usado = 0;
    return (adjuntos || []).slice(0, 10).map(a => {
      const t = String(a.texto || '');
      const resto = Math.max(0, total - usado), corte = Math.min(porArchivo, resto);
      const texto = t.slice(0, corte);
      usado += texto.length;
      return { nombre: String(a.nombre || 'archivo').slice(0, 150), tipo: String(a.tipo || '').slice(0, 80), tam: a.tam || null, url: a.url || null,
        texto: texto || null, textoCompleto: t.length <= corte, paginas: a.paginas || null };
    });
  }
  function armarEncargoBastanteo({ json, modelo, control, pregunta, agrupamiento, chatContext, hoy, adjuntos } = {}) {
    const preg = String(pregunta || '').trim().slice(0, 1800);
    const recorte = conCircuitos => ({
      tipo: 'bastanteo', fecha: (hoy || new Date()).toISOString(),
      empresa: json && json.empresa, apoderados: json && json.apoderados,
      reglasFirma: ((json && json.reglasFirma) || []).map(r => Object.assign({ referencia: r.referencia, tipo: r.tipo, quorum: r.quorum, moneda: r.moneda, monto: r.monto, descripcion: r.descripcion, grupos: r.grupos, firmantes: r.firmantes },
        conCircuitos ? { circuitos: r.circuitos } : { cantidadCircuitos: (r.circuitos || []).length })),
      vistaAgrupada: modelo ? vistaAgrupada(modelo).map(f => ({ grupo: f.grupo, agrupamiento: f.agrupamiento, firmantes: f.firmantes, condicion: f.condicion, monedas: f.monedas, limites: f.limites, reglas: f.reglas, facultades: f.facultades && f.facultades.length })) : null,
      errores: modelo ? modelo.errores.map(e => ({ nivel: e.nivel, tipo: e.tipo, detalle: e.detalle })) : [],
      avisosDelGenerador: (json && json.avisos) || [],
      controlContraPlanilla: control ? { diferencias: control.diferencias, firmantes: control.firmantes } : null,
      agrupamientoAbierto: agrupamiento || null, chatContext: chatContext || null,
    });
    let contexto = recorte(true);
    if (JSON.stringify(contexto).length > 100000) contexto = recorte(false);
    const adj = acotarAdjuntos(adjuntos);
    if (adj.length) contexto.adjuntos = adj;
    // Los únicos códigos de circuito que se aceptan en los ajustes (código = nombre): Claude elige de acá, no inventa.
    contexto.circuitosValidos = BASTANTEO_CATALOGO.map(c => `${c[0]} = ${c[1]}`);
    const aviso = adj.length ? `\nADJUNTOS (${adj.length}): contexto.adjuntos[] trae "texto" (capa de texto; puede faltar en escaneos) y "url" (curl -sS -o archivo "<url>"). Leelos con tus skills si los tenés: pdf para PDF, xlsx para Excel, docx para Word; imágenes y escaneos con Read; para revisar el resultado, bastanteo-review y control-resumenes-review. Compará con el JSON, citá página o cláusula y proponé ajustes solo con lo que el documento respalde. No imprimas el JSON completo.` : '';
    return { pedido: `${INSTRUCCION_ENCARGO_BASTANTEO}${aviso}\n\nPREGUNTA DEL USUARIO: ${preg}`, contexto };
  }

  // ---------------------------------------------------------------- Ajustes al bastanteo (los propone Claude, los confirma el usuario)
  // Claude contesta con un bloque ```ajustes-valo [ ... ] ``` al final del texto. La página muestra cada ajuste, el usuario lo aplica
  // (o lo descarta) y se puede deshacer. Se aplican sobre el JSON recién generado (cada vez que se regenera), con una lista cerrada de
  // operaciones: no hay forma de tocar nada fuera de reglas, apoderados y el límite de la planilla.
  const OPS_AJUSTE = ['regla_editar', 'regla_quitar', 'regla_agregar', 'apoderado_grupos', 'apoderado_quitar', 'apoderado_agregar', 'planilla_limite', 'control_equivalencia', 'control_ignorar', 'uso_agregar'];
  const TIPOS_CONTROL = ['ERROR DE GRUPO', 'ERROR DE PERTENENCIA', 'ERROR DE PARTICIPACIÓN', 'ERROR DE AGRUPAMIENTO', 'ERROR DE REGLA', 'ERROR DE APLICACIÓN', 'AVISO DEL EXCEL'];
  const OPS_DE_CONTROL = ['planilla_limite', 'control_equivalencia', 'control_ignorar', 'uso_agregar'];   // no tocan el JSON final: los aplica la página sobre la planilla, el control o los usos del poder
  const TIPOS_REGLA = ['Individual', 'Conjunta', 'ConjuntaIndistinta'];
  const soloDigitos = x => String(x == null ? '' : x).replace(/\D/g, '');
  const letrasAjuste = l => [...new Set((Array.isArray(l) ? l : []).map(x => grupoNormal(x)).filter(Boolean))].sort();
  function extraerAjustes(texto) {
    const t = String(texto || '');
    const m = t.match(/```ajustes-valo\s*([\s\S]*?)```/i);
    if (!m) return { texto: t, ajustes: [], error: null };
    const limpio = (t.slice(0, m.index) + t.slice(m.index + m[0].length)).trim();
    let lista;
    try { lista = JSON.parse(m[1]); } catch (e) { return { texto: limpio, ajustes: [], error: 'El bloque de ajustes que mandó Claude no es un JSON válido.' }; }
    if (!Array.isArray(lista)) return { texto: limpio, ajustes: [], error: 'El bloque de ajustes tiene que ser una lista.' };
    return { texto: limpio, ajustes: lista.slice(0, 12), error: null };
  }
  // Firma estable de una regla (no cambia al renumerar regla-N): sirve para volver a encontrarla en cada regeneración.
  const firmaDeRegla = r => [r.tipo, r.quorum, (r.grupos || []).join(','), r.moneda || '', r.monto == null ? '' : r.monto].join('|');
  function validarAjuste(a) {
    if (!a || typeof a !== 'object') return { ok: false, error: 'ajuste vacío' };
    if (!OPS_AJUSTE.includes(a.op)) return { ok: false, error: `operación desconocida: ${a.op}` };
    const limpio = { op: a.op, motivo: String(a.motivo || '').slice(0, 500) };
    if (a.firma) limpio.firma = String(a.firma).slice(0, 200);
    if (a.op === 'regla_editar' || a.op === 'regla_quitar') {
      if (!a.referencia && !a.firma) return { ok: false, error: 'falta la referencia de la regla' };
      limpio.referencia = String(a.referencia || '').slice(0, 60);
    }
    if (a.op === 'regla_editar') {
      const c = a.cambios && typeof a.cambios === 'object' ? a.cambios : null;
      if (!c) return { ok: false, error: 'faltan los cambios' };
      const o = {};
      if ('monto' in c) { if (c.monto !== null && !(Number(c.monto) > 0)) return { ok: false, error: 'monto inválido' }; o.monto = c.monto === null ? null : Number(c.monto); }
      if ('moneda' in c) { if (c.moneda !== null && !['USD', 'ARS'].includes(c.moneda)) return { ok: false, error: 'moneda inválida (USD o ARS)' }; o.moneda = c.moneda; }
      if ('quorum' in c) { if (!(Number.isInteger(c.quorum) && c.quorum > 0)) return { ok: false, error: 'quorum inválido' }; o.quorum = c.quorum; }
      if ('tipo' in c) { if (!TIPOS_REGLA.includes(c.tipo)) return { ok: false, error: 'tipo inválido' }; o.tipo = c.tipo; }
      if ('firmantes' in c) { if (!Array.isArray(c.firmantes)) return { ok: false, error: 'firmantes inválidos' }; o.firmantes = c.firmantes.map(String); }
      if (o.tipo === 'Individual' && !(o.firmantes && o.firmantes.length === 1)) return { ok: false, error: 'una regla Individual necesita exactamente un firmante ("firmantes" con su CUIT); la firma individual de un grupo es ConjuntaIndistinta con quórum 1' };
      if ('grupos' in c) { const g = letrasAjuste(c.grupos); if (!g.length) return { ok: false, error: 'grupos inválidos' }; o.grupos = g; }
      if ('descripcion' in c) o.descripcion = String(c.descripcion).slice(0, 300);
      for (const k of ['circuitos_agregar', 'circuitos_quitar']) if (c[k]) {
        if (!Array.isArray(c[k]) || c[k].some(x => !NOMBRE_CIRCUITO[x])) return { ok: false, error: `${k}: circuitos que no existen en el catálogo: ${(Array.isArray(c[k]) ? c[k] : []).filter(x => !NOMBRE_CIRCUITO[x]).join(', ')}` };
        o[k] = [...new Set(c[k])];
      }
      if (!Object.keys(o).length) return { ok: false, error: 'no hay cambios' };
      limpio.cambios = o;
    }
    if (a.op === 'regla_agregar') {
      const r = a.regla && typeof a.regla === 'object' ? a.regla : null;
      if (!r || !TIPOS_REGLA.includes(r.tipo)) return { ok: false, error: 'regla nueva: tipo inválido' };
      const g = letrasAjuste(r.grupos);
      if (!g.length) return { ok: false, error: 'regla nueva: faltan los grupos' };
      if (!Array.isArray(r.circuitos) || !r.circuitos.length) return { ok: false, error: 'regla nueva: faltan los circuitos (facultades)' };
      const malos = r.circuitos.filter(x => !NOMBRE_CIRCUITO[x]);
      if (malos.length) return { ok: false, error: `regla nueva: circuitos que no existen en el catálogo: ${malos.join(', ')}` };
      if (r.monto != null && !(Number(r.monto) > 0 && ['USD', 'ARS'].includes(r.moneda))) return { ok: false, error: 'regla nueva: monto y moneda van juntos' };
      const q = r.quorum == null ? (r.tipo === 'Conjunta' ? g.length : 1) : r.quorum;
      if (!(Number.isInteger(q) && q > 0)) return { ok: false, error: 'regla nueva: quorum inválido' };
      if (r.tipo === 'Individual' && !(Array.isArray(r.firmantes) && r.firmantes.length === 1)) return { ok: false, error: 'regla individual: indicá un firmante en "firmantes"' };
      limpio.regla = { tipo: r.tipo, quorum: q, grupos: g, moneda: r.monto != null ? r.moneda : null, monto: r.monto != null ? Number(r.monto) : null, circuitos: [...new Set(r.circuitos)].sort(),
        descripcion: String(r.descripcion || 'Regla agregada a mano').slice(0, 300), firmantes: r.tipo === 'Individual' ? r.firmantes.map(String) : [] };
    }
    if (['apoderado_grupos', 'apoderado_quitar', 'apoderado_agregar', 'planilla_limite'].includes(a.op)) {
      const c = soloDigitos(a.cuitCuil);
      if (c.length < 7) return { ok: false, error: 'falta el CUIT/CUIL' };
      limpio.cuitCuil = c;
    }
    if (a.op === 'apoderado_grupos' || a.op === 'apoderado_agregar') {
      const g = letrasAjuste(a.grupos);
      if (!g.length) return { ok: false, error: 'faltan los grupos' };
      limpio.grupos = g;
    }
    if (a.op === 'apoderado_agregar') {
      if (!String(a.apellido || a.nombre || '').trim()) return { ok: false, error: 'falta el nombre' };
      limpio.nombre = String(a.nombre || '').slice(0, 100); limpio.apellido = String(a.apellido || '').slice(0, 100);
    }
    if (a.op === 'uso_agregar') {
      const u = usoManual({ combinaciones: a.combinaciones, limitaciones: a.limitaciones, facultades: a.facultades });
      if (!u || !u.combinaciones.length) return { ok: false, error: 'uso de firma: indicá las combinaciones (por ejemplo D+E)' };
      const claves = Object.keys(a.facultades || {}).filter(k => a.facultades[k]);
      if (!claves.length || claves.some(k => !BASTANTEO_CLAVES.includes(k))) return { ok: false, error: 'uso de firma: facultades inválidas o vacías' };
      limpio.combinaciones = u.combinaciones.join('; '); limpio.limitaciones = String(a.limitaciones || '').slice(0, 300); limpio.descripcion = String(a.descripcion || '').slice(0, 300);
      limpio.facultades = Object.fromEntries(claves.map(k => [k, true])); limpio.poder = String(a.poder || '').slice(0, 80);
    }
    if (a.op === 'control_equivalencia') {
      const p = grupoNormal(a.planilla), b = grupoNormal(a.bastanteo);
      if (!/^[A-Z]{1,3}$/.test(p) || !/^[A-Z]{1,3}$/.test(b)) return { ok: false, error: 'equivalencia: indicá la letra de la planilla y la del bastanteo' };
      limpio.planilla = p; limpio.bastanteo = b;
    }
    if (a.op === 'control_ignorar') {
      if (!TIPOS_CONTROL.includes(a.tipo)) return { ok: false, error: `tipo de diferencia desconocido (${TIPOS_CONTROL.join(', ')})` };
      if (!String(a.motivo || '').trim()) return { ok: false, error: 'para ignorar una diferencia del control hay que explicar por qué es un falso positivo ("motivo")' };
      limpio.tipo = a.tipo; limpio.firmante = String(a.firmante || '').slice(0, 120);
    }
    if (a.op === 'planilla_limite') {
      if (a.limite !== null && !(Number(a.limite) > 0)) return { ok: false, error: 'límite inválido' };
      limpio.limite = a.limite === null ? null : Number(a.limite);
    }
    return { ok: true, ajuste: limpio };
  }
  function describirAjuste(a, json) {
    const regla = () => { const rs = (json && json.reglasFirma) || []; const r = (a.firma && rs.find(x => firmaDeRegla(x) === a.firma)) || rs.find(x => x.referencia === a.referencia); return r; };
    const nom = c => { const x = ((json && json.apoderados) || []).find(y => soloDigitos(y.cuitCuil) === soloDigitos(c)); return x ? [x.apellido, x.nombre].filter(Boolean).join(', ') : formatoCuit(c); };
    const cierre = a.motivo ? ` — ${a.motivo}` : '';
    if (a.op === 'regla_quitar') { const r = regla(); return `Sacar la regla ${a.referencia || ''}${r ? ` (${r.descripcion})` : ''}${cierre}`; }
    if (a.op === 'regla_editar') {
      const r = regla(), c = a.cambios, p = [];
      if ('monto' in c) p.push(c.monto === null ? 'sin tope' : `tope ${c.moneda || (r && r.moneda) || ''} ${c.monto.toLocaleString('es-AR')}`);
      if ('moneda' in c && !('monto' in c)) p.push(`moneda ${c.moneda || 'ninguna'}`);
      if (c.quorum) p.push(`quorum ${c.quorum}`); if (c.tipo) p.push(`tipo ${c.tipo}`); if (c.grupos) p.push(`grupos ${c.grupos.join('+')}`);
      if (c.descripcion) p.push('descripción'); if (c.circuitos_agregar) p.push(`+${c.circuitos_agregar.length} facultad(es)`); if (c.circuitos_quitar) p.push(`−${c.circuitos_quitar.length} facultad(es)`);
      return `Regla ${a.referencia || ''}${r ? ` (${r.descripcion})` : ''}: ${p.join(', ')}${cierre}`;
    }
    if (a.op === 'regla_agregar') return `Agregar regla ${a.regla.tipo} ${a.regla.grupos.join('+')}${a.regla.monto ? ` hasta ${a.regla.moneda} ${a.regla.monto.toLocaleString('es-AR')}` : ' sin tope'} (${a.regla.circuitos.length} facultades)${cierre}`;
    if (a.op === 'apoderado_grupos') return `${nom(a.cuitCuil)}: pasa al grupo ${a.grupos.join(', ')}${cierre}`;
    if (a.op === 'apoderado_quitar') return `Sacar a ${nom(a.cuitCuil)} del bastanteo${cierre}`;
    if (a.op === 'apoderado_agregar') return `Agregar a ${[a.apellido, a.nombre].filter(Boolean).join(', ')} (${formatoCuit(a.cuitCuil)}) al grupo ${a.grupos.join(', ')}${cierre}`;
    if (a.op === 'uso_agregar') return `Agregar al poder${a.poder ? ' (' + a.poder.replace('|', ', ') + ')' : ''} el uso de firma ${a.combinaciones}${a.limitaciones ? ' ' + a.limitaciones : ' sin tope'} (${Object.keys(a.facultades).length} facultades)${cierre}`;
    if (a.op === 'control_equivalencia') return `Control: la letra ${a.planilla} de la planilla equivale al grupo ${a.bastanteo} del bastanteo${cierre}`;
    if (a.op === 'control_ignorar') return `Control: ignorar ${a.tipo}${a.firmante ? ' de ' + a.firmante : ''} (falso positivo)${cierre}`;
    if (a.op === 'planilla_limite') return `Planilla: límite individual de ${nom(a.cuitCuil)} → ${a.limite === null ? 'sin límite' : a.limite.toLocaleString('es-AR')}${cierre}`;
    return a.op;
  }
  // Equivalencia de letras que el usuario (o Claude, con su confirmación) fijó para el control: copia de la planilla con las letras
  // de grupo renombradas (todas a la vez). El control las compara después con el bastanteo ya renombradas.
  function clienteConEquivalencias(cliente, ajustes) {
    const mapa = {};
    (ajustes || []).filter(a => a.op === 'control_equivalencia').forEach(a => { mapa[a.planilla] = a.bastanteo; });
    if (!cliente || !Object.keys(mapa).length) return cliente;
    const ren = l => (Object.prototype.hasOwnProperty.call(mapa, l) ? mapa[l] : l);
    const renTexto = t => String(t == null ? '' : t).replace(/\b[A-Z]{1,3}\b/g, w => ren(w));
    return Object.assign({}, cliente, { firmantes: (cliente.firmantes || []).map(f => {
      if (!f.uso) return f;
      const u = Object.assign({}, f.uso, { grupo: ren(f.uso.grupo), combinaciones: (f.uso.combinaciones || []).map(c => c.split('+').map(ren).sort().join('+')).sort(), texto: renTexto(f.uso.texto) });
      return Object.assign({}, f, { uso: u });
    }) });
  }
  // Saca del resultado del control las diferencias que el usuario marcó como falso positivo (tipo y, si se indicó, firmante).
  const PUNTO_DE_TIPO = { 'ERROR DE GRUPO': ['grupo'], 'ERROR DE PERTENENCIA': ['pertenencia'], 'ERROR DE AGRUPAMIENTO': ['combinaciones'], 'ERROR DE REGLA': ['uso', 'limite'], 'ERROR DE APLICACIÓN': ['combinaciones'], 'ERROR DE PARTICIPACIÓN': ['combinaciones'] };
  function aplicarAjustesControl(res, ajustes) {
    const ig = (ajustes || []).filter(a => a.op === 'control_ignorar');
    if (!ig.length || !res) return { resultado: res, ignoradas: [] };
    const coincide = (a, nombre) => !a.firmante || palabrasNorm(nombre).includes(palabrasNorm(a.firmante)) || (soloDigitos(a.firmante).length >= 7 && soloDigitos(nombre).includes(soloDigitos(a.firmante)));
    const ignoradas = [];
    const diferencias = res.diferencias.filter(d => {
      const a = ig.find(x => x.tipo === d.tipo && coincide(x, d.firmante || d.detalle));
      if (a) ignoradas.push({ diferencia: d, ajuste: a });
      return !a;
    });
    const firmantes = res.firmantes.map(f => {
      const puntos = Object.assign({}, f.puntos);
      ig.filter(a => coincide(a, f.nombre)).forEach(a => (PUNTO_DE_TIPO[a.tipo] || []).forEach(k => { if (puntos[k] && (puntos[k].estado === 'dif' || puntos[k].estado === 'rev')) puntos[k] = { estado: 'ok', detalle: `ignorado: ${a.motivo}` }; }));
      return Object.assign({}, f, { puntos });
    });
    return { resultado: Object.assign({}, res, { diferencias, firmantes }), ignoradas };
  }
  const palabrasNorm = t => normalizar(String(t || '')).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  // Lo mismo para el "Control del resumen contra los poderes" (controlResumen): los puntos que el usuario marcó como falso positivo
  // pasan a "criterio aceptado" (ok = null) con el motivo. Los tipos del otro control se traducen al punto de este.
  const PUNTO_RESUMEN = { 'ERROR DE GRUPO': /grupo/i, 'ERROR DE PERTENENCIA': /poder|pertenencia/i, 'ERROR DE AGRUPAMIENTO': /conjunta|combinaci/i, 'ERROR DE REGLA': /uso|l[ií]mite/i, 'ERROR DE APLICACIÓN': /conjunta|combinaci/i, 'ERROR DE PARTICIPACIÓN': /conjunta|combinaci/i };
  function aplicarAjustesControlResumen(filas, ajustes) {
    const ig = (ajustes || []).filter(a => a.op === 'control_ignorar');
    if (!ig.length) return filas;
    (filas || []).forEach(f => f.puntos.forEach(p => {
      if (p.ok !== false) return;
      const a = ig.find(x => (PUNTO_RESUMEN[x.tipo] || /^$/).test(p.punto) && (!x.firmante || palabrasNorm(f.nombre).includes(palabrasNorm(x.firmante)) || (soloDigitos(x.firmante).length >= 7 && soloDigitos(f.ident).includes(soloDigitos(x.firmante)))));
      if (!a) return;
      p.detalle = [`ignorado por ajuste del chat: ${a.motivo}`, p.detalle].filter(Boolean).join(' · ');
      p.ok = null; p.criterio = true;
    }));
    return filas;
  }
  // Una regla propuesta entre grupos (Conjunta / ConjuntaIndistinta) sale de una cláusula del poder: se agrega como USO DE FIRMA del poder
  // (igual que "Agregar un uso de firma que Complif no extrajo"), así el generador, la vista y los dos controles la ven. Individual queda como regla.
  function usoAgregarDeRegla(a, poderClave = '') {
    const r = a && a.regla;
    if (!r || r.tipo === 'Individual') return null;
    const grupos = [...new Set((r.grupos || []).map(grupoNormal))].filter(Boolean).sort();
    const combos = r.tipo === 'Conjunta' ? [grupos.flatMap(g => Array(r.quorum || 1).fill(g)).sort().join('+')]
      : (firmasMinimasDe('ConjuntaIndistinta', r.quorum || 1, grupos) || []).map(x => x.join('+'));
    if (!combos.length) return null;
    const CLAVE_DE_CIRCUITO = Object.fromEntries(BASTANTEO_CATALOGO.map(c => [c[0], c[2]]));
    const facultades = Object.fromEntries((r.circuitos || []).map(c => CLAVE_DE_CIRCUITO[c]).filter(Boolean).map(k => [k, true]));
    const limitaciones = r.monto ? `hasta ${r.moneda === 'USD' ? 'USD' : '$'} ${Number(r.monto).toLocaleString('es-AR')}` : '';
    return { op: 'uso_agregar', motivo: a.motivo || '', combinaciones: combos.join('; '), limitaciones, facultades, descripcion: r.descripcion || '', poder: poderClave };
  }
  // Usos agregados por ajuste para un poder (clave "escritura|fecha"; sin clave valen para el poder elegido al aplicar).
  function usosDeAjustes(ajustes, poderClave) {
    return (ajustes || []).filter(a => a.op === 'uso_agregar' && (!a.poder || a.poder === poderClave)).map(a => ({ combinaciones: a.combinaciones, limitaciones: a.limitaciones, facultades: a.facultades, descripcion: a.descripcion || undefined }));
  }
  // Aplica la lista de ajustes (ya validados) al JSON 1.0 recién generado. Devuelve { aplicados, rechazados:[{ajuste, motivo}] }.

  function aplicarAjustes(json, ajustes) {
    const aplicados = [], rechazados = [];
    const rechazo = (a, motivo) => rechazados.push({ ajuste: a, motivo });
    const apod = c => (json.apoderados || []).find(x => soloDigitos(x.cuitCuil) === c);
    const participantes = grupos => (json.apoderados || []).filter(x => (x.grupos || []).some(g => grupos.includes(grupoNormal(g)))).map(x => formatoCuit(soloDigitos(x.cuitCuil))).sort();
    (ajustes || []).forEach(a => {
      if (OPS_DE_CONTROL.includes(a.op)) return;   // los aplica la página sobre la planilla y el control, no sobre el JSON
      const v = validarAjuste(a);
      if (!v.ok) return rechazo(a, v.error);
      a = v.ajuste;
      const rs = json.reglasFirma || [];
      if (a.op === 'regla_editar' || a.op === 'regla_quitar') {
        // Con firma, la regla se busca SOLO por su firma: si ya no existe (el bastanteo cambió) se rechaza. Caer a "regla-1" sin más apuntaría a otra
        // regla (los números cambian cuando el generador agrega o saca reglas) y la editaría o la sacaría por error.
        const r = a.firma ? rs.find(x => firmaDeRegla(x) === a.firma) : rs.find(x => x.referencia === a.referencia);
        if (!r) return rechazo(a, 'la regla ya no existe (el bastanteo cambió)');
        if (a.op === 'regla_quitar') { json.reglasFirma = rs.filter(x => x !== r); return aplicados.push(a); }
        const c = a.cambios;
        if ('monto' in c) { r.monto = c.monto; if (c.monto === null) r.moneda = null; }
        if ('moneda' in c) r.moneda = c.moneda;
        if (r.monto != null && !r.moneda) return rechazo(a, 'un tope necesita moneda');
        if (c.quorum) r.quorum = c.quorum;
        if (c.tipo) r.tipo = c.tipo;
        if (c.firmantes) r.firmantes = c.firmantes;
        if (c.descripcion) r.descripcion = c.descripcion;
        if (c.grupos) { r.grupos = c.grupos; r._participantes = participantes(c.grupos); }
        if (c.circuitos_agregar) r.circuitos = [...new Set(r.circuitos.concat(c.circuitos_agregar))].sort();
        if (c.circuitos_quitar) r.circuitos = r.circuitos.filter(x => !c.circuitos_quitar.includes(x));
        return aplicados.push(a);
      }
      if (a.op === 'regla_agregar') {
        // Ya hay una regla igual (misma firma, monto y circuitos), sea del poder o de un ajuste anterior: no se repite.
        const clave = r => JSON.stringify([r.tipo, r.quorum, r.grupos, r.firmantes || [], r.monto == null ? null : r.monto, r.moneda || null, [...(r.circuitos || [])].sort()]);
        if (rs.some(r => clave(r) === clave(a.regla))) return aplicados.push(a);
        const n = rs.length + 1;
        json.reglasFirma = rs.concat([ocultarEnRegla(Object.assign({ referencia: `ajuste-${n}` }, a.regla), { _vto: '', _participantes: a.regla.tipo === 'Individual' ? a.regla.firmantes : participantes(a.regla.grupos), _gemelaDe: null })]);
        return aplicados.push(a);
      }
      const x = apod(a.cuitCuil);
      if (a.op === 'apoderado_agregar') {
        if (x) return rechazo(a, 'ya está en el bastanteo');
        json.apoderados = (json.apoderados || []).concat([{ cuitCuil: formatoCuit(a.cuitCuil), nombre: a.nombre, apellido: a.apellido, estado: 'Activa', grupos: a.grupos }]);
        // Las reglas de esos grupos lo incluyen entre los participantes.
        (json.reglasFirma || []).forEach(r => { if (r.tipo !== 'Individual' && (r.grupos || []).some(g => a.grupos.includes(grupoNormal(g))) && Array.isArray(r._participantes)) r._participantes = [...new Set(r._participantes.concat([formatoCuit(a.cuitCuil)]))].sort(); });
        return aplicados.push(a);
      }
      if (!x) return rechazo(a, 'la persona no está en el bastanteo');
      if (a.op === 'apoderado_quitar') {
        json.apoderados = json.apoderados.filter(y => y !== x);
        (json.reglasFirma || []).forEach(r => { if (Array.isArray(r._participantes)) r._participantes = r._participantes.filter(c => soloDigitos(c) !== a.cuitCuil); });
        return aplicados.push(a);
      }
      if (a.op === 'apoderado_grupos') {
        x.grupos = a.grupos;
        (json.reglasFirma || []).forEach(r => {
          if (r.tipo === 'Individual' || !Array.isArray(r._participantes)) return;
          const f = formatoCuit(a.cuitCuil), entra = (r.grupos || []).some(g => a.grupos.includes(grupoNormal(g)));
          r._participantes = entra ? [...new Set(r._participantes.concat([f]))].sort() : r._participantes.filter(c => soloDigitos(c) !== a.cuitCuil);
        });
        return aplicados.push(a);
      }
    });
    if (aplicados.some(a => a.op === 'regla_agregar') && Array.isArray(json.reglasFirma)) {
      const notas = quitarDominadas(json.reglasFirma);
      json.reglasFirma = json.reglasFirma.filter(r => !Array.isArray(r.circuitos) || r.circuitos.length);
      if (json.avisos) notas.forEach(n => json.avisos.push(n));
    }
    return { aplicados, rechazados };
  }

  // ---------------------------------------------------------------- Padrones de consulta (alícuotas por CUIT)
  // Padrón mensual de alícuotas de percepción/retención de IIBB (ARDJU…): texto latin1, una línea por CUIT, separado por ";":
  //   publicación(ddmmaaaa);vigencia desde;vigencia hasta;CUIT(11);tipo(C|D);marca alta/baja;marca cambio alícuota;
  //   alícuota percepción (3,00);alícuota retención;grupo percepción;grupo retención;razón social
  // Pesa ~130 MB (1,6 millones de CUIT): se lee por bytes y se guarda un índice compacto (CUIT ordenados + alícuotas en
  // centésimas de punto) de ~20 MB, que es lo que se persiste y se consulta con búsqueda binaria.
  const PADRONES = {
    iibb: { id: 'iibb', nombre: 'Percepción de IIBB', descripcion: 'Padrón mensual de alícuotas de IIBB (archivo ARDJU…, ARBA): la alícuota de percepción se busca por el CUIT del cliente.' },
  };
  function fechaPadron(b, i) {
    // 8 dígitos ddmmaaaa → aaaa-mm-dd
    for (let k = 0; k < 8; k++) if (b[i + k] < 48 || b[i + k] > 57) return '';
    const d = n => b[i + n] - 48;
    return `${d(4)}${d(5)}${d(6)}${d(7)}-${d(2)}${d(3)}-${d(0)}${d(1)}`;
  }
  // bytes: Uint8Array con el TXT del padrón.
  function indexarPadronAlicuotas(bytes) {
    let lineas = 0;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) lineas++;
    if (bytes.length && bytes[bytes.length - 1] !== 10) lineas++;
    let cuits = new Float64Array(lineas), perc = new Uint16Array(lineas), ret = new Uint16Array(lineas), tipo = new Uint8Array(lineas);
    let n = 0, omitidas = 0, ordenado = true, previo = -1, meta = { publicacion: '', desde: '', hasta: '' };
    let i = 0;
    const centesimas = (a, b) => { // "3,00" / "10,5" / "0,00" en bytes a..b-1
      let v = 0, dec = -1;
      for (let k = a; k < b; k++) {
        const c = bytes[k];
        if (c === 44 || c === 46) { dec = 0; continue; }
        if (c < 48 || c > 57) return -1;
        v = v * 10 + (c - 48);
        if (dec >= 0) dec++;
      }
      if (dec < 0) return v * 100;
      return dec === 0 ? v * 100 : dec === 1 ? v * 10 : dec === 2 ? v : Math.round(v / Math.pow(10, dec - 2));
    };
    while (i < bytes.length) {
      let fin = i;
      while (fin < bytes.length && bytes[fin] !== 10) fin++;
      const pc = []; // posiciones de los ";" de la línea
      for (let k = i; k < fin && pc.length < 9; k++) if (bytes[k] === 59) pc.push(k);
      if (pc.length >= 9) {
        let cuit = 0, ok = pc[3] - pc[2] - 1 === 11;
        for (let k = pc[2] + 1; ok && k < pc[3]; k++) { const c = bytes[k]; if (c < 48 || c > 57) ok = false; else cuit = cuit * 10 + (c - 48); }
        const p = ok ? centesimas(pc[6] + 1, pc[7]) : -1, r = ok ? centesimas(pc[7] + 1, pc[8]) : -1;
        if (ok && p >= 0 && r >= 0) {
          if (!meta.publicacion) meta = { publicacion: fechaPadron(bytes, i), desde: fechaPadron(bytes, pc[0] + 1), hasta: fechaPadron(bytes, pc[1] + 1) };
          if (cuit < previo) ordenado = false;
          previo = cuit;
          cuits[n] = cuit; perc[n] = p; ret[n] = r; tipo[n] = bytes[pc[3] + 1];
          n++;
        } else omitidas++;
      } else if (fin > i && !(fin - i === 1 && bytes[i] === 13)) omitidas++;
      i = fin + 1;
    }
    cuits = cuits.slice(0, n); perc = perc.slice(0, n); ret = ret.slice(0, n); tipo = tipo.slice(0, n);
    if (!ordenado) {
      const orden = Array.from({ length: n }, (_, k) => k).sort((a, b) => cuits[a] - cuits[b]);
      const re = (arr, T) => { const o = new T(n); orden.forEach((k, j) => { o[j] = arr[k]; }); return o; };
      cuits = re(cuits, Float64Array); perc = re(perc, Uint16Array); ret = re(ret, Uint16Array); tipo = re(tipo, Uint8Array);
    }
    return { id: 'iibb', filas: n, omitidas, publicacion: meta.publicacion, desde: meta.desde, hasta: meta.hasta, cuits, perc, ret, tipo };
  }
  // Busca un CUIT en el índice. Devuelve { cuit, percepcion, retencion (en %), tipo: 'C'|'D', desde, hasta } o null si no figura.
  function buscarEnPadron(indice, cuit) {
    const c = Number(String(cuit == null ? '' : cuit).replace(/\D/g, ''));
    if (!indice || !indice.cuits || !c || String(c).length !== 11) return null;
    let a = 0, b = indice.cuits.length - 1;
    while (a <= b) {
      const m = (a + b) >> 1, v = indice.cuits[m];
      if (v === c) return { cuit: c, percepcion: indice.perc[m] / 100, retencion: indice.ret[m] / 100, tipo: String.fromCharCode(indice.tipo[m]), desde: indice.desde, hasta: indice.hasta };
      if (v < c) a = m + 1; else b = m - 1;
    }
    return null;
  }
  // Alícuota de percepción de IIBB para el CUIT del cliente: { estado: 'ok'|'sin-padron'|'sin-cuit'|'no-figura'|'fuera-de-vigencia', alicuota (en %), ... }.
  // fecha: fecha de liquidación (aaaa-mm-dd) para avisar si el padrón no está vigente ese día.
  function alicuotaPercepcionIIBB(indice, cuit, fecha) {
    if (!indice) return { estado: 'sin-padron', alicuota: null };
    const c = String(cuit == null ? '' : cuit).replace(/\D/g, '');
    if (c.length !== 11) return { estado: 'sin-cuit', alicuota: null };
    const r = buscarEnPadron(indice, c);
    if (!r) return { estado: 'no-figura', alicuota: null, desde: indice.desde, hasta: indice.hasta };
    const fuera = fecha && indice.desde && indice.hasta && (fecha < indice.desde || fecha > indice.hasta);
    return { estado: fuera ? 'fuera-de-vigencia' : 'ok', alicuota: r.percepcion, tipo: r.tipo, desde: indice.desde, hasta: indice.hasta };
  }

  // Precio de la cesión neto de impuestos (modelo "VA Precio Cesión"):
  //   TEA = ROUND((1 + TNA*30/365)^(365/30) - 1, 4); valor presente de cada cuota = ROUND(importe / (1+TEA)^(días/365), 2)
  //   intereses descontados = total - precio; IVA 10,5% y percepción de IVA 1,5% sobre esos intereses; IIBB percepción CABA 1%;
  //   sellos operacional (por defecto): la misma cuenta por cuota con una tasa anual de 1,2% (sellosTna).
  //   sellos instrumental (sellosTipo 'instrumental'): una sola alícuota (sellosPct, 1% por defecto) sobre el precio de la cesión.
  //   Importe a transferir = total - intereses - IVA - percepción IVA - sellos - IIBB.
  // fechasPago: [{serial|fecha, monto}]; opciones: { tasa (TNA en %), liquidacion (fecha), ivaPct, ivaPercPct, sellosTna, sellosTipo, sellosPct, iibbPct }
  function precioCesionNeto(fechasPago, o) {
    o = o || {};
    const liq = aFechaSerial(o.liquidacion);
    const tna = o.tasa == null || o.tasa === '' ? NaN : Number(o.tasa) / 100;
    if (liq == null || !isFinite(tna)) return null;
    const ivaPct = o.ivaPct != null ? o.ivaPct : 0.105, ivaPercPct = o.ivaPercPct != null ? o.ivaPercPct : 0.015;
    const sellosTna = o.sellosTna != null ? o.sellosTna : 0.012, iibbPct = o.iibbPct != null ? o.iibbPct : 0.01;
    const r2 = n => Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7)) / 100;
    const tea = Math.round(((Math.pow(1 + tna * 30 / 365, 365 / 30)) - 1) * 10000) / 10000;
    let total = 0, precio = 0, sellos = 0;
    (fechasPago || []).forEach(x => {
      const vto = aFechaSerial(x.serial != null ? x.serial : x.fecha);
      const monto = Number(x.monto);
      const dias = (vto - liq) / 365;
      total += monto;
      precio += r2(monto / Math.pow(1 + tea, dias));
      sellos += monto - r2(monto / Math.pow(1 + sellosTna, dias));
    });
    const instrumental = o.sellosTipo === 'instrumental';
    if (instrumental) sellos = r2(precio) * (o.sellosPct != null ? o.sellosPct : 0.01);
    const intereses = total - precio;
    const iva = intereses * ivaPct, ivaPerc = intereses * ivaPercPct, iibb = intereses * iibbPct;
    const neto = total - intereses - iva - ivaPerc - sellos - iibb;
    return { tea, sellosTipo: instrumental ? 'instrumental' : 'operacional', total: r2(total), precio: r2(precio), intereses: r2(intereses), iva: r2(iva), ivaPerc: r2(ivaPerc), sellos: r2(sellos), iibb: r2(iibb), neto: r2(neto) };
  }

  // Texto de la carta (Anexo I – Modelo de Solicitud de Cesión) como lista de párrafos { texto, negrita, alinear, espacioDespues }.
  // d: { cedente, alias, fechaCarta, fechaPropuesta, fechaAceptacion, secuencia, archivoCreditos, archivoCuotas, total, tasa,
  //      contraprestacion (número o null: queda [●]), fechasPago: [{serial|fecha, monto}], banco, domicilioBanco }
  function cartaCesion(d) {
    if (d.modelo === 'getnet') return cartaGetnet(d);
    const cedente = String(d.cedente || '[Cedente]').trim();
    const alias = String(d.alias || '').trim();
    const nombreCedente = alias && alias !== cedente ? `${cedente} (“${alias}” o el “Cedente”)` : `${cedente} (el “Cedente”)`;
    const refAlias = alias || cedente;
    const banco = d.banco || 'Banco de Valores S.A.';
    const total = montoAR(d.total);
    const pago = (d.fechasPago || []).map(x => ({ serial: aFechaSerial(x.serial != null ? x.serial : x.fecha), monto: Number(x.monto) }));
    const contra = d.contraprestacion != null && d.contraprestacion !== '' && isFinite(Number(d.contraprestacion)) ? Number(d.contraprestacion) : null;
    const archivos = [d.archivoCreditos, d.archivoCuotas].filter(Boolean).map(a => `“${a}”`);
    const archivosTxt = archivos.length === 2 ? archivos.join(' y ') : archivos[0] || '“[●]”';
    const P = (texto, o) => Object.assign({ texto, espacioDespues: 160 }, o || {});
    const out = [
      P('Anexo I', { negrita: true, alinear: 'centro', espacioDespues: 0 }),
      P('Modelo de Solicitud de Cesión', { negrita: true, alinear: 'centro' }),
      P(`Ciudad de Buenos Aires, ${fechaEnLetras(d.fechaCarta, 'de')}`, { alinear: 'derecha' }),
      P('Sres.', { espacioDespues: 0 }), P(banco, { espacioDespues: 0, negrita: true }), P(d.domicilioBanco || 'Sarmiento 310', { espacioDespues: 0 }), P('Presente'),
      P(`Ref.: ${refAlias} – ${banco.replace(/\s+S\.?\s?A\.?$/i, '')} - Solicitud de Cesión de Créditos por Cupones N° ${d.secuencia != null ? d.secuencia : '[●]'}`, { negrita: true }),
      P(`En nuestro carácter de apoderados de ${nombreCedente}, tenemos el agrado de dirigirnos a ${banco} (el “Banco”) en referencia a la Propuesta para la Cesión de los Créditos por Cupones sin recurso remitida por el Cedente al Banco en fecha ${fechaEnLetras(d.fechaPropuesta, 'del')}, y aceptada por el Banco en fecha ${fechaEnLetras(d.fechaAceptacion, 'del')} (la “Propuesta”), a los efectos de hacerles llegar la siguiente Solicitud de Cesión (conforme se define en la Propuesta):`, { alinear: 'justificado' }),
      P(`a) Créditos por Cupones. En caso de aceptación, el Cedente cede y transfiere, sin recurso, al Banco los Créditos por Cupones que figuran en los archivos enviados vía mail denominados ${archivosTxt}, individualizados por Deudor Cedido, Transacción y demás datos identificatorios conforme el diseño de registro previsto en el Anexo V, por la suma de $ ${total}.`, { alinear: 'justificado' }),
      P(`b) Tasa de Descuento. Por la presente Solicitud de Cesión, el Banco deberá abonar al Cedente una contraprestación equivalente al monto que corresponda de descontar o deducir del Valor Nominal de los Créditos por Cupones una tasa de descuento de ${d.tasa != null && isFinite(Number(d.tasa)) ? porcentajeAR(d.tasa) : '[●]%'} TNA, así como los gastos e impuestos acordados entre las Partes, es decir, la suma de $ ${contra != null ? montoAR(contra) : '[●]'} (pesos argentinos ${contra != null ? numeroEnLetras(contra).toLowerCase() : '[●]'}).`, { alinear: 'justificado' }),
      P('c) Detalle de las fechas y montos de pago estimados de las cobranzas de los Créditos por Cupones. A continuación, se detallan las fechas y montos de pago estimados de las cobranzas de los Créditos por Cupones:', { alinear: 'justificado' }),
    ];
    pago.forEach(x => out.push(P(`$ ${montoAR(x.monto)} – Fecha ${fechaEnLetras(x.serial, 'del')}`, { espacioDespues: 0 })));
    out.push(P(`TOTAL $ ${montoAR(pago.length ? round2(pago.reduce((a, b) => a + b.monto, 0)) : d.total)}`, { negrita: true }));
    out.push(P('Las Partes reconocen que la presente Cesión es “sin recurso” en los términos y con el alcance previsto en la Cláusula Quinta de la Propuesta, y que el pago de los montos indicados en la presente dependerá del cumplimiento de las obligaciones de pago de los Deudores Cedidos, sin perjuicio de las obligaciones del Cedente como Agente de Cobro en los términos de la Cláusula Sexta de la Propuesta.', { alinear: 'justificado' }));
    out.push(P('d) Aceptación. La presente Solicitud de Cesión se considerará aceptada por el Banco en caso de que éste acredite el Precio de la Cesión en la Cuenta del Cedente.', { alinear: 'justificado' }));
    out.push(P('e) Términos no definidos. Todos los términos que comienzan en mayúscula no definidos en la presente Solicitud de Cesión tienen el significado que se les asigna en la Propuesta.', { alinear: 'justificado' }));
    // (El punto f "Autorización" del modelo se eliminó: está aclarado en el acuerdo marco.)
    out.push(P('', { espacioDespues: 360 }));
    out.push(P('________________________________', { espacioDespues: 0 }));
    out.push(P(cedente, { espacioDespues: 0 }));
    return out;
  }
  // Modelo Getnet: "Comunicación de Cesión" en el marco de la Oferta Marco (la fecha del acuerdo es un dato del formulario de la carta).
  // d: lo mismo que cartaCesion + { fechaOferta, emisores, revolving ('SI'|'NO'|'') }.
  function cartaGetnet(d) {
    const cedente = String(d.cedente || 'Getnet Argentina S.A.U.').trim();
    const banco = d.banco || 'Banco de Valores S.A.';
    const pago = (d.fechasPago || []).map(x => ({ serial: aFechaSerial(x.serial != null ? x.serial : x.fecha), monto: Number(x.monto) }));
    const totalNominal = pago.length ? round2(pago.reduce((a, b) => a + b.monto, 0)) : d.total;
    const contra = d.contraprestacion != null && d.contraprestacion !== '' && isFinite(Number(d.contraprestacion)) ? Number(d.contraprestacion) : null;
    const corta = serial => { const q = serialAPartes(serial); return `${String(q.d).padStart(2, '0')}/${String(q.m).padStart(2, '0')}/${q.y}`; };
    // Fecha sin completar: queda el hueco del modelo "[●] de [●] de 2026".
    const fechaOHueco = v => (aFechaSerial(v) == null ? '[●] de [●] de 2026' : fechaEnLetras(v, 'de'));
    const esGetnet = /getnet/i.test(cedente);
    const tasaOk = d.tasa != null && d.tasa !== '' && isFinite(Number(d.tasa));
    const tea = tasaOk ? (Math.pow(1 + Number(d.tasa) / 100 * 30 / 365, 365 / 30) - 1) * 100 : null;
    const pct2 = v => v.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const tasa = tasaOk ? `${pct2(Number(d.tasa))} % TNA (${pct2(tea)} % TEA)` : '[●] % TNA ([●] % TEA)';
    const corto = esGetnet ? 'Getnet' : /payway/i.test(cedente) ? 'Payway' : cedente.split(/\s+/)[0];
    const cbu = String(d.cbu || '').replace(/\D/g, '') || '[CBU]';
    const firmantes = String(d.firmantes || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(l => { const [n, c] = l.split(/[,;|]/).map(x => x.trim()); return { nombre: n, cargo: c || 'Apoderado' }; });
    const rev = String(d.revolving || '').toUpperCase();
    // Párrafo con tramos (negrita / subrayado); texto = lo mismo sin formato (vista previa y copiar).
    const R = (tramos, o) => Object.assign({ texto: tramos.map(x => (typeof x === 'string' ? x : x.texto)).join(''), runs: tramos.map(x => (typeof x === 'string' ? { texto: x } : x)), espacioDespues: 160 }, o || {});
    const P = (texto, o) => Object.assign({ texto, espacioDespues: 160 }, o || {});
    const U = texto => ({ texto, subrayado: true }), B = texto => ({ texto, negrita: true });
    const nSolic = d.secuencia != null ? d.secuencia : '[●]';
    const apoderados = esGetnet ? [B('Getnet Argentina S.A.U.'), ', CUIT 30-71682151-6, con domicilio en Av. Juan de Garay 151, piso 6, Ciudad Autónoma de Buenos Aires, Argentina (“', U('Getnet'), '”)']
      : [B(cedente), ' (el “', U('Cedente'), '”)'];
    const out = [
      P(`Ciudad Autónoma de Buenos Aires, ${fechaOHueco(d.fechaCarta)}`, { alinear: 'derecha', espacioDespues: 240 }),
      P('Señores', { espacioDespues: 0 }), P(banco, { espacioDespues: 0, negrita: true, junto: true }), P(d.domicilioBanco || 'Sarmiento 310', { espacioDespues: 0, junto: true }),
      P('Ciudad Autónoma de Buenos Aires', { espacioDespues: 0, junto: true }), R([U('Presentes')], { junto: true, espacioDespues: 240 }),
      R([{ texto: 'Ref.:', negrita: true, subrayado: true }, B(` Comunicación de Cesión N° ${nSolic} — Oferta Marco para la Cesión sin recurso de Créditos por Cupones.`)], { alinear: 'derecha', espacioDespues: 240 }),
      P('De nuestra mayor consideración:'),
      R(['En nuestro carácter de apoderados de ', ...apoderados, `, nos dirigimos a ${banco} (el “`, U('Cesionario'), '”), en el marco de la Oferta Marco para la Cesión sin recurso de Créditos por Cupones de fecha ',
        `${fechaOHueco(d.fechaOferta)} y sus Términos y Condiciones (Anexo A) (la “`, U('Oferta Marco'), '”), a fin de ofrecer en cesión, sin recurso, los Créditos por Cupones que se individualizan a continuación (la “', U('Cesión'),
        '”), de conformidad con lo previsto en el apartado 1.2 del Reglamento Operativo (Anexo III):'], { alinear: 'justificado' }),
      P('', { espacioDespues: 0, tabla: { anchos: [4300, 4700], primeraColumnaNegrita: true, sombraPrimeraColumna: 'F2F2F2', filas: [
        ['Valor Nominal de los Créditos Cedidos', `$ ${montoAR(totalNominal)}`],
        ['Tasa de Descuento aplicable', tasa],
        ['Fecha de Cesión', aFechaSerial(d.fechaCarta) == null ? '[●]' : corta(aFechaSerial(d.fechaCarta))],
        ['Precio de Cesión (Valor Nominal, neto de la Tasa de Descuento, gastos e impuestos aplicables)', contra != null ? `$ ${montoAR(contra)}` : '$ [●]'],
        ['Emisores comprendidos', String(d.emisores || '').trim() || '[●]'],
        ['Revolving', rev === 'SI' || rev === 'NO' ? rev : '[SI/NO]'],
      ] } }),
      P('', { espacioDespues: 200 }),
      P('Caída de la Cartera de Créditos', { negrita: true }),
      P('', { espacioDespues: 0, tabla: { anchos: [3000, 6000], encabezado: true, compacta: true, tam: 16, alineaciones: ['izquierda', 'derecha'], ultimaFilaNegrita: true,
        filas: [['Fecha de Vencimiento', 'Valor Nominal']].concat(pago.map(x => [corta(x.serial), `$ ${montoAR(x.monto)}`])).concat([['Total', `$ ${montoAR(totalNominal)}`]]) } }),
      P('', { espacioDespues: 240 }),
      R(['El detalle de la cartera de Créditos por Cupones ofrecida en cesión —individualizada por Emisor, Transacción y demás datos identificatorios— será remitido al Cesionario mediante el diseño de registro previsto en el Anexo IV de la Oferta Marco, a través del Protocolo SFTP acordado entre las Partes, de conformidad con el apartado 2.2 del Reglamento Operativo.'], { alinear: 'justificado' }),
      R([`De conformidad con lo dispuesto en el apartado 1.2 del Reglamento Operativo, la presente Comunicación de Cesión se entenderá aceptada por el Cesionario mediante el pago del Precio de Cesión indicado precedentemente en la Cuenta de ${corto} (CBU ${cbu}), el cual deberá efectuarse antes de las 15:00 horas del día en que se hayan enviado al Cesionario los datos de la cartera de Créditos por Cupones seleccionados, conforme el apartado 1.3 del Reglamento Operativo.`], { alinear: 'justificado' }),
      R(['La presente Cesión se realiza sin recurso, en los términos y con el alcance previsto en la Cláusula QUINTA de los Términos y Condiciones de la Oferta Marco.'], { alinear: 'justificado', espacioDespues: 280 }),
      P('Sin otro particular, saludamos a Uds. muy atentamente.', { espacioDespues: 360 }),
      P(cedente.toUpperCase(), { negrita: true, espacioDespues: 600 }),
    ];
    const f2 = firmantes.length ? firmantes : [{ nombre: '', cargo: 'Apoderado' }, { nombre: '', cargo: 'Apoderado' }];
    const linea = '___________________________________';
    for (let i = 0; i < f2.length; i += 2) {
      const par = f2.slice(i, i + 2); if (par.length < 2) par.push(null);
      out.push(P('', { espacioDespues: 0, tabla: { anchos: [4500, 4500], sinBordes: true, compacta: true, filas: [par.map(x => (x ? linea : '')), par.map(x => (x ? `Nombre: ${x.nombre}` : '')), par.map(x => (x ? `Cargo: ${x.cargo}` : ''))] } }));
      out.push(P('', { espacioDespues: 240 }));
    }
    return out;
  }
  const textoCartaCesion = parrafos => parrafos.map((p, i) => {
    const cuerpo = p.tabla ? p.tabla.filas.map(f => f.join(' — ')).join('\r\n') : p.texto;
    return (i === 0 ? '' : p.junto ? '\r\n' : '\r\n\r\n') + cuerpo;
  }).join('').replace(/\r\n\r\n(Sres\.|Banco de Valores S\.A\.|Sarmiento 310)/g, '\r\n$1');

  // ---- Word (.docx) mínimo, sin dependencias: un ZIP "sin compresión" con las tres partes imprescindibles.
  const CRC_TABLA = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_TABLA[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipSinCompresion(archivos) {
    const enc = new TextEncoder();
    const partes = [], central = [];
    let desplazamiento = 0;
    const u16 = n => [n & 255, (n >>> 8) & 255], u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
    archivos.forEach(a => {
      const nombre = enc.encode(a.nombre), datos = typeof a.datos === 'string' ? enc.encode(a.datos) : a.datos, crc = crc32(datos);
      const cab = [0x50, 0x4B, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(datos.length), ...u32(datos.length), ...u16(nombre.length), ...u16(0)];
      partes.push(Uint8Array.from(cab), nombre, datos);
      central.push(Uint8Array.from([0x50, 0x4B, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(datos.length), ...u32(datos.length),
        ...u16(nombre.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(desplazamiento)]), nombre);
      desplazamiento += cab.length + nombre.length + datos.length;
    });
    const tamCentral = central.reduce((s, x) => s + x.length, 0);
    const fin = Uint8Array.from([0x50, 0x4B, 5, 6, ...u16(0), ...u16(0), ...u16(archivos.length), ...u16(archivos.length), ...u32(tamCentral), ...u32(desplazamiento), ...u16(0)]);
    const todo = [...partes, ...central, fin];
    const salida = new Uint8Array(todo.reduce((s, x) => s + x.length, 0));
    let pos = 0;
    todo.forEach(x => { salida.set(x, pos); pos += x.length; });
    return salida;
  }
  const xmlEsc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // parrafos: [{ texto, negrita, alinear: 'izquierda'|'centro'|'derecha'|'justificado', espacioDespues (en veinteavos de punto) }]
  function docxSimple(parrafos) {
    const jc = { centro: 'center', derecha: 'right', justificado: 'both' };
    const bordes = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join('');
    const rPr = o => (o.negrita || o.cursiva || o.subrayado || o.tam ? `<w:rPr>${o.negrita ? '<w:b/>' : ''}${o.cursiva ? '<w:i/>' : ''}${o.subrayado ? '<w:u w:val="single"/>' : ''}${o.tam ? `<w:sz w:val="${o.tam}"/>` : ''}</w:rPr>` : '');
    const corrida = (txt, o) => `<w:r>${rPr(o)}<w:t xml:space="preserve">${xmlEsc(txt)}</w:t></w:r>`;
    const celda = (txt, ancho, neg, tb, sombra, k) => `<w:tc><w:tcPr><w:tcW w:w="${ancho}" w:type="dxa"/>${sombra ? `<w:shd w:val="clear" w:color="auto" w:fill="${sombra}"/>` : ''}</w:tcPr><w:p><w:pPr><w:spacing w:before="${tb.compacta ? 0 : 60}" w:after="${tb.compacta ? 0 : 60}"/>${tb.alineaciones && jc[tb.alineaciones[k]] ? `<w:jc w:val="${jc[tb.alineaciones[k]]}"/>` : ''}</w:pPr>${corrida(txt, { negrita: neg, cursiva: tb.cursiva, tam: tb.tam })}</w:p></w:tc>`;
    const tablaXml = tb => `<w:tbl><w:tblPr><w:tblW w:w="${tb.anchos.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${tb.sinBordes ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b => `<w:${b} w:val="nil"/>`).join('') : bordes}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${tb.anchos.map(a => `<w:gridCol w:w="${a}"/>`).join('')}</w:tblGrid>`
      + tb.filas.map((f, i) => `<w:tr>${f.map((c, k) => celda(c, tb.anchos[k], (tb.encabezado && i === 0) || (tb.primeraColumnaNegrita && k === 0) || (tb.ultimaFilaNegrita && i === tb.filas.length - 1), tb, tb.encabezado && i === 0 ? tb.sombraEncabezado : (tb.sombraPrimeraColumna && k === 0 ? tb.sombraPrimeraColumna : null), k)).join('')}</w:tr>`).join('') + '</w:tbl>';
    const cuerpo = parrafos.map(p => p.tabla ? tablaXml(p.tabla) : `<w:p><w:pPr>${jc[p.alinear] ? `<w:jc w:val="${jc[p.alinear]}"/>` : ''}<w:spacing w:after="${p.espacioDespues != null ? p.espacioDespues : 160}" w:line="259" w:lineRule="auto"/></w:pPr>`
      + (p.runs ? p.runs.map(r => corrida(r.texto, { negrita: r.negrita || p.negrita, cursiva: r.cursiva != null ? r.cursiva : p.cursiva, subrayado: r.subrayado })).join('')
        : p.texto === '' ? '' : corrida(p.texto, { negrita: p.negrita, cursiva: p.cursiva, subrayado: p.subrayado })) + '</w:p>').join('');
    const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${cuerpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="21"/><w:lang w:val="es-AR"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`;
    return zipSinCompresion([
      { nombre: '[Content_Types].xml', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
      { nombre: '_rels/.rels', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { nombre: 'word/_rels/document.xml.rels', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nombre: 'word/document.xml', datos: documento },
      { nombre: 'word/styles.xml', datos: estilos },
    ]);
  }

  // ---------------------------------------------------- Formulario / secuencia

  // Reglas de Formulario!C13 y de la numeración por cedente.
  function calcularSecuenciaLote(ultimaSecuencia, tipoAccion) {
    const secuencia = (Number(ultimaSecuencia) || 0) + 1;
    return { secuencia, lote: tipoAccion === 'Alta' ? secuencia : 0 };
  }

  function validarFormulario(p) {
    const errores = [];
    const periodo = Number(p.periodo);
    if (!/^\d{6}$/.test(String(p.periodo || '')) || periodo % 100 < 1 || periodo % 100 > 12) errores.push('PERIODO debe tener formato yyyymm con mes entre 01 y 12.');
    if (!Number.isInteger(Number(p.secuencia)) || Number(p.secuencia) < 1) errores.push('SECUENCIA debe ser un entero mayor o igual a 1.');
    if (p.tipoAccion === 'Alta') {
      if (!Number.isInteger(Number(p.lote)) || Number(p.lote) < 1) errores.push('LOTE de un Alta debe ser un entero mayor o igual a 1.');
    } else if (p.tipoAccion === 'Revolving') {
      if (Number(p.lote) !== 0) errores.push('LOTE de un Revolving debe ser 0.');
    } else errores.push('TIPO DE ACCIÓN debe ser Alta o Revolving.');
    if (p.tasa === '' || p.tasa == null || !isFinite(Number(p.tasa)) || Number(p.tasa) < 0) errores.push('TASA DE DESCUENTO debe ser un número mayor o igual a 0.');
    if (!String(p.negocio || '').trim()) errores.push('Nº DE NEGOCIO es obligatorio.');
    if (!/^\d{11}$/.test(String(p.cedente || ''))) errores.push('CEDENTE debe ser un CUIT de 11 dígitos sin separadores.');
    return errores;
  }


  // ------------------------------------------------------------ Descuento de cheques (eCheq)
  const CUIT_VALO = '30576124275';
  const digitosDe = v => String(v == null ? '' : v).replace(/\D/g, '');
  // Fecha de la API ("2026-10-16", "2026-10-16T00:00:00", "16/10/2026") como dd/mm/aaaa.
  function fechaEcheq(v) {
    if (v instanceof Date && !isNaN(v)) return `${String(v.getDate()).padStart(2, '0')}/${String(v.getMonth() + 1).padStart(2, '0')}/${v.getFullYear()}`;
    const t = String(v == null ? '' : v).trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}` : t;
  }
  // Un cheque de la consulta, con nombres de campo uniformes. Si fue endosado a VALO, el beneficiario (el cliente que
  // lo descuenta) es quien hizo el último endoso a VALO.
  function normalizarEcheq(r) {
    r = r || {};
    const endosos = (Array.isArray(r.listEcheqEndorsementResponse) ? r.listEcheqEndorsementResponse : []).filter(e => e && digitosDe(e.beneficiarioDocumento) === CUIT_VALO);
    const ult = endosos.reduce((a, b) => { if (!a) return b; const fa = Date.parse(a.fechaHora || '') || 0, fb = Date.parse(b.fechaHora || '') || 0;
      return fb !== fa ? (fb > fa ? b : a) : (Number(b.idEndoso || -1) > Number(a.idEndoso || -1) ? b : a); }, null);
    const banco = r.banco && typeof r.banco === 'object' ? r.banco : null;
    const cmc7 = digitosDe(r.cmc7);
    const txt = v => String(v == null ? '' : v).trim();
    return {
      banco: txt(banco ? (banco.descripcion || banco.nombre || banco.desc) : (r.bancoDesc || r.bankName || r.banco)),
      bancoCodigo: txt(banco ? (banco.codigo || banco.id) : (r.bancoCodigo || r.bancoId || (/^\d+$/.test(txt(r.banco)) ? r.banco : ''))) || cmc7.slice(0, 3),
      sucursal: txt(r.sucursal || r.branch),
      chequeId: txt(r.chequeId || r.echeqId || r.checkId),
      chequeNumero: txt(r.chequeNumero || r.checkNumber),
      cmc7,
      emisorCuit: txt(r.emisorCuit || r.issuerDocument),
      emisorNombre: txt(r.emisorNombre || r.issuerName),
      beneficiarioDocumento: txt(ult && ult.emisorDocumento) || txt(r.beneficiarioDocumento || r.beneficiaryDocument),
      beneficiarioNombre: txt(ult && ult.emisorRazonSocial) || txt(r.beneficiarioNombre || r.beneficiaryName),
      fechaPago: txt(r.fechaPago || r.paymentDate),
      fechaEmision: txt(r.fechaEmision || r.issueDate),
      monto: Number(r.monto != null ? r.monto : r.amount) || 0,
      monedaDesc: txt(r.monedaDesc || r.currency),
      estado: txt(r.estado || r.state || r.status),
    };
  }
  // Lista de cheques de la respuesta del flujo de consulta (arreglo, o adentro de body / echeqsResponseArray…).
  function echeqsDeRespuesta(x) {
    if (Array.isArray(x)) return x;
    for (const k of ['echeqsResponseArray', 'listEcheqsResponseArray', 'echeqs', 'value', 'body']) if (x && Array.isArray(x[k])) return x[k];
    if (x && typeof x.body === 'string') { try { return echeqsDeRespuesta(JSON.parse(x.body)); } catch (e) { /* no JSON */ } }
    if (x && x.body && typeof x.body === 'object') return echeqsDeRespuesta(x.body);
    return [];
  }
  // Tabla de clientes COBIS (CUIT del beneficiario → código de cliente COBIS), como la Hoja2 del Excel de eCheqs:
  // columna A CUIT, B código (con o sin encabezado; opcional C nombre).
  function leerClientesCobis(filas) {
    const out = new Map();
    (filas || []).forEach(f => {
      const cuit = digitosDe(f && f[0]), cod = digitosDe(f && f[1]);
      if (cuit.length === 11 && cod) out.set(cuit, { cuit, codigo: cod, nombre: String((f[2] == null ? '' : f[2])).trim() });
    });
    return [...out.values()];
  }
  // Monto como lo escribe Excel en la interfaz (sin miles, punto decimal, sin ceros de más): 2112186.04
  const montoCobis = n => String(Math.round((Number(n) || 0) * 100) / 100);
  // Línea de la interfaz COBIS de un cheque (fórmula de la columna AD de la hoja MENU):
  // cod|beneficiario|CUIT|cod|beneficiario|CUIT|hoy|fechaPago|N° cheque|banco|sucursal|1041|monto|fechaPago|CUIT emisor|emisor||||1|chequeId|
  function lineaCobisEcheq(c, codigo, hoy) {
    const suc = Number((String(c.sucursal || '').match(/^\s*(\d{1,4})/) || [])[1] || (c.cmc7 || '').slice(3, 6)) || '';
    const banco = Number(c.bancoCodigo) || c.bancoCodigo || '';
    const fp = fechaEcheq(c.fechaPago), limpio = v => String(v == null ? '' : v).replace(/[|\r\n]+/g, ' ').trim();
    return [codigo, limpio(c.beneficiarioNombre), digitosDe(c.beneficiarioDocumento), codigo, limpio(c.beneficiarioNombre), digitosDe(c.beneficiarioDocumento),
      fechaEcheq(hoy), fp, limpio(c.chequeNumero), banco, suc, '1041', montoCobis(c.monto), fp, digitosDe(c.emisorCuit), limpio(c.emisorNombre),
      '', '', '', '1', limpio(c.chequeId)].join('|') + '|';
  }
  // Interfaz COBIS de varios cheques: las líneas y los cheques sin código de cliente (no van, como el IFERROR del Excel).
  function interfazCobisEcheq(cheques, clientes, hoy) {
    const cod = new Map((clientes || []).map(x => [digitosDe(x.cuit), String(x.codigo)]));
    const lineas = [], sinCodigo = [];
    (cheques || []).forEach(c => { const k = cod.get(digitosDe(c.beneficiarioDocumento)); if (k) lineas.push(lineaCobisEcheq(c, k, hoy || new Date())); else sinCodigo.push(c); });
    return { lineas, sinCodigo, texto: lineas.join('\r\n') + (lineas.length ? '\r\n' : '') };
  }
  // Resultado de la aceptación de un cheque, a partir de la respuesta del flujo.
  function resultadoAceptacion(j) {
    if (!j || typeof j !== 'object') return { aceptado: false, mensaje: 'Respuesta vacía del flujo' };
    const d = j.detalle && typeof j.detalle === 'object' ? j.detalle : {};
    const textos = [];
    const juntar = v => { if (!v) return; if (typeof v === 'string') textos.push(v); else if (Array.isArray(v)) v.forEach(juntar);
      else if (typeof v === 'object') juntar(v.message || v.mensaje || v.description || v.descripcion || v.messageText || v.code); };
    ['message', 'mensaje', 'messages', 'errors', 'error', 'description', 'descripcion'].forEach(k => juntar(d[k]));
    const aceptado = j.aceptado === true;
    let mensaje = [...new Set(textos.map(t => String(t).trim()).filter(Boolean))].join(' · ');
    if (!mensaje) mensaje = aceptado ? 'Aceptado' : j.etapa === 'login' ? 'No se pudo ingresar al banco (login)' : j.mensaje || `No aceptado${j.estadoHttp ? ' (HTTP ' + j.estadoHttp + ')' : ''}`;
    return { aceptado, mensaje, historico: j.historico !== false, fecha: j.fecha || '' };
  }
  // ------------------------------------------------- Menú principal por sectores
  // Registro central y determinista. Tres piezas independientes:
  //   1) FUNCIONES: id funcional estable -> pantalla existente (vista) y nombre visible. El nombre NO es identificador.
  //   2) SECTORES: id estable + nombre visible.
  //   3) ASIGNACIONES: lista explícita de pares { sector, funcion }. Cada par es independiente de los demás: que una función
  //      esté en ACTIVAS no la pone en FIDEICOMISOS ni al revés. Se puede reemplazar desde la base (maestros/menuSectores).
  const MENU_FUNCIONES = Object.freeze({
    carga_lote: { vista: 'lote', nombre: 'Carga de lote', descripcion: 'Procesar el archivo del cliente y generar Cuotas, Créditos y la carta de cesión' },
    clientes: { vista: 'clientes', nombre: 'Clientes', descripcion: 'Alta y configuración de clientes e interfaces' },
    bancos: { vista: 'bancos', nombre: 'Bancos', descripcion: 'Tabla de bancos y códigos de crédito' },
    bancos_meli: { vista: 'bancosmeli', nombre: 'Bancos MELI', descripcion: 'Equivalencias de bancos para los TXT de MELI' },
    padrones: { vista: 'padrones', nombre: 'Padrones', descripcion: 'Padrones de consulta (IIBB) compartidos' },
    historial: { vista: 'historial', nombre: 'Historial', descripcion: 'Lotes generados y envíos realizados' },
    cartera: { vista: 'cartera', nombre: 'Cartera', descripcion: 'Cartera, TXT NO COBIS y envíos a la API' },
    saldo_deuda: { vista: 'deuda', nombre: 'Saldo de deuda', descripcion: 'Control del saldo de deuda' },
    descuento_cheques: { vista: 'cheques', nombre: 'Descuento de cheques', descripcion: 'Descuento de cheques y e-cheqs' },
    inventarios: { vista: 'inventario', nombre: 'Inventarios', descripcion: 'Inventarios de garantías, cartera e intereses' },
    bastanteo: { vista: 'bastanteo', nombre: 'Bastanteo', descripcion: 'Poderes, firmantes y control de resúmenes' },
    nocobis_meli: { vista: 'fcic', nombre: 'NO COBIS MELI', descripcion: 'Operaciones NO COBIS FCIC MELI' },
  });
  const MENU_SECTORES = Object.freeze([
    Object.freeze({ id: 'activas', nombre: 'ACTIVAS', icono: 'maletin', descripcion: 'Operatoria de activas' }),
    Object.freeze({ id: 'sac', nombre: 'SAC', icono: 'escudo', descripcion: 'Servicios de apoyo y control' }),
    Object.freeze({ id: 'fideicomisos', nombre: 'FIDEICOMISOS', icono: 'banco', descripcion: 'Operatoria de fideicomisos' }),
  ]);
  const par = (sector, funcion) => Object.freeze({ sector, funcion });
  const MENU_ASIGNACIONES = Object.freeze([
    par('activas', 'carga_lote'), par('activas', 'clientes'), par('activas', 'bancos'), par('activas', 'bancos_meli'), par('activas', 'padrones'),
    par('activas', 'historial'), par('activas', 'cartera'), par('activas', 'saldo_deuda'), par('activas', 'descuento_cheques'), par('activas', 'inventarios'),
    par('sac', 'bastanteo'),
    par('fideicomisos', 'nocobis_meli'), par('fideicomisos', 'carga_lote'), par('fideicomisos', 'clientes'), par('fideicomisos', 'historial'),
  ]);
  // Configuración efectiva: la guardada en la base (si es válida) o la de fábrica. config = { asignaciones: [{sector, funcion}], usuarios: { email: { sectores: [ids] } } }
  function menuConfig(config) {
    const base = { sectores: MENU_SECTORES, funciones: MENU_FUNCIONES, asignaciones: MENU_ASIGNACIONES, usuarios: {} };
    if (!config || typeof config !== 'object') return base;
    const sectIds = new Set(MENU_SECTORES.map(x => x.id));
    if (Array.isArray(config.asignaciones)) {
      const vistas = config.asignaciones.filter(a => a && sectIds.has(a.sector) && Object.prototype.hasOwnProperty.call(MENU_FUNCIONES, a.funcion)).map(a => par(a.sector, a.funcion));
      base.asignaciones = vistas;
    }
    if (config.usuarios && typeof config.usuarios === 'object') base.usuarios = config.usuarios;
    return base;
  }
  // Sectores que ve el usuario. Sin restricción cargada para su correo, ve todos; con restricción, solo los listados (nunca más).
  function menuSectoresDe(email, config) {
    const c = menuConfig(config), e = String(email || '').trim().toLowerCase();
    const r = Object.keys(c.usuarios).find(k => String(k).trim().toLowerCase() === e);
    const permitidos = r && c.usuarios[r] && Array.isArray(c.usuarios[r].sectores) ? new Set(c.usuarios[r].sectores) : null;
    return c.sectores.filter(sec => !permitidos || permitidos.has(sec.id));
  }
  // Funciones asignadas a UN sector (solo sus pares, sin inferencias), en el orden de la configuración, sin repetidos.
  function menuFuncionesDe(sectorId, config) {
    const c = menuConfig(config), vistos = new Set(), res = [];
    c.asignaciones.forEach(a => {
      if (a.sector !== sectorId || vistos.has(a.funcion)) return;
      vistos.add(a.funcion);
      res.push(Object.assign({ id: a.funcion }, c.funciones[a.funcion]));
    });
    return res;
  }
  // ¿Puede este usuario abrir esa función dentro de ese sector? Debe estar el sector autorizado Y la función asignada a ESE sector.
  function menuPuedeAbrir(email, sectorId, funcionId, config) {
    return menuSectoresDe(email, config).some(s => s.id === sectorId) && menuFuncionesDe(sectorId, config).some(f => f.id === funcionId);
  }
  // Ruta (hash) <-> { sector, funcion }. '#/activas' (lista del sector) o '#/activas/carga_lote'. Devuelve null si no es válida o no está autorizada.
  const menuRuta = (sectorId, funcionId) => '#/' + sectorId + (funcionId ? '/' + funcionId : '');
  function menuResolverRuta(hash, email, config) {
    const m = String(hash || '').match(/^#\/([a-z_]+)(?:\/([a-z_]+))?$/);
    if (!m) return null;
    if (!menuSectoresDe(email, config).some(s => s.id === m[1])) return null;
    if (!m[2]) return { sector: m[1], funcion: null };
    return menuPuedeAbrir(email, m[1], m[2], config) ? { sector: m[1], funcion: m[2] } : null;
  }
  // Pantalla (vista) existente -> sector donde abrirla: se prefiere el sector actual si la tiene asignada; si no, el primero autorizado que la tiene.
  function menuSectorParaVista(vista, sectorActual, email, config) {
    const fid = Object.keys(MENU_FUNCIONES).find(k => MENU_FUNCIONES[k].vista === vista);
    if (!fid) return null;
    const autorizados = menuSectoresDe(email, config).map(s => s.id);
    const candidatos = autorizados.filter(id => menuFuncionesDe(id, config).some(f => f.id === fid));
    if (!candidatos.length) return null;
    return { sector: candidatos.includes(sectorActual) ? sectorActual : candidatos[0], funcion: fid };
  }

  const api = { vencimientoComplif, vigenciaDelTexto, revocacionDe, normalizarEcheq, echeqsDeRespuesta, leerClientesCobis, lineaCobisEcheq, interfazCobisEcheq, resultadoAceptacion, fechaEcheq, razonDelArchivo, razonPorCuit,
    PROVINCIAS, FIJOS, COLS_REPORTE, FORMATOS, COLUMNAS_MONTO, CAMPOS_INTERFAZ,
    leerTxtMeli, bancoMeliDeTxt, bancosParaMeli,
    sqlExtraccionCartera, bookmarkletCartera, scriptPowerShellCartera, comandoTareaCartera, IMPORTES_CARTERA,
    NO_COBIS, ultimoDiaHabil, fechasNoCobis, FCIC_MELI_INICIAL, FERIADOS_AR, diaHabilAnterior, fechasFcicMeli, leerReporteCupones, armarNoCobisFcic, lineaNoCobis, txtNoCobis, loteApiNoCobis, scriptPowerShellNoCobis, scriptPowerShellProbarNoCobis, cmdVerificarNoCobis, scriptPowerShellAgenteNoCobis, cmdEnvioNoCobis,
    dniDeCuit, bloquesDelResumen, grillaDelResumen, completarConGrilla, completarConReferencia, controlPorFacultad, circuitosDeTitulo, leerCartera, BASTANTEO_CATALOGO, BASTANTEO_CLAVES, BASTANTEO_EXTRA, leerPoderesOcr, leerAutoridadesOcr, COMPLIF_TIPOS, poderDesdeComplif, actaDesdeComplif, complifDeEmpresa, controlResumen, claveCriterio, usoDelResumen, aplicarRevocatorias, claveRevocatoria, poderesFirmantesD, presidentesDeActas, gruposDelUso, usoCompleto, tokensDe, combosDeClausula, poderDelPresidente, leerClienteBastanteo, cuitPorDni, cuitCoincideConDni, cuitValido, cuilDeDorsoDni, formatoCuit, firmanteDe, firmantesSinPoder, datosOnboarding, textoOnboarding, jsonPoder, jsonBastanteoUnico, jsonBastanteoV1, optimizarReglas, montoDeTexto, montoDeUso, tcDePlanilla, modeloBastanteo, analizarBastanteo, vistaAgrupada, chatContextBastanteo, condicionDeFirma, compararBastanteos, compararConExcel, equivalenciaDeLetras, renombrarGrupos, ORIGEN_ERROR_EXCEL, firmasMinimasDe, TIPOS_DE_ERROR_BASTANTEO, validarJsonBastanteo, separarNombre, leerInventarioGarantias, leerUsoAcuerdos, leerCadeval, CADEVAL_CUENTAS, armarInventariosCadeval, esEntidadNoFinanciera, leerCuentasPowerBI, clienteDeCuenta, leerPadronDesdeLineasPdf, INVENTARIOS_CONTABLES, INVENTARIO_DENOMINACION, INVENTARIO_FIRMAS, fechaReporteIso, fechaInventarioDesdeReporte, leerPadronDesdeInventarios, leerBaseEntes, unirPadron, armarInventariosContables, leerCom3500, leerTcApiBcra, elegirTipoCambio, numeroEnLetras, daxCarteraPowerBI, daxCuotasNoHabiles, daxFiduciantesNoHabiles, daxFeriadosModelo, planCuotasNoHabiles, feriadosArgentina, diasNoHabiles, filaNoHabil, armarCuotasNoHabiles, DAX_COLUMNAS_NO_HABIL, daxDiagnosticoPowerBI, daxSaldoDeuda, armarSaldoDeuda, daxSaldoDeudaDetalle, armarDeudaDetalle, leerFilasPowerBI, sugerirColumnaCartera, columnasNumericasCartera, agruparCartera, valoresDistintos, sqlCartera,
    leerCsv, encabezadosEjemplo, leerDefinicionInterfaz, sugerirColumna, detectarHojaInterfaz,
    normalizar, provinciaPorNombre, crearBuscadorBancoPorNombre, round2, aNumero, aFechaSerial, aCodigoBanco,
    fechaDDMMYY, fechaYYYYMMDD, fechaLegible, hoyDDMMYY,
    detectarHoja, armarReporte, leerConciliacion,
    problemasBanco, codigoCreditoPorDefecto, prefijoBanco, numeroCredito, prefijosRepetidos, controlarBancos, controlarReporte,
    generarCuotas, generarCreditos, txtCuotas, txtCreditos, nombreArchivo,
    calcularSecuenciaLote, validarFormulario,
    usoManual, usosConManuales, fusionarHojas, columnaMontoGetnet, sumaCentavos, armarEncargoBastanteo, acotarAdjuntos, extraerAjustes, validarAjuste, describirAjuste, aplicarAjustes, firmaDeRegla, OPS_AJUSTE, clienteConEquivalencias, aplicarAjustesControl, aplicarAjustesControlResumen, usoAgregarDeRegla, usosDeAjustes, tnaATea, teaATna, PADRONES, indexarPadronAlicuotas, buscarEnPadron, alicuotaPercepcionIIBB,
    compararOperacionesApi,
    MENU_FUNCIONES, MENU_SECTORES, MENU_ASIGNACIONES, menuConfig, menuSectoresDe, menuFuncionesDe, menuPuedeAbrir, menuRuta, menuResolverRuta, menuSectorParaVista,
    leerArchivosCesion, datosCartaDesdeLote, datosCartaDesdeReporte, emisoresDeReporte, precioCesionNeto, cartaCesion, textoCartaCesion, docxSimple, fechaEnLetras, crc32,
  };
  root.ValoMotor = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
