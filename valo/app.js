// Interfaz del Conversor VALO GetNet: clientes, bancos, carga de lote e historial.
// Los datos se guardan a través de ValoAlmacen: base compartida (página publicada en claude.ai)
// o el navegador (archivo abierto localmente).
(function () {
  'use strict';
  const M = window.ValoMotor;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtMonto = n => (n == null || n === '' ? '' : Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtEntero = n => Number(n).toLocaleString('es-AR');
  const soloDigitos = s => String(s == null ? '' : s).replace(/\D/g, '');
  const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clonar = x => JSON.parse(JSON.stringify(x));

  let almacen = null;
  let descargas = null; // capacidad "downloads" de claude.ai, si está disponible
  let nombresUsuarios = {};
  const datos = () => almacen.datos;

  // ------------------------------------------------------------- utilidades

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('visible');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => t.classList.remove('visible'), 3600);
  }

  function aviso(tipo, html) {
    return `<div class="aviso ${tipo}">${html}</div>`;
  }

  // Confirmación dentro de la página (claude.ai no muestra confirm()/alert()).
  function confirmar(titulo, mensajeHtml, textoBoton, peligro) {
    return new Promise(resolve => {
      const dlg = $('dlgConfirmar');
      $('confTitulo').textContent = titulo;
      $('confMensaje').innerHTML = mensajeHtml;
      $('confAceptar').textContent = textoBoton || 'Confirmar';
      $('confAceptar').classList.toggle('peligro-lleno', !!peligro);
      $('confCancelar').classList.toggle('oculto', textoBoton === null);
      if (textoBoton === null) $('confAceptar').textContent = 'Entendido';
      const cerrar = v => { dlg.close(); resolve(v); };
      $('confAceptar').onclick = () => cerrar(true);
      $('confCancelar').onclick = () => cerrar(false);
      dlg.oncancel = e => { e.preventDefault(); cerrar(false); };
      dlg.showModal();
    });
  }
  const informar = (titulo, mensajeHtml) => confirmar(titulo, mensajeHtml, null);

  // alternativa: { texto, como } para copiar si claude.ai no deja descargar (texto plano o tabla para pegar en Excel).
  async function descargar(nombre, contenido, conservarNombre, alternativa) {
    if (!conservarNombre) nombre = nombre.replace(/\.txt$/i, '.csv');
    const blob = contenido instanceof Blob ? contenido : new Blob([contenido], { type: (/\.csv$/i.test(nombre) ? 'text/csv' : 'text/plain') + ';charset=utf-8' });
    const alt = alternativa || (contenido instanceof Blob ? null : { texto: contenido, como: 'archivo' });
    if (descargas) {
      try {
        await descargas.save({ filename: nombre, data: blob });
        return;
      } catch (e) {
        if (e && (e.code === 'declined' || e.code === 'rate_limited')) return;
        // Descarga no permitida (p. ej. el usuario no es miembro de la organización dueña de la página).
        return descargaBloqueada(nombre, blob, alt, e && e.message);
      }
    }
    // En claude.ai sin la capacidad de descargas (invitados de otra organización): el navegador no baja nada.
    if (almacen && almacen.modo === 'compartido' && !almacen.descargaLibre) return descargaBloqueada(nombre, blob, alt, 'las descargas de esta página son solo para los miembros de su organización');
    descargaDirecta(nombre, blob);
  }

  function descargaDirecta(nombre, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  async function descargaBloqueada(nombre, blob, alt, motivo) {
    try { descargaDirecta(nombre, blob); } catch (err) { /* sin descarga del navegador */ }
    if (!alt) { toast('No se pudo descargar ' + nombre + '. Pedile al dueño de la página que te sume a su organización de claude.ai.'); return; }
    const texto = String(alt.texto).replace(/^\ufeff/, '');
    const excel = alt.como === 'excel';
    const caja = `<textarea readonly style="width:100%;height:180px;font-family:monospace;font-size:12px;white-space:pre">${esc(texto)}</textarea>`;
    const ok = await confirmar('Descarga bloqueada',
      `<p>claude.ai no permitió descargar <b>${esc(nombre)}</b>${motivo ? ' (' + esc(motivo) + ')' : ''}.</p>` +
      (excel ? `<p>Copiá la tabla y pegala en una hoja nueva de Excel (celda A1).</p>`
        : `<p>Copiá el contenido, pegalo en el Bloc de notas y guardalo como <b>${esc(nombre)}</b> (codificación UTF-8).</p>`) + caja,
      excel ? 'Copiar tabla' : 'Copiar contenido');
    if (!ok) return;
    try { await navigator.clipboard.writeText(texto); toast(excel ? 'Tabla copiada: pegala en Excel' : 'Contenido copiado'); }
    catch (err) {
      await informar('Copiá el contenido', `<p>Hacé clic en el recuadro, seleccioná todo (Ctrl+A) y copialo (Ctrl+C).</p>` + caja);
    }
  }

  function descargarLibro(nombre, wb) {
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    // Alternativa: la primera hoja separada por tabulaciones (se pega directo en Excel), con coma decimal.
    const ws = wb.Sheets[wb.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    const celda = v => v instanceof Date ? v.toLocaleDateString('es-AR') : typeof v === 'number' ? String(v).replace('.', ',') : String(v).replace(/[\t\r\n]+/g, ' ');
    const tsv = filas.map(f => f.map(celda).join('\t')).join('\r\n');
    return descargar(nombre, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), true, { texto: tsv, como: 'excel' });
  }

  function leerLibro(file) {
    return file.arrayBuffer().then(buf => XLSX.read(buf, { type: 'array' }));
  }

  // Devuelve las hojas de un archivo como [{hoja, filas}]. Los CSV se leen como texto (fechas dd/mm/aaaa intactas).
  async function leerHojas(file) {
    if (/\.(csv|txt)$/i.test(file.name)) return [{ hoja: file.name.replace(/\.[^.]+$/, ''), filas: M.leerCsv(await file.text()) }];
    const wb = await leerLibro(file);
    return wb.SheetNames.map(n => ({ hoja: n, filas: filasHoja(wb.Sheets[n]) }));
  }

  function filasHoja(ws) {
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  }

  // Ejecuta una escritura mostrando el error en pantalla si falla.
  async function intentar(fn, mensajeOk) {
    try {
      const r = await fn();
      if (mensajeOk) toast(mensajeOk);
      return r === undefined ? true : r;
    } catch (e) {
      await informar('No se pudo guardar', esc(e.message || e));
      return false;
    }
  }

  const quien = id => (id && nombresUsuarios[id]) || '';

  // ------------------------------------------------------------- menú por sectores
  // La pantalla principal son tarjetas de sector (ACTIVAS, SAC, FIDEICOMISOS). Cada sector muestra solo las funcionalidades que tiene
  // asignadas (registro central en motor.js: MENU_FUNCIONES / MENU_SECTORES / MENU_ASIGNACIONES) y las pantallas siguen siendo las de siempre.
  // Ruta en el hash: #/<sector> y #/<sector>/<funcion>; una ruta no autorizada o no asignada vuelve al inicio.
  const ICONOS = {
    maletin: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
    escudo: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    banco: '<path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18"/>',
    lote: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 17v-6M9.5 13.5L12 11l2.5 2.5"/>',
    clientes: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5c3 .3 5 2 5 5"/>',
    edificio: '<path d="M5 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M9 8h2M9 12h2M9 16h2"/>',
    base: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    carpeta: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    dolar: '<path d="M12 3v18M16 7.5C15 6.5 13.7 6 12 6c-2.4 0-4 1.2-4 3s1.6 2.5 4 3 4 1.2 4 3-1.6 3-4 3c-1.8 0-3.2-.5-4.2-1.5"/>',
    cheque: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h6M6 14h3M15 14h3"/>',
    cajas: '<path d="M21 8l-9-5-9 5 9 5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
    poder: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 15l2 2 4-4"/>',
    cambio: '<path d="M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4"/>',
  };
  const ICONO_FUNCION = { carga_lote: 'lote', clientes: 'clientes', bancos: 'banco', bancos_meli: 'edificio', padrones: 'base', historial: 'reloj', cartera: 'carpeta',
    saldo_deuda: 'dolar', descuento_cheques: 'cheque', inventarios: 'cajas', bastanteo: 'poder', nocobis_meli: 'cambio' };
  const svgIcono = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[k] || ICONOS.lote}</svg>`;
  const menuEmail = () => (almacen && almacen.email) || '';
  const menuCfg = () => (almacen && almacen.datos && almacen.datos.menuSectores) || null;
  let menuCtx = { sector: null, funcion: null }, menuListo = false;

  function mostrarVista(vista) {
    document.querySelectorAll('section.vista').forEach(s => s.classList.toggle('activa', s.id === 'vista-' + vista));
    if (vista === 'cartera') alAbrirCartera();
    if (vista === 'deuda') alAbrirDeuda();
    if (vista === 'fcic') alAbrirFcic();
    window.scrollTo(0, 0);
  }
  function menuSector(id) { return M.menuSectoresDe(menuEmail(), menuCfg()).find(s => s.id === id) || null; }
  function renderInicio() {
    const sectores = M.menuSectoresDe(menuEmail(), menuCfg());
    $('portalSectores').innerHTML = sectores.length ? sectores.map(s => {
      const n = M.menuFuncionesDe(s.id, menuCfg()).length;
      return `<button type="button" class="tarjeta-sector" data-sector="${esc(s.id)}" data-menu-sector="${esc(s.id)}" aria-label="${esc(s.nombre)}: ${n} módulo${n === 1 ? '' : 's'}">
        ${svgIcono(s.icono)}<span class="tit">${esc(s.nombre)}</span><span class="cant">${n} módulo${n === 1 ? '' : 's'}</span><span class="desc">${esc(s.descripcion || '')}</span></button>`;
    }).join('') : '<div class="portal-vacio">Tu usuario no tiene sectores habilitados. Pedile acceso al administrador.</div>';
  }
  function renderSector(id) {
    const s = menuSector(id);
    $('sectorTitulo').textContent = s ? 'Gestión de ' + s.nombre.charAt(0) + s.nombre.slice(1).toLowerCase() : '';
    const fns = s ? M.menuFuncionesDe(id, menuCfg()) : [];
    $('portalFunciones').innerHTML = fns.length ? fns.map(f => `<button type="button" class="tarjeta-funcion" data-sector="${esc(id)}" data-menu-fn="${esc(f.id)}">
        ${svgIcono(ICONO_FUNCION[f.id])}<span class="tit">${esc(f.nombre)}</span><span class="desc">${esc(f.descripcion || '')}</span><span class="flecha" aria-hidden="true">↗</span></button>`).join('')
      : '<div class="portal-vacio">Este sector todavía no tiene funcionalidades asignadas.</div>';
  }
  function pintarRuta() {
    const nav = $('navSector');
    if (!menuCtx.sector) { nav.classList.add('oculto'); nav.innerHTML = ''; return; }
    const s = menuSector(menuCtx.sector), f = menuCtx.funcion ? M.MENU_FUNCIONES[menuCtx.funcion] : null;
    nav.setAttribute('data-sector', menuCtx.sector);
    nav.innerHTML = `<button type="button" data-menu="inicio">← Volver a sectores</button>`
      + `<button type="button" class="sector-chip" data-menu="sector" title="Funcionalidades de ${esc(s ? s.nombre : '')}">${s ? svgIcono(s.icono).replace('<svg ', '<svg width="14" height="14" ') : ''}${esc(s ? s.nombre : '')}</button>`
      + (f ? `<span class="migas">› <b>${esc(f.nombre)}</b></span>` : '');
    nav.classList.remove('oculto');
  }
  // Navegación = cambiar el hash; el manejador aplica la ruta (así el botón Atrás y el enlace directo funcionan igual).
  function irRuta(h) { if (location.hash === h) aplicarRuta(h); else location.hash = h; }
  function aplicarRuta(hash) {
    if (!menuListo) return;
    const r = (!hash || hash === '#' || hash === '#/') ? { sector: null, funcion: null } : M.menuResolverRuta(hash, menuEmail(), menuCfg());
    if (!r) {   // ruta inválida, de otro sector o sin autorización: nunca se abre
      toast('Esa pantalla no está habilitada para tu usuario en ese sector.');
      history.replaceState(null, '', location.pathname + location.search + '#/');
      return aplicarRuta('#/');
    }
    menuCtx = r;
    if (!r.sector) { renderInicio(); mostrarVista('inicio'); }
    else if (!r.funcion) { renderSector(r.sector); mostrarVista('sector'); }
    else mostrarVista(M.MENU_FUNCIONES[r.funcion].vista);
    pintarRuta();
  }
  // Compatibilidad con los enlaces internos (data-ir="clientes"): se abre esa pantalla dentro del sector actual si la tiene asignada,
  // y si no en el primer sector autorizado que sí la tiene.
  function irA(vista) {
    if (vista === 'inicio') return irRuta('#/');
    const r = M.menuSectorParaVista(vista, menuCtx.sector, menuEmail(), menuCfg());
    if (!r) { toast('Esa pantalla no está habilitada para tu usuario.'); return; }
    irRuta(M.menuRuta(r.sector, r.funcion));
  }
  function menuIniciar() {
    menuListo = true;
    window.addEventListener('hashchange', () => aplicarRuta(location.hash));
    aplicarRuta(location.hash);
  }
  // Si cambia la configuración (o los permisos) con la página abierta: se revalida el lugar actual.
  function menuRefrescar() {
    if (!menuListo) return;
    const actual = menuCtx.sector ? M.menuRuta(menuCtx.sector, menuCtx.funcion) : '#/';
    if (actual !== '#/' && !M.menuResolverRuta(actual, menuEmail(), menuCfg())) return irRuta('#/');
    renderInicio(); if (menuCtx.sector && !menuCtx.funcion) renderSector(menuCtx.sector);
  }
  document.addEventListener('click', e => {
    const m = e.target.closest('[data-menu]'), sc = e.target.closest('[data-menu-sector]'), fn = e.target.closest('[data-menu-fn]');
    if (sc) irRuta(M.menuRuta(sc.dataset.menuSector));
    else if (fn) irRuta(M.menuRuta(fn.dataset.sector, fn.dataset.menuFn));
    else if (m) irRuta(m.dataset.menu === 'inicio' ? '#/' : M.menuRuta(menuCtx.sector));
    const b = e.target.closest('[data-ir]');
    if (b) irA(b.dataset.ir);
  });

  // ============================================================ INTERFAZ POR CLIENTE

  // Editor de la interfaz de un cliente: se sube un archivo de ejemplo del cliente (o un archivo de interfaz
  // con dos columnas Campo | Columna) y se elige qué columna corresponde a banco, fecha de vencimiento y monto.
  function crearEditorInterfaz(caja) {
    let interfaz = null;   // interfaz guardada o elegida
    let columnas = [];     // encabezados del archivo de ejemplo
    let ejemplo = null;    // primera fila de datos, para mostrar valores de muestra
    const uid = caja.id;

    function render() {
      const opciones = actual => '<option value="">—</option>' + columnas.map(c => `<option ${c === actual ? 'selected' : ''}>${esc(c)}</option>`).join('');
      let html = `<h3>Interfaz del archivo del cliente</h3>
        <p class="sub" style="margin:0">Subí un archivo de ejemplo del cliente (Excel o CSV) y elegí qué columna tiene cada dato.
        Sin interfaz se reconoce automáticamente el formato GetNet / Reporte.</p>
        <div class="acciones" style="margin-top:10px">
          <button class="btn" type="button" data-escribe id="${uid}Btn">${interfaz ? 'Cambiar archivo de interfaz' : 'Cargar archivo de interfaz'}</button>
          ${interfaz && interfaz.tipo === 'meli-txt' ? '' : `<button class="btn" type="button" data-escribe id="${uid}Meli">Usar esquema MELI (TXT por banco)</button>`}
          ${interfaz ? `<button class="btn peligro" type="button" data-escribe id="${uid}Quitar">Quitar interfaz</button>` : ''}
          <span class="sub" style="margin:0">${interfaz ? 'Interfaz: <b>' + esc(interfaz.nombre) + '</b>' : 'Interfaz: automática (GetNet / Reporte)'}</span>
          <input type="file" id="${uid}Archivo" accept=".xlsx,.xls,.xlsm,.csv,.txt" class="oculto">
        </div>`;
      if (interfaz && interfaz.tipo === 'meli-txt') {
        html += aviso('ok', 'Esquema <b>MELI</b>: en Carga de lote se suben los TXT de cuotas de cada banco (<code>CUOTA_&lt;BANCO&gt;_&lt;fecha&gt;.txt</code>), varios a la vez. ' +
          'El banco se detecta por el nombre del archivo o el CUIT de la cabecera, con la tabla <b>Bancos MELI</b>.');
      } else if (interfaz) {
        html += '<div class="grid">' + M.CAMPOS_INTERFAZ.map(c => {
          const valor = interfaz[c.id] || '';
          const idx = ejemplo ? columnas.indexOf(valor) : -1;
          const muestra = idx > -1 && ejemplo[idx] != null && ejemplo[idx] !== '' ? 'Ej.: ' + esc(ejemplo[idx]) : '';
          return `<label class="campo">${esc(c.nombre)}${c.requerido ? ' *' : ''}
            <select data-campo="${c.id}">${opciones(valor)}</select>
            <span class="ayuda ejemplo">${muestra || (c.requerido ? '' : 'Opcional')}</span></label>`;
        }).join('') + '</div>';
      }
      caja.innerHTML = html;
      caja.querySelector('#' + uid + 'Btn').onclick = () => caja.querySelector('#' + uid + 'Archivo').click();
      const botonMeli = caja.querySelector('#' + uid + 'Meli');
      if (botonMeli) botonMeli.onclick = () => { interfaz = { tipo: 'meli-txt', nombre: 'MELI (TXT por banco)' }; columnas = []; ejemplo = null; render(); };
      const quitar = caja.querySelector('#' + uid + 'Quitar');
      if (quitar) quitar.onclick = () => { interfaz = null; columnas = []; ejemplo = null; render(); };
      caja.querySelector('#' + uid + 'Archivo').onchange = async e => {
        const f = e.target.files[0];
        e.target.value = '';
        if (f) await cargar(f);
      };
      caja.querySelectorAll('select[data-campo]').forEach(sel => sel.onchange = () => {
        interfaz[sel.dataset.campo] = sel.value;
        render();
      });
    }

    async function cargar(file) {
      try {
        const hojas = await leerHojas(file);
        const def = hojas.map(h => M.leerDefinicionInterfaz(h.filas)).find(Boolean);
        if (def) {
          // Archivo de interfaz: Campo | Columna.
          columnas = [...new Set([def.banco, def.fecha, def.monto, def.nombreBanco, def.id].filter(Boolean))];
          ejemplo = null;
          interfaz = Object.assign({ nombre: file.name }, def);
        } else {
          const hoja = hojas.find(h => M.encabezadosEjemplo(h.filas).length >= 3);
          if (!hoja) throw new Error('No se encontraron encabezados de columnas en el archivo.');
          columnas = M.encabezadosEjemplo(hoja.filas);
          const fEnc = hoja.filas.findIndex(r => r && M.encabezadosEjemplo([r]).length >= 2);
          const enc = (hoja.filas[fEnc] || []).map(c => (c == null ? '' : String(c).trim()));
          const datosFila = hoja.filas.slice(fEnc + 1).find(r => r && r.some(c => c != null && c !== ''));
          ejemplo = datosFila ? columnas.map(c => datosFila[enc.indexOf(c)]) : null;
          interfaz = { nombre: file.name };
          M.CAMPOS_INTERFAZ.forEach(c => { interfaz[c.id] = M.sugerirColumna(c.id, columnas); });
        }
        render();
      } catch (err) {
        toast('No se pudo leer el archivo de interfaz: ' + (err.message || err));
      }
    }

    function fijar(valor) {
      interfaz = valor ? Object.assign({}, valor) : null;
      columnas = valor ? (valor.columnas || [valor.banco, valor.fecha, valor.monto, valor.nombreBanco, valor.id].filter(Boolean)) : [];
      ejemplo = null;
      render();
    }

    // Devuelve { interfaz } o { error }.
    function leer() {
      if (!interfaz) return { interfaz: null };
      if (interfaz.tipo === 'meli-txt') {
        const out = { tipo: 'meli-txt', nombre: 'MELI (TXT por banco)', columnas: [] };
        M.CAMPOS_INTERFAZ.forEach(c => { out[c.id] = null; });
        return { interfaz: out };
      }
      const faltan = M.CAMPOS_INTERFAZ.filter(c => c.requerido && !interfaz[c.id]).map(c => c.nombre);
      if (faltan.length) return { error: 'En la interfaz falta elegir: ' + faltan.join(', ') + '.' };
      const elegidas = M.CAMPOS_INTERFAZ.map(c => interfaz[c.id]).filter(Boolean);
      if (new Set(elegidas).size !== elegidas.length) return { error: 'En la interfaz, cada dato tiene que venir de una columna distinta.' };
      const out = { tipo: null, nombre: interfaz.nombre, columnas: columnas.slice() };
      M.CAMPOS_INTERFAZ.forEach(c => { out[c.id] = interfaz[c.id] || null; });
      return { interfaz: out };
    }

    render();
    return { fijar, leer };
  }

  const editorAlta = crearEditorInterfaz($('cInterfaz'));
  const editorEdicion = crearEditorInterfaz($('eInterfaz'));

  // ============================================================ CLIENTES

  const clientePorId = id => datos().clientes.find(c => c.id === id);
  const lotesDe = id => datos().lotes.filter(l => l.clienteId === id && !l.anulado);

  function validarCliente(d, idActual) {
    const errores = [];
    if (!d.negocio) errores.push('El Nº de negocio es obligatorio.');
    if (!/^\d{11}$/.test(d.cuit)) errores.push('El CUIT del cedente debe tener 11 dígitos.');
    if (!d.nombre) errores.push('El nombre es obligatorio.');
    if (!Number.isInteger(d.ultimaSecuencia) || d.ultimaSecuencia < 0) errores.push('La última secuencia debe ser un entero mayor o igual a 0.');
    const dup = datos().clientes.find(c => c.cuit === d.cuit && c.id !== idActual);
    if (dup) errores.push(`Ya existe un cliente con el CUIT ${d.cuit} (${esc(dup.nombre)}).`);
    return errores;
  }

  $('formCliente').addEventListener('submit', async e => {
    e.preventDefault();
    const d = {
      negocio: $('cNegocio').value.trim(),
      cuit: soloDigitos($('cCuit').value),
      nombre: $('cNombre').value.trim(),
      ultimaSecuencia: Number($('cSecuencia').value.trim() || 0),
    };
    const errores = validarCliente(d);
    const ri = editorAlta.leer();
    if (ri.error) errores.push(ri.error);
    if (errores.length) {
      $('errorCliente').innerHTML = aviso('bad', errores.join('<br>'));
      return;
    }
    d.interfaz = ri.interfaz;
    $('errorCliente').innerHTML = '';
    const boton = e.target.querySelector('button[type=submit]');
    boton.disabled = true;
    const cliente = await intentar(() => almacen.crearCliente(Object.assign({ creado: new Date().toISOString(), tasa: '' }, d)));
    boton.disabled = false;
    if (!cliente) return;
    e.target.reset();
    $('cSecuencia').value = '0';
    editorAlta.fijar(null);
    clientePendiente = cliente.id;
    refrescar();
    toast(`Cliente ${cliente.nombre} dado de alta. Próxima secuencia: ${cliente.ultimaSecuencia + 1}`);
  });

  function renderClientes() {
    const caja = $('tablaClientes');
    if (!datos().clientes.length) {
      caja.innerHTML = '<div class="vacio">Todavía no hay clientes. Dalos de alta con el formulario de arriba.</div>';
      return;
    }
    const compartido = almacen.modo === 'compartido';
    const filas = datos().clientes.map(c => {
      const n = lotesDe(c.id).length;
      return `<tr>
        <td>${esc(c.negocio)}</td><td>${esc(c.cuit)}</td><td>${esc(c.nombre)}</td>
        <td class="num">${c.ultimaSecuencia}</td><td class="num">${c.ultimaSecuencia + 1}</td><td class="num">${n}</td>
        <td>${!c.interfaz ? '<span class="chip gris">Automática</span>' : c.interfaz.tipo === 'meli-txt' ? '<span class="chip ok">MELI · TXT</span>'
          : `<span title="Banco: ${esc(c.interfaz.banco)} · Fecha: ${esc(c.interfaz.fecha)} · Monto: ${esc(c.interfaz.monto)}">${esc(c.interfaz.nombre)}</span>`}</td>
        ${compartido ? `<td>${esc(quien(c.creadoPor))}</td>` : ''}
        <td><button class="btn chico" data-escribe data-editar-cliente="${c.id}">Editar</button>
        ${n ? '' : `<button class="btn chico peligro" data-escribe data-borrar-cliente="${c.id}">Borrar</button>`}</td></tr>`;
    }).join('');
    caja.innerHTML = `<table><thead><tr><th>Nº negocio</th><th>CUIT cedente</th><th>Nombre</th>
      <th class="num">Última secuencia</th><th class="num">Próxima</th><th class="num">Lotes</th><th>Interfaz</th>${compartido ? '<th>Alta por</th>' : ''}<th></th></tr></thead><tbody>${filas}</tbody></table>`;
  }

  let clienteEditando = null;
  $('tablaClientes').addEventListener('click', async e => {
    const ed = e.target.closest('[data-editar-cliente]');
    const bo = e.target.closest('[data-borrar-cliente]');
    if (ed) {
      const c = clientePorId(ed.dataset.editarCliente);
      clienteEditando = c;
      $('eNegocio').value = c.negocio; $('eCuit').value = c.cuit; $('eNombre').value = c.nombre;
      $('eSecuencia').value = c.ultimaSecuencia; $('eError').innerHTML = '';
      editorEdicion.fijar(c.interfaz || null);
      $('dlgCliente').showModal();
    }
    if (bo) {
      const c = clientePorId(bo.dataset.borrarCliente);
      if (await confirmar('Borrar cliente', `¿Borrar el cliente <b>${esc(c.nombre)}</b>?`, 'Borrar', true)) {
        await intentar(() => almacen.borrarCliente(c.id), 'Cliente borrado');
      }
    }
  });

  $('formEditarCliente').addEventListener('submit', async e => {
    e.preventDefault();
    if (e.submitter && e.submitter.value !== 'guardar') { $('dlgCliente').close(); return; }
    const d = {
      negocio: $('eNegocio').value.trim(), cuit: soloDigitos($('eCuit').value),
      nombre: $('eNombre').value.trim(), ultimaSecuencia: Number($('eSecuencia').value.trim() || 0),
    };
    const errores = validarCliente(d, clienteEditando.id);
    const ri = editorEdicion.leer();
    if (ri.error) errores.push(ri.error);
    if (errores.length) {
      $('eError').innerHTML = aviso('bad', errores.join('<br>'));
      return;
    }
    d.interfaz = ri.interfaz;
    if (d.ultimaSecuencia !== clienteEditando.ultimaSecuencia) {
      $('eError').innerHTML = '';
      if (!await confirmar('Cambiar secuencia', `Vas a cambiar la última secuencia de <b>${clienteEditando.ultimaSecuencia}</b> a <b>${d.ultimaSecuencia}</b>. ¿Continuar?`, 'Cambiar')) return;
    }
    if (await intentar(() => almacen.actualizarCliente(clienteEditando.id, d), 'Cliente actualizado')) $('dlgCliente').close();
  });

  // ============================================================ BANCOS

  function opcionesJurisdiccion(actual) {
    const nombres = ['Prueba'].concat(M.PROVINCIAS.map(p => p.nombre));
    const prov = M.provinciaPorNombre(actual);
    const elegido = prov ? prov.nombre : (actual || 'Prueba');
    if (!nombres.includes(elegido)) nombres.push(elegido);
    return nombres.map(n => `<option ${n === elegido ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }

  function renderBancos() {
    const bancos = datos().bancos;
    const q = M.normalizar($('bBuscar').value);
    const soloInc = $('bSoloIncompletos').checked;
    const incompletos = bancos.filter(b => M.problemasBanco(b).length).length;
    $('bResumen').textContent = `${bancos.length} bancos · ${incompletos} incompletos (Prueba / #N/D)`;
    if (!bancos.length) {
      $('tablaBancos').innerHTML = '<div class="vacio">La tabla de bancos está vacía. Cargá el Excel de bancos para poder procesar lotes.</div>';
      return;
    }
    const lista = bancos.filter(b => {
      if (soloInc && !M.problemasBanco(b).length) return false;
      if (!q) return true;
      return M.normalizar([b.codigo, b.nombre, b.cuit].join(' ')).includes(q);
    });
    if (!lista.length) {
      $('tablaBancos').innerHTML = '<div class="vacio">Sin resultados.</div>';
      return;
    }
    $('tablaBancos').innerHTML = `<table><thead><tr><th class="num">Banco</th><th>Nombre</th><th>CUIT</th><th>Jurisdicción</th>
      <th class="num">Cód. sucursal</th><th class="num" title="3 dígitos del banco en el número de crédito">Prefijo crédito</th><th>Estado</th><th></th></tr></thead><tbody>${
      lista.map(b => {
        const p = M.problemasBanco(b);
        return `<tr><td class="num">${esc(b.codigo)}</td><td>${esc(b.nombre)}</td><td>${esc(b.cuit)}</td><td>${esc(b.jurisdiccion)}</td>
          <td class="num">${b.sucursal == null || b.sucursal === '' ? '#N/D' : esc(b.sucursal)}</td><td class="num">${M.prefijoBanco(b.codigo)}</td>
          <td>${p.length ? `<span class="chip warn" title="${esc(p.join(' · '))}">Incompleto</span>` : '<span class="chip ok">OK</span>'}</td>
          <td><button class="btn chico" data-escribe data-editar-banco="${esc(b.codigo)}">Editar</button></td></tr>`;
      }).join('')}</tbody></table>`;
  }
  $('bBuscar').addEventListener('input', renderBancos);
  $('bSoloIncompletos').addEventListener('change', renderBancos);

  // --- diálogo de banco
  let bancoEditando = null; // código del banco que se edita (null = nuevo)
  let alGuardarBanco = null;

  function abrirBanco(banco, sugerido, callback) {
    bancoEditando = banco ? Number(banco.codigo) : null;
    alGuardarBanco = callback || null;
    const b = banco || Object.assign({ codigo: '', nombre: '', cuit: '', jurisdiccion: 'Prueba', sucursal: null, codCredito: '' }, sugerido || {});
    $('dlgBancoTitulo').textContent = banco ? `Editar banco ${banco.codigo}` : 'Agregar banco';
    $('dCodigo').value = b.codigo; $('dNombre').value = b.nombre || ''; $('dCuit').value = b.cuit || '';
    $('dJurisdiccion').innerHTML = opcionesJurisdiccion(b.jurisdiccion);
    $('dSucursal').value = b.sucursal == null ? '' : b.sucursal;
    $('dCodCredito').value = b.codCredito || '';
    $('dBorrar').classList.toggle('oculto', !banco);
    $('dError').innerHTML = '';
    $('dlgBanco').showModal();
  }

  $('dJurisdiccion').addEventListener('change', () => {
    const p = M.provinciaPorNombre($('dJurisdiccion').value);
    $('dSucursal').value = p ? p.codigo : '';
  });
  $('dCodigo').addEventListener('input', () => {
    if (bancoEditando == null) $('dCodCredito').placeholder = M.codigoCreditoPorDefecto(soloDigitos($('dCodigo').value));
  });

  $('formBanco').addEventListener('submit', async e => {
    e.preventDefault();
    const accion = e.submitter ? e.submitter.value : 'guardar';
    if (accion === 'cancelar') { $('dlgBanco').close(); return; }
    const lista = clonar(datos().bancos);
    if (accion === 'borrar') {
      $('dlgBanco').close();
      if (!await confirmar('Borrar banco', `¿Borrar el banco <b>${bancoEditando}</b>?`, 'Borrar', true)) return;
      await intentar(() => almacen.guardarBancos(lista.filter(b => Number(b.codigo) !== bancoEditando)), 'Banco borrado');
      return;
    }
    const codigo = soloDigitos($('dCodigo').value);
    const d = {
      codigo: Number(codigo),
      nombre: $('dNombre').value.trim(),
      cuit: soloDigitos($('dCuit').value),
      jurisdiccion: $('dJurisdiccion').value,
      sucursal: $('dSucursal').value.trim() === '' ? null : Number($('dSucursal').value),
      codCredito: soloDigitos($('dCodCredito').value) || M.codigoCreditoPorDefecto(codigo),
    };
    const errores = [];
    if (!codigo) errores.push('El código de banco es obligatorio.');
    if (!d.nombre) errores.push('El nombre es obligatorio.');
    if (!/^\d{11}$/.test(d.cuit)) errores.push('El CUIT debe tener 11 dígitos.');
    if (d.sucursal != null && !Number.isInteger(d.sucursal)) errores.push('El código de sucursal debe ser un número entero.');
    const dup = lista.find(b => Number(b.codigo) === d.codigo && Number(b.codigo) !== bancoEditando);
    if (dup) errores.push(`El código ${d.codigo} ya existe (${esc(dup.nombre)}).`);
    if (errores.length) {
      $('dError').innerHTML = aviso('bad', errores.join('<br>'));
      return;
    }
    const idx = bancoEditando == null ? -1 : lista.findIndex(b => Number(b.codigo) === bancoEditando);
    if (idx > -1) lista[idx] = d; else lista.push(d);
    if (await intentar(() => almacen.guardarBancos(lista), `Banco ${d.codigo} guardado`)) {
      $('dlgBanco').close();
      if (alGuardarBanco) alGuardarBanco();
    }
  });

  $('tablaBancos').addEventListener('click', e => {
    const b = e.target.closest('[data-editar-banco]');
    if (b) abrirBanco(datos().bancos.find(x => String(x.codigo) === b.dataset.editarBanco));
  });
  $('btnNuevoBanco').addEventListener('click', () => abrirBanco(null));

  $('btnBancosOriginales').addEventListener('click', async () => {
    if (!await confirmar('Volver a la carga original', 'Se reemplaza la tabla de bancos por la carga original del conversor. Se pierden los cambios hechos a la tabla.', 'Reemplazar', true)) return;
    const originales = await almacen.bancosOriginales();
    if (!originales || !originales.length) { await informar('Sin carga original', 'No hay una carga original guardada. Usá "Cargar Excel de bancos".'); return; }
    if (await intentar(() => almacen.guardarBancos(originales))) $('resultadoBancos').innerHTML = aviso('ok', `Tabla restaurada: ${originales.length} bancos.`);
  });

  $('btnDescargarBancos').addEventListener('click', () => {
    const aoa = [['Banco', 'Nombre', 'CUIT', 'Jurisdiccion', 'Codigo Sucursal', 'Codigo Nº Credito']]
      .concat(datos().bancos.map(b => [Number(b.codigo), b.nombre, /^\d+$/.test(b.cuit) ? Number(b.cuit) : b.cuit,
        b.jurisdiccion, b.sucursal == null || b.sucursal === '' ? '#N/A' : Number(b.sucursal), String(b.codCredito)]));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 8 }, { wch: 34 }, { wch: 14 }, { wch: 18 }, { wch: 15 }, { wch: 17 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bancos');
    descargarLibro('Bancos.xlsx', wb);
  });

  $('btnCargarBancos').addEventListener('click', () => $('archivoBancos').click());
  $('archivoBancos').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = await leerLibro(file);
      const nombreHoja = wb.SheetNames.find(n => M.normalizar(n) === 'bancos') || wb.SheetNames[0];
      const res = importarBancos(filasHoja(wb.Sheets[nombreHoja]), $('bModo').value, datos().bancos);
      if (!await intentar(() => almacen.guardarBancos(res.lista))) return;
      const partes = [`Hoja <b>${esc(nombreHoja)}</b>: ${res.leidos} bancos leídos.`];
      if (res.modo === 'reemplazar') partes.push(`La tabla quedó con ${res.lista.length} bancos.`);
      else partes.push(`${res.actualizados} actualizados, ${res.nuevos} nuevos.`);
      if (res.ignorados.length) partes.push(`Se ignoraron ${res.ignorados.length} filas: ${esc(res.ignorados.slice(0, 5).join('; '))}${res.ignorados.length > 5 ? '…' : ''}`);
      $('resultadoBancos').innerHTML = aviso(res.ignorados.length ? 'warn' : 'ok', partes.join(' '));
    } catch (err) {
      $('resultadoBancos').innerHTML = aviso('bad', esc(err.message || err));
    }
  });

  function importarBancos(filas, modo, actuales) {
    const alias = {
      codigo: ['banco', 'cod banco', 'codigo banco', 'codigo de banco', 'codigo', 'cod'],
      nombre: ['nombre', 'nombre banco', 'denominacion'],
      cuit: ['cuit'],
      jurisdiccion: ['jurisdiccion', 'provincia'],
      sucursal: ['codigo sucursal', 'cod sucursal', 'sucursal', 'codigo de sucursal'],
      codCredito: ['codigo n credito', 'codigo no credito', 'codigo nro credito', 'codigo credito', 'cod credito', 'codigo de credito'],
    };
    let filaEnc = -1, cols = {};
    for (let i = 0; i < Math.min(filas.length, 10) && filaEnc < 0; i++) {
      const enc = (filas[i] || []).map(M.normalizar);
      const c = {};
      Object.entries(alias).forEach(([k, lista]) => {
        const idx = enc.findIndex(h => lista.includes(h));
        if (idx > -1) c[k] = idx;
      });
      if (c.codigo != null && c.cuit != null && c.nombre != null) { filaEnc = i; cols = c; }
    }
    if (filaEnc < 0) throw new Error('No se encontraron los encabezados Banco, Nombre y CUIT en el archivo.');
    const leidos = [], ignorados = [];
    filas.slice(filaEnc + 1).forEach((r, i) => {
      if (!r || !r.some(v => v != null && v !== '')) return;
      const codigo = M.aCodigoBanco(r[cols.codigo]);
      if (codigo == null) { ignorados.push(`fila ${filaEnc + i + 2} sin código`); return; }
      const jur = cols.jurisdiccion != null && r[cols.jurisdiccion] != null ? String(r[cols.jurisdiccion]).trim() : 'Prueba';
      let suc = cols.sucursal != null ? M.aNumero(r[cols.sucursal]) : null;
      if (suc == null) { const p = M.provinciaPorNombre(jur); suc = p ? p.codigo : null; }
      const cc = cols.codCredito != null && r[cols.codCredito] != null && String(r[cols.codCredito]).trim() !== ''
        ? soloDigitos(String(r[cols.codCredito]).trim().replace(/\.0+$/, '')) : M.codigoCreditoPorDefecto(codigo);
      const cuitCrudo = r[cols.cuit];
      const cuit = typeof cuitCrudo === 'number' ? String(Math.round(cuitCrudo)) : soloDigitos(cuitCrudo);
      leidos.push({ codigo, nombre: String(r[cols.nombre] == null ? '' : r[cols.nombre]).trim(), cuit, jurisdiccion: jur || 'Prueba',
        sucursal: suc == null ? null : Math.round(suc), codCredito: cc || M.codigoCreditoPorDefecto(codigo) });
    });
    if (!leidos.length) throw new Error('El archivo no tiene filas de bancos.');
    let actualizados = 0, nuevos = 0, lista;
    if (modo === 'reemplazar') {
      const vistos = new Map();
      leidos.forEach(b => vistos.set(b.codigo, b)); // si un código se repite, queda el último
      lista = [...vistos.values()];
    } else {
      lista = clonar(actuales);
      leidos.forEach(b => {
        const ex = lista.find(x => Number(x.codigo) === b.codigo);
        if (ex) { Object.assign(ex, b); actualizados++; } else { lista.push(b); nuevos++; }
      });
    }
    return { modo, lista, leidos: leidos.length, actualizados, nuevos, ignorados };
  }

  // ============================================================ BANCOS MELI

  function renderBancosMeli() {
    const lista = datos().bancosMeli || [];
    const q = M.normalizar($('mBuscar').value);
    const vis = lista.filter(b => !q || M.normalizar([b.cobis, b.nombre, b.cuit, b.numero].join(' ')).includes(q));
    const incompletos = lista.filter(b => b.sucursal == null || b.sucursal === '' || !/^\d{11}$/.test(String(b.cuit))).length;
    $('mResumen').textContent = `${lista.length} bancos · ${incompletos} incompletos`;
    if (!lista.length) { $('tablaBancosMeli').innerHTML = '<div class="vacio">La tabla está vacía. Cargá el Excel Banco MELI.</div>'; return; }
    $('tablaBancosMeli').innerHTML = `<table><thead><tr><th>Banco COBIS</th><th>Nombre</th><th>Pcia</th><th>CUIT</th><th class="num">MIS</th>
      <th class="num">Nº banco</th><th class="num">Cód. sucursal</th><th class="num">Prefijo crédito</th><th>Estado</th></tr></thead><tbody>${vis.map(b => {
        const ok = b.sucursal != null && b.sucursal !== '' && /^\d{11}$/.test(String(b.cuit)) && b.numero != null;
        return `<tr><td>${esc(b.cobis) || '<span class="chip gris">sin nombre COBIS</span>'}</td><td>${esc(b.nombre)}</td><td>${esc(b.pcia)}</td><td>${esc(b.cuit)}</td>
          <td class="num">${esc(b.mis)}</td><td class="num">${esc(b.numero)}</td><td class="num">${b.sucursal == null || b.sucursal === '' ? '#N/D' : esc(b.sucursal)}</td>
          <td class="num">${b.numero != null ? M.prefijoBanco(b.numero) : ''}</td><td>${ok ? '<span class="chip ok">OK</span>' : '<span class="chip warn">Incompleto</span>'}</td></tr>`;
      }).join('')}</tbody></table>`;
  }
  $('mBuscar').addEventListener('input', renderBancosMeli);

  function importarBancosMeli(filas, modo, actuales) {
    const alias = {
      cobis: ['banco cobis', 'nombre cobis', 'cobis'], nombre: ['banco impuestos', 'nombre', 'nombre banco'], pcia: ['pcia', 'provincia'],
      cuit: ['cuit'], mis: ['mis'], numero: ['banco numero', 'numero banco', 'nro banco', 'n banco', 'numero'], sucursal: ['codigo sucursal', 'cod sucursal', 'sucursal'],
      jurisdiccion: ['jurisdiccion'],
    };
    let fila = -1, cols = {};
    for (let i = 0; i < Math.min(filas.length, 10) && fila < 0; i++) {
      const enc = (filas[i] || []).map(M.normalizar);
      const c = {};
      Object.entries(alias).forEach(([k, l]) => { const idx = enc.findIndex(h => l.includes(h)); if (idx > -1) c[k] = idx; });
      if (c.numero != null && c.cuit != null) { fila = i; cols = c; }
    }
    if (fila < 0) throw new Error('No se encontraron los encabezados "BANCO numero" y "CUIT" (formato Banco MELI).');
    // Código de sucursal: columna propia, o la columna sin título a la derecha de "Jurisdiccion" (como en Banco MELI), o la provincia.
    const colSuc = cols.sucursal != null ? cols.sucursal : cols.jurisdiccion != null ? cols.jurisdiccion + 1 : null;
    const leidos = [];
    filas.slice(fila + 1).forEach(r => {
      if (!r) return;
      const numero = M.aCodigoBanco(r[cols.numero]);
      if (numero == null) return;
      const pcia = cols.pcia != null && r[cols.pcia] != null ? String(r[cols.pcia]).trim() : '';
      let suc = colSuc != null ? M.aNumero(r[colSuc]) : null;
      if (suc == null) { const p = M.provinciaPorNombre(pcia); suc = p ? p.codigo : null; }
      const cuitCrudo = r[cols.cuit];
      leidos.push({ cobis: cols.cobis != null && r[cols.cobis] != null ? String(r[cols.cobis]).trim() : '', nombre: cols.nombre != null && r[cols.nombre] != null ? String(r[cols.nombre]).trim() : '',
        pcia, cuit: typeof cuitCrudo === 'number' ? String(Math.round(cuitCrudo)) : soloDigitos(cuitCrudo), mis: cols.mis != null ? r[cols.mis] : null,
        numero, sucursal: suc == null ? null : Math.round(suc) });
    });
    if (!leidos.length) throw new Error('El archivo no tiene filas de bancos.');
    let lista = [], actualizados = 0, nuevos = 0;
    if (modo === 'reemplazar') lista = leidos;
    else {
      lista = clonar(actuales);
      leidos.forEach(b => { const ex = lista.find(x => Number(x.numero) === b.numero); if (ex) { Object.assign(ex, b); actualizados++; } else { lista.push(b); nuevos++; } });
    }
    return { modo, lista, leidos: leidos.length, actualizados, nuevos };
  }

  $('btnCargarBancosMeli').addEventListener('click', () => $('archivoBancosMeli').click());
  $('archivoBancosMeli').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const hojas = await leerHojas(file);
      const res = importarBancosMeli(hojas[0].filas, $('mModo').value, datos().bancosMeli || []);
      if (!await intentar(() => almacen.guardarBancosMeli(res.lista))) return;
      $('resultadoBancosMeli').innerHTML = aviso('ok', `${res.leidos} bancos leídos. ` + (res.modo === 'reemplazar' ? `La tabla quedó con ${res.lista.length} bancos.` : `${res.actualizados} actualizados, ${res.nuevos} nuevos.`));
    } catch (err) {
      $('resultadoBancosMeli').innerHTML = aviso('bad', esc(err.message || err));
    }
  });
  $('btnDescargarBancosMeli').addEventListener('click', () => {
    const aoa = [['Banco COBIS', 'Banco Impuestos', 'Pcia', 'CUIT', 'MIS', 'BANCO numero', 'Codigo Sucursal']]
      .concat((datos().bancosMeli || []).map(b => [b.cobis, b.nombre, b.pcia, /^\d+$/.test(b.cuit) ? Number(b.cuit) : b.cuit, b.mis, Number(b.numero), b.sucursal == null ? '' : Number(b.sucursal)]));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 32 }, { wch: 40 }, { wch: 18 }, { wch: 14 }, { wch: 8 }, { wch: 13 }, { wch: 15 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Bancos MELI');
    descargarLibro('Bancos_MELI.xlsx', wb);
  });

  // ============================================================ CARTERA (BI)

  const CLAVE_CARTERA = 'valo-cartera-config';
  let cartera = null; // { fuente, encabezados, datos, numericas }
  let carteraResultado = null;
  let carteraCfg = {};
  try { carteraCfg = JSON.parse(localStorage.getItem(CLAVE_CARTERA) || '{}') || {}; } catch (e) { carteraCfg = {}; }
  // En la base compartida la configuración es una sola para todos (maestros/carteraConfig); el periodo elegido es de cada uno.
  const cfgCompartible = c => { const { periodo, ...resto } = c; return JSON.stringify(resto); };
  let cfgRemota = null; // última configuración compartida conocida (JSON)
  let timerCfg = null;
  function guardarCfgCartera() {
    try { localStorage.setItem(CLAVE_CARTERA, JSON.stringify(carteraCfg)); } catch (e) { /* opcional */ }
    if (!almacen || typeof almacen.guardarCfgCartera !== 'function' || almacen.puedeEscribir === false) return;
    const json = cfgCompartible(carteraCfg);
    if (json === cfgRemota) return;
    clearTimeout(timerCfg);
    timerCfg = setTimeout(() => {
      if (json !== cfgCompartible(carteraCfg) || json === cfgRemota) return;
      cfgRemota = json;
      almacen.guardarCfgCartera(JSON.parse(json)).catch(() => { cfgRemota = null; });
    }, 800);
  }
  // Aplica la configuración compartida cuando llega o cambia (otro usuario la modificó).
  function aplicarCfgCompartida() {
    const remota = datos().carteraCfg;
    // Todavía no hay configuración compartida: se sube la de este navegador, si ya estaba armada.
    if (!remota) { if (almacen.modo === 'compartido' && carteraCfg.colTitular) guardarCfgCartera(); return; }
    const json = JSON.stringify(remota);
    if (json === cfgRemota) return;
    cfgRemota = json;
    if (json === cfgCompartible(carteraCfg)) return;
    carteraCfg = Object.assign(JSON.parse(json), { periodo: carteraCfg.periodo || '' });
    if (cartera) renderCartera(); else renderExtraccion();
  }
  // Ente: nombre del banco por el CUIT del titular (Bancos MELI primero, después Bancos).
  function mapaEntes() {
    // CUIT → { nombre, mis }: Bancos MELI manda; Bancos solo aporta el nombre (no tiene MIS).
    const m = new Map();
    (datos().bancos || []).forEach(b => { const c = soloDigitos(b.cuit); if (c && b.nombre) m.set(c, { nombre: b.nombre, mis: '' }); });
    (datos().bancosMeli || []).forEach(b => { const c = soloDigitos(b.cuit); if (c && (b.nombre || b.cobis)) m.set(c, { nombre: b.nombre || b.cobis, mis: b.mis == null ? '' : b.mis }); });
    return m;
  }
  const negociosClientes = () => datos().clientes.map(c => String(c.negocio).trim()).filter(Boolean);

  const zonaC = $('zonaCartera');
  zonaC.addEventListener('click', () => $('archivoCartera').click());
  zonaC.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('archivoCartera').click(); } });
  zonaC.addEventListener('dragover', e => { e.preventDefault(); zonaC.classList.add('encima'); });
  zonaC.addEventListener('dragleave', () => zonaC.classList.remove('encima'));
  zonaC.addEventListener('drop', e => { e.preventDefault(); zonaC.classList.remove('encima'); if (e.dataTransfer.files[0]) cargarCartera(e.dataTransfer.files[0]); });
  $('archivoCartera').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) cargarCartera(f); });

  async function cargarCartera(file) {
    try {
      $('carteraEstado').innerHTML = aviso('ok', 'Leyendo ' + esc(file.name) + '…');
      const hojas = await leerHojas(file);
      const hoja = hojas.find(h => { try { M.leerCartera(h.filas); return true; } catch (e) { return false; } });
      if (!hoja) throw new Error('El archivo no tiene las columnas del reporte (por ejemplo "ficuo doc titular" y "Estado Cuota").');
      usarDatosCartera(file.name, M.leerCartera(hoja.filas));
    } catch (err) {
      $('carteraEstado').innerHTML = aviso('bad', esc(err.message || err));
    }
  }

  function usarDatosCartera(fuente, leido) {
    cartera = Object.assign({ fuente, colCantidad: '' }, leido, { numericas: M.columnasNumericasCartera(leido.encabezados, leido.datos).filter(c => c !== leido.colCantidad && !(leido.noSumar || []).includes(c)) });
    const enc = cartera.encabezados;
    const elegir = (clave, tipo) => (carteraCfg[clave] && enc.includes(carteraCfg[clave]) ? carteraCfg[clave] : M.sugerirColumnaCartera(tipo, enc));
    carteraCfg.colTitular = elegir('colTitular', 'titular');
    carteraCfg.colTipoDoc = elegir('colTipoDoc', 'tipoDoc');
    carteraCfg.colNegocio = elegir('colNegocio', 'negocio');
    carteraCfg.colCredito = elegir('colCredito', 'credito');
    carteraCfg.colEstado = elegir('colEstado', 'estado');
    carteraCfg.colPeriodo = elegir('colPeriodo', 'periodo');
    carteraCfg.colCapital = elegir('colCapital', 'capital');
    carteraCfg.colIntDto = elegir('colIntDto', 'intDto');
    carteraCfg.colIntDev = elegir('colIntDev', 'intDev');
    // Vista por defecto: titular, ente y el valor calculado; los demás importes son opcionales.
    // Desde la vista 3 el valor a descuento parte de FICUO SALDO CAPITAL (antes FICUO CAPITAL).
    if (!(carteraCfg.vista >= 3)) {
      if (carteraCfg.vista !== 2) carteraCfg.sumar = [];
      carteraCfg.colCapital = M.sugerirColumnaCartera('capital', enc);
      carteraCfg.vista = 3;
    }
    if (!Array.isArray(carteraCfg.sumar)) carteraCfg.sumar = [];
    carteraCfg.periodo = '';
    $('carteraEstado').innerHTML = aviso('ok', `${esc(fuente)}: ${fmtEntero(cartera.datos.length)} filas, ${enc.length} columnas.`);
    $('cardCarteraConfig').classList.remove('oculto');
    $('cardCarteraResultado').classList.remove('oculto');
    renderCartera();
  }

  function opcionesColumna(sel, valor, vacia) {
    sel.innerHTML = (vacia ? '<option value="">—</option>' : '') + cartera.encabezados.map(h => `<option ${h === valor ? 'selected' : ''}>${esc(h)}</option>`).join('');
  }

  function renderCartera() {
    if (!cartera) return;
    const cfg = carteraCfg;
    opcionesColumna($('kTitular'), cfg.colTitular);
    opcionesColumna($('kTipoDoc'), cfg.colTipoDoc, true);
    opcionesColumna($('kNegocio'), cfg.colNegocio, true);
    opcionesColumna($('kCredito'), cfg.colCredito, true);
    opcionesColumna($('kEstado'), cfg.colEstado, true);
    opcionesColumna($('kPeriodoCol'), cfg.colPeriodo, true);
    opcionesColumna($('kCapital'), cfg.colCapital, true);
    opcionesColumna($('kIntDto'), cfg.colIntDto, true);
    opcionesColumna($('kIntDev'), cfg.colIntDev, true);
    const negocios = negociosClientes();
    $('carteraFuente').textContent = `Fuente: ${cartera.fuente} · Negocios de Clientes: ${negocios.join(', ') || '(ninguno)'}`;
    // Negocio: cuántas filas coinciden con los negocios de Clientes.
    if (cfg.colNegocio) {
      const vals = M.valoresDistintos(cartera.datos, cfg.colNegocio);
      const coinciden = vals.filter(v => negocios.some(n => n === v.valor || (!isNaN(Number(n)) && Number(n) === Number(v.valor))));
      $('kNegocioAyuda').textContent = coinciden.length ? `Coinciden: ${coinciden.map(v => v.valor).join(', ')}` : `Ningún valor coincide con Clientes (hay: ${vals.slice(0, 6).map(v => v.valor).join(', ')}${vals.length > 6 ? '…' : ''})`;
    } else $('kNegocioAyuda').textContent = 'Sin columna de negocio no se filtra por Clientes.';
    // Periodo: por defecto el más reciente.
    const periodos = cfg.colPeriodo ? M.valoresDistintos(cartera.datos, cfg.colPeriodo).filter(v => v.valor !== '') : [];
    if (cfg.periodo === '' && periodos.length) cfg.periodo = periodos[periodos.length - 1].valor;
    $('kPeriodo').innerHTML = '<option value="">Todos</option>' + periodos.map(v => `<option value="${esc(v.valor)}" ${v.valor === String(cfg.periodo) ? 'selected' : ''}>${esc(v.valor)} (${fmtEntero(v.cantidad)})</option>`).join('');
    $('kPeriodo').disabled = !cfg.colPeriodo;
    // Estados: se marcan los pagos (por defecto, los que dicen PAG o CANCEL).
    const colDesc = M.sugerirColumnaCartera('estadoDesc', cartera.encabezados);
    const estados = cfg.colEstado ? M.valoresDistintos(cartera.datos, cfg.colEstado) : [];
    const desc = {};
    if (colDesc) cartera.datos.forEach(r => { const k = String(r[cfg.colEstado] ?? '').trim(); if (!(k in desc)) desc[k] = String(r[colDesc] ?? '').trim(); });
    if (!Array.isArray(cfg.estadosExcluidos)) cfg.estadosExcluidos = estados.filter(e => /pag|cancel/i.test(e.valor + ' ' + (desc[e.valor] || ''))).map(e => e.valor);
    $('kEstados').innerHTML = estados.length ? estados.map(e => `<label class="check"><input type="checkbox" data-estado="${esc(e.valor)}" ${cfg.estadosExcluidos.includes(e.valor) ? 'checked' : ''}>
      ${esc(e.valor || '(vacío)')}${desc[e.valor] ? ' · ' + esc(desc[e.valor]) : ''} <span class="sub" style="margin:0">(${fmtEntero(e.cantidad)})</span></label>`).join('') : '<span class="sub">Elegí la columna de estado.</span>';
    $('kSumar').innerHTML = cartera.numericas.map(c => `<label class="check"><input type="checkbox" data-sumar="${esc(c)}" ${cfg.sumar.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('') || '<span class="sub">No se encontraron columnas numéricas.</span>';
    calcularCartera();
  }

  function calcularCartera() {
    const cfg = carteraCfg;
    guardarCfgCartera();
    renderExtraccion();
    const negocios = negociosClientes();
    const sumar = cartera.numericas.filter(c => cfg.sumar.includes(c));
    const entes = mapaEntes();
    const res = M.agruparCartera(cartera.datos, Object.assign({}, cfg, { negocios, sumar,
      calc: { capital: cfg.colCapital, intDto: cfg.colIntDto, intDev: cfg.colIntDev }, colCantidad: cartera.colCantidad,
      ente: t => entes.get(soloDigitos(t)) || null }));
    carteraResultado = Object.assign(res, { sumar });
    let html = '';
    if (!cfg.estadosExcluidos.length) html += aviso('warn', 'No hay ningún estado marcado como pago: se están incluyendo todas las cuotas. Marcá qué códigos de "Estado de cuota" corresponden a cuota paga.');
    if (!cfg.colNegocio) html += aviso('warn', 'No elegiste la columna de Nº de negocio: no se filtra por los negocios de Clientes.');
    const faltanCalc = [[cfg.colCapital, 'Ficuo saldo capital'], [cfg.colIntDto, 'Ficuo saldo int. a dto.'], [cfg.colIntDev, 'Int. dev. a cobrar']].filter(x => !x[0]).map(x => x[1]);
    if (faltanCalc.length) html += aviso('warn', 'Para el Valor a descuento falta elegir la columna: ' + faltanCalc.join(', ') + ' (se toma como 0).');
    const sinEnte = res.grupos.filter(g => !g.ente).length;
    if (sinEnte) html += aviso('warn', `${sinEnte} titulares sin ente: su CUIT no está en Bancos MELI ni en Bancos.`);
    html += `<p class="sub">${fmtEntero(res.leidas)} filas leídas · ${fmtEntero(res.otrosPeriodos)} de otros periodos · ${fmtEntero(res.otrosNegocios)} de negocios que no están en Clientes · ${fmtEntero(res.pagas)} cuotas pagas excluidas · <b>${fmtEntero(res.usadas)} cuotas impagas</b></p>`;
    html += `<div class="kpis"><div class="kpi"><b>$ ${fmtMonto(res.calcTotales.valor)}</b><span>Valor a descuento</span></div>
      <div class="kpi"><b>${fmtEntero(res.grupos.length)}</b><span>titulares</span></div><div class="kpi"><b>${fmtEntero(res.usadas)}</b><span>cuotas impagas</span></div></div>`;
    $('carteraResumen').innerHTML = html;
    const LIMITE = 2000;
    const ct = res.calcTotales;
    $('tablaCartera').innerHTML = res.grupos.length ? `<table><thead><tr><th>Titular</th><th>Ente</th><th class="num">MIS</th>
      <th class="num">Cuotas impagas</th><th class="num">Ficuo saldo capital</th><th class="num">Saldo int. a dto.</th><th class="num">Int. dev. a cobrar</th>
      <th class="num">Valor a descuento</th>${sumar.map(c => `<th class="num">${esc(c)}</th>`).join('')}</tr></thead><tbody>
      <tr class="enc"><td>TOTAL (${fmtEntero(res.grupos.length)} titulares)</td><td></td><td></td><td class="num">${fmtEntero(res.usadas)}</td>
      <td class="num">${fmtMonto(ct.capital)}</td><td class="num">${fmtMonto(ct.intDto)}</td><td class="num">${fmtMonto(ct.intDev)}</td><td class="num"><b>${fmtMonto(ct.valor)}</b></td>
      ${sumar.map(c => `<td class="num">${fmtMonto(res.totales[c])}</td>`).join('')}</tr>
      ${res.grupos.slice(0, LIMITE).map(g => `<tr><td>${esc(g.titular)}</td><td>${g.ente ? esc(g.ente) : '<span class="chip warn">sin ente</span>'}</td><td class="num">${esc(g.mis)}</td>
        <td class="num">${fmtEntero(g.cuotas)}</td><td class="num">${fmtMonto(g.capital)}</td><td class="num">${fmtMonto(g.intDto)}</td><td class="num">${fmtMonto(g.intDev)}</td>
        <td class="num"><b>${fmtMonto(g.valor)}</b></td>${sumar.map(c => `<td class="num">${fmtMonto(g.sumas[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      + (res.grupos.length > LIMITE ? `<div class="vacio">Se muestran ${LIMITE} de ${fmtEntero(res.grupos.length)} titulares; el Excel trae todos.</div>` : '')
      : '<div class="vacio">No quedan cuotas con los filtros elegidos.</div>';
    try { infoNoCobis(); } catch (e) { $('noCobisInfo').innerHTML = aviso('bad', 'TXT NO COBIS: ' + esc(e.message || e)); $('btnNoCobis').disabled = true; }
  }

  [['kCapital', 'colCapital'], ['kIntDto', 'colIntDto'], ['kIntDev', 'colIntDev'], ['kTitular', 'colTitular'], ['kTipoDoc', 'colTipoDoc'], ['kNegocio', 'colNegocio'], ['kCredito', 'colCredito'], ['kEstado', 'colEstado'], ['kPeriodoCol', 'colPeriodo']]
    .forEach(([id, clave]) => $(id).addEventListener('change', () => {
      carteraCfg[clave] = $(id).value;
      if (clave === 'colEstado') carteraCfg.estadosExcluidos = null;
      if (clave === 'colPeriodo') carteraCfg.periodo = '';
      renderCartera();
    }));
  $('kPeriodo').addEventListener('change', () => { carteraCfg.periodo = $('kPeriodo').value; calcularCartera(); });
  $('kEstados').addEventListener('change', e => {
    const v = e.target.dataset.estado;
    if (v == null) return;
    const set = new Set(carteraCfg.estadosExcluidos || []);
    e.target.checked ? set.add(v) : set.delete(v);
    carteraCfg.estadosExcluidos = [...set];
    calcularCartera();
  });
  $('kSumar').addEventListener('change', e => {
    const v = e.target.dataset.sumar;
    if (v == null) return;
    const set = new Set(carteraCfg.sumar || []);
    e.target.checked ? set.add(v) : set.delete(v);
    carteraCfg.sumar = [...set];
    calcularCartera();
  });

  // --- extracción automática (favorito y tarea de Windows)
  const ENDPOINT_BI = 'https://bi-click-desa.apps.closdesa.bvsa.local/clickhouse/';
  function cfgExtraccion() {
    const c = carteraCfg;
    return {
      negocios: negociosClientes(),
      colNegocio: cartera && c.colNegocio ? c.colNegocio : '',
      estadosPagos: Array.isArray(c.estadosExcluidos) ? c.estadosExcluidos : [],
      importes: cartera && Array.isArray(c.sumar) ? c.sumar : [],
      calc: { capital: c.colCapital || 'ficuo saldo capital', intDto: c.colIntDto || '', intDev: c.colIntDev || '' },
      entes: [...mapaEntes().entries()].map(([cuit, e]) => [cuit, e.nombre, e.mis]),
      colTitular: c.colTitular, colTipoDoc: c.colTipoDoc, colCredito: c.colCredito, colEstado: c.colEstado,
    };
  }
  const rutaScript = () => $('extCarpeta').value.replace(/[\\/]+$/, '') + '\\cartera-bi.ps1';
  function renderExtraccion() {
    const cfg = cfgExtraccion();
    let html = `<p class="sub">Negocios: <b>${esc(cfg.negocios.join(', ') || '(ninguno)')}</b> · Columna de negocio: <b>${esc(cfg.colNegocio || 'Serie o Familia')}</b> · ` +
      `Estados pagos excluidos: <b>${esc(cfg.estadosPagos.join(', ') || 'ninguno')}</b> · Valor a descuento: <b>${cfg.calc.intDto && cfg.calc.intDev ? 'sí' : 'falta elegir columnas'}</b></p>`;
    if (!cfg.calc.intDto || !cfg.calc.intDev) html += aviso('warn', 'Para que el archivo automático traiga el Valor a descuento (saldo capital − int. a dto. + int. dev.), subí una vez un export y confirmá esas columnas en "Columnas y filtros".');
    if (!cfg.negocios.length) html += aviso('bad', 'No hay clientes con Nº de negocio: cargalos en Clientes.');
    if (!cfg.estadosPagos.length) html += aviso('warn', 'Todavía no se marcó qué estado de cuota es "paga": el archivo agrupado va a incluir todas las cuotas. Subí un export arriba, marcá el estado pago y volvé a descargar el favorito o el script.');
    $('extResumen').innerHTML = html;
    $('lnkBookmarklet').href = M.bookmarkletCartera(cfg);
    $('extComando').textContent = M.comandoTareaCartera(rutaScript(), $('extHora').value || '07:00');
  }
  async function copiar(texto, boton) {
    try { await navigator.clipboard.writeText(texto); toast('Copiado'); }
    catch (e) { await informar('Copiá el texto', `<textarea style="width:100%;height:160px" readonly>${esc(texto)}</textarea>`); }
  }
  $('lnkBookmarklet').addEventListener('click', e => { e.preventDefault(); toast('Arrastralo a la barra de favoritos; se usa desde la página del BI.'); });
  $('btnCopiarBookmarklet').addEventListener('click', () => copiar(M.bookmarkletCartera(cfgExtraccion())));
  $('btnCopiarComando').addEventListener('click', () => copiar($('extComando').textContent));
  $('btnCopiarScript').addEventListener('click', () => copiar(M.scriptPowerShellCartera(cfgExtraccion(), $('extCarpeta').value, ENDPOINT_BI)));
  $('btnDescargarScript').addEventListener('click', () => {
    const nombre = descargas ? 'cartera-bi.ps1.txt' : 'cartera-bi.ps1';
    $('extNotaScript').textContent = descargas ? 'Se descarga como .txt: renombralo a cartera-bi.ps1.' : '';
    descargar(nombre, '\ufeff' + M.scriptPowerShellCartera(cfgExtraccion(), $('extCarpeta').value, ENDPOINT_BI), true);
  });
  ['extCarpeta', 'extHora'].forEach(idc => $(idc).addEventListener('input', renderExtraccion));

  // Deja constancia en la base compartida (se ve en Historial) de lo generado en Cartera.
  function registrarCartera(accion, extra) {
    if (!carteraResultado || !almacen || typeof almacen.registrarCartera !== 'function' || almacen.puedeEscribir === false) return;
    const r = carteraResultado, ct = r.calcTotales || {};
    almacen.registrarCartera(Object.assign({ creado: new Date().toISOString(), accion, fuente: cartera ? cartera.fuente : '',
      periodo: carteraCfg.periodo || '', titulares: r.grupos.length, cuotas: r.usadas, valor: ct.valor || 0 }, extra || {})).catch(() => {});
  }
  $('btnCarteraExcel').addEventListener('click', () => {
    if (!carteraResultado) return;
    const r = carteraResultado;
    const enc = ['Titular', 'Ente', 'MIS', 'Cuotas impagas', 'Ficuo saldo capital', 'Saldo int a dto', 'Int dev a cobrar', 'Valor a descuento'].concat(r.sumar);
    const aoa = [enc].concat(r.grupos.map(g => [g.titular, g.ente, g.mis === '' || isNaN(Number(g.mis)) ? g.mis : Number(g.mis), g.cuotas, g.capital, g.intDto, g.intDev, g.valor].concat(r.sumar.map(c => g.sumas[c]))));
    const ct = r.calcTotales;
    aoa.push(['TOTAL', '', '', r.usadas, ct.capital, ct.intDto, ct.intDev, ct.valor].concat(r.sumar.map(c => r.totales[c])));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = enc.map(h => ({ wch: Math.max(12, h.length + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cartera por titular');
    descargarLibro(`Cartera_por_titular_${carteraCfg.periodo || 'todos'}.xlsx`, wb);
    registrarCartera('Excel de cartera', { nombre: `Cartera_por_titular_${carteraCfg.periodo || 'todos'}.xlsx` });
  });

  // TXT NO COBIS: una línea por MIS con el valor a descuento; concesión hoy, vencimiento último día hábil del mes.
  function infoNoCobis() {
    if (!carteraResultado) return null;
    const t = M.txtNoCobis(carteraResultado.grupos, new Date(), [], datos().bancosMeli || []);
    const fd = d => d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    let html = `<p class="sub">TXT NO COBIS: <b>${fmtEntero(t.filas.length)} líneas</b> (todos los MIS de Bancos MELI; ${fmtEntero(t.conDatos)} con cartera, ${fmtEntero(t.filas.length - t.conDatos)} en 0) · total $ ${fmtMonto(t.total)} · ` +
      `concesión ${fd(t.fechas.concesion)} · vencimiento ${fd(t.fechas.vencimiento)} · archivo ${esc(t.nombre)}</p>`;
    if (t.sinMis.length) html += aviso('warn', `${t.sinMis.length} titulares sin MIS quedan fuera del TXT (cargá su CUIT en Bancos MELI): ${esc(t.sinMis.slice(0, 5).map(g => g.titular).join(', '))}${t.sinMis.length > 5 ? '…' : ''}`);
    if (t.negativos.length) html += aviso('warn', `MIS con valor a descuento negativo, van en 0: ${esc(t.negativos.join(', '))}`);
    if (t.bancosSinMis.length) html += aviso('warn', `${t.bancosSinMis.length} bancos de Bancos MELI no tienen MIS y no van al TXT: ${esc(t.bancosSinMis.slice(0, 5).map(b => b.nombre || b.cobis).join(', '))}${t.bancosSinMis.length > 5 ? '…' : ''}`);
    $('noCobisInfo').innerHTML = html;
    $('btnNoCobis').disabled = $('btnNoCobisApi').disabled = !t.filas.length;
    return t;
  }
  $('btnNoCobis').addEventListener('click', () => {
    try {
      const t = infoNoCobis();
      if (t && t.filas.length) { descargar(t.nombre, t.texto, true); registrarCartera('TXT NO COBIS', { nombre: t.nombre, txt: t.texto, lineas: t.filas.length, totalTxt: t.total }); }
    } catch (e) { informar('No se pudo generar el TXT NO COBIS', esc(e.message || e)); }
  });

  $('btnNoCobisApi').addEventListener('click', () => {
    try {
      const t = infoNoCobis();
      if (t && t.filas.length) { descargar(t.nombre.replace(/\.txt$/, '.json'), JSON.stringify(M.loteApiNoCobis(t), null, 1), true); registrarCartera('Lote para la API (JSON)', { nombre: t.nombre.replace(/\.txt$/, '.json'), lineas: t.filas.length, totalTxt: t.total }); }
    } catch (e) { informar('No se pudo generar el lote para la API', esc(e.message || e)); }
  });
  // Resultado por banco de un envío a la API (agente o Power Automate).
  function tablaResultadosApi(res) {
    if (!res || !res.length) return '';
    return `<div class="tabla-caja"><table><thead><tr><th>Cliente (MIS)</th><th>Banco</th><th class="num">Saldo capital</th><th>Canceladas</th><th>Operación</th><th>Resultado / avisos</th><th>Error</th></tr></thead><tbody>` +
      res.map(r => `<tr><td>${esc(r.cliente)}</td><td>${esc(r.banco || '')}</td><td class="num">${r.saldoCapital != null ? fmtMonto(Number(r.saldoCapital)) : ''}</td><td>${esc([].concat(r.canceladas || []).join(' '))}</td>` +
        `<td><b>${esc(r.operacion || '')}</b></td><td>${esc(r.resultado || '')}${r.avisos && [].concat(r.avisos).length ? ' · ' + esc([].concat(r.avisos).join(' | ')) : ''}</td>` +
        `<td>${r.error ? '<span class="chip bad">' + esc(typeof r.error === 'string' ? r.error : JSON.stringify(r.error)) + '</span>' : ''}</td></tr>`).join('') + '</tbody></table></div>';
  }
  function confirmarLoteApi(titulo, idCheck, boton) {
    let t;
    try { t = infoNoCobis(); } catch (e) { informar('No se pudo armar el lote', esc(e.message || e)); return null; }
    if (!t || !t.filas.length) { informar(titulo, 'No hay operaciones para enviar.'); return null; }
    const lote = M.loteApiNoCobis(t);
    const conSaldo = lote.operaciones.filter(o => o.saldoCapital > 0);
    return confirmar(titulo,
      `<p>Se envían <b>${lote.operaciones.length}</b> operaciones, igual que el TXT NO COBIS (${conSaldo.length} con cartera, ${lote.operaciones.length - conSaldo.length} en 0), por un total de <b>$ ${fmtMonto(lote.total)}</b>.<br>` +
      `Concesión ${esc(lote.fechaConcesion)} · vencimiento ${esc(lote.fechaVencimiento)} · tipo ${esc(M.NO_COBIS.tipoCredito)}.</p>` +
      `<label class="check"><input type="checkbox" id="${idCheck}"> Reemplazar: después de ingresar la nueva, cancelar las operaciones vigentes anteriores del mismo tipo de cada cliente (si el ingreso falla, no se cancela nada)</label>` +
      `<p class="sub">No se reintenta automáticamente: si algo falla, revisá el resultado antes de volver a enviar.</p>`, boton)
      .then(ok => ok ? { lote, conSaldo, reemplazar: !!(document.getElementById(idCheck) || {}).checked } : null);
  }

  // --- Cola de envíos: la página deja el lote pendiente y el agente de la red (nocobis-agente.ps1) lo ingresa.
  const ESTADOS_ENVIO = { pendiente: ['gris', 'Pendiente'], procesando: ['warn', 'Procesando'], terminado: ['ok', 'Terminado'], error: ['bad', 'Error'], cancelado: ['gris', 'Cancelado'] };
  const haceMin = iso => Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  function renderCola() {
    if (!almacen || almacen.proveedor !== 'supabase') return;
    const ag = datos().agenteNoCobis;
    const min = ag && ag.ultimaVez ? haceMin(ag.ultimaVez) : null;
    $('colaAgente').innerHTML = min == null ? ''
      : `<span class="chip ${min <= 15 ? 'ok' : 'warn'}">Agente ${min <= 15 ? 'activo' : 'sin señal'}</span> <span class="sub">última conexión hace ${min < 1 ? 'menos de 1' : fmtEntero(min)} min · PC ${esc(ag.agente || '')}</span>`;
    const lista = (datos().envios || []).filter(e => e.estado).slice(0, 10);
    $('colaLista').innerHTML = !lista.length ? '' : `<div class="tabla-caja"><table><thead><tr><th>Fecha</th><th>Usuario</th><th class="num">Operaciones</th><th class="num">Total</th><th>Estado</th><th>Resultado</th><th></th></tr></thead><tbody>` +
      lista.map(e => {
        const [cl, tx] = ESTADOS_ENVIO[e.estado] || ['gris', e.estado];
        const resu = e.estado === 'terminado' || e.estado === 'error'
          ? `${fmtEntero(e.ingresadas || 0)} ingresadas${e.conError ? `, <b>${fmtEntero(e.conError)} con error</b>` : ''}${e.error ? ' · ' + esc(e.error) : ''}`
          : e.estado === 'procesando' ? `en la PC ${esc(e.tomadoPor || '')}` : e.estado === 'pendiente' ? (e.error ? esc(e.error) : 'Esperando que se abra el archivo descargado') : '';
        return `<tr><td>${esc(new Date(e.creado).toLocaleString('es-AR'))}</td><td>${esc(quien(e.usuarioId) || '')}</td><td class="num">${fmtEntero(e.cantidad || 0)}</td>` +
          `<td class="num">${fmtMonto(Number(e.total || 0))}</td><td><span class="chip ${cl}">${tx}</span></td><td>${resu}</td>` +
          `<td>${(e.resultados || []).length ? `<button class="btn chico" type="button" data-envio-ver="${esc(e.id)}">Ver detalle</button>` : ''}` +
          `${e.estado === 'pendiente' && e.lote ? `<button class="btn chico" type="button" data-envio-bajar="${esc(e.id)}">Descargar de nuevo</button> ` : ''}` +
          `${e.estado === 'pendiente' ? `<button class="btn chico" type="button" data-envio-cancelar="${esc(e.id)}" data-escribe>Cancelar</button>` : ''}</td></tr>`;
      }).join('') + '</tbody></table></div>';
  }
  $('colaLista').addEventListener('click', async e => {
    const ver = e.target.dataset.envioVer, canc = e.target.dataset.envioCancelar, bajar = e.target.dataset.envioBajar;
    const env = (datos().envios || []).find(x => x.id === (ver || canc || bajar));
    if (!env) return;
    if (bajar) return bajarArchivoEnvio(env.id, env.lote, env.reemplazar).catch(err => informar('No se pudo descargar', esc(err.message || err)));
    if (ver) return informar(`Envío del ${new Date(env.creado).toLocaleString('es-AR')}`, tablaResultadosApi(env.resultados));
    if (canc && await confirmar('Cancelar envío', 'El envío pendiente no se va a ingresar. ¿Cancelarlo?', 'Cancelar envío', true)) {
      try { await almacen.actualizarEnvio(env.id, { estado: 'cancelado' }); } catch (err) { informar('No se pudo cancelar', esc(err.message || err)); }
    }
  });
  $('btnColaEnviar').addEventListener('click', async () => {
    const enCurso = (datos().envios || []).filter(e => e.estado === 'pendiente' || e.estado === 'procesando');
    if (enCurso.length && !await confirmar('Hay envíos en curso', `Ya hay ${enCurso.length} envío(s) pendiente(s) o en proceso. Si mandás otro con las mismas operaciones se van a ingresar dos veces. ¿Seguir igual?`, 'Seguir')) return;
    const r = await confirmarLoteApi('Enviar a la API NO COBIS', 'colaReemplazar', 'Enviar');
    if (!r) return;
    try {
      const id = await almacen.encolarEnvio({ destino: 'pc', reemplazar: r.reemplazar, lote: r.lote, total: r.lote.total, cantidad: r.lote.operaciones.length,
        fechaConcesion: r.lote.fechaConcesion, fechaVencimiento: r.lote.fechaVencimiento });
      await bajarArchivoEnvio(id, r.lote, r.reemplazar);
    } catch (e) { informar('No se pudo preparar el envío', esc(e.message || e)); }
  });
  // Archivo de un solo paso (.cmd): doble clic con la PC en la red de VALO / VPN. Informa el resultado en la página.
  async function bajarArchivoEnvio(id, lote, reemplazar) {
    const cfg = window.VALO_SUPABASE || {};
    const token = almacen.tokenSesion ? await almacen.tokenSesion() : '';
    const d = new Date(), dos = n => String(n).padStart(2, '0');
    const nombre = `Enviar-NOCOBIS-${dos(d.getDate())}${dos(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}-${dos(d.getHours())}${dos(d.getMinutes())}.cmd`;
    await descargar(nombre, M.cmdEnvioNoCobis({ lote: Object.assign({}, lote, { reemplazar: !!reemplazar }), envioPath: 'envios/' + id,
      supabaseUrl: cfg.url, supabaseKey: cfg.anonKey, token }), true);
    informar('Abrí el archivo descargado', `<p>Se descargó <b>${esc(nombre)}</b>. Con la PC conectada a la <b>red de VALO o a la VPN</b>, abrilo con doble clic (si Windows pregunta, elegí <i>Más información → Ejecutar de todas formas</i>).</p>` +
      '<p>Hace el login, ingresa las operaciones y deja el resultado en esta pantalla. Usalo dentro de la hora; si vence, tocá <b>Descargar de nuevo</b> en la lista.</p>');
  }
  const rutaAgente = () => $('agenteCarpeta').value.replace(/[\\/]+$/, '') + '\\nocobis-agente.ps1';
  const comandoAgente = () => `schtasks /Create /F /SC MINUTE /MO 5 /TN "VALO Agente NOCOBIS" /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"${rutaAgente()}\\""`;
  function renderAgente() { $('agenteComando').textContent = comandoAgente(); }
  $('agenteCarpeta').addEventListener('input', renderAgente);
  $('btnAgenteCopiar').addEventListener('click', () => copiar(comandoAgente()));
  $('btnAgenteDescargar').addEventListener('click', () => {
    const cfg = window.VALO_SUPABASE || {};
    descargar('nocobis-agente.ps1', '\ufeff' + M.scriptPowerShellAgenteNoCobis({ supabaseUrl: cfg.url, supabaseKey: cfg.anonKey }), true);
  });

  // --- Envío directo por Power Automate (flujo con gateway hacia la API NO COBIS)
  function flujoDisponible() { return almacen && (almacen.modo === 'local' || almacen.proveedor === 'supabase'); }
  let editandoFlujo = false;
  function cargarFlujo() {
    const f = datos().nocobisFlujo || {};
    if (document.activeElement !== $('flujoUrl')) $('flujoUrl').value = f.url || '';
    if (document.activeElement !== $('flujoClave')) $('flujoClave').value = f.clave || '';
    // Con la conexión ya guardada no se piden los datos: solo se muestran al tocar "Cambiar".
    const listo = !!(f.url && f.clave);
    $('flujoListo').classList.toggle('oculto', !listo || editandoFlujo);
    $('flujoCampos').classList.toggle('oculto', listo && !editandoFlujo);
  }
  $('lnkFlujoCambiar').addEventListener('click', e => { e.preventDefault(); editandoFlujo = true; cargarFlujo(); });
  async function llamarFlujo(cuerpo, conexion) {
    const url = conexion ? conexion.url : $('flujoUrl').value.trim();
    const clave = conexion ? conexion.clave : $('flujoClave').value;
    if (!/^https:\/\//i.test(url || '')) throw new Error('Falta la dirección del flujo (HTTP POST URL de Power Automate).');
    if (!clave) throw new Error('Falta la clave compartida con el flujo (la misma de la variable ClaveCompartida del flujo).');
    const ctl = new AbortController();
    const reloj = setTimeout(() => ctl.abort(), 180000);
    let r;
    try {
      // text/plain evita el pedido previo de CORS; el flujo lo interpreta con json(triggerBody()).
      r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(Object.assign({ clave }, cuerpo)), signal: ctl.signal });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'El flujo no respondió en 3 minutos: revisá el historial de ejecuciones en Power Automate antes de volver a enviar.'
        : 'No se pudo llamar al flujo (' + (e.message || e) + '). Revisá la dirección y que el flujo tenga la respuesta con Access-Control-Allow-Origin.');
    } finally { clearTimeout(reloj); }
    const texto = await r.text();
    let j = null;
    try { j = JSON.parse(texto); } catch (e) { /* respuesta no JSON */ }
    if (r.status === 401 && /OAuth authorization scheme|authentication scheme/i.test(texto))
      throw new Error('Power Automate rechazó el pedido: el disparador del flujo exige iniciar sesión con Microsoft. En el flujo, disparador "Cuando se recibe una solicitud HTTP" → "Quién puede desencadenar el flujo" = Cualquiera; guardá y copiá la HTTP URL nueva (termina en &sig=…).');
    if ((r.status === 502 || r.status === 504) && !(j && j.mensaje))
      throw new Error(`El flujo se ejecutó pero no devolvió respuesta (HTTP ${r.status}): falló una acción antes de la Respuesta o tardó más de 2 minutos. En Power Automate abrí el flujo → Historial de ejecuciones → la ejecución con error, y fijate qué acción quedó en rojo (ver powerautomate/INSTRUCCIONES.md, punto 2.5).`);
    if (!r.ok && !(j && j.resultados)) throw new Error(`El flujo respondió HTTP ${r.status}: ${(j && (j.mensaje || j.error && (j.error.message || j.error))) || texto.slice(0, 300)}`);
    if (!j) throw new Error('El flujo respondió algo que no es JSON: ' + texto.slice(0, 300));
    return j;
  }
  $('btnFlujoGuardar').addEventListener('click', async () => {
    try {
      await almacen.guardarNocobisFlujo(Object.assign({}, datos().nocobisFlujo, { url: $('flujoUrl').value.trim(), clave: $('flujoClave').value }));
      editandoFlujo = false;
      cargarFlujo();
      toast('Conexión guardada para todos los usuarios');
    } catch (e) { informar('No se pudo guardar', esc(e.message || e)); }
  });
  // --- Verificar en la API (por el flujo de Power Automate, acción "consultar"): vigencia del N° de operación y saldo cargado.
  let verifFilas = [];
  const numCampo = t => { if (typeof t === 'number') return isFinite(t) ? t : null;   // ya es número (viene del lote): no se reinterpreta como texto es-AR
    const v = String(t == null ? '' : t).trim().replace(/\./g, '').replace(',', '.'); return v === '' || !isFinite(Number(v)) ? null : Number(v); };
  function pintarVerifTabla() {
    if (!verifFilas.length) { $('verifTabla').innerHTML = '<p class="sub">Todavía no hay filas: tocá "Armar desde el lote y el último envío" (con la cartera cargada) o "Agregar fila".</p>'; return; }
    $('verifTabla').innerHTML = '<table><thead><tr><th>Cliente (MIS)</th><th>Banco</th><th>N° de operación</th><th class="num">Saldo cargado</th><th></th></tr></thead><tbody>' + verifFilas.map((f, i) =>
      `<tr><td><input data-vf="cliente" data-i="${i}" value="${esc(f.cliente)}" inputmode="numeric" style="max-width:90px"></td><td>${esc(f.banco || '')}</td>` +
      `<td><input data-vf="numeroOp" data-i="${i}" value="${esc(f.numeroOp)}" inputmode="numeric" placeholder="opcional" style="max-width:130px"></td>` +
      `<td class="num"><input data-vf="saldo" data-i="${i}" value="${esc(f.saldo === '' || f.saldo == null ? '' : fmtMonto(f.saldo))}" inputmode="decimal" style="max-width:150px;text-align:right"></td>` +
      `<td><button class="btn chico" type="button" data-vf-quitar="${i}">Quitar</button></td></tr>`).join('') + '</tbody></table>';
  }
  $('verifTabla').addEventListener('input', e => { const c = e.target.closest('[data-vf]'); if (c) verifFilas[Number(c.dataset.i)][c.dataset.vf] = c.value; });
  $('verifTabla').addEventListener('click', e => { const q = e.target.closest('[data-vf-quitar]'); if (q) { verifFilas.splice(Number(q.dataset.vfQuitar), 1); pintarVerifTabla(); } });
  $('btnVerifAgregar').addEventListener('click', () => { verifFilas.push({ cliente: '', banco: '', numeroOp: '', saldo: '' }); pintarVerifTabla(); });
  $('btnVerifArmar').addEventListener('click', () => {
    let lote = null;
    try { const t = infoNoCobis(); if (t && t.filas.length) lote = M.loteApiNoCobis(t); } catch (e) { /* sin cartera cargada */ }
    // Números de operación del envío más reciente que los tenga (por cliente).
    const envios = (datos().envios || []).filter(x => Array.isArray(x.resultados) && x.resultados.some(r => r.operacion))
      .sort((a, b) => String(b.creado || b.fecha || '').localeCompare(String(a.creado || a.fecha || '')));
    const opPorCliente = new Map();
    if (envios[0]) envios[0].resultados.forEach(r => { if (r.operacion) opPorCliente.set(String(r.cliente), r.operacion); });
    const base = lote ? lote.operaciones.map(o => ({ cliente: String(o.cliente), banco: o.banco, saldo: o.saldoCapital })) : [];
    verifFilas = base.map(f => Object.assign(f, { numeroOp: opPorCliente.get(f.cliente) || '' }));
    if (!lote && envios[0]) verifFilas = envios[0].resultados.filter(r => r.operacion).map(r => ({ cliente: String(r.cliente), banco: r.banco || '', numeroOp: r.operacion, saldo: r.saldoCapital != null ? r.saldoCapital : '' }));
    pintarVerifTabla();
    toast(verifFilas.length ? `${verifFilas.length} filas armadas` : 'No hay lote cargado ni envíos con número de operación: agregá filas a mano.');
  });
  const ESTADO_VERIF = { ok: ['ok', 'OK'], vigente: ['ok', 'Vigente'], saldo_distinto: ['warn', 'Saldo distinto'], no_vigente: ['bad', 'No vigente'], sin_vigentes: ['bad', 'Sin operación vigente'], error: ['bad', 'Error de la API'], sin_consulta: ['gris', 'Sin consultar'], producto_distinto: ['bad', 'Producto distinto'] };
  function pintarVerifResultado(filas, errorGeneral) {
    const cuenta = k => filas.filter(f => f.estado === k).length, ok = cuenta('ok') + cuenta('vigente');
    const html = (errorGeneral ? aviso('warn', esc(errorGeneral)) : '') + aviso(ok === filas.length ? 'ok' : 'warn', `<b>${ok} de ${filas.length}</b> coinciden (vigentes y con el saldo cargado).` + (filas.length - ok ? ` Revisá las ${filas.length - ok} restantes.` : ''));
    $('verifResultado').innerHTML = html + '<div class="tabla-caja"><table><thead><tr><th>Cliente (MIS)</th><th>Banco</th><th>Operación</th><th>Producto</th><th class="num">Saldo cargado</th><th class="num">Saldo en la API</th><th class="num">Diferencia</th><th>Vencimiento</th><th>Estado</th></tr></thead><tbody>' +
      filas.map(f => { const [cl, tx] = ESTADO_VERIF[f.estado] || ['gris', f.estado];
        return `<tr><td>${esc(f.cliente)}</td><td>${esc(f.banco)}</td><td><b>${esc(f.operacion != null ? f.operacion : (f.numeroOp != null ? f.numeroOp : ''))}</b></td><td>${esc(f.tipoCredito || '')}</td><td class="num">${f.saldoCargado != null ? fmtMonto(f.saldoCargado) : ''}</td>` +
          `<td class="num">${f.saldoApi != null ? fmtMonto(f.saldoApi) : ''}</td><td class="num">${f.diferencia != null && f.diferencia !== 0 ? fmtMonto(f.diferencia) : ''}</td><td>${esc(f.vencimiento || '')}</td>` +
          `<td><span class="chip ${cl}">${tx}</span><div class="sub" style="margin:2px 0 0">${esc(f.detalle)}</div></td></tr>`; }).join('') + '</tbody></table></div>';
  }
  // Verificación por archivo .cmd (como el envío): la página crea verificaciones/<id>, el archivo consulta la API desde la PC de la red y deja las operaciones
  // vigentes de cada cliente; la comparación con el N° de operación y el saldo cargados se hace acá, en vivo.
  let verifEsperando = null;
  const ESTADO_VERIFICACION = { pendiente: ['gris', 'Esperando el archivo'], terminado: ['ok', 'Consultada'] };
  const comparacionDe = v => M.compararOperacionesApi(v.filas || [], v.consultas || [], M.NO_COBIS.tipoCredito);
  function renderVerifLista() {
    const caja = $('verifLista');
    if (!caja || !almacen || !Array.isArray(almacen.datos && almacen.datos.verificaciones)) return;
    const lista = datos().verificaciones.slice(0, 5);
    const nuevaTerminada = verifEsperando && lista.find(v => v.id === verifEsperando && v.estado === 'terminado');
    if (nuevaTerminada) { verifEsperando = null; if (nuevaTerminada.error && !(nuevaTerminada.consultas || []).length) $('verifResultado').innerHTML = aviso('bad', esc(nuevaTerminada.error)); else pintarVerifResultado(comparacionDe(nuevaTerminada), nuevaTerminada.error); toast('Verificación recibida'); }
    caja.innerHTML = !lista.length ? '' : '<div class="tabla-caja"><table><thead><tr><th>Fecha</th><th>Usuario</th><th class="num">Filas</th><th>Estado</th><th></th></tr></thead><tbody>' + lista.map(v => {
      const [cl, tx] = ESTADO_VERIFICACION[v.estado] || ['gris', v.estado || ''];
      let rtd = '';
      if (v.estado === 'terminado') { const c = comparacionDe(v), ok = c.filter(f => f.estado === 'ok' || f.estado === 'vigente').length; rtd = `${ok} de ${c.length} coinciden`; }
      return `<tr><td>${esc(new Date(v.creado).toLocaleString('es-AR'))}</td><td>${esc(quien(v.usuarioId) || '')}</td><td class="num">${fmtEntero((v.filas || []).length)}</td><td><span class="chip ${cl}">${tx}</span> ${esc(rtd)}</td>` +
        `<td>${v.estado === 'terminado' ? `<button class="btn chico" type="button" data-verif-ver="${esc(v.id)}">Ver detalle</button>` : `<button class="btn chico" type="button" data-verif-bajar="${esc(v.id)}">Descargar de nuevo</button>`}</td></tr>`;
    }).join('') + '</tbody></table></div>';
  }
  async function bajarArchivoVerif(id, filas) {
    const cfg = window.VALO_SUPABASE || {};
    const token = almacen.tokenSesion ? await almacen.tokenSesion() : '';
    const d = new Date(), dos = n => String(n).padStart(2, '0');
    const nombre = `Verificar-NOCOBIS-${dos(d.getDate())}${dos(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}-${dos(d.getHours())}${dos(d.getMinutes())}.cmd`;
    await descargar(nombre, M.cmdVerificarNoCobis({ filas, verifPath: 'verificaciones/' + id, supabaseUrl: cfg.url, supabaseKey: cfg.anonKey, token }), true);
    informar('Abrí el archivo descargado', `<p>Se descargó <b>${esc(nombre)}</b>. Con la PC conectada a la <b>red de VALO o a la VPN</b>, abrilo con doble clic (si Windows pregunta, elegí <i>Más información → Ejecutar de todas formas</i>).</p>` +
      '<p>Consulta la API (no ingresa ni cancela nada) y el resultado aparece en esta pantalla. Usalo dentro de la hora; si vence, tocá <b>Descargar de nuevo</b>.</p>');
  }
  $('btnVerifCmd').addEventListener('click', async () => {
    if (!almacen || !almacen.encolarVerificacion) { informar('Verificar con archivo', 'Esta opción necesita la base compartida (sitio con usuario). Usá "Consultar en la API" (flujo de Power Automate).'); return; }
    const filas = verifFilas.filter(f => numCampo(f.cliente) != null).map(f => ({ cliente: numCampo(f.cliente), banco: f.banco || '', saldo: numCampo(f.saldo), numeroOp: numCampo(f.numeroOp) }));
    if (!filas.length) { informar('Verificar en la API', 'Armá la tabla ("Armar desde el lote y el último envío") o agregá al menos una fila con el cliente (MIS).'); return; }
    try {
      const id = await almacen.encolarVerificacion({ filas, tipoCredito: M.NO_COBIS.tipoCredito });
      verifEsperando = id;
      $('verifResultado').innerHTML = '<p class="sub">Esperando que abras el archivo descargado… el resultado aparece acá cuando termine.</p>';
      await bajarArchivoVerif(id, filas);
    } catch (e) { informar('No se pudo preparar la verificación', esc(e.message || e)); }
  });
  $('verifLista').addEventListener('click', e => {
    const ver = e.target.dataset.verifVer, bajar = e.target.dataset.verifBajar;
    const v = (datos().verificaciones || []).find(x => x.id === (ver || bajar));
    if (!v) return;
    if (ver) { pintarVerifResultado(comparacionDe(v), v.error); $('verifResultado').scrollIntoView({ block: 'nearest' }); }
    else { verifEsperando = v.id; bajarArchivoVerif(v.id, v.filas || []).catch(err => informar('No se pudo descargar', esc(err.message || err))); }
  });
  $('btnVerifConsultar').addEventListener('click', async () => {
    const filas = verifFilas.filter(f => numCampo(f.cliente) != null).map(f => ({ cliente: numCampo(f.cliente), banco: f.banco, saldo: numCampo(f.saldo), numeroOp: numCampo(f.numeroOp) }));
    if (!filas.length) { informar('Verificar en la API', 'Armá la tabla o agregá al menos una fila con el cliente (MIS).'); return; }
    const b = $('btnVerifConsultar');
    b.disabled = true;
    const clientes = [...new Set(filas.map(f => f.cliente))];
    const consultas = [];
    try {
      // De a 15 clientes por llamada: el flujo tiene que responder en menos de 2 minutos.
      for (let i = 0; i < clientes.length; i += 15) {
        $('verifResultado').innerHTML = `<p class="sub">Consultando la API… ${Math.min(i + 15, clientes.length)} de ${clientes.length} clientes</p>`;
        const cx = datos().nocobisFlujo || {};
        const j = await llamarFlujo({ accion: 'consultar', clientes: clientes.slice(i, i + 15).map(c => ({ cliente: c })) }, cx.url && cx.clave ? { url: cx.url, clave: cx.clave } : undefined);
        if (j.ok === false) throw new Error(j.mensaje || 'El flujo informó un error.');
        consultas.push(...(Array.isArray(j.consultas) ? j.consultas : []));
      }
      pintarVerifResultado(M.compararOperacionesApi(filas, consultas, M.NO_COBIS.tipoCredito));
    } catch (e) { $('verifResultado').innerHTML = aviso('bad', esc(e.message || e) + (/accion|Acción no válida/i.test(String(e.message)) ? ' · Importá la versión nueva del flujo (acción "consultar").' : '')); }
    b.disabled = false;
  });
  pintarVerifTabla();
  $('btnFlujoProbar').addEventListener('click', async () => {
    const b = $('btnFlujoProbar');
    b.disabled = true;
    $('flujoResultado').innerHTML = '<p class="sub">Probando el flujo…</p>';
    try {
      const j = await llamarFlujo({ accion: 'probar' });
      const cat = Array.isArray(j.catalogo) ? j.catalogo : [];
      const tipo = M.NO_COBIS.tipoCredito;
      const hay = cat.some(c => c.tipoCredito === tipo);
      $('flujoResultado').innerHTML = (j.ok === false ? aviso('bad', esc(j.mensaje || 'El flujo informó un error.'))
        : aviso(hay || !cat.length ? 'ok' : 'warn', cat.length ? `Flujo OK: token y API responden. Catálogo con ${cat.length} tipos; ${hay ? `incluye ${tipo}` : `<b>no incluye ${tipo}</b>`}. No se envió ningún dato.`
          : esc(j.mensaje || 'Flujo OK. No se envió ningún dato.')))
        + (cat.length ? '<p class="sub">' + cat.map(c => `${esc(c.tipoCredito)} (${esc(c.descripcion || '')})`).join(' · ') + '</p>' : '');
    } catch (e) { $('flujoResultado').innerHTML = aviso('bad', esc(e.message || e)); }
    b.disabled = false;
  });
  $('btnFlujoEnviar').addEventListener('click', async () => {
    const b = $('btnFlujoEnviar');
    const conf = await confirmarLoteApi('Enviar por Power Automate', 'flujoReemplazar', 'Enviar');
    if (!conf) return;
    const { lote, conSaldo, reemplazar } = conf;
    b.disabled = true;
    $('flujoResultado').innerHTML = '<p class="sub">Enviando al flujo… (puede tardar un par de minutos)</p>';
    let j = null, error = null;
    try { j = await llamarFlujo({ accion: 'enviar', reemplazar, lote }); } catch (e) { error = e.message || String(e); }
    const res = j && Array.isArray(j.resultados) ? j.resultados : [];
    const conError = res.filter(r => r.error).length, ingresadas = res.filter(r => r.operacion).length;
    try {
      await almacen.registrarEnvio({ fecha: new Date().toISOString(), destino: 'Power Automate', reemplazar, fechaConcesion: lote.fechaConcesion,
        fechaVencimiento: lote.fechaVencimiento, total: lote.total, cantidad: lote.operaciones.length, ingresadas, conError, error, resultados: res });
    } catch (e) { /* el registro es informativo */ }
    let html = error ? aviso('bad', esc(error))
      : aviso(conError ? 'warn' : 'ok', `${ingresadas} operaciones ingresadas${conError ? `, <b>${conError} con error</b>` : ''}.${j.mensaje ? ' ' + esc(j.mensaje) : ''}`);
    html += tablaResultadosApi(res);
    $('flujoResultado').innerHTML = html;
    b.disabled = false;
  });

  $('btnNoCobisProbar').addEventListener('click', () => {
    const nombre = descargas ? 'probar-api-nocobis.ps1.txt' : 'probar-api-nocobis.ps1';
    if (descargas) toast('Se descarga como .txt: renombralo a probar-api-nocobis.ps1');
    // Cliente de prueba: el primer MIS con cartera (o el primero de Bancos MELI).
    let cliente;
    try { const t = infoNoCobis(); const f = t && (t.filas.find(x => x.conDatos) || t.filas[0]); if (f) cliente = Number(f.mis); } catch (e) { /* se usa el de ejemplo */ }
    descargar(nombre, '\ufeff' + M.scriptPowerShellProbarNoCobis({ cliente }), true);
  });
  $('btnNoCobisScript').addEventListener('click', () => {
    // claude.ai no permite descargar .ps1: ahí baja como .txt y hay que renombrarlo.
    const nombre = descargas ? 'nocobis-api.ps1.txt' : 'nocobis-api.ps1';
    if (descargas) toast('Se descarga como .txt: renombralo a nocobis-api.ps1');
    descargar(nombre, '\ufeff' + M.scriptPowerShellNoCobis(), true);
  });

  // --- Cartera desde Power BI: flujo de Power Automate con "Ejecutar una consulta en un conjunto de datos"
  // (modelo ePortfolio_Mensual). La conexión (pbiUrl, pbiClave) se guarda junto con la del flujo NO COBIS.
  let editandoPbi = false;
  function cargarPbi() {
    const f = datos().nocobisFlujo || {};
    if (document.activeElement !== $('pbiUrl')) $('pbiUrl').value = f.pbiUrl || '';
    if (document.activeElement !== $('pbiClave')) $('pbiClave').value = f.pbiClave || '';
    const listo = !!(f.pbiUrl && f.pbiClave);
    $('pbiAuto').checked = f.pbiAuto !== false;
    $('pbiListo').classList.toggle('oculto', !listo || editandoPbi);
    $('pbiCampos').classList.toggle('oculto', listo && !editandoPbi);
    if (!listo && !editandoPbi) $('detPbi').open = true;
  }
  $('lnkPbiCambiar').addEventListener('click', e => { e.preventDefault(); editandoPbi = true; cargarPbi(); });
  $('btnPbiGuardar').addEventListener('click', async () => {
    try {
      await almacen.guardarNocobisFlujo(Object.assign({}, datos().nocobisFlujo, { pbiUrl: $('pbiUrl').value.trim(), pbiClave: $('pbiClave').value }));
      editandoPbi = false;
      cargarPbi();
      toast('Conexión con Power BI guardada para todos los usuarios');
    } catch (e) { informar('No se pudo guardar', esc(e.message || e)); }
  });
  $('btnPbiDax').addEventListener('click', () => {
    const dax = M.daxCarteraPowerBI({ periodo: $('pbiPeriodo').value, negocios: negociosClientes() });
    $('pbiDaxTexto').textContent = dax;
    $('pbiDaxTexto').classList.remove('oculto');
    if (navigator.clipboard) navigator.clipboard.writeText(dax).then(() => toast('Consulta DAX copiada'), () => {});
  });
  // Power BI por Supabase (pbi_consulta: API executeQueries con un service principal) si está configurado; si no, el flujo.
  let pbiSb = null;   // estado de la conexión por Supabase (pbi_estado)
  const hayPbiSb = () => !!(pbiSb && pbiSb.listo);
  async function estadoPbiSb() {
    if (!almacen || typeof almacen.rpc !== 'function') { pbiSb = null; $('pbiSbEstado').textContent = 'Disponible en la versión web (con la base compartida).'; return; }
    try { pbiSb = (await almacen.rpc('pbi_estado', {})) || {}; } catch (e) { pbiSb = null; $('pbiSbEstado').innerHTML = aviso('warn', esc(e.message || e)); return; }
    const falta = ['tenant_id', 'client_id', 'group_id', 'dataset_id'].filter(k => !pbiSb[k]).concat(pbiSb.tiene_secret ? [] : ['client_secret']);
    $('pbiSbEstado').innerHTML = pbiSb.listo ? `<span class="chip ok">Configurada: se usa Supabase</span> client ${esc(pbiSb.client_id)}… · secret cargado`
      : `<span class="chip warn">Incompleta</span> falta: ${esc(falta.join(', '))}. Mientras tanto se usa el flujo de Power Automate.`;
    $('pbiModo').textContent = pbiSb.listo ? '· por Supabase' : '· por Power Automate';
  }
  async function consultarPbi(consulta) {
    if (pbiSb === null) await estadoPbiSb();
    if (hayPbiSb()) {
      const j = await almacen.rpc('pbi_consulta', { p_dax: consulta });
      if (!j || j.status !== 200) {
        const m = String((j && j.error) || '');
        throw new Error(`Power BI (por Supabase) respondió HTTP ${j ? j.status : '?'}: ` + (/PowerBINotAuthorizedException|Unauthorized|401|403/.test(m)
          ? 'la aplicación no tiene acceso al modelo (agregarla al área de trabajo y habilitar las API para service principals). ' : '') + m.slice(0, 300));
      }
      return j.rows;
    }
    const fl = datos().nocobisFlujo || {};
    const j = await llamarFlujo({ accion: 'consultar', consulta }, { url: $('pbiUrl').value.trim() || fl.pbiUrl || '', clave: $('pbiClave').value || fl.pbiClave || '' });
    if (j && j.ok === false) throw new Error(j.mensaje || 'El flujo informó un error.');
    return j;
  }
  $('detPbi').addEventListener('toggle', () => { if ($('detPbi').open) estadoPbiSb(); });
  $('btnPbiSbGuardar').addEventListener('click', async () => {
    try {
      pbiSb = await almacen.rpc('pbi_guardar', { p_tenant_id: $('pbiSbTenant').value, p_client_id: $('pbiSbId').value, p_client_secret: $('pbiSbSecret').value,
        p_group_id: $('pbiSbGroup').value, p_dataset_id: $('pbiSbDataset').value });
      ['pbiSbSecret', 'pbiSbId', 'pbiSbTenant', 'pbiSbGroup', 'pbiSbDataset'].forEach(id => { $(id).value = ''; });
      await estadoPbiSb();
      toast('Conexión con Power BI por Supabase guardada para todos los usuarios');
    } catch (e) { $('pbiSbEstado').innerHTML = aviso('bad', 'No se pudo guardar: ' + esc(e.message || e)); }
  });
  $('btnPbiSbProbar').addEventListener('click', async () => {
    $('pbiSbEstado').textContent = 'Probando…';
    try {
      await estadoPbiSb();
      if (!hayPbiSb()) return;
      const filas = M.leerFilasPowerBI(await consultarPbi('EVALUATE ROW("ok", 1)'));
      $('pbiSbEstado').innerHTML = aviso('ok', `Conexión OK: Power BI respondió por Supabase (${filas.datos.length} fila).`);
    } catch (e) { $('pbiSbEstado').innerHTML = aviso('bad', esc(e.message || e)); }
  });
  $('btnPbiDiag').addEventListener('click', async () => {
    const b = $('btnPbiDiag');
    b.disabled = true;
    $('pbiDiag').innerHTML = '<p class="sub">Consultando Power BI…</p>';
    const tabla = (titulo, filas) => {
      const enc = filas.encabezados;
      return `<h3>${esc(titulo)}</h3><div class="tabla-caja"><table><thead><tr>${enc.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>` +
        filas.datos.map(r => `<tr>${enc.map(h => `<td>${esc(r[h] == null ? '' : r[h])}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
    };
    let html = '';
    const q = M.daxDiagnosticoPowerBI();
    for (const [titulo, consulta] of [['Tabla de cuotas: fideicomiso, periodo y fecha de corte', q.porTabla], ['Por la tabla Fideicomiso (relación del modelo)', q.porDimension]]) {
      try {
        html += tabla(titulo, M.leerFilasPowerBI(await consultarPbi(consulta)));
      } catch (e) { html += `<h3>${esc(titulo)}</h3>` + aviso('bad', esc(e.message || e)); }
      $('pbiDiag').innerHTML = html;
    }
    b.disabled = false;
  });
  // ------------------------------------------------------------ Saldo de deuda (Power BI, todos los negocios)
  let deuda = null, deudaAutoHecho = false;
  // Por defecto, vencidas hasta antes de ayer: la cobranza de ayer y de hoy puede no estar bajada en la cartera.
  const anteayerIso = () => { const d = new Date(); d.setDate(d.getDate() - 2); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const nombreMes = m => { const [a, n] = String(m).split('-'); return ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][Number(n) - 1] + '-' + a; };
  async function alAbrirDeuda() {
    if (!$('deudaHasta').value) $('deudaHasta').value = anteayerIso();
    if (deudaAutoHecho || deuda || !almacen) return;
    deudaAutoHecho = true;
    const f = datos().nocobisFlujo || {};
    if (pbiSb === null && typeof almacen.rpc === 'function') await estadoPbiSb();
    if (!(f.pbiUrl && f.pbiClave) && !hayPbiSb()) {
      $('deudaEstado').innerHTML = aviso('warn', 'Falta la conexión con Power BI: se configura en Cartera → Conexión con Power BI.');
      return;
    }
    traerDeuda();
  }
  async function traerDeuda() {
    const b = $('btnDeudaTraer');
    b.disabled = true;
    $('deudaEstado').innerHTML = '<p class="sub">Consultando Power BI…</p>';
    try {
      const hasta = $('deudaHasta').value || anteayerIso();
      deuda = M.armarSaldoDeuda(await consultarPbi(M.daxSaldoDeuda({ hasta, periodo: $('deudaPeriodo').value })));
      deuda.opciones = { hasta, periodo: $('deudaPeriodo').value };
      renderDeuda();
      const sm = deuda.sinMarcar || [];
      $('deudaEstado').innerHTML = (sm.length ? aviso('warn', `<b>Estado sin actualizar en Power BI:</b> ` + sm.map(a => `${esc(a.fiduciante)}: ${fmtEntero(a.cuotas)} cuotas vencidas siguen en estado Normal ($ ${fmtMonto(a.valor)})`).join(' · ') +
        `. No figuran como pagas ni como impagas, así que no entran en el saldo y la deuda de ese fiduciante puede diferir de otras fuentes.`) : '') +
        (deuda.filas.length ? '' : aviso('ok', $('deudaPeriodo').value && !deuda.periodo ? 'No hay foto de cartera para ese mes.' : 'No hay cuotas impagas vencidas hasta esa fecha.'));
    } catch (e) {
      $('deudaEstado').innerHTML = aviso('bad', 'No se pudo traer el saldo de deuda: ' + esc(e.message || e) + ' (la conexión se configura en Cartera → Conexión con Power BI).');
    } finally { b.disabled = false; }
  }
  function renderDeuda() {
    const d = deuda;
    $('btnDeudaExcel').disabled = !(d && d.filas.length);
    if (!d || !d.filas.length) { $('deudaKpis').innerHTML = ''; $('deudaTabla').innerHTML = ''; return; }
    $('deudaKpis').innerHTML = [['Saldo de deuda', '$ ' + fmtMonto(d.saldoDeuda)], ['Impago', `$ ${fmtMonto(d.total)} · ${fmtEntero(d.cuotas)} cuotas`],
      ['Saldo Paga Parcial', `$ ${fmtMonto(d.pp)} · ${fmtEntero(d.ppCuotas)} cuotas`], ['Fiduciantes', fmtEntero(d.filas.length)],
      ['Vencidas hasta', fechaAr(d.hasta)], ['Foto de cartera', fechaAr(d.periodo)]]
      .map(([t, v]) => `<div class="kpi"><div class="sub" style="margin:0">${esc(t)}</div><b>${esc(v)}</b></div>`).join('');
    $('deudaTabla').innerHTML = `<table><thead><tr><th>Fiduciante</th><th>CUIT</th>${d.meses.map(m => `<th class="num">${esc(nombreMes(m))}</th>`).join('')}<th class="num">Total impago</th>` +
      `<th class="num" title="Lo que falta cobrar de las cuotas vencidas en estado Paga Parcial (saldo de capital + interés)">Saldo Paga Parcial</th><th class="num">Saldo de deuda</th></tr></thead><tbody>` +
      d.filas.map(f => `<tr><td>${esc(f.fiduciante)}</td><td>${esc(M.formatoCuit(f.cuit))}</td>${d.meses.map(m => `<td class="num">${f.porMes[m] ? fmtMonto(f.porMes[m]) : ''}</td>`).join('')}` +
        `<td class="num">${fmtMonto(f.total)}</td><td class="num">${f.pp ? fmtMonto(f.pp) : ''}</td><td class="num"><b>${fmtMonto(f.saldoDeuda)}</b></td></tr>`).join('') +
      `</tbody><tfoot><tr><th colspan="2">Total</th>${d.meses.map(m => `<th class="num">${fmtMonto(d.totalesMes[m])}</th>`).join('')}<th class="num">${fmtMonto(d.total)}</th>` +
      `<th class="num">${fmtMonto(d.pp)}</th><th class="num">${fmtMonto(d.saldoDeuda)}</th></tr></tfoot></table>`;
  }
  $('btnDeudaTraer').addEventListener('click', () => traerDeuda());
  // Tramos de atraso (días desde el vencimiento hasta la fecha de corte).
  const TRAMOS_ATRASO = [['0 a 30 días', 0, 30], ['31 a 60 días', 31, 60], ['61 a 90 días', 61, 90], ['91 a 180 días', 91, 180], ['Más de 180 días', 181, Infinity]];
  // Un tono, de claro a oscuro: más atraso, más oscuro (rampa ordinal validada sobre fondo claro).
  const COLORES_ATRASO = ['#86b6ef', '#5598e7', '#2a78d6', '#1c5cab', '#104281'];
  // Gráfico de barras del saldo de deuda por tramo, como PNG para el Excel (ExcelJS no arma gráficos nativos).
  function graficoAtraso(tramos, total) {
    const W = 960, H = 460, esc2 = 2, cv = document.createElement('canvas');
    cv.width = W * esc2; cv.height = H * esc2;
    const g = cv.getContext('2d'); g.scale(esc2, esc2);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    const fuente = '"Segoe UI", Arial, sans-serif';
    g.fillStyle = '#1f1f1f'; g.font = `600 18px ${fuente}`; g.fillText('Saldo de deuda por días de atraso', 32, 36);
    g.fillStyle = '#6b6b6b'; g.font = `13px ${fuente}`; g.fillText('Impago + saldo de Paga Parcial, en pesos', 32, 58);
    const x0 = 80, y0 = H - 64, alto = y0 - 100, ancho = W - x0 - 40;
    const max = Math.max(...tramos.map(t => t.saldo), 1);
    const paso = Math.pow(10, Math.floor(Math.log10(max))), tope = Math.ceil(max / paso) * paso;
    const abrev = v => v >= 1e9 ? (v / 1e9).toFixed(1).replace('.', ',') + ' MM' : v >= 1e6 ? (v / 1e6).toFixed(1).replace('.', ',') + ' M' : v >= 1e3 ? (v / 1e3).toFixed(0) + ' mil' : String(Math.round(v));
    // Grilla recesiva y eje.
    g.strokeStyle = '#e6e6e3'; g.lineWidth = 1; g.fillStyle = '#6b6b6b'; g.font = `12px ${fuente}`; g.textAlign = 'right';
    for (let k = 0; k <= 4; k++) { const y = y0 - alto * k / 4; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + ancho, y); g.stroke(); g.fillText('$ ' + abrev(tope * k / 4), x0 - 8, y + 4); }
    const n = tramos.length, hueco = ancho / n, bw = Math.min(110, hueco * 0.56);
    tramos.forEach((t, i) => {
      const h = alto * t.saldo / tope, x = x0 + hueco * i + (hueco - bw) / 2, y = y0 - h, r = Math.min(4, h / 2);
      g.fillStyle = COLORES_ATRASO[i];
      g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.lineTo(x + bw - r, y); g.quadraticCurveTo(x + bw, y, x + bw, y + r); g.lineTo(x + bw, y0); g.closePath(); g.fill();
      g.textAlign = 'center';
      g.fillStyle = '#1f1f1f'; g.font = `600 13px ${fuente}`; g.fillText('$ ' + abrev(t.saldo), x + bw / 2, y - 22);
      g.fillStyle = '#6b6b6b'; g.font = `12px ${fuente}`; g.fillText((total ? (100 * t.saldo / total).toFixed(1).replace('.', ',') : '0') + ' %', x + bw / 2, y - 7);
      g.fillStyle = '#3d3d3d'; g.font = `13px ${fuente}`; g.fillText(t.nombre, x0 + hueco * i + hueco / 2, y0 + 22);
      g.fillStyle = '#6b6b6b'; g.font = `12px ${fuente}`; g.fillText(t.creditos.toLocaleString('es-AR') + (t.creditos === 1 ? ' crédito' : ' créditos'), x0 + hueco * i + hueco / 2, y0 + 40);
    });
    g.strokeStyle = '#9a9a96'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + ancho, y0); g.stroke();
    return cv.toDataURL('image/png');
  }
  // Solapa "Por días de atraso": saldo por tramo (tabla + gráfico) y apertura por fiduciante.
  function agregarHojaAtraso(wb, d, det) {
    const corte = new Date(d.hasta + 'T00:00:00');
    const dias = vto => Math.max(0, Math.round((corte - new Date(vto + 'T00:00:00')) / 864e5));
    const tramoDe = n => TRAMOS_ATRASO.findIndex(([, a, b]) => n >= a && n <= b);
    const nuevo = nombre => ({ nombre, creditos: new Set(), cuotas: 0, impago: 0, cuotasPP: 0, pp: 0, saldo: 0 });
    const tramos = TRAMOS_ATRASO.map(([n]) => nuevo(n));
    const porFid = new Map();
    det.forEach(x => {
      if (!x.vto) return;
      const k = tramoDe(dias(x.vto)), t = tramos[k];
      if (!porFid.has(x.fiduciante)) porFid.set(x.fiduciante, { cuit: x.cuitFid, tramos: TRAMOS_ATRASO.map(() => 0), total: 0 });
      const f = porFid.get(x.fiduciante);
      t.creditos.add(x.cuit + '|' + x.credito); t.cuotas += x.cuotas; t.impago += x.impago; t.cuotasPP += x.cuotasPP; t.pp += x.pp; t.saldo += x.saldo;
      f.tramos[k] += x.saldo; f.total += x.saldo;
    });
    tramos.forEach(t => { t.creditos = t.creditos.size; ['impago', 'pp', 'saldo'].forEach(c => { t[c] = M.round2(t[c]); }); });
    const total = M.round2(tramos.reduce((a, t) => a + t.saldo, 0));
    const ws = wb.addWorksheet('Por días de atraso');
    ws.addRow([`Saldo de deuda por días de atraso (desde el vencimiento hasta el ${fechaAr(d.hasta)}) · foto de cartera ${fechaAr(d.periodo)}`]).font = { bold: true };
    ws.addRow([]);
    const pintar = fila => { fila.font = { bold: true, color: { argb: 'FFFFFFFF' } }; fila.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; }); };
    pintar(ws.addRow(['Días de atraso', 'Créditos', 'Cuotas impagas', 'Impago', 'Cuotas Paga Parcial', 'Saldo Paga Parcial', 'Saldo de deuda', '% del total']));
    tramos.forEach((t, i) => {
      const fila = ws.addRow([t.nombre, t.creditos, t.cuotas, t.impago, t.cuotasPP, t.pp, t.saldo, total ? t.saldo / total : 0]);
      fila.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + COLORES_ATRASO[i].slice(1) } };
      fila.getCell(1).font = { color: { argb: i < 2 ? 'FF1F1F1F' : 'FFFFFFFF' }, bold: true };
    });
    ws.addRow(['Total', tramos.reduce((a, t) => a + t.creditos, 0), tramos.reduce((a, t) => a + t.cuotas, 0), M.round2(tramos.reduce((a, t) => a + t.impago, 0)),
      tramos.reduce((a, t) => a + t.cuotasPP, 0), M.round2(tramos.reduce((a, t) => a + t.pp, 0)), total, total ? 1 : 0]).font = { bold: true };
    ws.getColumn(1).width = 40; [2, 3, 5].forEach(k => { ws.getColumn(k).width = 14; ws.getColumn(k).numFmt = '#,##0'; });
    [4, 6, 7].forEach(k => { ws.getColumn(k).width = 20; ws.getColumn(k).numFmt = '#,##0.00'; }); ws.getColumn(8).width = 12; ws.getColumn(8).numFmt = '0.0%';
    // Gráfico debajo de la tabla.
    try {
      const img = wb.addImage({ base64: graficoAtraso(tramos, total), extension: 'png' });
      ws.addImage(img, { tl: { col: 0, row: 10 }, ext: { width: 960, height: 460 } });
    } catch (e) { ws.getCell('A11').value = 'No se pudo dibujar el gráfico: ' + (e.message || e); }
    // Apertura por fiduciante (debajo del gráfico).
    const ini = 36;
    ws.getRow(ini).getCell(1).value = 'Por fiduciante'; ws.getRow(ini).font = { bold: true };
    const enc = ws.getRow(ini + 1);
    ['Fiduciante', 'CUIT', ...TRAMOS_ATRASO.map(([n]) => n), 'Saldo de deuda'].forEach((v, k) => { enc.getCell(k + 1).value = v; });
    pintar(enc);
    let r = ini + 2;
    [...porFid.entries()].sort((a, b) => b[1].total - a[1].total).forEach(([fid, f]) => {
      const fila = ws.getRow(r++);
      [fid, M.formatoCuit(f.cuit), ...f.tramos.map(v => (v ? M.round2(v) : null)), M.round2(f.total)].forEach((v, k) => { fila.getCell(k + 1).value = v; });
    });
    const tot = ws.getRow(r);
    ['Total', '', ...tramos.map(t => t.saldo), total].forEach((v, k) => { tot.getCell(k + 1).value = v; });
    tot.font = { bold: true };
    for (let k = 3; k <= 3 + TRAMOS_ATRASO.length; k++) for (let i = ini + 2; i <= r; i++) ws.getRow(i).getCell(k).numFmt = '#,##0.00';
    [3, 4, 5, 6, 7, 8].forEach(k => { if (ws.getColumn(k).width < 18) ws.getColumn(k).width = 18; });
  }
  $('btnDeudaExcel').addEventListener('click', async () => {
    try {
      const d = deuda;
      await cargarLibreria('exceljs');
      const wb = new window.ExcelJS.Workbook();
      wb.creator = 'VALO - EPORTFOLIO';
      const ws = wb.addWorksheet('Saldo de deuda');
      ws.addRow([`Saldo de deuda por fiduciante (impago + saldo de Paga Parcial) · vencidas hasta ${fechaAr(d.hasta)} · foto de cartera ${fechaAr(d.periodo)}`]).font = { bold: true };
      ws.addRow([]);
      const enc = ws.addRow(['Fiduciante', 'CUIT', ...d.meses.map(nombreMes), 'Total impago', 'Saldo Paga Parcial', 'Saldo de deuda']);
      enc.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      enc.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
      d.filas.forEach(f => ws.addRow([f.fiduciante, M.formatoCuit(f.cuit), ...d.meses.map(m => f.porMes[m] || null), f.total, f.pp || null, f.saldoDeuda]));
      const tot = ws.addRow(['Total', '', ...d.meses.map(m => d.totalesMes[m]), d.total, d.pp, d.saldoDeuda]);
      tot.font = { bold: true };
      ws.getColumn(1).width = 48; ws.getColumn(2).width = 16;
      for (let k = 3; k <= d.meses.length + 5; k++) { ws.getColumn(k).width = 18; ws.getColumn(k).numFmt = '#,##0.00'; }
      // Por crédito: CUIT del deudor, número de crédito y deuda por vencimiento (impago y saldo de Paga Parcial). Se consulta
      // a Power BI al exportar (es un detalle grande que no hace falta para la pantalla).
      const wc = wb.addWorksheet('Por crédito');
      wc.addRow([`Deuda por crédito y vencimiento (impago + saldo de Paga Parcial) · vencidas hasta ${fechaAr(d.hasta)} · foto de cartera ${fechaAr(d.periodo)}`]).font = { bold: true };
      wc.addRow([]);
      let det = null;
      try {
        $('deudaEstado').innerHTML = '<p class="sub">Trayendo de Power BI el detalle por crédito para la exportación…</p>';
        det = M.armarDeudaDetalle(await consultarPbi(M.daxSaldoDeudaDetalle(d.opciones || { hasta: d.hasta })));
        // Días de atraso: desde el vencimiento hasta la fecha de corte ("vencidas hasta").
        const corte = new Date(d.hasta + 'T00:00:00');
        const atraso = vto => vto ? Math.max(0, Math.round((corte - new Date(vto + 'T00:00:00')) / 864e5)) : null;
        const e3 = wc.addRow(['Fiduciante', 'CUIT fiduciante', 'CUIT deudor', 'Crédito', 'Vencimiento', 'Días de atraso', 'Cuotas impagas', 'Impago', 'Cuotas Paga Parcial', 'Saldo Paga Parcial', 'Saldo de deuda']);
        e3.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        e3.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
        let ci = 0, im = 0, cp = 0, pp = 0;
        det.forEach(x => {
          ci += x.cuotas; im += x.impago; cp += x.cuotasPP; pp += x.pp;
          wc.addRow([x.fiduciante, M.formatoCuit(x.cuitFid), M.formatoCuit(x.cuit) || x.cuit, x.credito, x.vto ? new Date(x.vto + 'T00:00:00') : '', atraso(x.vto), x.cuotas || null, x.impago || null, x.cuotasPP || null, x.pp || null, x.saldo]);
        });
        wc.addRow(['Total', '', '', '', '', '', ci, M.round2(im), cp, M.round2(pp), M.round2(im + pp)]).font = { bold: true };
        wc.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 11 } };
        wc.views = [{ state: 'frozen', ySplit: 3 }];
        $('deudaEstado').innerHTML = '';
      } catch (e) {
        wc.addRow(['No se pudo traer el detalle por crédito de Power BI: ' + (e.message || e)]);
        $('deudaEstado').innerHTML = aviso('warn', 'El Excel salió sin el detalle por crédito: ' + esc(e.message || e));
      }
      wc.getColumn(1).width = 40; [2, 3].forEach(k => { wc.getColumn(k).width = 16; }); wc.getColumn(4).width = 14; wc.getColumn(5).width = 14;
      wc.getColumn(5).numFmt = 'dd/mm/yyyy';
      [6, 7, 9].forEach(k => { wc.getColumn(k).width = 12; });
      [8, 10, 11].forEach(k => { wc.getColumn(k).width = 18; wc.getColumn(k).numFmt = '#,##0.00'; });
      if (det) agregarHojaAtraso(wb, d, det);
      // Apertura: cada mes en los días de vencimiento que tuvieron deuda, con su importe y el subtotal del mes.
      const wd = wb.addWorksheet('Apertura por día');
      wd.addRow(['Apertura por día de vencimiento']).font = { bold: true };
      wd.addRow([]);
      const e2 = wd.addRow(['Fiduciante', 'CUIT', 'Mes', 'Fecha de vencimiento', 'Impago', 'Saldo Paga Parcial', 'Saldo de deuda']);
      e2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      e2.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
      const mesesTodos = [...new Set(d.filas.flatMap(f => Object.keys(f.porDia).concat(Object.keys(f.ppPorDia)).map(x => x.slice(0, 7))))].sort();
      d.filas.forEach(f => mesesTodos.forEach(m => {
        const dias = [...new Set(Object.keys(f.porDia).concat(Object.keys(f.ppPorDia)))].filter(x => x.slice(0, 7) === m).sort();
        if (!dias.length) return;
        let imp = 0, pp = 0;
        dias.forEach(x => { const a = f.porDia[x] || 0, b = f.ppPorDia[x] || 0; imp += a; pp += b;
          wd.addRow([f.fiduciante, M.formatoCuit(f.cuit), nombreMes(m), new Date(x + 'T00:00:00'), a || null, b || null, M.round2(a + b)]); });
        const st = wd.addRow([f.fiduciante, M.formatoCuit(f.cuit), nombreMes(m), 'Total del mes', M.round2(imp), M.round2(pp), M.round2(imp + pp)]);
        st.font = { bold: true };
      }));
      wd.addRow(['Total', '', '', '', d.total, d.pp, d.saldoDeuda]).font = { bold: true };
      wd.getColumn(1).width = 48; wd.getColumn(2).width = 16; wd.getColumn(3).width = 12; wd.getColumn(4).width = 20;
      wd.getColumn(4).numFmt = 'dd/mm/yyyy';
      [5, 6, 7].forEach(k => { wd.getColumn(k).width = 18; wd.getColumn(k).numFmt = '#,##0.00'; });
      const buf = await wb.xlsx.writeBuffer();
      await descargar(`Saldo_de_deuda_${d.hasta}.xlsx`, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), true);
    } catch (e) { informar('No se pudo exportar', esc(e.message || e)); }
  });

  // Al abrir Cartera se trae sola la cartera de Power BI (una vez por sesión), si la conexión está configurada.
  let pbiAutoHecho = false;
  async function alAbrirCartera() {
    if (pbiAutoHecho || cartera || !almacen || !flujoDisponible()) return;
    const f = datos().nocobisFlujo || {};
    if (f.pbiAuto === false) return;
    if (pbiSb === null && typeof almacen.rpc === 'function') await estadoPbiSb();
    if (!hayPbiSb() && (!f.pbiUrl || !f.pbiClave)) return;
    if (pbiAutoHecho) return;
    pbiAutoHecho = true;
    cargarPbi();
    $('btnPbiTraer').click();
  }
  $('pbiAuto').addEventListener('change', async e => {
    try {
      await almacen.guardarNocobisFlujo(Object.assign({}, datos().nocobisFlujo, { pbiAuto: e.target.checked }));
      toast(e.target.checked ? 'La cartera se va a traer sola al abrir Cartera' : 'La cartera se trae solo con el botón');
    } catch (err) { informar('No se pudo guardar', esc(err.message || err)); }
  });
  $('btnPbiTraer').addEventListener('click', async () => {
    const b = $('btnPbiTraer');
    b.disabled = true;
    $('carteraEstado').innerHTML = aviso('ok', 'Consultando Power BI (ePortfolio_Mensual)…');
    try {
      const periodo = $('pbiPeriodo').value.trim();
      const leido = M.leerFilasPowerBI(await consultarPbi(M.daxCarteraPowerBI({ periodo, negocios: negociosClientes() })));
      if (leido.datos.length >= 30000) toast('Power BI devolvió muchas filas: si falta algún negocio, la respuesta puede haber llegado cortada (límite de 15 MB).');
      if (!leido.datos.length) throw new Error('Power BI no devolvió filas' + (periodo ? ` para el periodo ${periodo}` : '') + '.');
      const per = [...new Set(leido.datos.map(r => r.Periodo))].join(', ');
      // Los códigos de estado de Power BI no son los del export del BI: los pagos se marcan por su descripción ("Paga").
      carteraCfg.colEstado = 'Estado Cuota';
      carteraCfg.estadosExcluidos = null;
      usarDatosCartera(`Power BI ePortfolio_Mensual (mes ${per})`, leido);
      // Negocio: la columna (Serie o FideicomisoId) que coincida con los negocios de Clientes.
      const negocios = negociosClientes();
      const coincide = col => col && M.valoresDistintos(cartera.datos, col)
        .some(v => negocios.some(n => n === v.valor || (!isNaN(Number(n)) && Number(n) === Number(v.valor))));
      if (!coincide(carteraCfg.colNegocio)) {
        const otra = ['FideicomisoId', 'Negocio'].find(col => cartera.encabezados.includes(col) && coincide(col));
        carteraCfg.colNegocio = otra || '';
        renderCartera();
      }
      if (!carteraCfg.colNegocio) {
        $('carteraEstado').innerHTML += aviso('warn', 'Ni la <b>Serie</b> ni el <b>FideicomisoId</b> de Power BI coinciden con ningún negocio de Clientes: se muestran todos los fideicomisos. Si corresponde filtrar, elegí la columna Negocio en la configuración.');
      }
    } catch (e) {
      $('carteraEstado').innerHTML = aviso('bad', 'No se pudo traer la cartera de Power BI: ' + esc(e.message || e));
    }
    b.disabled = false;
  });

  // Excel de cuotas abiertas (no pagas, sin baja) que vencen en días no hábiles: una solapa por fiduciante.
  $('btnNoHabiles').addEventListener('click', async () => {
    const b = $('btnNoHabiles'), est = $('noHabilesEstado');
    b.disabled = true;
    try {
      est.textContent = 'Consultando los fiduciantes…';
      const excluir = ($('noHabilesExcluir').value.match(/\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}|\d{4}-\d{2}-\d{2}/g) || []).map(t => {
        const m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
        return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t;
      });
      const conteos = M.leerFilasPowerBI(await consultarPbi(M.daxFiduciantesNoHabiles())).datos;
      // Feriados y puentes que el modelo tiene cargados (su calendario marca todo como hábil desde marzo de 2027: ahí valen los feriados de la ley).
      est.textContent = 'Consultando el calendario…';
      const feriadosModelo = M.leerFilasPowerBI(await consultarPbi(M.daxFeriadosModelo('2025-12-01', '2027-02-28'))).datos
        .filter(x => !/^(s[aá]bado|domingo)$/i.test(String(x.d || ''))).map(x => String(x.f).slice(0, 10));
      const plan = M.planCuotasNoHabiles(conteos, { excluir, feriadosExtra: feriadosModelo });
      if (!plan.length) { est.textContent = 'No hay cuotas abiertas que venzan en días no hábiles.'; b.disabled = false; return; }
      const porFiduciante = [];
      for (let i = 0; i < plan.length; i++) {
        const filas = [];
        for (let g = 0; g < plan[i].grupos.length; g++) {
          est.textContent = `Trayendo ${plan[i].fiduciante} (${i + 1} de ${plan.length}, ${plan[i].cuotas} cuotas; parte ${g + 1} de ${plan[i].grupos.length})…`;
          filas.push(...M.leerFilasPowerBI(await consultarPbi(M.daxCuotasNoHabiles({ fiduciante: plan[i].fiduciante, fechas: plan[i].grupos[g] }))).datos);
        }
        porFiduciante.push({ fiduciante: plan[i].fiduciante, filas });
      }
      const r = M.armarCuotasNoHabiles(porFiduciante);
      const wb = XLSX.utils.book_new();
      const hojaResumen = XLSX.utils.json_to_sheet(r.resumen);
      hojaResumen['!cols'] = [{ wch: 44 }, { wch: 10 }, { wch: 10 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 18 }, { wch: 18 }];
      XLSX.utils.book_append_sheet(wb, hojaResumen, 'Resumen');
      r.hojas.forEach(h => {
        const aoa = [h.encabezados].concat(h.filas.map(f => h.encabezados.map(k => k === 'Vencimiento' || k === 'Fecha de corte' || k === 'Periodo'
          ? (f[k] ? new Date(String(f[k]).slice(0, 10) + 'T00:00:00') : '') : (f[k] == null ? '' : f[k]))));
        const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'dd/mm/yyyy' });
        ws['!cols'] = h.encabezados.map(k => ({ wch: /Fideicomiso$|Fiduciante/.test(k) ? 30 : Math.max(11, k.length + 2) }));
        ws['!freeze'] = { xSplit: 0, ySplit: 1 };
        XLSX.utils.book_append_sheet(wb, ws, h.nombre);
      });
      const hoy = new Date(), f = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0');
      await descargarLibro(`Cuotas_en_dias_no_habiles_${f}.xlsx`, wb);
      const tot = r.resumen.reduce((a, x) => a + x['Cuotas'], 0);
      est.textContent = `Listo: ${tot} cuotas en ${r.hojas.length} fiduciantes.`;
    } catch (e) {
      est.innerHTML = aviso('bad', 'No se pudo armar el Excel: ' + esc(e.message || e));
    }
    b.disabled = false;
  });

  // Consulta directa al BI (ClickHouse). Funciona solo desde la red de VALO y si el BI acepta pedidos de esta página.
  $('btnConsultarBI').addEventListener('click', async () => {
    const negocios = negociosClientes();
    const endpoint = $('carteraEndpoint').value.trim();
    const colNegocio = carteraCfg.colNegocio || 'Serie';
    const datosBI = [];
    try {
      $('carteraEstado').innerHTML = aviso('ok', 'Consultando el BI…');
      for (let desde = 0; ; desde += 5000) {
        const u = new URL(endpoint);
        u.searchParams.set('database', 'BI_CLIC');
        const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: M.sqlCartera('CreditoCarteraEspejoDetalleHistorico', colNegocio, negocios, '', 5000, desde) });
        if (!r.ok) throw new Error(await r.text());
        const lote = (await r.text()).trim().split('\n').filter(Boolean).map(JSON.parse);
        datosBI.push(...lote);
        $('carteraEstado').innerHTML = aviso('ok', `Consultando el BI… ${fmtEntero(datosBI.length)} filas`);
        if (lote.length < 5000) break;
      }
      const encabezados = datosBI.length ? Object.keys(datosBI[0]) : [];
      usarDatosCartera(`BI directo (negocios ${negocios.join(', ')} por columna ${colNegocio})`, { encabezados, datos: datosBI });
    } catch (err) {
      $('carteraEstado').innerHTML = aviso('bad', 'No se pudo consultar el BI desde esta página (' + esc(err.message || err) + '). ' +
        'El BI solo responde dentro de la red de VALO y puede no aceptar pedidos de otras páginas. Exportá el reporte a CSV o Excel desde el BI y cargalo acá.');
    }
  });

  // ============================================================ INVENTARIO DE GARANTÍAS
  // Reportes de garantías (.lis) unidos en una tabla, con filtro preferida / no preferida y exportación a Excel.
  // Los archivos quedan solo en esta sesión del navegador.
  const inventario = []; // { nombre, leido }
  const zonaI = $('zonaInventario');
  zonaI.addEventListener('click', () => $('archivoInventario').click());
  zonaI.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('archivoInventario').click(); } });
  zonaI.addEventListener('dragover', e => { e.preventDefault(); zonaI.classList.add('encima'); });
  zonaI.addEventListener('dragleave', () => zonaI.classList.remove('encima'));
  zonaI.addEventListener('drop', e => { e.preventDefault(); zonaI.classList.remove('encima'); cargarInventario([...e.dataTransfer.files]); });
  $('archivoInventario').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; cargarInventario(f); });

  async function cargarInventario(files) {
    const errores = [];
    for (const f of files) {
      try {
        const buf = await f.arrayBuffer();
        // Los reportes vienen en UTF-8; si no, en Windows-1252 (Ñ y acentos).
        let texto = new TextDecoder('utf-8').decode(buf);
        if (texto.includes('\ufffd')) texto = new TextDecoder('windows-1252').decode(buf);
        // ccusosob (uso de acuerdos de cuentas corrientes) → cuenta 131.804.015; el resto, reportes de garantías.
        // cadeval (cartera de préstamos) → cuentas de Cadeval del Excel de inventarios.
        const leido = /cadeval/i.test(f.name) || /cadeval\.sqr/.test(texto.slice(0, 5000)) ? M.leerCadeval(texto, f.name)
          : /ccusosob/i.test(f.name) || /ccusosob\.sqr/.test(texto.slice(0, 5000)) ? M.leerUsoAcuerdos(texto, f.name) : M.leerInventarioGarantias(texto, f.name);
        const i = inventario.findIndex(x => x.nombre === f.name);
        if (i > -1) inventario.splice(i, 1, { nombre: f.name, leido }); else inventario.push({ nombre: f.name, leido });
      } catch (e) { errores.push(esc(e.message || e)); }
    }
    renderInventario(errores);
  }

  const filasInventario = () => inventario.filter(x => !x.leido.usoAcuerdos && !x.leido.cadeval).flatMap(x => x.leido.filas);
  const cadevalInv = () => inventario.filter(x => x.leido.cadeval).flatMap(x => x.leido.filas);
  function filasInventarioFiltradas() {
    const pref = $('invPref').value, mon = $('invMoneda').value, ori = $('invOrigen').value, q = M.normalizar($('invBuscar').value);
    return filasInventario().filter(f => (!pref || (pref === 'S') === f.preferida) && (!mon || f.monedaDesc === mon) && (!ori || f.origen === ori)
      && (!q || M.normalizar([f.descripcion, f.cliente, f.tipo, f.codigo].join(' ')).includes(q)));
  }

  function renderInventario(errores = []) {
    let html = errores.map(e => aviso('bad', e)).join('');
    html += inventario.map((x, i) => {
      const l = x.leido, malos = l.controles.filter(c => !c.ok);
      if (l.cadeval) {
        return `<p class="sub" style="margin:6px 0"><b>${esc(x.nombre)}</b> · Cadeval (cartera de préstamos) · ${esc(l.sucursales.join(', '))} · al ${esc(fechaAr(l.fecha))} · ${fmtEntero(l.filas.length)} operaciones · ` +
          (malos.length ? `<span class="chip bad">${malos.length} totales por producto no coinciden</span>` : `<span class="chip ok">totales por producto OK</span>`) +
          (l.sinLeer.length ? ` <span class="chip bad">${l.sinLeer.length} líneas sin leer</span>` : '') + ` <a href="#" data-quitar-inv="${i}">Quitar</a></p>`;
      }
      if (l.usoAcuerdos) {
        const conInt = l.filas.filter(f => f.moneda === 80 && (f.contratado || f.excedido)).length;
        return `<p class="sub" style="margin:6px 0"><b>${esc(x.nombre)}</b> · Uso de acuerdos (131.804.015) · ${esc(l.oficinas.join(', '))} · proceso ${esc(fechaAr(l.fecha))} · ${fmtEntero(conInt)} usos con interés contratado o excedido · ` +
          (malos.length ? `<span class="chip bad">${malos.length} cuentas no coinciden con su total de intereses</span>` : `<span class="chip ok">totales por cuenta OK</span>`) +
          ` <a href="#" data-quitar-inv="${i}">Quitar</a></p>`;
      }
      return `<p class="sub" style="margin:6px 0"><b>${esc(x.nombre)}</b> · ${esc(l.origen)} · al ${esc(l.fecha)} · ${fmtEntero(l.filas.length)} garantías · ` +
        (l.controles.length ? (malos.length ? `<span class="chip bad">${malos.length} subtotales no coinciden</span>` : `<span class="chip ok">subtotales del reporte OK</span>`) : '') +
        ` <a href="#" data-quitar-inv="${i}">Quitar</a></p>`;
    }).join('');
    $('inventarioArchivos').innerHTML = html;
    const todas = filasInventario();
    $('cardInventario').classList.toggle('oculto', !todas.length);
    if (!todas.length) { renderInvContable(); return; }
    const opciones = (sel, vals, todas) => { const v = sel.value; sel.innerHTML = `<option value="">${todas}</option>` + vals.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join(''); };
    opciones($('invMoneda'), [...new Set(todas.map(f => f.monedaDesc))], 'Todas');
    opciones($('invOrigen'), [...new Set(todas.map(f => f.origen))], 'Todos');
    renderTablaInventario();
    renderInvContable();
  }
  $('inventarioArchivos').addEventListener('click', e => {
    const a = e.target.closest('[data-quitar-inv]');
    if (!a) return;
    e.preventDefault();
    inventario.splice(Number(a.dataset.quitarInv), 1);
    renderInventario();
  });
  ['invPref', 'invMoneda', 'invOrigen'].forEach(id => $(id).addEventListener('change', renderTablaInventario));
  $('invBuscar').addEventListener('input', renderTablaInventario);

  // Resumen: preferida / no preferida por moneda (montos en pesos y en moneda de origen).
  function resumenInventario(filas) {
    const m = new Map();
    filas.forEach(f => {
      const k = (f.preferida ? 'Preferida' : 'No preferida') + '|' + f.monedaDesc;
      if (!m.has(k)) m.set(k, { pref: f.preferida ? 'Preferida' : 'No preferida', moneda: f.monedaDesc, cantidad: 0, pesos: 0, origen: 0 });
      const r = m.get(k); r.cantidad++; r.pesos += f.montoPesos; r.origen += f.montoOrigen;
    });
    return [...m.values()].sort((a, b) => (a.pref === b.pref ? a.moneda.localeCompare(b.moneda) : a.pref === 'Preferida' ? -1 : 1));
  }

  function renderTablaInventario() {
    const filas = filasInventarioFiltradas();
    const res = resumenInventario(filas);
    const tot = filas.reduce((a, f) => a + f.montoPesos, 0);
    $('inventarioResumen').innerHTML = `<div class="tabla-caja"><table><thead><tr><th>Preferida</th><th>Moneda</th><th class="num">Garantías</th><th class="num">Monto pesos</th><th class="num">Monto moneda orig.</th></tr></thead><tbody>` +
      res.map(r => `<tr><td>${r.pref === 'Preferida' ? '<span class="chip ok">Preferida</span>' : '<span class="chip gris">No preferida</span>'}</td><td>${esc(r.moneda)}</td><td class="num">${fmtEntero(r.cantidad)}</td><td class="num">${fmtMonto(r.pesos)}</td><td class="num">${fmtMonto(r.origen)}</td></tr>`).join('') +
      `<tr class="total"><td colspan="2"><b>TOTAL</b></td><td class="num"><b>${fmtEntero(filas.length)}</b></td><td class="num"><b>${fmtMonto(tot)}</b></td><td></td></tr></tbody></table></div>`;
    const max = 1000;
    $('tablaInventario').innerHTML = `<table><thead><tr><th>Preferida</th><th>Origen</th><th>Moneda</th><th>Tipo garantía</th><th>Código garantía</th><th>Cliente</th><th>Descripción cliente</th><th>Ab./Cerr.</th><th class="num">Monto pesos</th><th class="num">Monto moneda orig.</th></tr></thead><tbody>` +
      filas.slice(0, max).map(f => `<tr><td>${f.preferida ? 'Preferida' : 'No preferida'}</td><td>${esc(f.origen)}</td><td>${esc(f.monedaDesc)}</td><td>${esc(f.tipo)}</td><td>${esc(f.codigo)}</td><td>${esc(f.cliente)}</td><td>${esc(f.descripcion)}</td><td>${esc(f.abiertaCerrada)}</td><td class="num">${fmtMonto(f.montoPesos)}</td><td class="num">${fmtMonto(f.montoOrigen)}</td></tr>`).join('') +
      '</tbody></table>' + (filas.length > max ? `<p class="sub">Se muestran ${fmtEntero(max)} de ${fmtEntero(filas.length)} filas; el Excel trae todas.</p>` : '');
  }

  $('btnInvExcel').addEventListener('click', () => {
    const filas = filasInventarioFiltradas();
    if (!filas.length) return;
    const enc = ['Preferida', 'Origen', 'Fecha', 'Moneda', 'Cód. moneda', 'Tipo garantía', 'Código garantía', 'Cliente', 'Descripción cliente', 'Abierta/Cerrada', 'Monto pesos', 'Monto moneda orig.', 'Archivo'];
    const aoa = [enc].concat(filas.map(f => [f.preferida ? 'Preferida' : 'No preferida', f.origen, f.fecha, f.monedaDesc, f.moneda, f.tipo, f.codigo,
      /^\d+$/.test(f.cliente) ? Number(f.cliente) : f.cliente, f.descripcion, f.abiertaCerrada, f.montoPesos, f.montoOrigen, f.archivo]));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [14, 22, 12, 14, 8, 24, 28, 10, 34, 10, 18, 18, 30].map(w => ({ wch: w }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: enc.length - 1 } }) };
    const res = resumenInventario(filas);
    const ws2 = XLSX.utils.aoa_to_sheet([['Preferida', 'Moneda', 'Garantías', 'Monto pesos', 'Monto moneda orig.']]
      .concat(res.map(r => [r.pref, r.moneda, r.cantidad, M.round2(r.pesos), M.round2(r.origen)]))
      .concat([['TOTAL', '', filas.length, M.round2(filas.reduce((a, f) => a + f.montoPesos, 0)), '']]));
    ws2['!cols'] = [14, 14, 10, 20, 20].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario');
    XLSX.utils.book_append_sheet(wb, ws2, 'Resumen');
    const fecha = (filas[0].fecha || '').replace(/\//g, '-');
    descargarLibro(`Inventario_garantias_${fecha || 'sin_fecha'}.xlsx`, wb);
  });

  // ------------------------------------------------------------ inventarios contables (Excel y PDF con el logo)
  const MARCA = { rojo: 'CE162E', gris: '727274', grisClaro: 'F2F2F3', rojoRgb: [206, 22, 46], grisRgb: [114, 114, 116] };
  // Librerías que se cargan recién al exportar: primero la copia del sitio, después los CDN.
  const LIBRERIAS = {
    exceljs: { listo: () => window.ExcelJS, urls: ['../vendor/exceljs.min.js', 'vendor/exceljs.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js', 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js'] },
    jspdf: { listo: () => window.jspdf && window.jspdf.jsPDF, urls: ['../vendor/jspdf.umd.min.js', 'vendor/jspdf.umd.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js', 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js'] },
    autotable: { listo: () => window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API.autoTable, urls: ['../vendor/jspdf.plugin.autotable.min.js', 'vendor/jspdf.plugin.autotable.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.4/jspdf.plugin.autotable.min.js', 'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js'] },
  };
  async function cargarLibreria(nombre) {
    const lib = LIBRERIAS[nombre];
    if (lib.listo()) return;
    for (const url of lib.urls) {
      try {
        await new Promise((ok, mal) => { const s = document.createElement('script'); s.src = url; s.onload = ok; s.onerror = () => { s.remove(); mal(); }; document.head.appendChild(s); });
        if (lib.listo()) return;
      } catch (e) { /* se prueba la siguiente */ }
    }
    throw new Error('No se pudo cargar la librería para exportar (' + nombre + '). Revisá la conexión a internet.');
  }

  let invTcLista = []; // com3500 leído
  const padronInv = () => datos().padronInventario || { entes: {}, nombres: {}, garantias: {} };
  const fechaAr = iso => (iso ? iso.split('-').reverse().join('/') : '');
  const numeroTc = () => { const v = String($('invTc').value).trim(); if (!v) return null; const n = Number(/,/.test(v) ? v.replace(/\./g, '').replace(',', '.') : v); return n > 0 ? n : null; };
  const reportesInv = () => inventario.filter(x => !x.leido.usoAcuerdos && /garhi(con|sin)/i.test(x.leido.reporte + ' ' + x.nombre));
  const usosInv = () => inventario.filter(x => x.leido.usoAcuerdos).sort((a, b) => a.nombre.localeCompare(b.nombre)).flatMap(x => x.leido.filas)
    .map((f, k) => Object.assign({ orden: k }, f)).sort((a, b) => a.oficinaNro - b.oficinaNro || a.orden - b.orden);
  // Cuenta → CUIT desde Power BI (flujo "VALO Cuentas y clientes", tabla CuentasClientes del cubo PasivasComercial).
  // Se consulta una vez por sesión al cargar un ccusosob; la dirección y la clave quedan en el padrón.
  const cuentasPbi = { mapa: null, buscando: false, intentado: false };
  const cuentasPbiCfg = () => padronInv().cuentasPbi || {};
  async function traerCuentasPbi(manual) {
    const c = cuentasPbiCfg();
    if (cuentasPbi.buscando) return;
    if (!c.url || !c.clave) { if (manual) informar('Falta la conexión', 'Cargá la dirección y la clave del flujo "VALO Cuentas y clientes" y guardala.'); return; }
    cuentasPbi.buscando = true; cuentasPbi.intentado = true;
    $('invPbiEstado').innerHTML = '<p class="sub">Consultando cuentas en Power BI…</p>';
    try {
      const j = await llamarFlujo({}, { url: c.url, clave: c.clave });
      const filas = Array.isArray(j) ? j : (j.firstTableRows || j.filas || []);
      cuentasPbi.mapa = M.leerCuentasPowerBI(filas);
      const n = Object.keys(cuentasPbi.mapa).length;
      $('invPbiEstado').innerHTML = aviso(n ? 'ok' : 'warn', n ? `Power BI: ${fmtEntero(n)} cuentas con CUIT.` : 'Power BI respondió sin cuentas: revisá la tabla CuentasClientes del modelo.');
    } catch (e) { $('invPbiEstado').innerHTML = aviso('bad', 'No se pudieron traer las cuentas de Power BI: ' + esc(e.message || e)); }
    cuentasPbi.buscando = false;
    renderInvContable();
  }
  function cuentasPbiAuto() {
    if (cuentasPbi.intentado || cuentasPbi.buscando) return;
    const c = cuentasPbiCfg();
    if (c.url && c.clave) setTimeout(() => traerCuentasPbi(false), 0);
  }
  function mostrarCuentasPbiCfg() {
    const c = cuentasPbiCfg();
    if (document.activeElement !== $('invPbiUrl')) $('invPbiUrl').value = c.url || '';
    if (document.activeElement !== $('invPbiClave')) $('invPbiClave').value = c.clave || '';
  }
  $('btnInvPbiGuardar').addEventListener('click', async () => {
    const url = $('invPbiUrl').value.trim(), clave = $('invPbiClave').value;
    if (url && !/^https:\/\/\S+$/i.test(url)) return informar('Dirección inválida', 'La dirección del flujo tiene que empezar con <code>https://</code>.');
    await guardarPadron(p => { p.cuentasPbi = { url, clave }; });
    toast('Conexión guardada');
    cuentasPbi.intentado = false; cuentasPbi.mapa = null;
    if (url && clave && usosInv().length) traerCuentasPbi(true);
  });
  $('btnInvPbiTraer').addEventListener('click', () => traerCuentasPbi(true));
  $('detInvPadron').addEventListener('toggle', () => { if ($('detInvPadron').open) mostrarCuentasPbiCfg(); });

  // ccusosob no trae ente: el CUIT se busca por el nombre (18 caracteres) en la base de entes, una vez por nombre.
  const cuitsNombreCache = {};
  const nombresPedidos = new Set();
  let nombresBuscando = false;
  async function completarCuitsPorNombre(nombres) {
    if (!almacen || typeof almacen.buscarEntesPorNombre !== 'function' || nombresBuscando) return;
    const faltan = [...new Set(nombres)].filter(n => n && !nombresPedidos.has(n));
    if (!faltan.length) return;
    nombresBuscando = true;
    try {
      Object.assign(cuitsNombreCache, await almacen.buscarEntesPorNombre(faltan));
      faltan.forEach(n => nombresPedidos.add(n));
    } catch (e) { $('invBaseEstado').textContent = '· no se pudo consultar la base (' + (e.message || e) + ')'; }
    nombresBuscando = false;
    renderInvContable();
  }
  // Base de entes (CUIT por código de ente): se consultan solo los entes de los reportes cargados.
  const entesCache = {};
  const entesPedidos = new Set();
  let entesBuscando = false;
  const hayBaseEntes = () => almacen && typeof almacen.buscarEntes === 'function';
  async function completarEntes(lista) {
    if (!hayBaseEntes() || entesBuscando) return;
    const faltan = [...new Set(lista)].filter(e => !entesPedidos.has(e));
    if (!faltan.length) return;
    entesBuscando = true;
    try {
      Object.assign(entesCache, await almacen.buscarEntes(faltan));
      faltan.forEach(e => entesPedidos.add(e));
    } catch (e) { $('invBaseEstado').textContent = '· no se pudo consultar la base (' + (e.message || e) + ')'; }
    entesBuscando = false;
    renderInvContable();
  }
  async function renderBaseEstado() {
    if (!hayBaseEntes()) { $('invBaseEstado').textContent = '· en esta versión se guarda solo para los entes de los reportes cargados'; return; }
    try { const n = await almacen.contarEntes(); $('invBaseEstado').textContent = `· ${fmtEntero(n)} entes cargados`; }
    catch (e) { $('invBaseEstado').textContent = '· ' + (/entes/.test(e.message) ? 'falta crear la tabla: ejecutá la última versión de supabase/esquema.sql' : (e.message || e)); }
  }
  async function guardarEntesBase(filas, progreso) {
    if (hayBaseEntes()) {
      await almacen.guardarEntes(filas, progreso);
      filas.forEach(f => { entesCache[f.ente] = { cuit: f.cuit, nombre: f.nombre }; entesPedidos.add(f.ente); });
    } else {
      // Sin base (versión claude.ai): se guardan en el padrón solo los entes de los reportes cargados.
      const usados = new Set(reportesInv().flatMap(x => x.leido.filas.map(f => f.cliente)));
      await guardarPadron(p => filas.filter(f => usados.has(f.ente)).forEach(f => { const e = p.entes[f.ente] || (p.entes[f.ente] = { cuit: '', historial: [] }); e.cuit = f.cuit; if (f.nombre) e.nombre = f.nombre; }));
    }
  }
  // Cada inventario lleva disponible = si se cargó su reporte (garhicon/garhisin o ccusosob).
  function inventariosContables() {
    const filas = reportesInv().flatMap(x => x.leido.filas), usos = usosInv(), cad = cadevalInv();
    if (filas.length || cad.length) completarEntes(filas.map(f => f.cliente).concat(cad.map(f => f.ente)));
    if (!filas.length && !usos.length && !cad.length) return [];
    const p = padronInv();
    if (usos.length) cuentasPbiAuto();
    const inv = M.armarInventariosContables(filas, p, entesCache, usos, { cuitsPorNombre: cuitsNombreCache, cuentasPbi: cuentasPbi.mapa,
      cadeval: cad, tc: numeroTc(), noFinancieras: p.cadevalNoFinanciera || {} });
    const cc = inv.find(i => i.def.fuente === 'ccusosob');
    if (cc) completarCuitsPorNombre(cc.filas.filter(f => f.faltaCuit).map(f => f.concepto));
    return inv.map(i => Object.assign(i, { disponible: i.def.fuente === 'ccusosob' ? usos.length > 0 : i.def.fuente === 'cadeval' ? cad.length > 0 && (i.filas.length > 0 || i.operaciones > 0) : filas.length > 0 }));
  }
  $('btnInvBaseSubir').addEventListener('click', () => $('archivoBaseEntes').click());
  $('archivoBaseEntes').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = '';
    if (!files.length) return;
    const caja = $('invBaseProgreso');
    try {
      caja.innerHTML = '<p class="sub">Leyendo ' + esc(files.map(f => f.name).join(', ')) + '…</p>';
      const hojas = [];
      for (const f of files) hojas.push(...await leerHojas(f));
      const r = M.leerBaseEntes(hojas);
      if (!r.filas.length) throw new Error('No se encontraron columnas de ente (external_code / Ente) y CUIT (tax_id_number / CUIT).');
      await guardarEntesBase(r.filas, (n, t) => { caja.innerHTML = `<p class="sub">Guardando entes… ${fmtEntero(n)} de ${fmtEntero(t)}</p>`; });
      caja.innerHTML = aviso('ok', `Base actualizada: ${fmtEntero(r.filas.length)} entes con CUIT.` + (r.sinEnte ? ` ${fmtEntero(r.sinEnte)} filas sin código de ente quedaron afuera.` : '') + (r.sinCuit ? ` ${fmtEntero(r.sinCuit)} sin CUIT válido.` : ''));
      renderBaseEstado();
      renderInvContable();
    } catch (err) { caja.innerHTML = aviso('bad', esc(err.message || err)); }
  });
  $('btnInvNuevoEnte').addEventListener('click', async () => {
    const ente = $('invNuevoEnte').value.trim(), cuit = $('invNuevoCuit').value.replace(/\D/g, ''), nombre = $('invNuevoNombre').value.trim();
    if (!/^\d+$/.test(ente)) { toast('El ente es el código numérico de cliente'); return; }
    if (cuit.length !== 11) { toast('El CUIT tiene que tener 11 dígitos'); return; }
    try {
      await guardarEntesBase([{ ente, cuit, nombre }]);
      ['invNuevoEnte', 'invNuevoCuit', 'invNuevoNombre'].forEach(id => { $(id).value = ''; });
      toast(`Ente ${ente} guardado`);
      renderBaseEstado(); renderInvContable();
    } catch (err) { informar('No se pudo guardar', esc(err.message || err)); }
  });
  $('detInvPadron').addEventListener('toggle', () => { if ($('detInvPadron').open) renderBaseEstado(); });

  let tcAutoPara = '';
  function renderInvContable() {
    const reps = reportesInv(), ccs = inventario.filter(x => x.leido.usoAcuerdos), cads = inventario.filter(x => x.leido.cadeval);
    $('cardInvContable').classList.toggle('oculto', !reps.length && !ccs.length && !cads.length);
    if (!reps.length && !ccs.length && !cads.length) return;
    if (!$('invFecha').value) $('invFecha').value = M.fechaInventarioDesdeReporte(reps.map(x => M.fechaReporteIso(x.leido.fecha)).concat(ccs.map(x => x.leido.fecha), cads.map(x => x.leido.fecha)).filter(Boolean).sort().pop() || '');
    const p = padronInv();
    // TC guardado: solo si es del mes del inventario; si no, se busca solo (una vez por fecha de inventario).
    const mesInv = $('invFecha').value.slice(0, 7);
    if (!$('invTc').value && p.tcUltimo && p.tcUltimo.tc && String(p.tcUltimo.fecha || '').slice(0, 7) === mesInv) {
      $('invTc').value = String(p.tcUltimo.tc).replace('.', ','); $('invTcFecha').value = p.tcUltimo.fecha || '';
    }
    if (mesInv && $('invTcFecha').value.slice(0, 7) !== mesInv && tcAutoPara !== $('invFecha').value) {
      tcAutoPara = $('invFecha').value;
      if (invTcLista.some(x => x.fecha.slice(0, 7) === mesInv)) elegirTcDelInventario(); else setTimeout(() => buscarTcAutomatico(false), 0);
    }
    const faltaGarhi = reps.length ? ['garhicon', 'garhisin'].filter(r => !reps.some(x => new RegExp(r, 'i').test(x.leido.reporte + ' ' + x.nombre))) : [];
    const inv = inventariosContables();
    const tc = numeroTc();
    let html = faltaGarhi.length ? aviso('warn', `Falta el reporte <b>${faltaGarhi.join(' y ')}</b>: los inventarios quedan incompletos.`) : '';
    html += `<div class="tabla-caja"><table><thead><tr><th>Cuenta</th><th>Inventario</th><th class="num">Filas</th><th class="num">Total moneda</th><th class="num">Total $</th><th>Faltan</th><th></th></tr></thead><tbody>` +
      inv.map((i, k) => {
        if (!i.disponible) return '';
        const usd = i.def.moneda === 'USD';
        const pesos = usd ? (tc ? M.round2(i.total * tc) : null) : i.total;
        const sinCuit = i.filas.filter(f => f.faltaCuit).length, sinFecha = i.def.columnas.includes('fecha') ? i.filas.filter(f => f.faltaFecha).length : 0;
        return `<tr><td><b>${esc(i.def.cuenta)}</b></td><td>${esc(i.def.titulo)}</td><td class="num">${fmtEntero(i.filas.length)}</td>` +
          `<td class="num">${usd ? 'U$S ' : '$ '}${fmtMonto(i.total)}</td><td class="num">${pesos == null ? '<span class="chip bad">falta TC</span>' : '$ ' + fmtMonto(pesos)}</td>` +
          `<td>${sinCuit ? `<span class="chip warn">${sinCuit} sin CUIT</span> ` : ''}${sinFecha ? `<span class="chip warn">${sinFecha} sin fecha</span>` : ''}${!sinCuit && !sinFecha ? '<span class="chip ok">completo</span>' : ''}</td>` +
          `<td style="white-space:nowrap"><button class="btn" type="button" data-inv-excel="${k}">Excel</button> <button class="btn" type="button" data-inv-pdf="${k}">PDF</button></td></tr>`;
      }).join('') + '</tbody></table></div>';
    html += avisoUsoAcuerdos(inv.find(i => i.def.fuente === 'ccusosob' && i.disponible), ccs);
    html += avisoCadeval(inv.filter(i => i.def.fuente === 'cadeval'), cads);
    $('invContableResumen').innerHTML = html;
    renderFaltantes(inv.filter(i => i.disponible));
  }

  // 131.804.015: control contra el TOTAL GENERAL del reporte (es acumulado: el del último archivo cubre todas las oficinas)
  // y cuentas con usos de más de un año, que se pueden sacar del inventario (queda guardado).
  function avisoUsoAcuerdos(i, ccs) {
    if (!i) return '';
    const gen = ccs.flatMap(x => x.leido.generales).filter(g => g.moneda === 80).map(g => M.round2(g.contratado + g.excedido)).sort((a, b) => b - a)[0];
    const usos = usosInv().filter(u => u.moneda === 80), todo = M.round2(usos.reduce((a, u) => a + u.contratado + u.excedido, 0));
    const usd = usosInv().filter(u => u.moneda !== 80 && (u.contratado || u.excedido));
    let html = '';
    if (gen != null) html += Math.abs(gen - todo) < 0.01
      ? aviso('ok', `131.804.015: los usos suman $ ${fmtMonto(todo)} = interés contratado + excedido del TOTAL GENERAL del reporte.`)
      : aviso('warn', `131.804.015: los usos suman $ ${fmtMonto(todo)} y el TOTAL GENERAL del reporte (contratado + excedido) es $ ${fmtMonto(gen)}. ¿Falta el archivo de alguna oficina?`);
    if (usd.length) html += aviso('warn', `Hay ${usd.length} usos en otra moneda con interés: no van a la 131.804.015 (solo pesos).`);
    const excl = new Set(i.excluidos.map(x => x.cuenta));
    const lista = i.antiguos.concat(i.excluidos.filter(x => !i.antiguos.some(a => a.cuenta === x.cuenta)));
    if (lista.length) html += `<div class="aviso warn" style="margin-top:8px"><b>Cuentas con usos de más de un año</b> (o sacadas a mano). Marcá las que no van al inventario:` +
      lista.map(x => `<label style="display:block;margin-top:4px"><input type="checkbox" data-cc-excluir="${esc(x.cuenta)}" ${excl.has(x.cuenta) ? 'checked' : ''} data-escribe> ` +
        `${esc(x.nombre)} · ${esc(x.cuenta)} · ${fmtEntero(x.usos)} usos · $ ${fmtMonto(x.importe)}${excl.has(x.cuenta) ? ' <span class="chip gris">fuera del inventario</span>' : ''}</label>`).join('') + '</div>';
    return html;
  }
  // Cadeval: controles del reporte contra su TOTAL TIPO OP y, en el producto 10051 (compra de cartera), qué entes no son
  // entidades financieras según el BCRA (por defecto Cencosud y Tarjeta Naranja; se cambia por ente y queda guardado).
  function avisoCadeval(invs, cads) {
    if (!cads.length) return '';
    const controles = cads.flatMap(x => x.leido.controles), malos = controles.filter(c => !c.ok);
    let html = malos.length
      ? aviso('warn', `Cadeval: ${malos.length} de ${controles.length} totales por producto no coinciden con el TOTAL TIPO OP del reporte: ` + malos.map(c => `sucursal ${c.sucursal} · moneda ${c.moneda} · producto ${esc(c.producto)}`).join('; ') + '. ¿Falta una hoja del reporte?')
      : aviso('ok', `Cadeval: los saldos de capital y devengados de los ${controles.length} productos coinciden con los TOTAL TIPO OP del reporte.`);
    const sinTc = invs.filter(i => i.faltaTc);
    if (sinTc.length) html += aviso('warn', `Hay ${sinTc.length} cuentas en dólares: el saldo del reporte está en pesos y se pasa a dólares con el tipo de cambio Com. A 3500 del último día hábil del mes del inventario (completá el TC arriba).`);
    const marcas = padronInv().cadevalNoFinanciera || {};
    const entes = new Map();
    cadevalInv().filter(f => f.sucursal === 1 && f.producto === '10051' && f.moneda === 80).forEach(f => { const g = entes.get(f.ente) || { ente: f.ente, cliente: f.cliente, saldo: 0 }; g.saldo += f.saldoCapital; entes.set(f.ente, g); });
    if (entes.size) {
      const lista = [...entes.values()].sort((a, b) => b.saldo - a.saldo);
      const noFin = lista.filter(g => M.esEntidadNoFinanciera(g.ente, g.cliente, marcas));
      html += `<details style="margin-top:8px"><summary class="sub">Compra de cartera (10051): ${noFin.length ? noFin.map(g => esc(g.cliente)).join(', ') + ' no ' + (noFin.length > 1 ? 'son entidades financieras' : 'es entidad financiera') : 'todas son entidades financieras'} · revisar</summary>` +
        '<p class="sub">Las entidades financieras según el BCRA van a las cuentas 131.421.014.4 / 131.491.014.7 y las que no, a la 131.721.040.5 / 131.791.040.8. Marcá las que <b>no</b> son entidades financieras.</p>' +
        lista.map(g => `<label style="display:block;margin-top:2px"><input type="checkbox" data-cad-nofin="${esc(g.ente)}" ${M.esEntidadNoFinanciera(g.ente, g.cliente, marcas) ? 'checked' : ''} data-escribe> ${esc(g.cliente)} <span class="sub">(ente ${esc(g.ente)} · $ ${fmtMonto(g.saldo)})</span></label>`).join('') + '</details>';
    }
    return html;
  }
  $('invContableResumen').addEventListener('change', e => {
    const n = e.target.closest('[data-cad-nofin]');
    if (!n) return;
    const ente = n.dataset.cadNofin, marca = n.checked;
    guardarPadron(p => { p.cadevalNoFinanciera = Object.assign({}, p.cadevalNoFinanciera, { [ente]: marca }); }).then(() => renderInvContable());
  });
  $('invContableResumen').addEventListener('change', e => {
    const c = e.target.closest('[data-cc-excluir]');
    if (!c) return;
    const cuenta = c.dataset.ccExcluir, excluir = c.checked;
    guardarPadron(p => { p.cuentasCC = p.cuentasCC || {}; p.cuentasCC[cuenta] = Object.assign({}, p.cuentasCC[cuenta], { excluir }); }).then(() => renderInvContable());
  });

  // Entes y fechas: por defecto solo los entes sin CUIT; el filtro permite ver las garantías sin fecha o todos los entes.
  function renderFaltantes(inv) {
    const entes = new Map(), sinFecha = [];
    inv.forEach(i => i.filas.forEach(f => {
      if (!entes.has(f.ente)) entes.set(f.ente, { ente: f.ente, nombre: (f.descripcion || f.concepto || '').trim(), cuit: f.cuit, faltaCuit: f.faltaCuit, cuentas: new Set() });
      entes.get(f.ente).cuentas.add(i.def.id);
      if (f.faltaFecha && i.def.columnas.includes('fecha')) sinFecha.push(Object.assign({ cuenta: i.def.id }, f));
    }));
    const sinCuit = [...entes.values()].filter(e => e.faltaCuit);
    const partes = [];
    if (sinCuit.length) partes.push(`${sinCuit.length} entes sin CUIT`);
    if (sinFecha.length) partes.push(`${sinFecha.length} garantías sin fecha`);
    $('invPadronEstado').textContent = partes.length ? '· ' + partes.join(' · ') : '· completo';
    const modo = $('invFiltroFalt').value, q = M.normalizar($('invFiltroTexto').value);
    const pasa = (...t) => !q || M.normalizar(t.join(' ')).includes(q);
    let html;
    if (modo === 'fecha') {
      const lista = sinFecha.filter(f => pasa(f.ente, f.concepto, f.codigo));
      html = lista.length ? `<table><thead><tr><th>Cuenta</th><th>Ente</th><th>Concepto</th><th>Código</th><th>Fecha</th></tr></thead><tbody>` +
        lista.map(f => `<tr><td>${esc(f.cuenta)}</td><td>${esc(f.ente)}</td><td>${esc(f.concepto)}</td><td>${esc(f.codigo)}</td>` +
          `<td><input type="date" data-padron-fecha="${esc(f.codigo)}" data-escribe></td></tr>`).join('') + '</tbody></table>'
        : '<p class="sub">No hay garantías sin fecha.</p>';
    } else {
      const lista = (modo === 'todos' ? [...entes.values()] : sinCuit).filter(e => pasa(e.ente, e.nombre, e.cuit))
        .sort((a, b) => (b.faltaCuit - a.faltaCuit) || (Number(a.ente) - Number(b.ente)) || String(a.ente).localeCompare(String(b.ente)));
      html = lista.length ? `<table><thead><tr><th>Ente</th><th>Nombre</th><th>CUIT</th><th>Cuentas</th></tr></thead><tbody>` +
        lista.map(e => `<tr><td>${esc(e.ente)}</td><td><input data-ente-nombre="${esc(e.ente)}" value="${esc(e.nombre)}" style="min-width:240px" data-escribe></td>` +
          `<td><input data-padron-cuit="${esc(e.ente)}" value="${esc(e.cuit || '')}" placeholder="11 dígitos" inputmode="numeric" style="max-width:130px" data-escribe></td><td class="sub">${esc([...e.cuentas].join(', '))}</td></tr>`).join('') + '</tbody></table>'
        : `<p class="sub">${modo === 'todos' ? 'Ningún ente coincide con la búsqueda.' : 'Todos los entes tienen CUIT.'}</p>`;
    }
    $('invFaltantes').innerHTML = html;
  }
  $('invFiltroFalt').addEventListener('change', () => renderInvContable());
  $('invFiltroTexto').addEventListener('input', () => renderInvContable());

  async function guardarPadron(cambio) {
    const p = JSON.parse(JSON.stringify(padronInv()));
    p.entes = p.entes || {}; p.garantias = p.garantias || {}; p.nombres = p.nombres || {};
    cambio(p);
    try { await almacen.guardarPadronInventario(p); } catch (e) { informar('No se pudo guardar', esc(e.message || e)); }
  }
  $('invFaltantes').addEventListener('change', e => {
    const c = e.target.closest('[data-padron-cuit]'), f = e.target.closest('[data-padron-fecha]'), k = e.target.closest('[data-padron-concepto]');
    if (k) guardarPadron(p => { p.garantias[k.dataset.padronConcepto] = Object.assign({}, p.garantias[k.dataset.padronConcepto], { concepto: k.value.trim() }); });
    if (c) {
      const cuit = c.value.replace(/\D/g, '');
      if (cuit && cuit.length !== 11) { toast('El CUIT tiene que tener 11 dígitos'); return; }
      const ente = c.dataset.padronCuit, fila = c.closest('tr');
      const nombre = fila ? ((fila.querySelector('[data-ente-nombre]') || {}).value || '').trim() : '';
      // Cuenta corriente (131.804.015, sin ente): el CUIT queda en el padrón por número de cuenta.
      if (cuit && /^\d-\d{3}-\d{10}-\d$/.test(ente)) guardarPadron(p => { p.cuentasCC = p.cuentasCC || {}; p.cuentasCC[ente] = Object.assign({}, p.cuentasCC[ente], { cuit, nombre }); }).then(() => renderInvContable());
      else if (cuit) guardarEntesBase([{ ente, cuit, nombre }]).then(() => renderInvContable(), err => informar('No se pudo guardar', esc(err.message || err)));
    }
    if (f) guardarPadron(p => { p.garantias[f.dataset.padronFecha] = Object.assign({}, p.garantias[f.dataset.padronFecha], { fecha: f.value }); });
  });
  $('btnInvPadronImportar').addEventListener('click', () => $('archivoPadronInv').click());
  $('archivoPadronInv').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = '';
    try {
      let nuevo = { entes: {}, nombres: {}, garantias: {} };
      for (const f of files) nuevo = M.unirPadron(nuevo, /\.pdf$/i.test(f.name) ? M.leerPadronDesdeLineasPdf(await lineasPdf(await f.arrayBuffer()))
        : M.leerPadronDesdeInventarios(await leerHojas(f)));
      const n = Object.keys(nuevo.entes).length, m = Object.keys(nuevo.nombres).length;
      if (!n && !m) throw new Error('No se encontraron columnas CUIT (y Ente/Fecha) en esos archivos.');
      await guardarPadron(p => { const u = M.unirPadron(p, nuevo); Object.assign(p, u); });
      toast(`Padrón actualizado: ${n} entes y ${m} nombres con CUIT`);
    } catch (err) { informar('No se pudo importar', esc(err.message || err)); }
  });

  // Tipo de cambio: Com. A 3500 del BCRA (último día hábil del mes del inventario).
  const URL_COM3500 = 'https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/com3500.xls';
  function usarCom3500(buf, fuente) {
    const wb = XLSX.read(buf, { type: 'array' });
    invTcLista = M.leerCom3500(wb.SheetNames.flatMap(n => filasHoja(wb.Sheets[n])));
    if (!invTcLista.length) throw new Error('El archivo no tiene fechas con tipo de cambio (¿es el com3500.xls del BCRA?).');
    invTcFuente = fuente;
    elegirTcDelInventario();
  }
  // TC del último día hábil del mes del inventario (ej. inventario al 30/09 → último día hábil de septiembre).
  let invTcFuente = '';
  function elegirTcDelInventario() {
    if (!invTcLista.length) return;
    const fi = $('invFecha').value;
    const ref = fi ? new Date(Number(fi.slice(0, 4)), Number(fi.slice(5, 7)) - 1, Number(fi.slice(8, 10))) : new Date();
    const t = M.elegirTipoCambio(invTcLista, ref);
    aplicarTc(t.fecha);
    $('invTcEstado').innerHTML = aviso(t.exacto ? 'ok' : 'warn', `${esc(invTcFuente)}: ${invTcLista.length} cotizaciones, la última del ${fechaAr(invTcLista[invTcLista.length - 1].fecha)}. ` +
      (t.exacto ? `Se usa el último día hábil del mes del inventario (${fechaAr(t.objetivo)}).` : `El último día hábil del mes del inventario (${fechaAr(t.objetivo)}) no está en el archivo: se usa el ${fechaAr(t.fecha)}. Podés cambiar la fecha.`));
  }
  function aplicarTc(fecha) {
    const r = invTcLista.find(x => x.fecha === fecha) || invTcLista.filter(x => x.fecha <= fecha).pop();
    if (!r) { toast('No hay cotización para esa fecha'); return; }
    $('invTcFecha').value = r.fecha;
    $('invTc').value = String(r.tc).replace('.', ',');
    guardarTc();
    renderInvContable();
  }
  function guardarTc() {
    const tc = numeroTc();
    if (!tc || almacen.puedeEscribir === false) return;
    const p0 = padronInv().tcUltimo || {};
    if (p0.tc === tc && p0.fecha === $('invTcFecha').value) return;
    guardarPadron(p => { p.tcUltimo = { tc, fecha: $('invTcFecha').value }; });
  }
  $('invTc').addEventListener('change', () => { guardarTc(); renderInvContable(); });
  $('invTcFecha').addEventListener('change', () => { if (invTcLista.length) aplicarTc($('invTcFecha').value); else guardarTc(); });
  $('invFecha').addEventListener('change', () => { elegirTcDelInventario(); renderInvContable(); });
  // Busca el TC solo: API del BCRA (variable 5) directo; si el BCRA lo bloquea, por la base (función tc_bcra);
  // por último el com3500.xls. Se piden las cotizaciones del mes del inventario y se toma su último día hábil.
  let tcBuscando = false;
  async function buscarTcAutomatico(manual) {
    if (tcBuscando) return;
    const fi = $('invFecha').value;
    if (!fi) return;
    tcBuscando = true;
    $('btnInvTcBcra').disabled = true;
    $('invTcEstado').innerHTML = '<p class="sub">Buscando el tipo de cambio Com. A 3500 en el BCRA…</p>';
    const desde = fi.slice(0, 8) + '01';
    const hasta = fi;
    const errores = [];
    let lista = [], fuente = '';
    for (const v of ['v4.0', 'v3.0']) {
      if (lista.length) break;
      try {
        const r = await fetch(`https://api.bcra.gob.ar/estadisticas/${v}/monetarias/5?desde=${desde}&hasta=${hasta}`, { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        lista = M.leerTcApiBcra(await r.json()); fuente = 'API del BCRA';
      } catch (e) { errores.push(`API ${v}: ${e.message || e}`); }
    }
    if (!lista.length && almacen && typeof almacen.rpc === 'function') {
      try {
        const j = await almacen.rpc('tc_bcra', { p_desde: desde, p_hasta: hasta });
        if (j && j.status === 200) { lista = M.leerTcApiBcra(j); fuente = 'API del BCRA (por la base)'; }
        else errores.push('base: ' + ((j && j.error) || 'sin respuesta'));
      } catch (e) { errores.push('base: ' + (e.message || e)); }
    }
    if (!lista.length) {
      try {
        const r = await fetch(URL_COM3500, { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        usarCom3500(await r.arrayBuffer(), 'BCRA com3500.xls');
        lista = invTcLista;
      } catch (e) { errores.push('com3500.xls: ' + (e.message || e)); }
    } else {
      invTcLista = lista; invTcFuente = fuente;
      elegirTcDelInventario();
    }
    tcBuscando = false;
    $('btnInvTcBcra').disabled = false;
    if (!lista.length) {
      const sinFuncion = errores.some(e => /tc_bcra|function|schema cache/i.test(e));
      $('invTcEstado').innerHTML = aviso('warn', 'No se pudo traer el tipo de cambio automáticamente. ' +
        (sinFuncion ? 'Falta habilitar la consulta en la base: en Supabase → SQL Editor ejecutá la última versión de <code>supabase/esquema.sql</code> (agrega la función <code>tc_bcra</code>). ' : '') +
        `Mientras tanto bajá <a href="${URL_COM3500}" target="_blank" rel="noopener">com3500.xls</a> y subilo con <b>Subir com3500.xls</b>, o escribí el tipo de cambio.` +
        (manual ? `<br><span class="sub">${esc(errores.join(' · '))}</span>` : ''));
    }
  }
  $('btnInvTcBcra').addEventListener('click', () => buscarTcAutomatico(true));
  $('btnInvTcArchivo').addEventListener('click', () => $('archivoCom3500').click());
  $('archivoCom3500').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { usarCom3500(await f.arrayBuffer(), f.name); } catch (err) { $('invTcEstado').innerHTML = aviso('bad', esc(err.message || err)); }
  });

  // Datos de cada inventario listos para exportar (encabezados, filas y totales).
  function datosInventario(i) {
    const usd = i.def.moneda === 'USD', tc = numeroTc();
    if (usd && !tc) throw new Error(`Falta el tipo de cambio para ${i.def.cuenta}: traelo del BCRA, subí com3500.xls o escribilo.`);
    const etiquetas = { ente: 'Ente', fecha: 'Fecha', concepto: 'Concepto', cuit: 'CUIT', tipo: 'Tipo de Descubierto', importe: usd ? 'Importe U$S' : 'Importe $' };
    const cols = i.def.columnas;
    const totalPesos = usd ? M.round2(i.total * tc) : i.total;
    return { i, usd, tc, tcFecha: $('invTcFecha').value, cols, encabezados: cols.map(c => etiquetas[c]),
      filas: i.filas.map(f => cols.map(c => c === 'ente' ? (/^\d+$/.test(f.ente) ? Number(f.ente) : f.ente) : c === 'cuit' ? (f.cuit ? Number(f.cuit) : '') : f[c])),
      totalPesos, letras: M.numeroEnLetras(totalPesos), fecha: $('invFecha').value };
  }

  const fechaExcel = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
  async function hojaExcel(wb, d, logoId) {
    const { i, usd, cols } = d;
    const ws = wb.addWorksheet(i.def.id, { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
      views: [{ showGridLines: false }] });
    const anchos = { ente: 10, fecha: 12, concepto: 52, cuit: 15, tipo: 20, importe: 20 };
    ws.columns = cols.map(c => ({ width: anchos[c] }));
    const n = cols.length, ultima = String.fromCharCode(64 + n);
    const rojo = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + MARCA.rojo } };
    const gris = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + MARCA.grisClaro } };
    const fino = { style: 'thin', color: { argb: 'FFD0D0D2' } };
    ws.addImage(logoId, { tl: { col: 0, row: 0 }, ext: { width: 180, height: 60 } });
    ws.getRow(1).height = 22; ws.getRow(2).height = 22; ws.getRow(3).height = 16;
    ws.mergeCells(`C1:${ultima}1`); ws.getCell('C1').value = i.def.encabezado || 'Inventario de Garantías';
    ws.getCell('C1').font = { bold: true, size: 14, color: { argb: 'FF' + MARCA.rojo } }; ws.getCell('C1').alignment = { horizontal: 'right', vertical: 'middle' };
    ws.mergeCells(`C2:${ultima}2`); ws.getCell('C2').value = `${i.def.titulo} · Inventario contable al ${fechaAr(d.fecha)}`;
    ws.getCell('C2').font = { size: 10, color: { argb: 'FF' + MARCA.gris } }; ws.getCell('C2').alignment = { horizontal: 'right', vertical: 'middle' };
    const info = [['Número de Cuenta', 'Denominación'], [i.def.cuenta, i.def.denominacion || M.INVENTARIO_DENOMINACION], [i.def.contra, ''], ['Sector', 'Activas'], ['Inventario contable al', d.fecha ? fechaExcel(d.fecha) : '']];
    info.forEach((r, k) => {
      const fila = 5 + k;
      ws.getCell(`A${fila}`).value = r[0];
      ws.mergeCells(`B${fila}:${ultima}${fila}`);
      ws.getCell(`B${fila}`).value = r[1];
      if (k === 0) [`A${fila}`, `B${fila}`].forEach(c => { ws.getCell(c).fill = rojo; ws.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' } }; });
      else { ws.getCell(`A${fila}`).font = { bold: true, color: { argb: 'FF' + MARCA.gris } }; }
      if (k === 4) { ws.getCell(`B${fila}`).numFmt = 'dd/mm/yyyy'; ws.getCell(`B${fila}`).alignment = { horizontal: 'left' }; }
    });
    ws.getColumn(1).width = Math.max(ws.getColumn(1).width, 22);
    const inicio = 11;
    const enc = ws.getRow(inicio);
    d.encabezados.forEach((h, k) => { const c = enc.getCell(k + 1); c.value = h; c.fill = rojo; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.alignment = { horizontal: cols[k] === 'importe' ? 'right' : 'left', vertical: 'middle' }; });
    enc.height = 18;
    d.filas.forEach((f, k) => {
      const r = ws.getRow(inicio + 1 + k);
      f.forEach((v, j) => {
        const c = r.getCell(j + 1), col = cols[j];
        c.value = col === 'fecha' ? (v ? fechaExcel(v) : '') : v;
        if (col === 'fecha') c.numFmt = 'dd/mm/yyyy';
        if (col === 'importe') c.numFmt = '#,##0.00';
        if (col === 'cuit') c.numFmt = '0';
        if (col === 'ente') c.alignment = { horizontal: 'left' };
        if (col === 'tipo') c.alignment = { horizontal: 'center' };
        c.border = { bottom: fino };
        if (k % 2) c.fill = gris;
      });
    });
    const fin = inicio + d.filas.length;
    const colImp = String.fromCharCode(65 + cols.indexOf('importe'));
    let r = fin + 1;
    const fila = (etiqueta, valor, fmt, negrita) => {
      ws.mergeCells(`A${r}:${String.fromCharCode(64 + cols.indexOf('importe'))}${r}`);
      ws.getCell(`A${r}`).value = etiqueta; ws.getCell(`A${r}`).font = { bold: true, color: { argb: 'FF' + (negrita ? MARCA.rojo : MARCA.gris) } };
      ws.getCell(`A${r}`).alignment = { horizontal: etiqueta === 'SALDO' ? 'left' : 'right' };
      const c = ws.getCell(`${colImp}${r}`); c.value = valor; c.numFmt = fmt; c.font = { bold: true, color: { argb: 'FF' + (negrita ? MARCA.rojo : '000000') } };
      c.border = { top: { style: 'thin', color: { argb: 'FF' + MARCA.gris } } };
      r++;
    };
    fila('SALDO', { formula: `SUM(${colImp}${inicio + 1}:${colImp}${Math.max(fin, inicio + 1)})`, result: i.total }, '#,##0.00', !usd);
    if (usd) {
      const filaSaldo = r - 1;
      fila('Total U$S', { formula: `${colImp}${filaSaldo}`, result: i.total }, '#,##0.00');
      fila(`TC Com. A 3500 (${fechaAr(d.tcFecha)})`, d.tc, '#,##0.0000');
      fila('Total $', { formula: `ROUND(${colImp}${filaSaldo}*${colImp}${r - 1},2)`, result: d.totalPesos }, '#,##0.00', true);
    }
    r++;
    ws.getCell(`A${r}`).value = 'SON PESOS'; ws.getCell(`A${r}`).font = { bold: true, color: { argb: 'FF' + MARCA.gris } };
    ws.mergeCells(`B${r}:${ultima}${r + 1}`); ws.getCell(`B${r}`).value = d.letras;
    ws.getCell(`B${r}`).alignment = { wrapText: true, vertical: 'top' }; ws.getCell(`B${r}`).font = { italic: true };
    r += 5;
    const firmaCols = [1, Math.min(n, 3)];
    M.INVENTARIO_FIRMAS.forEach((f, k) => {
      const col = String.fromCharCode(64 + firmaCols[k] + (k && firmaCols[1] === firmaCols[0] ? 1 : 0));
      const a = ws.getCell(`${col}${r}`); a.value = f.nombre; a.font = { bold: true }; a.border = { top: { style: 'thin', color: { argb: 'FF' + MARCA.gris } } };
      const b = ws.getCell(`${col}${r + 1}`); b.value = f.cargo; b.font = { size: 8, color: { argb: 'FF' + MARCA.gris } }; b.alignment = { wrapText: true, vertical: 'top' };
    });
    ws.getRow(r + 1).height = 30;
    ws.headerFooter.oddFooter = `&L&8${i.def.cuenta} - ${i.def.titulo}&R&8Página &P de &N`;
  }

  async function descargarExcelInventarios(lista, nombre) {
    const ds = lista.map(datosInventario);
    await cargarLibreria('exceljs');
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'VALO - EPORTFOLIO';
    const logoId = wb.addImage({ base64: window.VALO_LOGO_PNG, extension: 'png' });
    for (const d of ds) await hojaExcel(wb, d, logoId);
    const buf = await wb.xlsx.writeBuffer();
    await descargar(nombre, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), true);
  }

  function paginaPdf(doc, d, primera) {
    const { i, usd, cols } = d;
    if (!primera) doc.addPage();
    const W = doc.internal.pageSize.getWidth(), M0 = 14;
    doc.addImage(window.VALO_LOGO_PNG, 'PNG', M0, 10, 48, 16);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...MARCA.rojoRgb);
    doc.text(i.def.encabezado || 'Inventario de Garantías', W - M0, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MARCA.grisRgb);
    doc.text(`${i.def.titulo} · Inventario contable al ${fechaAr(d.fecha)}`, W - M0, 22, { align: 'right' });
    doc.setDrawColor(...MARCA.rojoRgb); doc.setLineWidth(0.6); doc.line(M0, 30, W - M0, 30);
    doc.autoTable({
      startY: 34, theme: 'plain', margin: { left: M0, right: M0 },
      head: [['Número de Cuenta', 'Denominación', 'Sector', 'Inventario contable al']],
      body: [[`${i.def.cuenta}\n${i.def.contra}`, i.def.denominacion || M.INVENTARIO_DENOMINACION, 'Activas', fechaAr(d.fecha)]],
      headStyles: { fillColor: MARCA.rojoRgb, textColor: 255, fontStyle: 'bold', fontSize: 9 }, bodyStyles: { fontSize: 9 },
    });
    const derecha = cols.map(c => c === 'importe');
    const fmtCelda = (v, c) => c === 'importe' ? fmtMonto(v) : c === 'fecha' ? fechaAr(v) : v == null ? '' : String(v);
    const pie = [['SALDO', fmtMonto(i.total)]];
    if (usd) pie.push(['Total U$S', fmtMonto(i.total)], [`TC Com. A 3500 (${fechaAr(d.tcFecha)})`, d.tc.toLocaleString('es-AR', { minimumFractionDigits: 4 })], ['Total $', fmtMonto(d.totalPesos)]);
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 6, margin: { left: M0, right: M0, bottom: 20 },
      head: [d.encabezados],
      body: d.filas.map(f => f.map((v, j) => fmtCelda(v, cols[j]))),
      foot: pie.map(p => [{ content: p[0], colSpan: cols.length - 1, styles: { halign: p[0] === 'SALDO' ? 'left' : 'right' } }, { content: p[1], styles: { halign: 'right' } }]),
      theme: 'striped', showFoot: 'lastPage',
      headStyles: { fillColor: MARCA.rojoRgb, textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: 30 }, alternateRowStyles: { fillColor: [242, 242, 243] },
      footStyles: { fillColor: 255, textColor: MARCA.rojoRgb, fontStyle: 'bold', fontSize: 8.5, lineWidth: { top: 0.3 }, lineColor: MARCA.grisRgb },
      columnStyles: Object.fromEntries(cols.map((c, j) => [j, { halign: derecha[j] ? 'right' : c === 'tipo' ? 'center' : 'left', cellWidth: c === 'concepto' ? 'auto' : c === 'importe' ? 32 : c === 'cuit' ? 24 : c === 'tipo' ? 32 : c === 'fecha' ? 20 : 14 }])),
      didParseCell: h => { if (h.section === 'head' && derecha[h.column.index]) h.cell.styles.halign = 'right'; if (h.section === 'head' && cols[h.column.index] === 'tipo') h.cell.styles.halign = 'center'; },
    });
    let y = doc.lastAutoTable.finalY + 8;
    const H = doc.internal.pageSize.getHeight();
    if (y > H - 55) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...MARCA.grisRgb); doc.text('SON PESOS:', M0, y);
    doc.setFont('helvetica', 'italic'); doc.setTextColor(30);
    const letras = doc.splitTextToSize(d.letras, W - 2 * M0 - 24); doc.text(letras, M0 + 24, y);
    y += letras.length * 4.5 + 22;
    const ancho = (W - 2 * M0 - 20) / 2;
    M.INVENTARIO_FIRMAS.forEach((f, k) => {
      const x = M0 + k * (ancho + 20);
      doc.setDrawColor(...MARCA.grisRgb); doc.setLineWidth(0.3); doc.line(x, y, x + ancho, y);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(30); doc.text(f.nombre, x + ancho / 2, y + 5, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MARCA.grisRgb);
      doc.text(doc.splitTextToSize(f.cargo, ancho), x + ancho / 2, y + 9.5, { align: 'center' });
    });
  }

  async function descargarPdfInventarios(lista, nombre) {
    const ds = lista.map(datosInventario);
    await cargarLibreria('jspdf'); await cargarLibreria('autotable');
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const paginas = [];
    ds.forEach((d, k) => { const desde = doc.getNumberOfPages() + (k ? 1 : 0); paginaPdf(doc, d, !k); paginas.push({ d, desde, hasta: doc.getNumberOfPages() }); });
    // Pie: cuenta y página dentro de cada inventario.
    paginas.forEach(({ d, desde, hasta }) => {
      for (let p = desde; p <= hasta; p++) {
        doc.setPage(p);
        const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MARCA.grisRgb);
        doc.text(`${d.i.def.cuenta} - ${d.i.def.titulo}`, 14, H - 8);
        doc.text(`Página ${p - desde + 1} de ${hasta - desde + 1}`, W - 14, H - 8, { align: 'right' });
        doc.setDrawColor(...MARCA.rojoRgb); doc.setLineWidth(0.4); doc.line(14, H - 12, W - 14, H - 12);
      }
    });
    await descargar(nombre, doc.output('blob'), true);
  }

  const sufijoFecha = () => ($('invFecha').value || '').split('-').reverse().join('');
  async function exportarInventarios(tipo, indices) {
    const inv = inventariosContables();
    const lista = indices.map(k => inv[k]);
    if (!lista.length) return;
    const nombre = lista.length === 1 ? `Inventario_${lista[0].def.id}_${sufijoFecha()}` : `Inventarios_${lista.every(i => i.def.fuente === 'cadeval') ? 'cadeval' : lista.every(i => i.def.fuente !== 'ccusosob' && i.def.fuente !== 'cadeval') ? 'garantias' : 'contables'}_${sufijoFecha()}`;
    try {
      if (tipo === 'excel') await descargarExcelInventarios(lista, nombre + '.xlsx');
      else await descargarPdfInventarios(lista, nombre + '.pdf');
    } catch (e) { informar('No se pudo generar el inventario', esc(e.message || e)); }
  }
  $('invContableResumen').addEventListener('click', e => {
    const x = e.target.closest('[data-inv-excel]'), p = e.target.closest('[data-inv-pdf]');
    if (x) exportarInventarios('excel', [Number(x.dataset.invExcel)]);
    if (p) exportarInventarios('pdf', [Number(p.dataset.invPdf)]);
  });
  const indicesDisponibles = () => inventariosContables().map((i, k) => (i.disponible ? k : -1)).filter(k => k > -1);
  $('btnInvTodosExcel').addEventListener('click', () => exportarInventarios('excel', indicesDisponibles()));
  $('btnInvTodosPdf').addEventListener('click', () => exportarInventarios('pdf', indicesDisponibles()));

  // ============================================================ BASTANTEO DE FIRMANTES
  // PDF (resumen OCR) + Excel del cliente → un JSON por poder. Todo en el navegador; nada se guarda.
  LIBRERIAS.pdfjs = { listo: () => window.pdfjsLib, urls: ['../vendor/pdf.min.js', 'vendor/pdf.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'] };
  LIBRERIAS.pdfworker = { listo: () => window.pdfjsWorker, urls: ['../vendor/pdf.worker.min.js', 'vendor/pdf.worker.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'] };
  // Texto del PDF por renglón: agrupa los textos a la misma altura y los ordena de izquierda a derecha.
  async function lineasPdf(buf) {
    await cargarLibreria('pdfjs');
    await cargarLibreria('pdfworker'); // con el worker en la página no hace falta otro archivo (funciona también sin servidor)
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    const lineas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      const filas = [];
      tc.items.forEach(it => {
        if (!it.str || !it.str.trim()) return;
        const y = it.transform[5], x = it.transform[4];
        let f = filas.find(f => Math.abs(f.y - y) < 2.5);
        if (!f) { f = { y, items: [] }; filas.push(f); }
        f.items.push({ x, t: it.str, w: it.width });
      });
      filas.sort((a, b) => b.y - a.y).forEach(f => {
        f.items.sort((a, b) => a.x - b.x);
        let s = '', fin = null;
        f.items.forEach(i => { if (fin != null && i.x - fin > 1.5 && !s.endsWith(' ')) s += ' '; s += i.t; fin = i.x + i.w; });
        lineas.push(s.replace(/\s+/g, ' ').trim());
      });
      lineas.push('<<PAGINA>>');
    }
    return lineas;
  }

  const bast = { pdf: null, xls: null, poderes: [], cliente: null, ediciones: [], cuitsBase: {}, fuenteCuit: {} };
  const nombreCatalogo = Object.fromEntries(M.BASTANTEO_CATALOGO.map(c => [c[2], c])); // clave → [código, nombre, clave]
  function zonaArchivo(zona, input, alElegir) {
    const z = $(zona);
    z.addEventListener('click', () => $(input).click());
    z.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(input).click(); } });
    z.addEventListener('dragover', e => { e.preventDefault(); z.classList.add('encima'); });
    z.addEventListener('dragleave', () => z.classList.remove('encima'));
    z.addEventListener('drop', e => { e.preventDefault(); z.classList.remove('encima'); if (e.dataTransfer.files[0]) alElegir(e.dataTransfer.files[0]); });
    $(input).addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) alElegir(f); });
  }
  zonaArchivo('zonaBastPdf', 'archivoBastPdf', async f => {
    $('bastPdfNombre').textContent = 'Leyendo ' + f.name + '…';
    try {
      const lineas = await lineasPdf(await f.arrayBuffer());
      const poderes = M.leerPoderesOcr(lineas);
      // Sin "Acreditación de Poderes": el presidente del acta de designación, con todas las facultades (si está en la planilla).
      const pres = poderes.length ? null : M.poderDelPresidente(M.leerAutoridadesOcr(lineas));
      if (!poderes.length && !pres) throw new Error('El PDF no tiene secciones "Acreditación de Poderes" ni un presidente en el acta de designación de autoridades.');
      poderes.forEach((p, k) => { p._k = k; });
      if (pres) pres._k = 'presidente';
      bast.pdf = f.name; bast.poderesTodos = poderes; bast.poderPresidente = pres; bast.edPorPoder = {}; bast.actas = M.leerAutoridadesOcr(lineas);
      $('cmpEstado').innerHTML = '';
      $('bastPdfNombre').textContent = pres ? `${f.name} · sin acreditación de poderes · presidente: ${pres.presidente.nombre_completo}` : `${f.name} · ${poderes.length} poderes`;
      prepararBastanteo();
    } catch (e) { $('bastPdfNombre').textContent = f.name; $('bastEstado').innerHTML = aviso('bad', 'No se pudo leer el PDF: ' + esc(e.message || e)); }
  });
  zonaArchivo('zonaBastXls', 'archivoBastXls', async f => {
    try {
      const hojasCli = await leerHojas(f);
      bast.cliente = M.leerClienteBastanteo(hojasCli);
      // Planilla sin razón social: la del nombre del archivo ("LABORATORIOS_BAGO_S.A..xlsx"). Los poderes sin CUIT en el OCR se encuentran por nombre.
      if (!bast.cliente.cliente) bast.cliente.cliente = f.name.replace(/\.xlsx?$/i, '').replace(/_+/g, ' ').replace(/\.+$/, '.').replace(/\s+/g, ' ').trim();
      // Tipo de cambio de la planilla (si lo trae): se usa para los topes en dólares y pesos.
      bast.cliente.tc = M.tcDePlanilla(hojasCli);
      if (bast.cliente.tc) {
        $('bastTc').value = String(bast.cliente.tc.tc).replace('.', ','); $('bastTcFecha').value = bast.cliente.tc.fecha || '';
        $('bastTcEstado').innerHTML = aviso('ok', `TC de la planilla del cliente: <b>${esc(String(bast.cliente.tc.tc).replace('.', ','))}</b>${bast.cliente.tc.fecha ? ' del ' + esc(fechaAr(bast.cliente.tc.fecha)) : ''} <span class="sub">(“${esc(bast.cliente.tc.texto)}”)</span>.`);
      } else { $('bastTc').value = ''; $('bastTcFecha').value = ''; $('bastTcEstado').innerHTML = ''; bastTcAuto = false; }
      bast.xls = f.name;
      await completarCuitFirmantes(bast.cliente.firmantes);
      // Los firmantes que traen CUIT y número de ente alimentan la base de entes (para planillas que traen solo el DNI).
      const conCuit = bast.cliente.firmantes.filter(x => x.cuit && x.ente && !x.fuente);
      if (conCuit.length && almacen && typeof almacen.guardarEntes === 'function' && almacen.puedeEscribir !== false) {
        try { await almacen.guardarEntes(conCuit.map(x => ({ ente: x.ente, cuit: x.cuit, nombre: x.nombre }))); } catch (e) { /* la base es opcional */ }
      }
      const sinCuit = bast.cliente.firmantes.filter(x => !x.cuit).length;
      $('bastXlsNombre').textContent = `${f.name} · ${bast.cliente.firmantes.length} firmantes` + (sinCuit ? ` (${sinCuit} sin CUIT)` : '');
      // CUIT y razón social del Excel, listos para traer de Complif.
      if (bast.cliente.cuit) $('cmpCuit').value = M.formatoCuit(bast.cliente.cuit);
      if (bast.cliente.cliente) $('cmpNombre').value = bast.cliente.cliente;
      // Sin PDF cargado, los poderes se traen solos de Complif (versión web).
      const conPdf = bast.pdf && bast.pdf !== 'Complif';
      if (!conPdf && hayComplif() && (bast.cliente.cuit || bast.cliente.cliente)) {
        Object.assign(bast, { pdf: null, poderesTodos: [], poderPresidente: null, edPorPoder: {}, actas: [] });   // nada del cliente anterior
        $('bastPdfNombre').textContent = 'Trayendo de Complif…';
        prepararBastanteo(); traerComplif(); return;
      }
      prepararBastanteo();
    } catch (e) { $('bastEstado').innerHTML = aviso('bad', 'No se pudo leer el Excel: ' + esc(e.message || e)); }
  });

  // ------------------------------------------------------------ Complif
  // Los poderes se bajan todos (50 por página, ~25 s) y se buscan por CUIT o razón social: el OCR no siempre trae
  // el CUIT. La lista queda 15 minutos en memoria. Pasa por Supabase (complif_get): el secret no llega al navegador.
  const cmp = { docs: null, cuando: 0, crudo: null };
  const hayComplif = () => !!(almacen && typeof almacen.rpc === 'function');
  const errorComplif = e => {
    const m = String((e && e.message) || e);
    return /complif_(get|estado|guardar)/i.test(m) && /(could not find|does not exist|no existe|schema cache)/i.test(m)
      ? 'Faltan las funciones de Complif en Supabase: correr el bloque "Complif" de supabase/esquema.sql (INSTRUCCIONES.md, punto 9).' : m;
  };
  async function complifGet(ruta) {
    const j = await almacen.rpc('complif_get', { p_ruta: ruta });
    if (!j || j.status !== 200) throw new Error(`Complif respondió HTTP ${j ? j.status : '?'}${j && j.error ? ': ' + j.error : ''}`);
    return j.body;
  }
  const listaComplif = b => (Array.isArray(b) ? b : (b && (b.data || b.items || b.results || b.documents)) || []);
  async function complifDocumentos(progreso) {
    if (cmp.docs && Date.now() - cmp.cuando < 15 * 60e3) return cmp.docs;
    const filtro = 'type=in.(' + M.COMPLIF_TIPOS.map(encodeURIComponent).join(',') + ')';
    const docs = [];
    let pagina = 0, fin = false;
    while (!fin && pagina < 400) {
      const lote = await Promise.all([0, 1, 2, 3].map(k => complifGet(`/api/documents/v1/organization?${filtro}&page=${pagina + k}`)));
      lote.forEach(b => { if (fin) return; const l = listaComplif(b); docs.push(...l); if (l.length < 50) fin = true; });
      pagina += 4;
      progreso(docs.length);
    }
    cmp.docs = docs; cmp.cuando = Date.now();
    return docs;
  }
  async function estadoComplif() {
    if (!hayComplif()) { $('cmpConfig').innerHTML = 'Complif se usa desde la versión web (con la base compartida).'; return; }
    try {
      const e = await almacen.rpc('complif_estado', {});
      if (e && e.base_url) $('cmpBase').value = e.base_url;
      $('cmpConfig').innerHTML = e && e.client_id && e.tiene_secret
        ? `<span class="chip ok">Configurada</span> ${esc(e.base_url)} · client ${esc(e.client_id)}… · secret cargado · ${esc(String(e.actualizado || '').slice(0, 16).replace('T', ' '))}`
        : '<span class="chip warn">Sin configurar</span> cargá el client id y el secret.';
    } catch (err) { $('cmpConfig').innerHTML = aviso('bad', esc(errorComplif(err))); }
  }
  // El CUIT se escribe con guiones: 30708192445 → 30-70819244-5.
  // Se ponen los guiones mientras se escribe (o al pegarlo).
  const guionesCuit = v => { const d = String(v || '').replace(/\D/g, '').slice(0, 11); return d.length > 10 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : d.length > 2 ? `${d.slice(0, 2)}-${d.slice(2)}` : d; };
  $('cmpCuit').addEventListener('input', () => { const v = guionesCuit($('cmpCuit').value); if (v !== $('cmpCuit').value) $('cmpCuit').value = v; });
  $('detCmp').addEventListener('toggle', () => { if ($('detCmp').open) estadoComplif(); });
  $('btnCmpGuardar').addEventListener('click', async () => {
    try {
      await almacen.rpc('complif_guardar', { p_base_url: $('cmpBase').value.trim(), p_client_id: $('cmpId').value.trim(), p_client_secret: $('cmpSecret').value.trim() });
      $('cmpSecret').value = '';
      cmp.docs = null;
      await estadoComplif();
      toast('Conexión con Complif guardada para todos los usuarios');
    } catch (e) { $('cmpConfig').innerHTML = aviso('bad', 'No se pudo guardar: ' + esc(errorComplif(e))); }
  });
  $('btnCmpProbar').addEventListener('click', async () => {
    $('cmpConfig').textContent = 'Probando…';
    try {
      const b = await complifGet('/api/documents/v1/organization?type=eq.' + encodeURIComponent('Poder Complejo') + '&page=0');
      $('cmpConfig').innerHTML = aviso('ok', `Conexión OK: la primera página trae ${listaComplif(b).length} poderes complejos.`);
    } catch (e) { $('cmpConfig').innerHTML = aviso('bad', esc(errorComplif(e))); }
  });
  $('btnCmpCrudo').addEventListener('click', () => {
    const muestra = cmp.crudo && cmp.crudo.length ? cmp.crudo : (cmp.docs || []).slice(0, 2);
    $('cmpCrudo').textContent = muestra.length ? JSON.stringify(muestra.slice(0, 3), null, 1).slice(0, 30000) : 'Todavía no se trajo nada de Complif.';
    $('cmpCrudo').classList.remove('oculto');
  });
  $('btnCmpTraer').addEventListener('click', () => traerComplif());
  async function traerComplif() {
    if (!hayComplif()) { $('cmpEstado').innerHTML = aviso('warn', 'Complif se usa desde la versión web (con la base compartida).'); return; }
    const cuit = $('cmpCuit').value.replace(/\D/g, '') || (bast.cliente && bast.cliente.cuit) || '';
    const nombre = $('cmpNombre').value.trim() || (bast.cliente && bast.cliente.cliente) || '';
    if (!cuit && !nombre) { $('cmpEstado').innerHTML = aviso('warn', 'Cargá primero la planilla del cliente (Excel) o escribí el CUIT o la razón social.'); return; }
    const btn = $('btnCmpTraer');
    btn.disabled = true;
    $('cmpEstado').innerHTML = '<p class="sub">Bajando los poderes de Complif…</p>';
    try {
      const docs = await complifDocumentos(n => { $('cmpEstado').innerHTML = `<p class="sub">Bajando los poderes de Complif… ${n} documentos</p>`; });
      if (cuit.length === 11) $('cmpCuit').value = M.formatoCuit(cuit);
      const r = M.complifDeEmpresa(docs, cuit, nombre);
      cmp.crudo = docs.filter(d => (r.poderes.concat(r.actas)).some(p => p.complif.id != null && p.complif.id === (d.id_document || d.id || d.uuid)));
      const quien = esc(nombre || M.formatoCuit(cuit));
      const pres = r.poderes.length ? null : M.poderDelPresidente(r.actas);
      if (!r.poderes.length && !pres) {
        const leidos = docs.filter(d => M.poderDesdeComplif(d) || M.actaDesdeComplif(d)).length;
        if (!bast.pdf || bast.pdf === 'Complif') {
          Object.assign(bast, { pdf: null, poderesTodos: [], poderPresidente: null, edPorPoder: {}, actas: [] });
          $('bastPdfNombre').textContent = 'Arrastrá el PDF o hacé clic';
          prepararBastanteo();
        }
        $('cmpEstado').innerHTML = aviso('warn', `Complif no tiene poderes de <b>${quien}</b>${cuit ? ' (CUIT ' + esc(M.formatoCuit(cuit)) + ')' : ''}${r.actas.length ? ' (hay ' + r.actas.length + ' acta/s, sin presidente reconocible)' : ''}. Se revisaron ${docs.length} documentos` +
          (leidos < docs.length ? `; ${docs.length - leidos} no se pudieron interpretar (ver <i>Conexión con Complif → Ver la respuesta</i>)` : '') + '. Puede que el OCR no haya extraído el CUIT: probá con la razón social.');
        return;
      }
      r.poderes.forEach((p, k) => { p._k = 'complif' + k; });
      if (pres) pres._k = 'presidente';
      Object.assign(bast, { pdf: 'Complif', poderesTodos: r.poderes, poderPresidente: pres, edPorPoder: {}, actas: r.actas });
      $('bastPdfNombre').textContent = `Complif · ${r.poderes.length} poder${r.poderes.length === 1 ? '' : 'es'}` + (r.actas.length ? ` · ${r.actas.length} acta${r.actas.length === 1 ? '' : 's'}` : '') + (pres ? ` · sin poderes: presidente ${pres.presidente.nombre_completo}` : '');
      $('cmpEstado').innerHTML = aviso('ok', `Complif: ${r.poderes.length} poder${r.poderes.length === 1 ? '' : 'es'} y ${r.actas.length} acta${r.actas.length === 1 ? '' : 's'} de designación de <b>${quien}</b> (de ${docs.length} documentos). ` +
        '<ul style="margin:6px 0 0 18px">' + r.poderes.map(p => `<li>${esc(p.complif.type || 'Poder')} del ${esc(p.fecha_emision || 's/f')}${p.deed_number ? ', esc. ' + esc(p.deed_number) : ''}: ` +
          `${esc(p.apoderados.map(a => a.nombre_completo).join(', ') || 'sin apoderados')}` +
          `${p.razon_social && M.formatoCuit(p.cuit_empresa) !== M.formatoCuit(cuit) && cuit && p.cuit_empresa ? ` <span class="chip">${esc(p.razon_social)} · vinculado a la empresa en Complif</span>` : ''}${p.duplicados ? ` <span class="chip warn">${p.duplicados + 1} veces en Complif, se toma uno</span>` : ''}</li>`).join('') + '</ul>' +
        (r.actas.length ? `<div class="sub" style="margin:4px 0 0">Actas: ${r.actas.map(a => esc(a.fecha || 's/f')).join(', ')}.</div>` : ''));
      prepararBastanteo();
    } catch (e) { $('cmpEstado').innerHTML = aviso('bad', 'No se pudo consultar Complif: ' + esc(errorComplif(e))); }
    finally { btn.disabled = false; }
  }

  // ------------------------------------------------------------ Chequeo masivo de resúmenes (SharePoint / carpeta)
  // Cada Excel de la carpeta (sin subcarpetas) se controla contra los poderes de Complif como el bastanteo de un cliente.
  const mas = { filas: [], cancelar: false, corriendo: false };
  // Los resúmenes de cuentas cerradas ("… - CUENTA CERRADA.xlsx") no se controlan.
  const esCerrada = n => /cerrad/i.test(n);
  const esResumen = n => /\.xlsx?$/i.test(n) && !/^~\$/.test(n) && !esCerrada(n);
  function controlarResumen(nombre, cliente, docs) {
    const fila = controlarResumen0(nombre, cliente, docs);
    if (fila.obsEmpresa) fila.error = fila.obsEmpresa + (fila.error ? ' ' + fila.error : '');
    return fila;
  }
  function controlarResumen0(nombre, cliente, docs) {
    const fila = { archivo: nombre, empresa: '', cuit: '', firmantes: 0, poderes: 0, estado: '', diferencias: [], control: [], sinPoder: [], noIncluidos: [], error: '' };
    fila.empresa = cliente.cliente || nombre.replace(/\.xlsx?$/i, '');
    fila.cuit = cliente.cuit || '';
    // CLIENTE del Excel de otra empresa (un resumen copiado: "FIORITO FACTORING SA.xlsx" con CLIENTE "ABUT S.A"): manda
    // el CUIT. La razón social sale de Complif por ese CUIT o, si no hay, del nombre del archivo; así la empresa y el
    // CUIT son los mismos en todas las hojas y no se controla contra los poderes de la otra empresa.
    let nombreCliente = cliente.cliente, soloCuit = false;
    const cuitNum = String(cliente.cuit || '').replace(/\D/g, '');
    const deArchivo = nombre.replace(/\.xlsx?$/i, '').replace(/\s*-\s*(ex|cuenta)\b.*$/i, '').trim();
    if (cliente.cliente && cuitNum.length === 11 && !/resumen|blanco|modelo|plantilla|copia/i.test(deArchivo) && !M.razonDelArchivo(cliente.cliente, deArchivo)) {
      const rc = M.razonPorCuit(docs, cuitNum), cuitTxt = M.formatoCuit(cuitNum);
      // Sin poderes con ese CUIT: si los del nombre del Excel son de otro CUIT, el CLIENTE es de otra empresa.
      const deOtro = !rc && M.complifDeEmpresa(docs, cuitNum, cliente.cliente).poderes.some(p => /^\d{11}$/.test(p.cuit_empresa || '') && p.cuit_empresa !== cuitNum);
      if (rc && !M.razonDelArchivo(cliente.cliente, rc) || deOtro) {
        nombreCliente = fila.empresa = rc || deArchivo; soloCuit = true;
        fila.obsEmpresa = `El Excel dice CLIENTE "${cliente.cliente}" pero el CUIT ${cuitTxt} es de ${rc ? rc + ' en Complif' : deArchivo + ' (nombre del archivo; los poderes de ' + cliente.cliente + ' en Complif son de otro CUIT)'}: se controla como ${nombreCliente}. Revisar el resumen.`;
      } else if (!rc) fila.obsEmpresa = `El Excel dice CLIENTE "${cliente.cliente}" pero el archivo se llama "${deArchivo}" (Complif no tiene poderes con el CUIT ${cuitTxt} para confirmar la empresa). Revisar el resumen.`;
    }
    fila.firmantes = cliente.firmantes.length;
    if (!cliente.firmantes.length) { fila.estado = 'err'; fila.error = 'El Excel no tiene firmantes (no se encontró la tabla de firmantes)'; return fila; }
    // Sin razón social en el Excel: la del nombre del archivo (los poderes sin CUIT se encuentran por nombre).
    const r = M.complifDeEmpresa(docs, cliente.cuit, nombreCliente || fila.empresa.replace(/\s*-\s*(ex|cuenta)\b.*$/i, ''), { soloCuit });
    const rv = M.aplicarRevocatorias(r.poderes, { ignorar: (excepBast.porCuit || {})[String(cliente.cuit || '').replace(/\D/g, '')] || [] });
    // Presidente / socio gerente (por acta, por el encabezado del resumen o "D" / "(Presidente)"): firma con todas las
    // facultades aunque no figure en los poderes.
    const presidencia = M.poderesFirmantesD(cliente, rv.vigentes, r.actas);
    let poderes = rv.vigentes.concat(presidencia);
    fila.anulados = rv.anulados.length;
    if (!poderes.length && !rv.anulados.length) {
      const pres = M.poderDelPresidente(r.actas);
      if (pres && M.firmanteDe(pres.presidente, cliente.firmantes)) poderes = [pres];
    }
    fila.poderes = rv.vigentes.length;
    const motivoSin = rv.anulados.length ? `Los ${rv.anulados.length} poderes de Complif quedaron anulados (${rv.anulados.every(a => a.vencido) ? 'vencidos' : rv.anulados.some(a => a.vencido) ? 'revocatorias o vencidos' : 'revocatorias'})` : r.actas.length ? 'Solo hay actas de designación en Complif' : 'Sin poderes en Complif';
    const motivoSin2 = motivoSin + (r.rechazados ? ` (hay ${r.rechazados} documento${r.rechazados > 1 ? 's rechazados' : ' rechazado'} en Complif, que no se toman)` : '');
    if (!poderes.length) { fila.estado = 'sinpod'; fila.error = motivoSin2; return fila; }
    const jsons = poderes.map(p => M.jsonPoder(p, cliente, { deed_number: p.deed_number || '', board_resolution_power_attorney: p.board_resolution_power_attorney || '',
      power_attorney_type: p.power_attorney_type || 'Poder Especial para Operaciones Bancarias' }));
    const sinPoder = M.firmantesSinPoder(poderes, cliente.firmantes).filter(f => !f.revocado).map(f => Object.assign({}, f, { onboarding: M.datosOnboarding(f, r.actas) }));
    const unico = M.jsonBastanteoUnico(jsons, Object.assign({}, cliente, { sinPoder }));
    fila.control = M.controlResumen(unico, Object.assign({}, cliente, { otrosApoderados: poderes.flatMap(p => p.apoderados), jsonsPoderes: jsons }), r.actas, rv, criteriosCtrl.lista);
    fila.diferencias = fila.control.flatMap(f => f.puntos.filter(p => p.ok === false).map(p => Object.assign({ firmante: f.nombre, ident: f.ident, resumenTexto: f.resumen }, p)));
    fila.sinPoder = sinPoder.map(f => f.nombre + (f.onboarding ? ` (${M.textoOnboarding(f.onboarding)})` : ''));
    fila.noIncluidos = [...new Set(poderes.flatMap(p => p.apoderados).filter(a => !M.firmanteDe(a, cliente.firmantes)).map(a => a.nombre_completo))];
    fila.estado = fila.diferencias.length ? 'dif' : 'ok';
    // Sin poderes de Complif: se valida al presidente / gerente por acta, estatuto o encabezado del resumen. Si no hay
    // nadie validado, queda "Sin poderes"; si lo hay, el estado sale del control (los demás firmantes, sin poder).
    if (!rv.vigentes.length) {
      const validados = fila.control.filter(c => !c.sinPoder).map(c => c.nombre);
      if (!validados.length) { fila.estado = 'sinpod'; fila.diferencias = []; fila.error = motivoSin; return fila; }
      fila.error = `Sin poderes en Complif: validado como presidente / gerente (acta, estatuto o resumen): ${validados.join(', ')}`;
      return fila;
    }
    // Ningún firmante del resumen está en los poderes: lo más probable es que falten poderes en Complif (o que los
    // vinculados sean de otra empresa), no que el resumen esté mal.
    const vigentes = cliente.firmantes.filter(f => !f.revocado);
    if (vigentes.length > 1 && fila.control.filter(c => !c.sinPoder).length === 0)
      fila.error = 'Ningún firmante del resumen figura en los poderes de Complif: revisar si faltan poderes de la empresa en Complif o si los vinculados son de otra.';
    else if (vigentes.length > 2 && fila.control.filter(c => c.sinPoder).length >= vigentes.length * 0.7)
      fila.error = `${fila.control.filter(c => c.sinPoder).length} de ${vigentes.length} firmantes no figuran en los poderes de Complif: puede faltar un poder.`;
    return fila;
  }
  async function correrMasivo(fuentes) {
    if (mas.corriendo) return;
    if (!hayComplif()) { $('masEstado').innerHTML = aviso('warn', 'El chequeo masivo usa Complif: entrá a la versión web (con la base compartida).'); return; }
    const lista = fuentes.filter(f => esResumen(f.nombre));
    mas.cerradas = fuentes.filter(f => /\.xlsx?$/i.test(f.nombre) && esCerrada(f.nombre)).length;
    if (!lista.length) { $('masEstado').innerHTML = aviso('warn', 'No hay archivos Excel para controlar.'); return; }
    Object.assign(mas, { filas: [], cancelar: false, corriendo: true });
    await cargarExcepcionesBast(); await cargarCriteriosCtrl();
    $('btnMasCancelar').disabled = false; $('btnMasExcel').disabled = true;
    const estado = t => { $('masEstado').innerHTML = `<p class="sub">${t}</p>`; };
    try {
      estado('Bajando los poderes de Complif…');
      const docs = await complifDocumentos(n => estado(`Bajando los poderes de Complif… ${n} documentos`));
      let hechos = 0;
      const uno = async f => {
        if (mas.cancelar) return;
        let fila;
        try {
          const cliente = M.leerClienteBastanteo(await leerHojas(await f.archivo()));
          await completarCuitFirmantes(cliente.firmantes);   // firmantes sin CUIT: base de entes por ente o DNI
          fila = controlarResumen(f.nombre, cliente, docs);
        } catch (e) { fila = { archivo: f.nombre, empresa: f.nombre.replace(/\.xlsx?$/i, ''), cuit: '', firmantes: 0, poderes: 0, estado: 'err', diferencias: [], control: [], sinPoder: [], noIncluidos: [], error: 'No se pudo abrir el Excel: ' + String(e.message || e) }; }
        fila.creado = f.creado || 0; fila.modificado = f.modificado || 0;
        mas.filas.push(fila);
        hechos++;
        if (hechos % 5 === 0 || hechos === lista.length) { estado(`Controlando ${hechos} de ${lista.length} resúmenes…`); renderMasivo(); }
      };
      // De a 4 en paralelo (cada archivo de SharePoint es un pedido al flujo).
      for (let i = 0; i < lista.length && !mas.cancelar; i += 4) await Promise.all(lista.slice(i, i + 4).map(uno));
      // Empresas repetidas (mismo CUIT o razón social): vale el archivo con fecha de creación y modificación más nuevas.
      const grupos = new Map();
      // (Sin CUIT y con un nombre que no es una razón social —"PRESIDENTE", vacío—, cada archivo es una empresa distinta.)
      const nombreDudoso = t => !t || /^(presidente|vicepresidente|socio|gerente|representante|apoderad|director)\b/i.test(M.normalizar(t));
      mas.filas.forEach(f => { const k = f.cuit ? 'c' + f.cuit : nombreDudoso(f.empresa) ? 'a' + f.archivo : 'n' + M.normalizar(f.empresa).replace(/\b(s ?a|s ?r ?l|sau)\b/g, '').trim(); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(f); });
      let dups = 0;
      grupos.forEach(l => {
        if (l.length < 2) return;
        l.sort((a, b) => (b.creado - a.creado) || (b.modificado - a.modificado) || ((a.estado === 'err') - (b.estado === 'err')));
        l.slice(1).forEach(f => { dups++; f.estadoOriginal = f.estado; f.estado = 'dup'; f.error = `Duplicado: se tomó "${l[0].archivo}" (más nuevo)`; });
      });
      $('masEstado').innerHTML = aviso(mas.cancelar ? 'warn' : 'ok', `${mas.cancelar ? 'Cancelado: ' : ''}${mas.filas.length - dups} empresas controladas contra ${docs.length} documentos de Complif` +
        (dups ? ` · ${dups} archivo${dups > 1 ? 's' : ''} duplicado${dups > 1 ? 's' : ''} descartado${dups > 1 ? 's' : ''} (se tomó el más nuevo de cada empresa)` : '') +
        (mas.cerradas ? ` · ${mas.cerradas} archivo${mas.cerradas > 1 ? 's' : ''} de cuenta cerrada sin controlar` : '') + '.');
    } catch (e) { $('masEstado').innerHTML = aviso('bad', 'No se pudo hacer el chequeo: ' + esc(errorComplif(e))); }
    finally { mas.corriendo = false; $('btnMasCancelar').disabled = true; renderMasivo(); }
  }
  const ESTADO_MAS = { dif: ['warn', 'Con diferencias'], ok: ['ok', 'Coincide'], sinpod: ['warn', 'Sin poderes en Complif'], err: ['bad', 'Error de lectura'], dup: ['', 'Duplicado descartado'] };
  let masDifs = [];
  function renderMasivo() {
    const fl = mas.filas;
    masDifs = [];
    $('btnMasExcel').disabled = !fl.length;
    $('masFiltros').classList.toggle('oculto', !fl.length);
    const cuenta = k => fl.filter(f => f.estado === k).length;
    $('masKpis').innerHTML = fl.length ? [['Empresas', fl.length - cuenta('dup')], ['Duplicados descartados', cuenta('dup')], ['Con diferencias', cuenta('dif')], ['Coinciden', cuenta('ok')], ['Sin poderes en Complif', cuenta('sinpod')], ['Error de lectura', cuenta('err')],
      ['Diferencias', fl.filter(f => f.estado !== 'dup').reduce((s, f) => s + f.diferencias.length, 0)]].map(([t, v]) => `<div class="kpi"><div class="sub" style="margin:0">${esc(t)}</div><b>${fmtEntero(v)}</b></div>`).join('') : '';
    const filtro = $('masFiltro').value, q = M.normalizar($('masBuscar').value || '');
    const vis = fl.filter(f => (filtro === 'todas' || f.estado === filtro) &&
      (!q || M.normalizar([f.empresa, f.cuit, f.archivo].concat(f.control.map(c => c.nombre)).join(' ')).includes(q)))
      .sort((a, b) => b.diferencias.length - a.diferencias.length || a.empresa.localeCompare(b.empresa));
    $('masTabla').innerHTML = !fl.length ? '' : `<table><thead><tr><th>Empresa</th><th>CUIT</th><th class="num">Firmantes</th><th class="num">Poderes</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>` +
      vis.map(f => `<tr><td><b>${esc(f.empresa)}</b><div class="sub" style="margin:0;font-size:12px">${esc(f.archivo)}</div></td><td>${esc(M.formatoCuit(f.cuit) || '')}</td>` +
        `<td class="num">${fmtEntero(f.firmantes)}</td><td class="num">${fmtEntero(f.poderes)}</td><td><span class="chip ${ESTADO_MAS[f.estado][0]}">${ESTADO_MAS[f.estado][1]}</span></td>` +
        `<td style="white-space:normal;max-width:560px;font-size:13px">${f.error ? esc(f.error) : ''}` +
        f.diferencias.map(d => { const k = masDifs.push(d) - 1; return `<div>✗ <b>${esc(d.firmante)}</b> · ${esc(d.punto)}: resumen "${esc(d.resumen)}" / poder "${esc(String(d.poder).slice(0, 160))}"${d.detalle ? ` <i>(${esc(d.detalle)})</i>` : ''} <a href="#" data-mas-aceptar="${k}" title="Esta diferencia en realidad está bien (validada): queda guardada como criterio y deja de marcarse en todas las empresas">Aceptar este criterio</a></div>`; }).join('') +
        (f.noIncluidos.length ? `<div class="sub" style="margin:0">En Complif y no en el resumen: ${esc(f.noIncluidos.join(', '))}</div>` : '') + '</td></tr>').join('') +
      (vis.length ? '' : '<tr><td colspan="6" class="sub">No hay empresas con ese filtro.</td></tr>') + '</tbody></table>';
  }
  // "Aceptar este criterio" en el chequeo masivo: se guarda igual que en el control individual y se aplica de inmediato a todas las empresas.
  $('masTabla').addEventListener('click', async e => {
    const a = e.target.closest('[data-mas-aceptar]');
    if (!a) return;
    e.preventDefault();
    const d = masDifs[Number(a.dataset.masAceptar)];
    if (!d) return;
    const fila = mas.filas.find(f => f.diferencias.includes(d)) || {};
    try {
      const c = { cuit: String(fila.cuit || '').replace(/\D/g, ''), razonSocial: fila.empresa || '', firmante: d.firmante, resumenFirmante: d.resumenTexto || '',
        punto: d.punto, resumen: d.resumen, poder: d.poder, detalle: d.detalle || '', comentario: 'Aceptado desde el chequeo masivo' };
      c.id = await almacen.guardarCriterioControl(c);
      criteriosCtrl.lista = [c].concat(criteriosCtrl.lista);
      const k = M.claveCriterio(d.punto, d.resumen, d.poder);
      mas.filas.forEach(f => {
        const antes = f.diferencias.length;
        f.diferencias = f.diferencias.filter(x => M.claveCriterio(x.punto, x.resumen, x.poder) !== k);
        if (antes !== f.diferencias.length && f.estado === 'dif' && !f.diferencias.length) f.estado = 'ok';
      });
      toast('Criterio guardado: ya no se marca en ninguna empresa');
      renderMasivo();
    } catch (err) { informar('No se pudo guardar el criterio', esc(err.message || err)); }
  });
  $('masFiltro').addEventListener('change', renderMasivo);
  $('masBuscar').addEventListener('input', renderMasivo);
  $('btnMasCancelar').addEventListener('click', () => { mas.cancelar = true; });
  // Carpeta elegida: solo los Excel del primer nivel (sin subcarpetas).
  $('btnMasCarpeta').addEventListener('click', () => $('archivoMasCarpeta').click());
  $('btnMasArchivos').addEventListener('click', () => $('archivoMasArchivos').click());
  $('archivoMasCarpeta').addEventListener('change', e => {
    const fs = [...e.target.files].filter(f => (f.webkitRelativePath || f.name).split('/').length <= 2);
    e.target.value = '';
    correrMasivo(fs.map(f => ({ nombre: f.name, modificado: f.lastModified || 0, creado: 0, archivo: async () => f })));
  });
  $('archivoMasArchivos').addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; correrMasivo(fs.map(f => ({ nombre: f.name, modificado: f.lastModified || 0, creado: 0, archivo: async () => f }))); });
  // SharePoint por un flujo de Power Automate: accion "listar" (Excel de la carpeta, sin subcarpetas) y "archivo" (contenido en base64).
  function cargarSp() {
    const f = datos().nocobisFlujo || {};
    if (document.activeElement !== $('spUrl')) $('spUrl').value = f.spUrl || '';
    if (document.activeElement !== $('spClave')) $('spClave').value = f.spClave || '';
  }
  $('detMasSp').addEventListener('toggle', () => { if ($('detMasSp').open) cargarSp(); });
  $('btnSpGuardar').addEventListener('click', async () => {
    try {
      await almacen.guardarNocobisFlujo(Object.assign({}, datos().nocobisFlujo, { spUrl: $('spUrl').value.trim(), spClave: $('spClave').value }));
      toast('Conexión con SharePoint guardada para todos los usuarios');
    } catch (e) { informar('No se pudo guardar', esc(e.message || e)); }
  });
  const base64ABlob = (b64, nombre) => { const bin = atob(String(b64).replace(/^data:[^,]*,/, '')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new File([u], nombre); };
  $('btnMasSp').addEventListener('click', async () => {
    const f = datos().nocobisFlujo || {};
    const con = { url: $('spUrl').value.trim() || f.spUrl || '', clave: $('spClave').value || f.spClave || '' };
    if (!con.url || !con.clave) { $('detMasSp').open = true; cargarSp(); $('masEstado').innerHTML = aviso('warn', 'Falta configurar la conexión con SharePoint (flujo de Power Automate): ver <code>powerautomate/SHAREPOINT.md</code>. Mientras tanto podés usar <b>Elegir carpeta</b> con la carpeta sincronizada con OneDrive.'); return; }
    $('masEstado').innerHTML = '<p class="sub">Listando la carpeta de SharePoint…</p>';
    try {
      const j = await llamarFlujo({ accion: 'listar' }, con);
      const items = (Array.isArray(j) ? j : j.archivos || j.value || []).filter(x => !(x.carpeta === true || x.IsFolder === true));
      const fecha = v => (v ? Date.parse(v) || 0 : 0);
      const lista = items.map(x => ({ nombre: x.nombre || x.Name || x.FileLeafRef || '', ruta: x.ruta || x.Path || x.FullPath || x.id || x.Id,
        creado: fecha(x.creado || x.Created), modificado: fecha(x.modificado || x.Modified) }))
        .filter(x => esResumen(x.nombre));
      if (!lista.length) { $('masEstado').innerHTML = aviso('warn', 'El flujo no devolvió archivos Excel en la carpeta.'); return; }
      correrMasivo(lista.map(x => ({ nombre: x.nombre, creado: x.creado, modificado: x.modificado, archivo: async () => {
        const r = await llamarFlujo({ accion: 'archivo', ruta: x.ruta }, con);
        const b64 = r.contenido || r.$content || (r.body && r.body.$content) || r;
        return base64ABlob(b64, x.nombre);
      } })));
    } catch (e) { $('masEstado').innerHTML = aviso('bad', 'No se pudo listar SharePoint: ' + esc(e.message || e)); }
  });
  // Reporte: hoja Empresas (listado global), Diferencias (una fila por punto que difiere) y Firmantes.
  $('btnMasExcel').addEventListener('click', async () => {
    try {
      await cargarLibreria('exceljs');
      const wb = new window.ExcelJS.Workbook();
      wb.creator = 'VALO - EPORTFOLIO';
      const hoja = (nombre, enc, filas, anchos) => {
        const ws = wb.addWorksheet(nombre);
        const e = ws.addRow(enc);
        e.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        e.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
        filas.forEach(f => ws.addRow(f));
        anchos.forEach((a, i) => { ws.getColumn(i + 1).width = a; });
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: enc.length } };
        ws.views = [{ state: 'frozen', ySplit: 1 }];
      };
      const fl = mas.filas.slice().sort((a, b) => a.empresa.localeCompare(b.empresa));
      const fch = t => (t ? new Date(t) : null);
      hoja('Empresas', ['Empresa', 'CUIT', 'Archivo', 'Creado', 'Modificado', 'Firmantes', 'Poderes en Complif', 'Estado', 'Diferencias', 'Firmantes sin poder', 'En Complif y no en el resumen', 'Observación'],
        fl.map(f => [f.empresa, M.formatoCuit(f.cuit) || '', f.archivo, fch(f.creado), fch(f.modificado), f.firmantes, f.poderes, ESTADO_MAS[f.estado][1], f.diferencias.length, f.sinPoder.join(', '), f.noIncluidos.join(', '), f.error]),
        [44, 16, 44, 12, 12, 10, 12, 22, 12, 36, 36, 50]);
      hoja('Diferencias', ['Empresa', 'CUIT', 'Firmante', 'CUIT/DNI firmante', 'Resumen (Excel)', 'Punto', 'Dice el resumen', 'Dice el poder', 'Detalle'],
        fl.filter(f => f.estado !== 'dup').flatMap(f => f.diferencias.map(d => [f.empresa, M.formatoCuit(f.cuit) || '', d.firmante, M.formatoCuit(d.ident) || d.ident || '', d.resumenTexto, d.punto, d.resumen, d.poder, d.detalle || ''])),
        [40, 16, 32, 16, 26, 16, 22, 60, 40]);
      hoja('Firmantes', ['Empresa', 'CUIT', 'Firmante', 'CUIT/DNI', 'Resumen (Excel)', 'Resultado', 'Puntos con diferencia'],
        fl.filter(f => f.estado !== 'dup').flatMap(f => f.control.map(c => [f.empresa, M.formatoCuit(f.cuit) || '', c.nombre, M.formatoCuit(c.ident) || c.ident || '', c.resumen,
          c.sinPoder ? 'Sin poder en Complif' : c.puntos.some(p => p.ok === false) ? 'Con diferencias' : 'Coincide', c.puntos.filter(p => p.ok === false).map(p => p.punto).join(', ')])),
        [40, 16, 32, 16, 26, 20, 30]);
      const buf = await wb.xlsx.writeBuffer();
      const hoy = new Date().toISOString().slice(0, 10);
      await descargar(`Chequeo_resumenes_poder_${hoy}.xlsx`, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), true);
    } catch (e) { informar('No se pudo exportar', esc(e.message || e)); }
  });

  // Firmantes de la planilla que traen el DNI en lugar del CUIT: el CUIT sale de la base de entes, por número de
  // ente o, si no, por el DNI.
  async function completarCuitFirmantes(firmantes) {
    const faltan = firmantes.filter(x => !x.cuit);
    if (!faltan.length || !almacen) return;
    try {
      if (typeof almacen.buscarEntes === 'function') {
        const porEnte = await almacen.buscarEntes(faltan.map(x => x.ente).filter(Boolean));
        faltan.forEach(x => {
          const e = porEnte[x.ente];
          const c = e && String(e.cuit || '').replace(/\D/g, '');
          if (c && c.length === 11 && (!x.dni || c.slice(2, 10) === String(x.dni).padStart(8, '0'))) { x.cuit = c; x.fuente = 'base de entes (ente ' + x.ente + ')'; }
        });
      }
      const resto = faltan.filter(x => !x.cuit && x.dni);
      if (resto.length && typeof almacen.buscarCuitPorDni === 'function') {
        const porDni = await almacen.buscarCuitPorDni(resto.map(x => x.dni));
        resto.forEach(x => { const c = porDni[x.dni] || porDni[String(x.dni).replace(/^0+/, '')]; if (c) { x.cuit = String(c).replace(/\D/g, ''); x.fuente = 'base de entes (DNI)'; } });
      }
    } catch (e) { /* sin base: queda el DNI */ }
  }

  // Ediciones por poder: escritura (por la fecha de emisión, entre las de la planilla), acta, tipo y CUIT de cada DNI.
  // Excepciones de revocatorias (por CUIT de la empresa), guardadas en la base para todos.
  const excepBast = { porCuit: null };
  async function cargarExcepcionesBast() {
    if (excepBast.porCuit) return;
    try { excepBast.porCuit = (almacen && typeof almacen.excepcionesBastanteo === 'function') ? await almacen.excepcionesBastanteo() : {}; }
    catch (e) { excepBast.porCuit = {}; }
  }
  // Criterios del control aceptados a mano ("esta diferencia está bien"): se guardan en la base (controlCriterios) y el skill
  // control-resumenes-review los lee para generalizar la regla.
  const criteriosCtrl = { lista: [], cargado: false };
  async function cargarCriteriosCtrl() {
    if (criteriosCtrl.cargado) return;
    try { criteriosCtrl.lista = (almacen && typeof almacen.criteriosControl === 'function') ? await almacen.criteriosControl() : []; criteriosCtrl.cargado = true; }
    catch (e) { criteriosCtrl.lista = []; }
  }
  const cuitEmpresaBast = poderes => String((bast.cliente && bast.cliente.cuit) || ((poderes || []).find(p => /\d{11}/.test(String(p.cuit_empresa || '').replace(/\D/g, ''))) || {}).cuit_empresa || '').replace(/\D/g, '');
  async function cambiarExcepcionRev(clave, ignorar) {
    const cuit = cuitEmpresaBast(bast.poderesTodos);
    if (!cuit) return toast('No se sabe el CUIT de la empresa: cargá la planilla del cliente');
    await cargarExcepcionesBast();
    const l = new Set(excepBast.porCuit[cuit] || []);
    if (ignorar) l.add(clave); else l.delete(clave);
    excepBast.porCuit[cuit] = [...l];
    if (!excepBast.porCuit[cuit].length) delete excepBast.porCuit[cuit];
    try { await almacen.guardarExcepcionesBastanteo(excepBast.porCuit); toast(ignorar ? 'Revocatoria ignorada para esta empresa (queda guardado)' : 'Revocatoria aplicada de nuevo'); }
    catch (e) { toast('Se aplica en esta sesión; no se pudo guardar: ' + (e.message || e)); }
    prepararBastanteo();
  }
  $('bastEstado').addEventListener('click', e => {
    const b = e.target.closest('[data-rev-ignorar], [data-rev-aplicar]');
    if (!b) return;
    if (b.dataset.revIgnorar != null) {
      if (!confirm('¿Ignorar la revocatoria de este poder para esta empresa? Los poderes que anulaba vuelven a usarse en el bastanteo (y en el chequeo masivo).')) return;
      cambiarExcepcionRev(b.dataset.revIgnorar, true);
    } else cambiarExcepcionRev(b.dataset.revAplicar, false);
  });

  async function prepararBastanteo() {
    // Primero las excepciones (puede tardar): el estado del bastanteo se lee después, ya actualizado.
    await cargarExcepcionesBast(); await cargarCriteriosCtrl(); await cargarAjustesCompartidos();
    // Se toman todos los poderes del PDF (sin filtrar por la empresa de la planilla).
    let todos = bast.poderesTodos || [];
    bast.avisoPresidente = '';
    const pp = !todos.length && bast.poderPresidente;
    if (pp) {
      const firmantes = bast.cliente && bast.cliente.firmantes;
      const quien = `<b>${esc(pp.presidente.nombre_completo)}</b> (DNI ${esc(pp.presidente.dni)}, ${esc(pp.usos[0].descripcion.split(' según')[0])})`;
      if (!firmantes) bast.avisoPresidente = aviso('warn', `El PDF no tiene "Acreditación de Poderes". El presidente del acta, ${quien}, recibe todas las facultades si figura en la planilla del cliente: cargá el Excel.`);
      else if (M.firmanteDe(pp.presidente, firmantes)) {
        todos = [pp];
        bast.avisoPresidente = aviso('warn', `El PDF no tiene "Acreditación de Poderes": se toma al presidente del acta de designación (${esc(pp.fecha_emision || 's/f')}), ${quien}, que está en la planilla como apoderado, con <b>todas las facultades</b> y firma individual. Revisalo antes de usar el JSON.`);
      } else bast.avisoPresidente = aviso('bad', `El PDF no tiene "Acreditación de Poderes" y el presidente del acta, ${quien}, no figura en la planilla del cliente: no se arma el bastanteo.`);
    }
    // Revocatorias: los poderes anteriores a uno que revoca quedan anulados (salvo las excepciones cargadas a mano).
    const rv = M.aplicarRevocatorias(todos, { ignorar: excepBast.porCuit[cuitEmpresaBast(todos)] || [] });
    bast.revocan = rv.revocan || [];
    bast.ignorados = rv.ignorados || [];
    bast.anulados = rv.anulados;
    bast.quitados = rv.quitados || [];
    bast.avisosRev = rv.avisos || [];
    // Firmante "D" en el resumen = presidente con todas las facultades (si no está en ningún poder).
    const dd = M.poderesFirmantesD(bast.cliente, rv.vigentes, bast.actas);
    dd.forEach((p, i) => { p._k = 'firmanteD' + i; });
    bast.firmantesD = dd;
    bast.poderes = rv.vigentes.concat(dd);
    bast.otrosPoderes = [];
    bast.edPorPoder = bast.edPorPoder || {};
    if (!bast.poderes.length) { bast.ediciones = []; renderBastanteo(); return; }
    const esc_ = (bast.cliente && bast.cliente.escrituras) || [];
    bast.ediciones = bast.poderes.map(p => {
      const prev = bast.edPorPoder[p._k] || {};
      const candidatas = esc_.filter(e => e.fecha === p.fecha_emision);
      const ed = Object.assign({ deed_number: p.deed_number || '', board_resolution_power_attorney: p.board_resolution_power_attorney || '',
        power_attorney_type: p.power_attorney_type || 'Poder Especial para Operaciones Bancarias', cuits: {}, facultades: [], usosExtra: leerUsosExtra(p) }, prev, { candidatas });
      ed.facultades = usosDe(p, ed).map((u, n) => (prev.facultades || [])[n] || {});
      // Si con esa fecha hay varias escrituras se propone la última (en la planilla, la del poder va después del acta).
      if (!ed.deed_number && candidatas.length) ed.deed_number = candidatas[candidatas.length - 1].numero;
      bast.edPorPoder[p._k] = ed;
      return ed;
    });
    // CUIT de los DNI que la planilla no trae con CUIT: base de entes.
    const dnisSinPoder = bast.cliente ? M.firmantesSinPoder(bast.poderes, bast.cliente.firmantes).filter(f => !f.cuit && f.dni).map(f => String(f.dni).replace(/\D/g, '')) : [];
    const dnis = [...new Set(bast.poderes.flatMap(p => [p.otorgante.dni].concat(p.apoderados.map(a => a.dni))).concat(dnisSinPoder).filter(Boolean))]
      .filter(d => !M.cuitPorDni(d, bast.cliente && bast.cliente.firmantes) && !(d in bast.cuitsBase));
    if (dnis.length && almacen && typeof almacen.buscarCuitPorDni === 'function') {
      try { Object.assign(bast.cuitsBase, await almacen.buscarCuitPorDni(dnis)); } catch (e) { /* sin base: queda el DNI */ }
    }
    dnis.forEach(d => { if (!(d in bast.cuitsBase)) bast.cuitsBase[d] = ''; });
    renderBastanteo();
    buscarCuilesFaltantes();
  }

  // Búsqueda selectiva en Complif: solo los apoderados que quedan en el JSON sin CUIT/CUIL (con el DNI), un pedido por
  // DNI con el tipo "Dorso de DNI" y el CUIL que contiene ese DNI. Cada DNI se busca una sola vez.
  const cuilBuscado = new Set();
  async function buscarCuilesFaltantes() {
    if (!bast.poderes.length || !hayComplif()) return;
    const sinCuit = bast.cliente ? M.firmantesSinPoder(bast.poderes, bast.cliente.firmantes).filter(f => !f.cuit && f.dni && !bast.cuitsBase[String(f.dni).replace(/\D/g, '')]).map(f => String(f.dni).replace(/\D/g, '')) : [];
    const faltan = [...new Set(jsonV1().apoderados.map(a => String(a.cuitCuil || '').replace(/\D/g, '')).concat(sinCuit).filter(d => d && d.length <= 8 && !cuilBuscado.has(d)))];
    if (!faltan.length) return;
    faltan.forEach(d => cuilBuscado.add(d));
    await cuilesDeComplif(faltan);
    if (faltan.some(d => bast.cuitsBase[d])) renderBastanteo();
  }
  // Un pedido a Complif por DNI (de a 4): documentos "Dorso de DNI" cuyo CUIL contiene el DNI.
  async function cuilesDeComplif(dnis) {
    for (let i = 0; i < dnis.length; i += 4) await Promise.all(dnis.slice(i, i + 4).map(async d => {
      const d8 = String(d).replace(/\D/g, '').padStart(8, '0');
      try {
        const c = M.cuilDeDorsoDni(listaComplif(await complifGet(`/api/documents/v1/organization?type=eq.Dorso%20de%20DNI&raw_ocr_data->>tax_id_number=like.*${d8}*`)), d);
        if (c) { bast.cuitsBase[d] = c; bast.fuenteCuit[d] = 'Complif (dorso del DNI)'; }
      } catch (e) { /* sin Complif: queda sin CUIT */ }
    }));
  }
  function cuitDe(i, dni) {
    const ed = bast.ediciones[i] || {};
    if (ed.cuits && ed.cuits[dni]) return { cuit: ed.cuits[dni], fuente: 'cargado' };
    const c = M.cuitPorDni(dni, bast.cliente && bast.cliente.firmantes);
    if (c) return { cuit: c, fuente: 'planilla' };
    if (bast.cuitsBase[dni]) return { cuit: bast.cuitsBase[dni], fuente: bast.fuenteCuit[dni] || 'base de entes' };
    return { cuit: '', fuente: '' };
  }
  // Usos de firma que Complif no extrajo y se agregaron a mano (por poder): se guardan en este navegador por empresa y poder.
  const claveUsosExtra = p => `valo.usosExtra.${String((bast.cliente && bast.cliente.cuit) || p.cuit_empresa || '').replace(/\D/g, '')}.${p.deed_number || ''}.${p.fecha_emision || ''}`;
  const leerUsosExtra = p => { try { return JSON.parse(localStorage.getItem(claveUsosExtra(p)) || '[]'); } catch (e) { return []; } };
  const guardarUsosExtra = (p, l) => { try { localStorage.setItem(claveUsosExtra(p), JSON.stringify(l)); } catch (e) { /* sin almacenamiento */ } };
  const claveDePoder = p => `${p.deed_number || ''}|${p.fecha_emision || ''}`;
  // Usos manuales del poder + los agregados desde el chat (ajuste "uso_agregar"): llegan al generador, a la vista y a los dos controles.
  const usosDe = (p, ed) => M.usosConManuales(p.usos, ((ed && ed.usosExtra) || []).concat(M.usosDeAjustes(typeof ajustesGuardados === 'function' ? ajustesGuardados() : [], claveDePoder(p))));
  // Con un JSON del sistema cargado ("Comparar con JSON…") y la casilla tildada, solo van las personas que ya están en ese JSON (por DNI).
  function soloSistema() {
    const caja = $('bastSoloSistema');
    if (!caja || !caja.checked || !bastAnRef) return null;
    return new Set(bastAnRef.json.apoderados.map(x => M.dniDeCuit(x.cuitCuil != null ? x.cuitCuil : x.numero_de_identificacion)).filter(Boolean));
  }
  function jsonDe(i, todosApoderados = false) {
    const ed = bast.ediciones[i];
    const cuits = {};
    const p = bast.poderes[i];
    const firmantes = bast.cliente && bast.cliente.firmantes;
    // CUIT cargado a mano; si no, el de la planilla (lo resuelve jsonPoder); si no, el de la base de entes.
    [p.otorgante].concat(p.apoderados).forEach(x => {
      const d = x.dni;
      if ((ed.cuits || {})[d]) cuits[d] = ed.cuits[d];
      else if (!M.cuitPorDni(d, firmantes) && bast.cuitsBase[d]) cuits[d] = bast.cuitsBase[d];
    });
    return M.jsonPoder(Object.assign({}, p, { usos: usosDe(p, ed) }), bast.cliente, Object.assign({}, ed, { cuits, todosApoderados, soloDnis: soloSistema() }));
  }

  function renderBastanteo() {
    const hay = bast.poderes.length > 0;
    $('bastAcciones').classList.toggle('oculto', !hay);
    let estado = '';
    estado += bast.avisoPresidente || '';
    if ((bast.firmantesD || []).length) estado += aviso('warn', `<b>Presidente:</b> ${bast.firmantesD.map(p => esc(p.presidente.nombre_completo) + ' (grupo ' + esc(p.presidente.grupo) + ')').join(', ')} no está en los poderes; por el acta de directorio o el resumen ("D" / "Presidente") se lo toma como presidente con <b>todas las facultades</b> y firma individual.`);
    if ((bast.anulados || []).length) estado += aviso('warn', `<b>${bast.anulados.length} poder${bast.anulados.length > 1 ? 'es anulados' : ' anulado'} por ${bast.anulados.every(a => a.vencido) ? 'vencimiento' : bast.anulados.some(a => a.vencido) ? 'revocatoria o vencimiento' : 'revocatoria'}:</b> ` +
      bast.anulados.map(a => `${esc(a.poder.fecha_emision || 's/f')}${a.poder.deed_number ? ' (esc. ' + esc(a.poder.deed_number) + ')' : ''} — ${esc(a.motivo)}`).join(' · ') + '. No se usan en el bastanteo.');
    // Revocatorias que se pueden ignorar a mano (excepción: Complif marcó como revocatorio un poder que no lo es).
    const descPoder = p => `${esc(p.fecha_emision || 's/f')}${p.deed_number ? ' (esc. ' + esc(p.deed_number) + ')' : ''}`;
    const efecto = (bast.revocan || []).map(r => ({ r, an: (bast.anulados || []).filter(a => a.revocante === r).length, qu: (bast.quitados || []).filter(q => q.revocante === r).length })).filter(x => x.an || x.qu);
    if (efecto.length || (bast.ignorados || []).length) estado += `<div class="aviso warn"><b>Excepciones de revocatoria</b> (si Complif categorizó mal un poder):` +
      efecto.map(x => `<div style="margin-top:4px">El poder del ${descPoder(x.r)} revoca: ${x.an ? x.an + ' poder' + (x.an > 1 ? 'es anulados' : ' anulado') : ''}${x.an && x.qu ? ', ' : ''}${x.qu ? x.qu + ' apoderado' + (x.qu > 1 ? 's quitados' : ' quitado') : ''}. ` +
        `<button class="btn" type="button" data-rev-ignorar="${esc(M.claveRevocatoria(x.r))}" data-escribe>Ignorar esta revocatoria</button></div>`).join('') +
      (bast.ignorados || []).map(p => `<div style="margin-top:4px"><span class="chip gris">excepción</span> La revocatoria del poder del ${descPoder(p)} está ignorada para esta empresa. ` +
        `<button class="btn" type="button" data-rev-aplicar="${esc(M.claveRevocatoria(p))}" data-escribe>Volver a aplicarla</button></div>`).join('') + '</div>';
    (bast.avisosRev || []).forEach(a => { estado += aviso('warn', `<b>Revocatoria sin apoderados:</b> el poder del ${esc(a.poder.fecha_emision || 's/f')}${a.poder.deed_number ? ' (esc. ' + esc(a.poder.deed_number) + ')' : ''} ${esc(a.motivo)}.`); });
    if (hay && !bast.cliente) estado += aviso('warn', 'Falta la planilla del cliente: sin ella no se completan los CUIT de los firmantes ni la escritura, y se muestran todas las personas del PDF.');
    const otros = bast.otrosPoderes || [];
    if (otros.length) estado += aviso(hay ? 'ok' : 'warn', `${hay ? '' : '<b>Ningún poder del PDF es de la empresa de la planilla</b> (CUIT ' + esc(M.formatoCuit(bast.cliente.cuit)) + '). '}` +
      `Se ${otros.length === 1 ? 'deja afuera 1 poder' : 'dejan afuera ' + otros.length + ' poderes'} de otra empresa: ` +
      otros.map(p => `${esc(p.razon_social || '—')} (CUIT ${esc(M.formatoCuit(p.cuit_empresa) || 'sin dato')}, ${esc(p.fecha_emision || '')})`).join(' · '));
    const sp = hay ? sinPoder() : [];
    if (sp.length) estado += aviso('warn', `<b>${sp.length} firmante${sp.length > 1 ? 's' : ''} de la planilla sin poder en el PDF.</b> Quedan cargados en el JSON único, sin grupo y con una advertencia. Revisá si falta el poder.`) +
      `<div class="tabla-caja" style="margin-bottom:10px"><table><thead><tr><th>Nombre</th><th>CUIT</th><th>Situación</th><th>Documentos onboardeados</th></tr></thead><tbody>` +
      sp.map(f => { const rev = M.revocacionDe(f, { anulados: bast.anulados, quitados: bast.quitados });
        return `<tr><td>${esc(f.nombre)}</td><td>${f.cuit ? esc(M.formatoCuit(f.cuit)) + (f.cuitFuente ? ` <span class="chip gris">${esc(f.cuitFuente)}</span>` : '') : 'DNI ' + esc(f.dni) + ' (sin CUIT)'}</td><td>${rev ? `<span class="chip bad">revocado</span> <span style="white-space:normal">${esc(rev)}</span>` : '<span class="chip warn">en la planilla, sin poder</span>'}</td><td style="white-space:normal">${f.onboarding ? `<span class="chip ok">${esc(f.onboarding.documento)}</span> ${esc(f.onboarding.rol || 'sin cargo')}${f.onboarding.dni ? ' · DNI ' + esc(f.onboarding.dni) : ''}${f.onboarding.fecha ? ' · ' + esc(f.onboarding.fecha) : ''}` : '<span class="chip gris">no figura en actas ni estatuto</span>'}</td></tr>`; }).join('') + '</tbody></table></div>';
    $('bastEstado').innerHTML = estado;
    renderBastUnico();
    renderV1Avisos();
    renderControlResumen();
    $('bastPoderes').innerHTML = bast.poderes.map((p, i) => {
      const ed = bast.ediciones[i] || {};
      const j = jsonDe(i);
      const firmantes = bast.cliente && bast.cliente.firmantes && bast.cliente.firmantes.length ? bast.cliente.firmantes : null;
      // Con planilla, los apoderados del PDF que no están en ella no se muestran ni van al JSON.
      const apod = firmantes ? p.apoderados.filter(a => M.firmanteDe(a, firmantes)) : p.apoderados;
      const fuera = firmantes ? p.apoderados.filter(a => !M.firmanteDe(a, firmantes)) : [];
      const personas = [['Otorgante', p.otorgante]].concat(apod.map(a => ['Apoderado', a]));
      const filaPersona = ([rol, x]) => {
        const f = rol === 'Apoderado' && firmantes ? M.firmanteDe(x, firmantes) : null;
        const cuitPlanilla = f && !(bast.ediciones[i].cuits || {})[x.dni] ? String(f.cuit || '').replace(/\D/g, '') : '';
        const ajeno = !!cuitPlanilla && !M.cuitCoincideConDni(cuitPlanilla, x.dni);   // CUIT de la planilla que no contiene el DNI
        const c = f && !(bast.ediciones[i].cuits || {})[x.dni] && !ajeno ? { cuit: cuitPlanilla, fuente: f.fuente || 'planilla' } : cuitDe(i, x.dni);
        // Categoría (grupo) de la persona: la que trae el poder y la que dice la planilla del cliente (observaciones, ej. "A INDIVIDUAL").
        const gPoder = rol === 'Apoderado' ? String(x.grupo || '').replace(/^\s*(grupo|clase)\s+/i, '').trim().toUpperCase() : '';
        const gPlanilla = f && f.uso && f.uso.grupo ? f.uso.grupo : '';
        const celdaGrupo = (g, tit) => g ? `<span class="chip ok" title="${esc(tit)}">${esc(g)}</span>` : '<span class="sub" style="margin:0">—</span>';
        const celdasGrupo = rol === 'Otorgante' ? '<td class="sub">—</td><td class="sub">—</td>'
          : `<td>${celdaGrupo(gPoder, 'Grupo que trae el poder')}</td><td>${celdaGrupo(gPlanilla, f ? 'Observaciones de la planilla: ' + (f.observacion || '') : '')}${gPoder && gPlanilla && gPoder !== gPlanilla ? ' <span class="chip warn" title="El poder y la planilla ponen letras distintas">difieren</span>' : ''}</td>`;
        return `<tr><td>${rol}</td><td>${esc(x.nombre_completo)}</td><td>${esc(x.dni)}</td>${celdasGrupo}` +
          `<td><input data-bast-cuit="${i}" data-dni="${esc(x.dni)}" value="${esc(c.cuit)}" placeholder="CUIT (11 dígitos)" inputmode="numeric" style="max-width:150px"></td>` +
          `<td>${ajeno ? `<span class="chip bad" title="El CUIT de la planilla (${esc(cuitPlanilla)}) no contiene el DNI ${esc(x.dni)}: es de otra persona. No se usa.">CUIT de la planilla no coincide con el DNI</span> ` : ''}${c.cuit ? `<span class="chip ok">${esc(c.fuente)}</span>` : '<span class="chip warn">sin CUIT: va el DNI</span>'}</td></tr>`;
      };
      const usos = usosDe(p, ed).map((u, n) => {
        const fac = j.estructuras_de_firma[n].facultades;
        const celdas = M.BASTANTEO_CLAVES.map(k => {
          const cat = nombreCatalogo[k], nombre = cat ? cat[1] : M.BASTANTEO_EXTRA[k] || k;
          const fuente = (ed.facultades[n] || {})[k] !== undefined ? 'man' : k in u.facultades ? 'pdf' : bast.cliente && bast.cliente.marcas[k] ? 'xls' : 'nd';
          const tit = { man: 'cambiado a mano', pdf: 'del PDF', xls: 'de las marcas X de la planilla', nd: 'sin dato en el PDF ni en la planilla' }[fuente];
          return `<label class="check" title="${esc(tit)}" style="justify-content:flex-start;${fuente === 'nd' ? 'opacity:.7;' : ''}${fuente === 'xls' ? 'border-color:var(--warn);' : ''}${fuente === 'man' ? 'border-color:var(--accent);' : ''}">` +
            `<input type="checkbox" style="flex:none" data-bast-fac="${i}" data-uso="${n}" data-clave="${k}" ${fac[k] ? 'checked' : ''}> <span><b style="font-size:11px">${esc(cat ? cat[0] : '—')}</b> ${esc(nombre)}</span></label>`;
        }).join('');
        const si = Object.values(fac).filter(Boolean).length;
        return `<h3>Uso de firma ${n} · ${esc(u.tipo || '—')} · ${esc(u.descripcion || '')}${u.manual ? ' <span class="chip warn">agregado a mano</span>' : ''}</h3>` +
          (u.limitaciones ? `<p class="sub" style="margin:0 0 8px">Limitaciones: ${esc(u.limitaciones)}</p>` : '') +
          `<p class="sub" style="margin:0 0 6px">${si} de ${M.BASTANTEO_CLAVES.length} facultades habilitadas. Borde normal = del PDF · <span style="color:var(--warn)">ámbar</span> = de la planilla · tenue = sin dato (va "no") · <span style="color:var(--accent)">rojo</span> = cambiado a mano.</p>` +
          `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:6px">${celdas}</div>`;
      }).join('');
      const opcEsc = (ed.candidatas || []).map(e => e.numero);
      return `<div class="card">
        <h2>${esc(p.razon_social || 'Poder ' + (i + 1))}</h2>
        <p class="sub">CUIT ${esc(M.formatoCuit(p.cuit_empresa) || '—')} · emitido el ${esc(p.fecha_emision || '—')}</p>
        <div class="grid">
          <label class="campo">Escritura Nº <input data-bast-campo="deed_number" data-i="${i}" value="${esc(ed.deed_number || '')}" list="bastEsc${i}">
            <datalist id="bastEsc${i}">${opcEsc.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
            <span class="ayuda">${opcEsc.length > 1 ? `En la planilla hay ${opcEsc.length} escrituras con esa fecha: ${esc(opcEsc.join(', '))}` : opcEsc.length ? 'Tomada de la planilla (misma fecha)' : 'No está en la planilla: cargala'}</span></label>
          <label class="campo">Acta de directorio (poder) <input data-bast-campo="board_resolution_power_attorney" data-i="${i}" value="${esc(ed.board_resolution_power_attorney || '')}"></label>
          <label class="campo">Tipo de poder <input data-bast-campo="power_attorney_type" data-i="${i}" value="${esc(ed.power_attorney_type || '')}"></label>
        </div>
        <h3>Personas</h3>
        <div class="tabla-caja"><table><thead><tr><th>Rol</th><th>Nombre</th><th>DNI</th><th>Grupo en el poder</th><th>Grupo en la planilla</th><th>CUIT (número de identificación)</th><th>Origen</th></tr></thead><tbody>${personas.map(filaPersona).join('')}</tbody></table></div>
        ${!apod.length && p.apoderados.length ? aviso('warn', 'Ningún apoderado de este poder está en la planilla del cliente.') : ''}
        ${fuera.length ? `<p class="sub" style="margin:6px 0 0">No se incluyen (están en el PDF pero no en la planilla): ${esc(fuera.map(a => a.nombre_completo).join(', '))}</p>` : ''}
        ${usos}
        <details style="margin:8px 0"><summary><b>Agregar un uso de firma que Complif no extrajo</b>${(ed.usosExtra || []).length ? ` (${ed.usosExtra.length} agregado${ed.usosExtra.length > 1 ? 's' : ''})` : ''}</summary>
          <p class="sub" style="margin:6px 0">Si el poder dice una combinación que la extracción de Complif no trae (por ejemplo "D con otro de la Clase D hasta $1.100.000.000"), cargala acá. Reemplaza al uso que ya tuviera esas mismas combinaciones (por ejemplo el heredado de un poder anterior). Se guarda en este navegador para esta empresa y poder.</p>
          <div class="grid">
            <label class="campo">Combinación(es) <input id="bastUsoComb${i}" placeholder="ej. D+D  o  B+B; B+D"></label>
            <label class="campo">Texto del límite o condición del poder <input id="bastUsoLim${i}" placeholder="ej. Un Apoderado Clase D con otro Clase D hasta $1.100.000.000"></label>
            <label class="campo">Facultades como en el uso <select id="bastUsoCopia${i}">${usosDe(p, ed).map((u, n) => `<option value="${n}">${n} · ${esc(String(u.descripcion || u.tipo || '').slice(0, 50))}</option>`).join('')}</select></label>
          </div>
          <button class="btn" type="button" data-bast-uso-agregar="${i}">Agregar uso de firma</button>
          ${(ed.usosExtra || []).map((x, k) => `<div class="sub" style="margin:6px 0">${esc(x.combinaciones)} · ${esc(x.limitaciones || 'sin texto de límite')} <button class="btn chico" type="button" data-bast-uso-quitar="${i}|${k}">Quitar</button></div>`).join('')}
        </details>
        <div class="acciones">
          <button class="btn primario" type="button" data-bast-bajar="${i}">Descargar JSON</button>
          <button class="btn" type="button" data-bast-ver="${i}">Ver JSON</button>
        </div>
        <pre class="codigo oculto" id="bastJson${i}"></pre>
      </div>`;
    }).join('');
  }
  $('bastPoderes').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.bastCuit != null) {
      const i = Number(t.dataset.bastCuit), d = t.value.replace(/\D/g, '');
      if (d && d.length !== 11) { toast('El CUIT tiene que tener 11 dígitos'); return; }
      bast.ediciones[i].cuits[t.dataset.dni] = d;
      renderBastanteo();
    } else if (t.dataset.bastCampo) {
      bast.ediciones[Number(t.dataset.i)][t.dataset.bastCampo] = t.value.trim();
    } else if (t.dataset.bastFac != null) {
      const ed = bast.ediciones[Number(t.dataset.bastFac)];
      ed.facultades[Number(t.dataset.uso)][t.dataset.clave] = t.checked;
      renderBastanteo();
    }
  });
  const nombreJsonPoder = (i, j) => `PODER_${String(j.razon_social || 'poder').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50)}${j.deed_number ? '_esc' + j.deed_number : ''}.json`;
  $('bastPoderes').addEventListener('click', e => {
    const ag = e.target.closest('[data-bast-uso-agregar]'), qu = e.target.closest('[data-bast-uso-quitar]');
    if (ag) {
      const i = Number(ag.dataset.bastUsoAgregar), p = bast.poderes[i], ed = bast.ediciones[i];
      const comb = $('bastUsoComb' + i).value, lim = $('bastUsoLim' + i).value, copia = Number($('bastUsoCopia' + i).value) || 0;
      if (!M.usoManual({ combinaciones: comb })) { toast('Escribí la combinación, por ejemplo D+D'); return; }
      const base = usosDe(p, ed)[copia];
      ed.usosExtra = (ed.usosExtra || []).concat([{ combinaciones: comb.trim(), limitaciones: lim.trim(), facultades: Object.assign({}, (base && base.facultades) || {}) }]);
      guardarUsosExtra(p, ed.usosExtra);
      ed.facultades = usosDe(p, ed).map(() => ({}));
      toast('Uso de firma agregado');
      renderBastanteo();
      return;
    }
    if (qu) {
      const [i, k] = qu.dataset.bastUsoQuitar.split('|').map(Number), p = bast.poderes[i], ed = bast.ediciones[i];
      ed.usosExtra = (ed.usosExtra || []).filter((_, n) => n !== k);
      guardarUsosExtra(p, ed.usosExtra);
      ed.facultades = usosDe(p, ed).map(() => ({}));
      renderBastanteo();
      return;
    }
    const b = e.target.closest('[data-bast-bajar]'), v = e.target.closest('[data-bast-ver]');
    if (b) { const i = Number(b.dataset.bastBajar), j = jsonDe(i); descargar(nombreJsonPoder(i, j), JSON.stringify(j, null, 2), true); }
    if (v) { const i = Number(v.dataset.bastVer), pre = $('bastJson' + i); pre.textContent = JSON.stringify(jsonDe(i), null, 2); pre.classList.toggle('oculto'); }
  });
  // Un solo JSON con todos los poderes, agrupando apoderados por tipo de firma y facultades.
  // El CUIT que la planilla no trae (solo DNI) se completa con la base de entes o el dorso del DNI de Complif (mismas fuentes que los apoderados).
  const sinPoder = () => (bast.cliente ? M.firmantesSinPoder(bast.poderes, bast.cliente.firmantes).filter(f => !f.revocado).map(f => {
    const d = String(f.dni || '').replace(/\D/g, ''), c = !f.cuit && d ? (bast.cuitsBase[d] || '') : '';
    return Object.assign({}, f, { onboarding: M.datosOnboarding(f, bast.actas) }, c ? { cuit: c, cuitFuente: bast.fuenteCuit[d] || 'base de entes' } : {});
  }).filter(f => { const s = soloSistema(); return !s || s.has(M.dniDeCuit(f.cuit || f.dni)); }) : []);
  function jsonUnico(todosApoderados = false) { return M.jsonBastanteoUnico(bast.poderes.map((p, i) => jsonDe(i, todosApoderados)), bast.cliente && Object.assign({}, bast.cliente, { sinPoder: sinPoder() })); }
  // Control del resumen (Excel) contra los poderes, firmante por firmante: uso de firma, grupo, conjuntas y límite.
  let ctrlPuntos = [];
  function renderControlResumen() {
    if (!bast.poderes.length || !bast.cliente || !bast.cliente.firmantes.length) { $('bastControl').innerHTML = ''; return; }
    const filas = M.aplicarAjustesControlResumen(M.controlResumen(jsonUnico(), Object.assign({}, M.clienteConEquivalencias(bast.cliente, ajustesGuardados()), { otrosApoderados: bast.poderes.flatMap(p => p.apoderados || []), jsonsPoderes: bast.poderes.map((p, i) => jsonDe(i)) }), bast.actas, { anulados: bast.anulados, quitados: bast.quitados }, criteriosCtrl.lista), ajustesGuardados());
    ctrlPuntos = [];
    const marca = ok => (ok === true ? '<b style="color:var(--ok)">✓</b>' : ok === false ? '<b style="color:var(--bad)">✗</b>' : '<span class="sub">—</span>');
    const conDif = filas.filter(f => f.puntos.some(p => p.ok === false));
    const orden = conDif.concat(filas.filter(f => !conDif.includes(f)));
    $('bastControl').innerHTML = `<h3>Control del resumen contra los poderes <button class="btn chico" type="button" data-ctrl-diag title="Copia un resumen técnico (poderes, usos de firma, ajustes y diferencias) para pegarlo en el chat con Claude Code">Copiar diagnóstico</button></h3>` +
      aviso(conDif.length ? 'warn' : 'ok', conDif.length ? `<b>${conDif.length} de ${filas.length} firmantes con diferencias.</b> ✓ = el resumen y el poder coinciden · ✗ = difieren.` : `Los ${filas.length} firmantes del resumen coinciden con los poderes.`) +
      `<div class="tabla-caja"><table><thead><tr><th>Firmante</th><th>Resumen (Excel)</th><th>Punto</th><th></th><th>Dice el resumen</th><th>Dice el poder</th></tr></thead><tbody>` +
      orden.map(f => f.puntos.map((p, i) => { const k = ctrlPuntos.push({ f, p }) - 1; return `<tr>${i ? '' : `<td rowspan="${f.puntos.length}"><b>${esc(f.nombre)}</b><div class="sub" style="margin:0">${esc(M.formatoCuit(f.ident) || '')}</div></td><td rowspan="${f.puntos.length}">${esc(f.resumen || '—')}</td>`}` +
        `<td>${esc(p.punto)}</td><td>${marca(p.ok)}</td><td>${esc(p.resumen)}</td><td style="white-space:normal;max-width:420px">${esc(p.poder)}${p.detalle ? `<div style="color:${p.criterio ? 'var(--muted)' : 'var(--bad)'};font-size:12px">${esc(p.detalle)}</div>` : ''}` +
        (p.ok === false ? `<div><a href="#" data-ctrl-aceptar="${k}" title="Esta diferencia en realidad está bien: queda guardada como criterio para el skill">Aceptar este criterio</a></div>` : '') +
        (p.criterio ? `<div><a href="#" data-ctrl-quitar="${esc(String(p.criterio))}">Quitar el criterio</a></div>` : '') + '</td></tr>'; }).join('')).join('') +
      '</tbody></table></div>' +
      `<label class="campo" style="margin:8px 0 0">Comentario para el criterio que aceptes (opcional: por qué está bien) <input id="ctrlCriterioComentario" placeholder="ej. no hay firma individual en el poder: vale la conjunta"></label>`;
    $('bastControl').innerHTML += controlPorFacultadHtml();
  }
  // Control por facultad: lo que el resumen dice de cada facultad (bloques "PRÉSTAMOS: B+B; B+C H/ USD …") contra las reglas del bastanteo.
  function controlPorFacultadHtml() {
    let bloques = [];
    try { bloques = M.controlPorFacultad(jsonV1(), bast.cliente); } catch (err) { return ''; }
    if (!bloques.length) return '';
    const marca = ok => (ok ? '<b style="color:var(--ok)">✓</b>' : '<b style="color:var(--bad)">✗</b>');
    const dif = bloques.reduce((n, b) => n + b.filas.filter(f => !f.ok).length, 0);
    const cot = bast.cliente.facultades.cotizacion;
    return `<h3>Control por facultad</h3>` +
      aviso(dif ? 'warn' : 'ok', dif ? `<b>${dif} diferencias entre lo que dice el resumen para cada facultad y las reglas del bastanteo.</b>` : 'Cada facultad del resumen coincide con las reglas del bastanteo.') +
      `<div class="sub" style="margin:4px 0">Los límites en dólares se comparan tal cual${cot ? `; si una regla está en pesos se convierte con la cotización del resumen ($ ${cot.toLocaleString('es-AR')})` : ''}.</div>` +
      `<div class="tabla-caja"><table><thead><tr><th>Facultad</th><th></th><th>Dice el resumen</th><th>Tiene el bastanteo</th></tr></thead><tbody>` +
      bloques.map(b => b.filas.map((f, i) => `<tr>${i ? '' : `<td rowspan="${b.filas.length}" style="white-space:normal;max-width:240px"><b>${esc(b.facultad.length > 70 ? b.facultad.slice(0, 70) + '…' : b.facultad)}</b><div class="sub" style="margin:0">${esc(b.circuitos.join(', '))}</div></td>`}<td>${marca(f.ok)}</td><td>${esc(f.excel)}</td>` +
        `<td style="white-space:normal;max-width:480px">${esc(f.bastanteo)}${f.detalle ? `<div style="color:var(--bad);font-size:12px">${esc(f.detalle)}</div>` : ''}</td></tr>`).join('')).join('') +
      '</tbody></table></div>';
  }

  // Resumen técnico del estado del bastanteo (sin facultades ni textos largos) para diagnosticar diferencias del control.
  function diagnosticoBastanteo() {
    const resumenUso = u => ({ grupo: u.grupo, tipo: u.tipo, combinaciones: u.combinaciones, manual: !!u.manual, texto: String(u.descripcion || '').replace(/\s+/g, ' ').slice(0, 700) });
    const d = { version: ($('versionPagina') || {}).textContent, cliente: bast.cliente && { nombre: bast.cliente.cliente, cuit: bast.cliente.cuit, firmantes: bast.cliente.firmantes.map(f => ({ nombre: f.nombre, cuit: f.cuit, dni: f.dni, grupo: f.uso && f.uso.grupo, combinaciones: f.uso && f.uso.combinaciones, tipos: f.uso && f.uso.tipos, texto: f.observacion })) } };
    d.ajustes = ajustesGuardados();
    d.poderes = bast.poderes.map((p, i) => {
      const j = jsonDe(i);
      return { clave: claveDePoder(p), apoderados: (p.apoderados || []).length, gruposApoderados: [...new Set((p.apoderados || []).map(x => x.grupo))],
        usos: usosDe(p, bast.ediciones[i]).map(resumenUso),
        estructuras: j.estructuras_de_firma.map(e => ({ grupo: e.grupo, combinaciones: e.combinaciones, apoderados: (e.apoderados || []).length })) };
    });
    d.anulados = (bast.anulados || []).map(x => `${x.poder.deed_number || 's/n'}: ${x.motivo}`);
    d.quitados = (bast.quitados || []).map(x => ({ poder: x.poder && x.poder.deed_number, quien: x.apoderado && x.apoderado.nombre_completo }));
    try {
      const filas = M.controlResumen(jsonUnico(), Object.assign({}, M.clienteConEquivalencias(bast.cliente, ajustesGuardados()), { otrosApoderados: bast.poderes.flatMap(p => p.apoderados || []), jsonsPoderes: bast.poderes.map((p, i) => jsonDe(i)) }), bast.actas, { anulados: bast.anulados, quitados: bast.quitados }, criteriosCtrl.lista);
      d.controlResumen = M.aplicarAjustesControlResumen(filas, ajustesGuardados()).filter(f => f.puntos.some(p => p.ok === false || p.punto === 'Poder')).map(f => ({ firmante: f.nombre, puntos: f.puntos.filter(p => p.ok === false || p.punto === 'Poder').map(p => ({ punto: p.punto, ok: p.ok, resumen: p.resumen, poder: String(p.poder).slice(0, 120), detalle: p.detalle })) }));
    } catch (err) { d.controlResumenError = String(err && err.message || err); }
    try { d.reglasJson = jsonV1().reglasFirma.map(r => `${r.tipo} q${r.quorum} ${r.grupos.join('+')} ${r.moneda || ''}${r.monto || ''}`); } catch (err) { d.reglasJsonError = String(err && err.message || err); }
    return d;
  }
  $('bastControl').addEventListener('click', async e => {
    if (e.target.closest('[data-ctrl-diag]')) {
      e.preventDefault();
      const txt = JSON.stringify(diagnosticoBastanteo(), null, 1);
      try { await navigator.clipboard.writeText(txt); toast('Diagnóstico copiado: pegalo en el chat con Claude Code.'); }
      catch (err) { informar('Diagnóstico', `<p class="sub">Copiá este texto (Ctrl+A, Ctrl+C) y pegalo en el chat con Claude Code:</p><textarea style="width:100%;height:260px;font:12px monospace" readonly onfocus="this.select()">${esc(txt)}</textarea>`); }
      return;
    }
    const a = e.target.closest('[data-ctrl-aceptar]'), q = e.target.closest('[data-ctrl-quitar]');
    if (!a && !q) return;
    e.preventDefault();
    try {
      if (a) {
        const x = ctrlPuntos[Number(a.dataset.ctrlAceptar)];
        if (!x) return;
        const c = { cuit: String((bast.cliente && bast.cliente.cuit) || '').replace(/\D/g, ''), razonSocial: (bast.cliente && bast.cliente.cliente) || '', firmante: x.f.nombre, resumenFirmante: x.f.resumen || '',
          punto: x.p.punto, resumen: x.p.resumen, poder: x.p.poder, detalle: x.p.detalle || '', comentario: ($('ctrlCriterioComentario') || {}).value ? $('ctrlCriterioComentario').value.trim() : '' };
        c.id = await almacen.guardarCriterioControl(c);
        criteriosCtrl.lista = [c].concat(criteriosCtrl.lista);
        toast('Criterio guardado');
      } else {
        await almacen.quitarCriterioControl(q.dataset.ctrlQuitar);
        criteriosCtrl.lista = criteriosCtrl.lista.filter(c => c.id !== q.dataset.ctrlQuitar);
        toast('Criterio quitado');
      }
      renderControlResumen();
    } catch (err) { informar('No se pudo guardar el criterio', esc(err.message || err)); }
  });
  function renderBastUnico() {
    if (!bast.poderes.length) { $('bastUnico').innerHTML = ''; return; }
    const u = jsonUnico();
    // Ningún grupo: los firmantes de la planilla están en el poder pero ningún uso de firma los alcanza (el uso es de otros
    // grupos o no se pudo leer). Se avisa en lugar de dejar la pantalla en blanco.
    if (!u.estructuras_de_firma.length) {
      const enPoder = bast.cliente ? bast.cliente.firmantes.filter(f => bast.poderes.some(p => p.apoderados.some(a => M.firmanteDe(a, [f])))).map(f => f.nombre) : [];
      $('bastUnico').innerHTML = aviso('bad', '<b>JSON único sin grupos de firma.</b> ' + (enPoder.length
        ? `${esc(enPoder.join(', '))} ${enPoder.length > 1 ? 'figuran' : 'figura'} en el poder, pero ningún uso de firma ${enPoder.length > 1 ? 'los' : 'lo'} alcanza (el uso es de otros grupos o no se pudo leer). Revisá los usos de firma del poder.`
        : 'Ningún firmante de la planilla tiene un uso de firma en los poderes.'));
      return;
    }
    // Diferencia de cada grupo con el primero: qué facultades tiene de más (+) y de menos (−).
    const base = u.estructuras_de_firma[0];
    const nombreFac = k => (nombreCatalogo[k] ? nombreCatalogo[k][1] : M.BASTANTEO_EXTRA[k] || k);
    const diferencia = e => {
      if (e === base) return '<span class="sub">referencia</span>';
      const mas = M.BASTANTEO_CLAVES.filter(k => e.facultades[k] && !base.facultades[k]).map(nombreFac);
      const menos = M.BASTANTEO_CLAVES.filter(k => !e.facultades[k] && base.facultades[k]).map(nombreFac);
      if (!mas.length && !menos.length) return `<span class="sub">mismas facultades (otro tipo de firma o grupo del poder)</span>`;
      return (mas.length ? `<div style="white-space:normal"><b style="color:var(--ok)">+</b> ${esc(mas.join(', '))}</div>` : '') +
        (menos.length ? `<div style="white-space:normal"><b style="color:var(--bad)">−</b> ${esc(menos.join(', '))}</div>` : '');
    };
    $('bastUnico').innerHTML = `<h3>JSON único: ${u.estructuras_de_firma.length} grupos de firma</h3><div class="tabla-caja"><table><thead><tr><th>Grupo</th><th>Tipo</th><th>Combinaciones</th><th>Apoderados</th><th class="num">Facultades</th><th>Escrituras</th><th>Diferencia con el grupo ${esc(base.grupo)}</th></tr></thead><tbody>` +
      u.estructuras_de_firma.map(e => `<tr><td><b>${esc(e.grupo)}</b></td><td>${esc(e.tipo_de_firma || '')}</td><td>${esc((e.combinaciones || []).join('; '))}${e.combinaciones_sin_firmantes ? `<div style="color:var(--muted);font-size:12px" title="El poder la permite, pero no hay firmantes suficientes en la planilla">sin firmantes: ${esc(e.combinaciones_sin_firmantes.join('; '))}</div>` : ''}</td><td>${esc(u.apoderados.filter(a => e.apoderados.includes(a.numero_de_identificacion)).map(a => a.nombre_completo).join(', '))}</td>` +
        `<td class="num">${Object.values(e.facultades).filter(Boolean).length}</td><td>${esc(e.escrituras.join(', '))}</td><td style="min-width:260px">${diferencia(e)}</td></tr>`).join('') + '</tbody></table></div>';
  }
  // JSON de bastanteo (formato 1.0). Grupos de la planilla o de los poderes (Complif / PDF).
  const nombreBast = (razon, sufijo = '') => `BASTANTEO_${String(razon || 'cliente').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50)}${sufijo}.json`;
  // Ajustes aplicados desde el chat (propuestos por Claude y confirmados con el botón): se guardan por cliente y se vuelven a aplicar
  // cada vez que se regenera el JSON; "Deshacer" los saca de la lista.
  // Se guardan por CUIT del cliente; si la planilla no lo trae, por su razón social (antes, sin CUIT los ajustes no se aplicaban).
  const claveAjustes = () => {
    const c = bast.cliente || {}, cuit = String(c.cuit || '').replace(/\D/g, '');
    return `valo.ajustes.${cuit || 'n_' + String(c.cliente || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 60)}`;
  };
  // Los ajustes se comparten entre usuarios (base, maestros/bastanteoAjustes) y se copian al navegador como respaldo.
  // Al abrir un cliente se leen de la base y se unen con los que hubiera en este navegador.
  const clavePlana = () => claveAjustes().replace(/^valo\.ajustes\./, '');
  async function cargarAjustesCompartidos() {
    if (!bast.cliente || !(bast.cliente.cuit || bast.cliente.cliente)) return;
    const k = claveAjustes();
    if (bast.ajustesCompClave === k) return;
    bast.ajustesCompClave = k;
    if (!almacen || typeof almacen.ajustesBastanteo !== 'function') return;
    let comp;
    try { comp = await almacen.ajustesBastanteo(clavePlana()); } catch (e) { return; }
    const union = comp.filter(a => M.validarAjuste(a).ok);
    ajustesGuardados().forEach(a => { if (!union.some(b => JSON.stringify(a) === JSON.stringify(b))) union.push(a); });
    bast.ajustes = union; bast.ajustesClave = k;
    try { localStorage.setItem(k, JSON.stringify(union)); } catch (e) { /* sin almacenamiento */ }
    // Lo que solo estaba en este navegador se comparte con los demás.
    if (union.length !== comp.length) { try { await almacen.guardarAjustesBastanteo(clavePlana(), union); } catch (e) { /* queda local */ } }
  }
  function ajustesGuardados() {
    if (!bast.cliente || !(bast.cliente.cuit || bast.cliente.cliente)) return [];
    if (bast.ajustesClave !== claveAjustes()) {
      bast.ajustesClave = claveAjustes();
      try { bast.ajustes = JSON.parse(localStorage.getItem(bast.ajustesClave) || '[]'); } catch (e) { bast.ajustes = []; }
      // Un ajuste guardado que hoy no pasa la validación (por ejemplo, de una versión anterior) se descarta: no se muestra como aplicado.
      const validos = bast.ajustes.filter(a => M.validarAjuste(a).ok);
      if (validos.length !== bast.ajustes.length) { bast.ajustes = validos; try { localStorage.setItem(bast.ajustesClave, JSON.stringify(validos)); } catch (e) { /* sin almacenamiento */ } }
    }
    return bast.ajustes || [];
  }
  function guardarAjustes(l) {
    bast.ajustes = l; bast.ajustesClave = claveAjustes();
    try { localStorage.setItem(bast.ajustesClave, JSON.stringify(l)); } catch (e) { /* sin almacenamiento: vale esta sesión */ }
    if (almacen && typeof almacen.guardarAjustesBastanteo === 'function') almacen.guardarAjustesBastanteo(clavePlana(), l).catch(() => toast('El ajuste quedó solo en este navegador (no se pudo compartir)'));
  }
  // El límite individual de la planilla se corrige sobre los datos leídos del Excel; el valor original se guarda para poder deshacer.
  function sincronizarPlanilla() {
    const cli = bast.cliente;
    if (!cli) return;
    if (!bast.limOrig) bast.limOrig = new Map();
    cli.firmantes.forEach(f => { const o = bast.limOrig.get(f); if (o && f.uso) { f.uso.limite = o.limite; f.uso.limiteTexto = o.limiteTexto; f.monto_hasta = o.monto_hasta; } });
    ajustesGuardados().filter(a => a.op === 'planilla_limite').forEach(a => {
      const f = cli.firmantes.find(x => String(x.cuit || '').replace(/\D/g, '') === a.cuitCuil);
      if (!f || !f.uso) return;
      if (!bast.limOrig.has(f)) bast.limOrig.set(f, { limite: f.uso.limite, limiteTexto: f.uso.limiteTexto, monto_hasta: f.monto_hasta });
      f.uso.limite = a.limite; f.uso.limiteTexto = a.limite == null ? '' : String(a.limite); f.monto_hasta = a.limite == null ? null : a.limite;
    });
  }
  function jsonV1() {
    const conLetras = bast.cliente && bast.cliente.firmantes.some(f => f.uso && f.uso.grupo);
    const todos = $('bastTodosApod').checked;
    sincronizarPlanilla();
    const json = M.jsonBastanteoV1(jsonUnico(todos), bast.cliente, { jsons: bast.poderes.map((p, i) => jsonDe(i, todos)), tc: bastTcActual(), fuente: conLetras ? $('bastFuenteGrupos').value : 'complif',
      // Con el JSON del sistema cargado: las facultades del poder son el mínimo y se agregan las que la misma regla del sistema tiene de más.
      referencia: bastAnRef && $('bastCompletarRef').checked ? bastAnRef.json : null });
    const r = M.aplicarAjustes(json, ajustesGuardados());
    bast.ajustesResultado = r;
    if (r.aplicados.length) {
      // json.avisos ya existe (propiedad no enumerable y no reconfigurable): se agregan los avisos al mismo arreglo.
      r.aplicados.forEach(a => json.avisos.push(`Ajuste aplicado desde el chat: ${M.describirAjuste(a, json)}.`));
    }
    return json;
  }
  // Vista agrupada: GRUPO → AGRUPAMIENTO (firmantes que participan) → REGLA, una fila por agrupamiento + regla, con
  // los errores del modelo (pertenencia, participación, agrupamiento, regla, aplicación). Usa el mismo JSON que se descarga.
  let bastVista = 'actual';
  function renderVistaAgrupada() {
    const caja = $('bastVistaAgrupada');
    if (bastVista !== 'agrupada' || !bast.poderes.length) { caja.innerHTML = ''; renderChat(); return; }
    const json = jsonV1();
    const modelo = M.modeloBastanteo(json);
    const filas = M.vistaAgrupada(modelo);
    // Una columna de firmantes por grupo: cada agrupamiento de la fila va en la columna de su grupo.
    const columnas = [...new Set(filas.flatMap(f => f.firmantes.map(a => a.grupo)))].sort();
    bastChatFilas = filas;
    renderChat();
    const errores = modelo.errores.filter(e => e.nivel === 'error'), avisosM = modelo.errores.filter(e => e.nivel !== 'error');
    const lista = l => l.map(e => `<div><b>${esc(e.tipo)}</b> · ${esc(e.detalle)}</div>`).join('');
    caja.innerHTML = `<p class="sub" style="margin:0 0 6px">${modelo.grupos.length} grupos · ${modelo.firmantes.length} firmantes · ${modelo.agrupamientos.length} agrupamientos · ${modelo.reglas.length} reglas. ` +
      'Cada fila es un agrupamiento (los firmantes que se combinan) con su regla; la misma regla en dólares y en pesos va en una sola fila.</p>' +
      (errores.length ? aviso('bad', `<b>${errores.length} error${errores.length > 1 ? 'es' : ''} del modelo</b>${lista(errores)}`) : aviso('ok', 'Modelo consistente: cada firmante que participa en un agrupamiento pertenece al grupo del agrupamiento.')) +
      (avisosM.length ? aviso('warn', lista(avisosM)) : '') +
      `<div class="tabla-caja"><table><thead><tr><th>Grupo</th><th>Agrupamiento</th>${columnas.map(g => `<th>Firmantes grupo ${esc(g)}</th>`).join('')}<th>Condición de firma</th><th>Monedas</th><th>Límites</th><th>Facultades</th></tr></thead><tbody>` +
      filas.map(f => `<tr><td><b>${esc(f.grupo)}</b></td><td>${esc(f.agrupamiento)}</td>` +
        columnas.map(g => { const as = f.firmantes.filter(a => a.grupo === g);
          return `<td style="white-space:normal;min-width:150px">${as.length ? as.map(a => `<div style="margin-bottom:4px"><span class="chip gris">${esc(a.agrupamiento)}</span> ` +
            `${a.nombres.map(n => `<div>${esc(n)}</div>`).join('') || '<div>—</div>'}</div>`).join('') : '<span class="sub">—</span>'}</td>`; }).join('') +
        `<td style="white-space:normal">${esc(f.condicion)}${f.vencimiento ? `<div class="sub" style="margin:0">vence ${esc(fechaAr(f.vencimiento))}</div>` : ''}</td>` +
        `<td>${esc(f.monedas.join(', ') || '—')}</td><td style="white-space:nowrap">${f.limites.map(esc).join('<br>')}</td>` +
        `<td style="white-space:normal;min-width:260px"><details><summary>${f.facultades.length} facultades</summary>${esc(f.facultades.join(', '))}</details><div class="sub" style="margin:0">${esc(f.reglas.join(', '))}</div></td></tr>`).join('') +
      '</tbody></table></div>' + htmlContraExcel(json);
  }
  // Control del bastanteo contra la planilla del cliente (Excel), firmante por firmante: pertenencia, grupo, uso de firma,
  // firmas conjuntas y límite. OK coincide; REV el bastanteo da más que la planilla o falta el dato (no es un error); DIF la
  // planilla pide algo que el bastanteo no da. Las letras de grupo de la planilla pueden ser otras si son equivalentes.
  // Control con los ajustes confirmados en el chat (equivalencias de letras y diferencias marcadas como falso positivo).
  function controlDe(json) {
    const aj = ajustesGuardados();
    const { resultado, ignoradas } = M.aplicarAjustesControl(M.compararConExcel(json, M.clienteConEquivalencias(bast.cliente, aj)), aj);
    resultado.ignoradas = ignoradas;
    return resultado;
  }
  function htmlContraExcel(json) {
    if (!bast.cliente || !bast.cliente.firmantes.length) return '';
    const r = controlDe(json);
    const chip = e => (e === 'dif' ? '<span class="chip bad">DIF</span>' : e === 'rev' ? '<span class="chip warn">REV</span>' : '<span class="chip ok">OK</span>');
    const errores = r.diferencias.filter(d => d.nivel === 'error'), avisos = r.diferencias.filter(d => d.nivel !== 'error');
    const porTipo = l => M.ORIGEN_ERROR_EXCEL ? Object.keys(M.ORIGEN_ERROR_EXCEL).map(t => {
      const ds = l.filter(d => d.tipo === t);
      return ds.length ? `<div style="margin-bottom:4px"><b>${esc(t)}</b> <span class="sub" style="margin:0">(mirar primero: ${esc(M.ORIGEN_ERROR_EXCEL[t])})</span>${ds.map(d => `<div>${esc(d.detalle)}</div>`).join('')}</div>` : '';
    }).join('') : '';
    const P = ['pertenencia', 'grupo', 'uso', 'combinaciones', 'limite'];
    return '<h3 style="margin:14px 0 6px">Control contra la planilla del cliente</h3>' +
      '<p class="sub" style="margin:0 0 6px">Cada firmante de la planilla contra el bastanteo generado. OK coincide · REV el bastanteo da más que la planilla o la planilla no dice el dato (revisar, no es un error) · DIF la planilla pide algo que el bastanteo no da.</p>' +
      (errores.length ? aviso('bad', `<b>${errores.length} diferencia${errores.length > 1 ? 's' : ''} con la planilla</b>${porTipo(errores)}`) : aviso('ok', 'El bastanteo da todo lo que pide la planilla.')) +
      (avisos.length ? aviso('warn', `<b>Para revisar</b>${porTipo(avisos)}`) : '') +
      ((r.ignoradas || []).length ? `<p class="sub" style="margin:4px 0">${r.ignoradas.length} diferencia${r.ignoradas.length > 1 ? 's' : ''} ignorada${r.ignoradas.length > 1 ? 's' : ''} por ajuste del chat (falso positivo): ${r.ignoradas.map(x => esc(x.diferencia.detalle)).join(' · ')}</p>` : '') +
      (r.firmantes.length ? '<div class="tabla-caja"><table><thead><tr><th>Firmante</th><th>Pertenencia</th><th>Grupo</th><th>Uso de firma</th><th>Firmas conjuntas</th><th>Límite</th></tr></thead><tbody>' +
        r.firmantes.map(f => `<tr><td>${esc(f.nombre)}</td>${P.map(p => `<td title="${esc(f.puntos[p].detalle || '')}">${chip(f.puntos[p].estado)}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>' : '');
  }
  // Chat de un agrupamiento: ítems de razonamiento (bastanteo/razonamiento.js) sobre el ChatContext del agrupamiento,
  // armado con el contexto vigente de la máquina de análisis y validado antes de usarlo (si no es válido, no se usa).
  // El chat no modifica el bastanteo: lo que se escribe acá es razonamiento (HUMAN), no datos.
  const RZ = window.VALO_BASTANTEO_RAZONAMIENTO;
  let bastChatFilas = [], bastChat = null, bastChatN = 0;
  const bastChats = new Map();
  const TIPOS_CHAT = { QUESTION: 'Pregunta', FACT: 'Hecho', OBSERVATION: 'Observación', HYPOTHESIS: 'Hipótesis', INFERENCE: 'Inferencia' };
  const VERIF_CHAT = { UNVERIFIED: ['gris', 'Sin verificar'], VERIFIED: ['ok', 'Verificado'], REFUTED: ['bad', 'Refutado'], INDETERMINATE: ['warn', 'Indeterminado'] };
  const EVID_CHAT = { SUPPORTS: 'A favor', CONTRADICTS: 'Contradice', COMPATIBLE: 'Compatible', INCONCLUSIVE: 'Inconclusa' };
  const FUENTE_CHAT = { BASTANTEO: 'Bastanteo', HUMAN: 'Usuario', SKILL: 'Claude' };
  function contextoChat() {
    const s = bastAn;
    const conContexto = s.status === 'READY' || s.status === 'SENDING' || (s.status === 'ERROR' && s.stage === 'REQUEST');
    if (!conContexto) return { espera: true };
    const { json, modelo } = s.context.data;
    const fila = M.vistaAgrupada(modelo).find(f => f.reglas.join() === bastChat.reglas && f.firmantes.some(a => a.agrupamiento === bastChat.agrupamientoId));
    if (!fila) return { errores: [{ code: 'INVALID_REFERENCE', path: '$.agrupamientoId', message: 'El agrupamiento ya no está en el contexto vigente' }] };
    const r = RZ.parseChatContext(M.chatContextBastanteo(modelo, fila, bastChat.agrupamientoId,
      { bastanteoId: String(json.empresa.cuit || json.empresa.razonSocial || 'bastanteo'), version: 'v' + s.contextVersion }));
    return r.ok ? { context: r.context, fila } : { errores: r.errors };
  }
  const conversacion = () => { const k = bastChat.clave; if (!bastChats.has(k)) bastChats.set(k, []); return bastChats.get(k); };
  function agregarAlChat(context, source, type, text, clave) {
    const r = RZ.createReasoningItem({ id: `m${++bastChatN}`, source, type, text }, context);
    if (!r.ok) return false;
    if (clave) { if (!bastChats.has(clave)) bastChats.set(clave, []); bastChats.get(clave).push({ item: r.item, record: r.item.type === 'QUESTION' ? null : RZ.startVerification(r.item) }); return true; }
    conversacion().push({ item: r.item, record: r.item.type === 'QUESTION' ? null : RZ.startVerification(r.item) });
    return true;
  }
  function renderChat() {
    const caja = $('bastChat');
    if (bastVista !== 'agrupada' || !bast.poderes.length) { caja.classList.add('oculto'); caja.innerHTML = ''; return; }
    // Agrupamientos de la Vista agrupada (uno por fila y grupo); si el elegido ya no está, se toma el primero.
    const opciones = bastChatFilas.flatMap(f => f.firmantes.map(a => ({ agrupamientoId: a.agrupamiento, reglas: f.reglas.join(), clave: `${a.agrupamiento}|${f.reglas.join()}`,
      texto: `${a.agrupamiento} · ${f.grupo} · ${f.condicion} · ${f.limites.join(' / ')}` })));
    if (!opciones.length) { caja.classList.add('oculto'); caja.innerHTML = ''; return; }
    if (!bastChat || !opciones.some(o => o.clave === bastChat.clave)) bastChat = opciones[0];
    caja.classList.remove('oculto');
    const borrador = $('bastChatTexto') ? $('bastChatTexto').value : '', tipo = $('bastChatTipo') ? $('bastChatTipo').value : 'QUESTION';
    const x = contextoChat(), conv = conversacion();
    if (x.context) conv.forEach(e => {
      if (e.record && e.record.item.contextVersion !== x.context.version) { const c = RZ.changeContext(e.record, x.context); if (c.ok) { e.record = c.record; e.item = c.record.item; } }
    });
    const cab = `<div class="fila-flex" style="align-items:center;gap:8px;flex-wrap:wrap"><b>Chat</b>` +
      `<select id="bastChatAgr" style="width:auto;max-width:100%">${opciones.map(o => `<option value="${esc(o.clave)}"${o.clave === bastChat.clave ? ' selected' : ''}>${esc(o.texto)}</option>`).join('')}</select>` +
      (x.context ? `<span class="sub" style="margin:0">grupo ${esc(x.context.grupoId)} · contexto ${esc(x.context.version)}</span>` : '') +
      '</div>';
    const estado = x.espera ? aviso('warn', 'Esperando el contexto del análisis…') :
      x.errores ? aviso('bad', '<b>Contexto inválido: el chat no lo usa.</b>' + x.errores.map(e => `<div>${esc(e.code)} ${esc(e.path)} · ${esc(e.message)}</div>`).join('')) :
      `<details><summary class="sub">ChatContext (${x.context.firmantes.length} firmantes · ${x.context.participaciones.length} participan)</summary><pre class="codigo" style="max-height:220px;overflow:auto">${esc(JSON.stringify(x.context, null, 2))}</pre></details>`;
    const msgs = conv.map((e, i) => {
      const it = e.item, v = it.verification ? VERIF_CHAT[it.verification] : null;
      return `<div style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin:6px 0;${it.source === 'HUMAN' ? 'background:var(--panel-2)' : ''}">` +
        `<div class="fila-flex" style="gap:6px;align-items:center;flex-wrap:wrap"><span class="chip gris">${TIPOS_CHAT[it.type]}</span><span class="sub" style="margin:0">${FUENTE_CHAT[it.source]} · ${esc(it.contextVersion)}</span>` +
        (v ? `<span class="chip ${v[0]}">${v[1]}</span>` : '') + '</div>' +
        `<div style="white-space:pre-wrap;margin:4px 0">${esc(it.text)}</div>` +
        (e.record && x.context ? '<div class="fila-flex" style="gap:4px;flex-wrap:wrap"><span class="sub" style="margin:0">Evidencia:</span>' +
          Object.entries(EVID_CHAT).map(([k, t]) => `<button class="btn chico" type="button" data-chat-ev="${i}|${k}">${t}</button>`).join('') + '</div>' : '') +
        (e.record && e.record.history.length > 1 ? `<details><summary class="sub">Historial (${e.record.history.length})</summary>` + e.record.history.map(h =>
          `<div class="sub" style="margin:0">${h.from ? VERIF_CHAT[h.from][1] + ' → ' : ''}${VERIF_CHAT[h.to][1]} · ${h.cause.type === 'EVIDENCE' ? 'evidencia ' + EVID_CHAT[h.cause.kind].toLowerCase() : h.cause.type === 'CONTEXT_CHANGE' ? 'contexto ' + esc(h.cause.contextVersion) : 'inicial (' + esc(h.cause.contextVersion) + ')'}</div>`).join('') + '</details>' : '') +
        '</div>';
    }).join('');
    caja.innerHTML = cab + estado +
      `<div id="bastChatMensajes" style="max-height:420px;overflow:auto">${msgs || '<p class="sub">Sin mensajes. Escribí una pregunta, un hecho, una observación, una hipótesis o una inferencia sobre este agrupamiento.</p>'}</div><div id="bastChatClaude"></div><div id="bastChatAjustes"></div>` +
      '<div id="bastChatAdjuntos"></div>' +
      (x.context ? `<div class="fila-flex" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:6px"><select id="bastChatTipo" style="width:auto">${Object.entries(TIPOS_CHAT).map(([k, t]) => `<option value="${k}"${k === tipo ? ' selected' : ''}>${t}</option>`).join('')}</select>` +
        `<textarea id="bastChatTexto" rows="2" style="flex:1;min-width:240px" placeholder="Escribí y apretá Enter (Shift+Enter: nueva línea)">${esc(borrador)}</textarea>` +
        '<button class="btn primario" type="button" data-chat-accion="enviar">Enviar</button>' +
        (almacen && almacen.adjuntoSubir ? '<button class="btn" type="button" data-chat-accion="adjuntar" title="Adjuntá poderes, escrituras o planillas (PDF, imagen, Excel, Word, texto) para que Claude los lea junto con el bastanteo">📎 Adjuntar archivo</button><input type="file" id="bastChatArchivo" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.csv,.txt,.json">' : '') +
        (almacen && almacen.encargoAccion ? '<button class="btn" type="button" data-chat-accion="claude" title="Le pasa esta pregunta y el bastanteo a tu Claude (consume tu plan, no la API). Tarda unos minutos.">Preguntar a Claude</button>' : '') +
        '<button class="btn" type="button" data-chat-accion="hechos" title="Agrega como hechos del bastanteo los datos del ChatContext">Hechos del bastanteo</button></div>' +
        (almacen && almacen.encargoAccion ? '<p class="sub" style="margin:6px 0 0"><b>Cómo se usa:</b> escribí tu pregunta en el cuadro y tocá <b>Preguntar a Claude</b> (con <b>Enviar</b> solo la anotás en el chat). Claude contesta en unos minutos, en este mismo chat. Podés adjuntar poderes o escrituras (📎) para que los lea junto con el bastanteo. Si hay que cambiar algo (un tope, un grupo, una regla, un apoderado), te lo propone como ajuste: lo aplicás con un botón y lo podés deshacer.</p>' : '') +
        '<p class="sub">Un hecho solo queda Verificado si viene del bastanteo y está tal cual en el contexto. Lo que escribe el usuario se verifica con evidencia; el chat solo cambia el bastanteo con los ajustes que aplicás vos.</p>' : '');
    const lista = $('bastChatMensajes'); lista.scrollTop = lista.scrollHeight;
    pintarEstadoClaude();
    pintarAjustes();
    pintarAdjuntos();
  }
  // Ajustes propuestos por Claude (pendientes) y ajustes aplicados (con Deshacer). Nada se aplica sin tocar "Aplicar".
  // Para un uso de firma agregado por ajuste: a qué poder se agregó y a cuántos apoderados de la planilla alcanza (así se ve si llegó).
  function diagnosticoAjuste(a) {
    if (a.op !== 'uso_agregar') return '';
    try {
      const i = bast.poderes.findIndex(x => claveDePoder(x) === a.poder);
      if (i < 0) return ' <span class="sub" style="color:var(--bad)">· el poder elegido ya no está entre los vigentes</span>';
      const comb = a.combinaciones.split('; ')[0], e = jsonDe(i).estructuras_de_firma.find(x => (x.combinaciones || []).includes(comb));
      return ` <span class="sub">· poder esc. ${esc(bast.poderes[i].deed_number || 's/n')} (${esc(bast.poderes[i].fecha_emision || 's/f')}): alcanza a ${e ? e.apoderados.length : 0} apoderados de la planilla · versión ${esc(($('versionPagina') || {}).textContent || '')}</span>`;
    } catch (err) { return ''; }
  }
  function pintarAjustes() {
    const caja = $('bastChatAjustes');
    if (!caja) return;
    const json = jsonV1();
    const pend = (bast.propuestas || []).filter(p => p.estado === 'pendiente' || p.estado === 'invalido');
    const rech = (bast.ajustesResultado && bast.ajustesResultado.rechazados) || [];
    const aplicados = ajustesGuardados().filter(a => !rech.some(r => r.ajuste.op === a.op && r.ajuste.referencia === a.referencia && r.ajuste.cuitCuil === a.cuitCuil && JSON.stringify(r.ajuste.cambios) === JSON.stringify(a.cambios)));
    let h = '';
    if (pend.length) {
      h += `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:8px 0"><b>Ajustes propuestos por Claude</b> <span class="sub" style="margin:0">(no se aplican hasta que los confirmes)</span>` +
        pend.map(p => p.estado === 'invalido'
          ? `<div class="sub" style="margin:6px 0;color:var(--bad)">No se puede aplicar un ajuste (${esc(p.motivo)}). <button class="btn chico" type="button" data-ajuste-descartar="${esc(p.id)}">Descartar</button></div>`
          : `<div style="margin:6px 0;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:240px">${esc(M.describirAjuste(p.ajuste, json))}</span>` +
            `<button class="btn chico primario" type="button" data-ajuste-aplicar="${esc(p.id)}">Aplicar</button><button class="btn chico" type="button" data-ajuste-descartar="${esc(p.id)}">Descartar</button></div>`).join('') +
        (pend.filter(p => p.estado === 'pendiente').length > 1 ? '<button class="btn chico" type="button" data-ajuste-aplicar="todos">Aplicar todos</button>' : '') + '</div>';
    }
    if (!aplicados.length && rech.length) h += rech.map(r => `<div class="sub" style="margin:4px 0;color:var(--bad)">Un ajuste guardado ya no se puede aplicar: ${esc(M.describirAjuste(r.ajuste, json))} (${esc(r.motivo)}). <button class="btn chico" type="button" data-ajuste-deshacer="${ajustesGuardados().findIndex(a => a.op === r.ajuste.op && a.referencia === r.ajuste.referencia)}">Quitar</button></div>`).join('');
    if (aplicados.length) {
      h += `<div style="border:1px solid var(--ok);border-radius:8px;padding:8px 10px;margin:8px 0"><b>✔ Ajustes aplicados al bastanteo de este cliente (${aplicados.length})</b> <span class="sub" style="margin:0">— ya están en la vista, en el control y en el JSON que se descarga</span>` +
        aplicados.map(a => `<div style="margin:6px 0;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:240px">${esc(M.describirAjuste(a, json))}${diagnosticoAjuste(a)}</span><button class="btn chico" type="button" data-ajuste-deshacer="${ajustesGuardados().indexOf(a)}">Deshacer</button></div>`).join('') +
        (rech.length ? rech.map(r => `<div class="sub" style="margin:4px 0;color:var(--bad)">No se pudo aplicar: ${esc(M.describirAjuste(r.ajuste, json))} (${esc(r.motivo)}).</div>`).join('') : '') + '</div>';
    }
    caja.innerHTML = h;
  }
  // ---- Adjuntos del chat: se leen en el navegador (texto del PDF, hoja de Excel…) y se suben a Storage (carpeta privada del usuario);
  // a Claude le llega el texto extraído y una URL firmada del archivo completo. Se borran cuando Claude termina.
  const MAX_ADJUNTOS = 10, MAX_BYTES_ADJUNTO = 50 * 1024 * 1024, MAX_BYTES_TEXTO = 20 * 1024 * 1024;   // 50 MB = tope del bucket; el texto previo solo hasta 20 MB (más pesado lo lee Claude de la URL)
  async function textoDeArchivo(f) {
    const n = (f.name || '').toLowerCase();
    if (/\.pdf$/.test(n) || f.type === 'application/pdf') {
      const lineas = await lineasPdf(await f.arrayBuffer());
      let pag = 1, out = ['[Página 1]'];
      lineas.forEach(l => { if (l === '<<PAGINA>>') { pag++; out.push(`[Página ${pag}]`); } else out.push(l); });
      const texto = out.join('\n').replace(/\[Página \d+\]\s*$/, '').trim();
      return { texto: texto.replace(/\[Página \d+\]\s*/g, '').trim().length < 40 ? '' : texto, paginas: pag - 1 };
    }
    if (/\.(xlsx|xls)$/.test(n)) {
      const wb = window.XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      return { texto: wb.SheetNames.map(h => `[Hoja ${h}]\n${window.XLSX.utils.sheet_to_csv(wb.Sheets[h], { blankrows: false })}`).join('\n\n'), paginas: null };
    }
    if (/\.(csv|txt|json)$/.test(n)) return { texto: await f.text(), paginas: null };
    return { texto: '', paginas: null };   // imagen: la lee Claude desde la URL
  }
  async function agregarAdjuntos(files) {
    if (!almacen.adjuntoSubir) return;
    bast.adjChat = bast.adjChat || [];
    for (const f of [...files]) {
      if (bast.adjChat.length >= MAX_ADJUNTOS) { toast(`Máximo ${MAX_ADJUNTOS} archivos por consulta.`); break; }
      if (f.size > MAX_BYTES_ADJUNTO) { toast(`${f.name}: pesa más de 50 MB (el tope del almacenamiento).`); continue; }
      const it = { id: `a${++bastChatN}`, nombre: f.name, tam: f.size, tipo: f.type || '', estado: 'subiendo' };
      bast.adjChat.push(it);
      pintarAdjuntos();
      (async () => {
        try {
          const [ex, sube] = await Promise.all([(f.size > MAX_BYTES_TEXTO ? Promise.resolve({ texto: '', paginas: null }) : textoDeArchivo(f)).catch(() => ({ texto: '', paginas: null })), almacen.adjuntoSubir(f)]);
          Object.assign(it, { texto: ex.texto, paginas: ex.paginas, ruta: sube.ruta, url: sube.url, estado: 'listo' });
          if (!bast.adjChat.includes(it)) almacen.adjuntoBorrar([sube.ruta]).catch(() => {});   // lo quitaron mientras subía
        } catch (err) { Object.assign(it, { estado: 'error', error: err.message || String(err) }); }
        pintarAdjuntos();
      })();
    }
  }
  function pintarAdjuntos() {
    const caja = $('bastChatAdjuntos');
    if (!caja) return;
    const l = bast.adjChat || [];
    caja.innerHTML = l.length ? '<div class="fila-flex" style="gap:6px;flex-wrap:wrap;margin-top:6px">' + l.map(a =>
      `<span class="chip ${a.estado === 'error' ? 'bad' : a.estado === 'listo' ? 'ok' : 'gris'}" title="${esc(a.error || '')}">📎 ${esc(a.nombre)} · ${a.estado === 'subiendo' ? 'subiendo…' : a.estado === 'error' ? 'error: ' + esc(a.error) : a.paginas ? a.paginas + ' pág.' : Math.max(1, Math.round(a.tam / 1024)) + ' KB'}` +
      ` <a href="#" data-adj-quitar="${esc(a.id)}" title="Quitar">✕</a></span>`).join('') + '</div>' : '';
  }
  function quitarAdjunto(id) {
    const it = (bast.adjChat || []).find(a => a.id === id);
    bast.adjChat = (bast.adjChat || []).filter(a => a.id !== id);
    if (it && it.ruta) almacen.adjuntoBorrar([it.ruta]).catch(() => {});
    pintarAdjuntos();
  }
  function aplicarPropuestas(ids) {
    const l = (bast.propuestas || []).filter(p => p.estado === 'pendiente' && (ids === 'todos' || ids.includes(p.id)));
    if (!l.length) { toast('No hay ajustes pendientes para aplicar.'); return; }
    const previos = ajustesGuardados();
    // Una regla entre grupos propuesta por Claude se aplica como uso de firma del poder principal (el que tiene más apoderados).
    const principal = bast.poderes.slice().sort((x, y) => (y.apoderados || []).length - (x.apoderados || []).length)[0];
    l.forEach(p => { const u = p.ajuste.op === 'regla_agregar' && principal ? M.usoAgregarDeRegla(p.ajuste, claveDePoder(principal)) : null; if (u) p.ajuste = u; });
    try {
      const errs = j => M.modeloBastanteo(j).errores.filter(e => e.nivel === 'error').map(e => `${e.tipo}: ${e.detalle}`);
      const antes = new Set(errs(jsonV1()));
      guardarAjustes(previos.concat(l.map(p => p.ajuste)));
      const json = jsonV1(), nuevos = errs(json).filter(e => !antes.has(e));
      const rech = (bast.ajustesResultado && bast.ajustesResultado.rechazados) || [];
      // Un uso de firma agregado tiene que llegar de verdad al JSON del poder elegido; si no, se avisa en vez de dejar un ajuste que no hace nada.
      l.filter(p => p.ajuste.op === 'uso_agregar').forEach(p => {
        const i = bast.poderes.findIndex(x => claveDePoder(x) === p.ajuste.poder);
        const comb = p.ajuste.combinaciones.split('; ')[0];
        if (i < 0 || !jsonDe(i).estructuras_de_firma.some(e => (e.combinaciones || []).includes(comb)))
          rech.push({ ajuste: p.ajuste, motivo: i < 0 ? 'no encontré el poder al que agregarlo' : 'el uso de firma no llegó al poder (sus apoderados no figuran en la planilla o el grupo no se pudo leer)' });
      });
      // Un ajuste que deja el bastanteo con un error nuevo o que no se puede aplicar no queda: se vuelve atrás y se explica.
      if (nuevos.length || rech.length) {
        guardarAjustes(previos);
        informar('No se aplicó el ajuste', `<div>Aplicarlo ${rech.length ? 'no es posible' : 'deja el bastanteo con un error nuevo'}, así que lo dejé como estaba.</div>`
          + (rech.length ? rech.map(r => `<div>${esc(M.describirAjuste(r.ajuste, json))}: <b>${esc(r.motivo)}</b></div>`).join('') : nuevos.map(e => `<div>• ${esc(e)}</div>`).join(''))
          + '<div class="sub">Pedile a Claude otra forma de hacerlo o corregilo a mano.</div>');
        renderVistaAgrupada();
        return;
      }
      l.forEach(p => { p.estado = 'aplicado'; });
      renderBastanteo(); renderVistaAgrupada(); renderControlResumen();
      toast(l.length > 1 ? `${l.length} ajustes aplicados al bastanteo` : 'Ajuste aplicado al bastanteo');
      const caja = $('bastChatAjustes'); if (caja && caja.scrollIntoView) caja.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      guardarAjustes(previos);
      informar('No se pudo aplicar el ajuste', `<b>${esc(err.name || 'Error')}</b>: ${esc(err.message || err)}. El bastanteo quedó como estaba.`);
      try { renderVistaAgrupada(); } catch (e2) { /* sigue */ }
    }
  }
  // --- Consulta a Claude (encargo de SO a la tarea de Claude Code de la cuenta): explica y propone, no modifica nada.
  const claudeEnCurso = new Map();   // encargo → { clave de la conversación, t0 }
  function pintarEstadoClaude() {
    const caja = $('bastChatClaude');
    if (!caja) return;
    const mios = [...claudeEnCurso.values()].filter(e => bastChat && e.clave === bastChat.clave);
    caja.innerHTML = mios.length ? mios.map(e => `<div class="sub" style="margin:4px 0">⏳ Claude está trabajando en tu consulta (${Math.max(1, Math.round((Date.now() - e.t0) / 60000))} min). Podés seguir usando la pantalla: la respuesta aparece acá.</div>`).join('') : '';
  }
  async function preguntarClaude() {
    const x = contextoChat(), t = $('bastChatTexto'), texto = t ? t.value.trim() : '';
    if (!almacen.encargoAccion) return;
    if (!x.context) { toast('Todavía se está armando el análisis: esperá unos segundos y probá de nuevo.'); return; }
    if (!texto) { toast('Escribí primero tu pregunta en el cuadro de texto de arriba y después tocá "Preguntar a Claude".'); if (t) t.focus(); return; }
    const adjs = (bast.adjChat || []);
    if (adjs.some(a => a.estado === 'subiendo')) { toast('Esperá un momento: se están subiendo los archivos adjuntos.'); return; }
    const adjListos = adjs.filter(a => a.estado === 'listo');
    toast('Consulta enviada a Claude: tarda unos minutos, la respuesta aparece en este chat.');
    const json = jsonV1(), modelo = M.modeloBastanteo(json);
    const control = bast.cliente && bast.cliente.firmantes.length ? controlDe(json) : null;
    const { pedido, contexto } = M.armarEncargoBastanteo({ json, modelo, control, pregunta: texto, chatContext: x.context, adjuntos: adjListos,
      agrupamiento: { id: bastChat.agrupamientoId, grupo: x.fila && x.fila.grupo, condicion: x.fila && x.fila.condicion, reglas: x.fila && x.fila.reglas } });
    const clave = bastChat.clave;
    agregarAlChat(x.context, 'HUMAN', 'QUESTION', adjListos.length ? `${texto}\n📎 ${adjListos.map(a => a.nombre).join(', ')}` : texto);
    t.value = '';
    bast.adjChat = adjs.filter(a => a.estado === 'error');
    renderChat();
    try {
      const r = await almacen.encargoAccion({ accion: 'crear', pedido, contexto });
      claudeEnCurso.set(r.encargo, { clave, t0: Date.now(), rutas: adjListos.map(a => a.ruta).filter(Boolean) });
      pintarEstadoClaude();
      vigilarClaude();
    } catch (err) {
      const msg = err.codigo === 'sin_vinculo' ? 'Tu cuenta de Claude no está vinculada: vinculala una vez en SO ("Vincular Claude").' : `No pude pasarle la consulta a Claude: ${err.message || err}.`;
      informar('Consulta a Claude', esc(msg));
      almacen.adjuntoBorrar(adjListos.map(a => a.ruta).filter(Boolean)).catch(() => {});
    }
  }
  let tClaude = null;
  async function vigilarClaude() {
    clearTimeout(tClaude);
    for (const [id, e] of [...claudeEnCurso]) {
      let enc = null;
      try { enc = await almacen.encargoLeer(id); } catch (err) { /* reintenta */ }
      if (!enc || ['pendiente', 'enviado', 'en_curso'].includes(enc.estado)) {
        if (Date.now() - e.t0 > 45 * 60000) { claudeEnCurso.delete(id); if (e.rutas && e.rutas.length) almacen.adjuntoBorrar(e.rutas).catch(() => {}); informar('Consulta a Claude', 'Claude tardó más de 45 minutos: probá de nuevo.'); }
        continue;
      }
      claudeEnCurso.delete(id);
      if (e.rutas && e.rutas.length) almacen.adjuntoBorrar(e.rutas).catch(() => {});
      const x = (bastChat && bastChat.clave === e.clave) ? contextoChat() : null;
      if (enc.estado === 'listo' && enc.resultado && enc.resultado.texto) {
        const ctx = x && x.context ? x.context : null;
        const ex = M.extraerAjustes(enc.resultado.texto);
        const jsonAct = ex.ajustes.length ? jsonV1() : null;
        const validos = ex.ajustes.map(a => M.validarAjuste(a)).map((v, k) => v.ok
          ? { id: `${id}:${k}`, ajuste: Object.assign(v.ajuste, (() => { const r = v.ajuste.referencia && (jsonAct.reglasFirma || []).find(y => y.referencia === v.ajuste.referencia); return r ? { firma: M.firmaDeRegla(r) } : {}; })()), estado: 'pendiente' }
          : { id: `${id}:${k}`, ajuste: ex.ajustes[k], estado: 'invalido', motivo: v.error });
        if (validos.length) { bast.propuestas = (bast.propuestas || []).concat(validos); }
        const textoVisible = ex.texto + (ex.error ? `\n\n(${ex.error})` : '');
        if (ctx) agregarAlChat(ctx, 'SKILL', 'INFERENCE', String(textoVisible).slice(0, 20000), e.clave);
        else informar('Respuesta de Claude', `<div style="white-space:pre-wrap">${esc(textoVisible)}</div>`);
        toast('Claude respondió');
      } else informar('Consulta a Claude', esc(enc.error || 'Claude no pudo responder.'));
      renderChat();
    }
    pintarEstadoClaude();
    if (claudeEnCurso.size) tClaude = setTimeout(vigilarClaude, 8000);
  }
  $('bastChat').addEventListener('change', e => {
    if (e.target.id === 'bastChatArchivo') { agregarAdjuntos(e.target.files); e.target.value = ''; return; }
    if (e.target.id !== 'bastChatAgr') return;
    const [agrupamientoId, reglas] = e.target.value.split('|');
    bastChat = { agrupamientoId, reglas, clave: e.target.value };
    renderChat();
  });
  function enviarChat() {
    const x = contextoChat(), t = $('bastChatTexto'), texto = t ? t.value.trim() : '';
    if (!x.context || !texto) return;
    if (agregarAlChat(x.context, 'HUMAN', $('bastChatTipo').value, texto)) { t.value = ''; renderChat(); $('bastChatTexto').focus(); }
  }
  $('bastChat').addEventListener('click', e => {
    const ev = e.target.closest('[data-chat-ev]'), ac = e.target.closest('[data-chat-accion]');
    if (ev) {
      const [i, kind] = ev.dataset.chatEv.split('|'), entrada = conversacion()[Number(i)];
      if (!entrada || !entrada.record) return;
      entrada.record = RZ.applyEvidence(entrada.record, { id: `e${++bastChatN}`, contextVersion: entrada.record.item.contextVersion, source: 'HUMAN', kind });
      entrada.item = entrada.record.item;
      renderChat();
    } else if (e.target.closest('[data-adj-quitar]')) { e.preventDefault(); quitarAdjunto(e.target.closest('[data-adj-quitar]').dataset.adjQuitar); }
    else if (ac && ac.dataset.chatAccion === 'adjuntar') { const i = $('bastChatArchivo'); if (i) i.click(); }
    else if (e.target.closest('[data-ajuste-aplicar]')) { const v = e.target.closest('[data-ajuste-aplicar]').dataset.ajusteAplicar; aplicarPropuestas(v === 'todos' ? 'todos' : [v]); }
    else if (e.target.closest('[data-ajuste-descartar]')) { const v = e.target.closest('[data-ajuste-descartar]').dataset.ajusteDescartar; bast.propuestas = (bast.propuestas || []).filter(p => p.id !== v); pintarAjustes(); }
    else if (e.target.closest('[data-ajuste-deshacer]')) { const k = Number(e.target.closest('[data-ajuste-deshacer]').dataset.ajusteDeshacer); guardarAjustes(ajustesGuardados().filter((_, n) => n !== k)); toast('Ajuste deshecho'); renderBastanteo(); renderVistaAgrupada(); renderControlResumen(); }
    else if (ac && ac.dataset.chatAccion === 'enviar') enviarChat();
    else if (ac && ac.dataset.chatAccion === 'claude') preguntarClaude();
    else if (ac && ac.dataset.chatAccion === 'hechos') {
      const x = contextoChat();
      if (!x.context) return;
      const ya = new Set(conversacion().filter(m => m.item.source === 'BASTANTEO').map(m => m.item.text));
      RZ.contextFacts(x.context).filter(t => !ya.has(t)).forEach(t => agregarAlChat(x.context, 'BASTANTEO', 'FACT', t));
      renderChat();
    }
  });
  $('bastChat').addEventListener('keydown', e => { if (e.target.id === 'bastChatTexto' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviarChat(); } });
  $('bastPestanas').addEventListener('click', e => {
    const b = e.target.closest('[data-bast-vista]');
    if (!b) return;
    bastVista = b.dataset.bastVista;
    $('bastPestanas').querySelectorAll('[data-bast-vista]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    $('bastVistaActual').classList.toggle('oculto', bastVista !== 'actual');
    $('bastPoderes').classList.toggle('oculto', bastVista !== 'actual');
    $('bastVistaAgrupada').classList.toggle('oculto', bastVista !== 'agrupada');
    renderVistaAgrupada();
  });
  // Análisis del bastanteo con la máquina de estados (bastanteo/estado.js, generado desde estado.mts). El contexto es el JSON
  // 1.0 y su modelo para el agrupamiento elegido (grupos según la planilla o los poderes, con o sin los apoderados que no
  // están en el Excel). Cualquier cambio de datos (poderes, planilla, TC) o de agrupamiento carga un contexto nuevo; lo que
  // llegue del contexto o del pedido anterior la máquina lo ignora.
  const EST = window.VALO_BASTANTEO_ESTADO;
  let bastAn = EST.initialState, bastAnFirma = '', bastAnRef = null, bastAnPedidos = 0;
  function agrupamientoBast() {
    const conLetras = bast.cliente && bast.cliente.firmantes.some(f => f.uso && f.uso.grupo);
    return (conLetras && $('bastFuenteGrupos').value === 'planilla' ? 'Grupos de la planilla' : 'Grupos de los poderes') +
      ($('bastTodosApod').checked ? ' + apoderados fuera del Excel' : '');
  }
  function aplicarAn(r) {
    if (r.outcome !== 'APPLIED') { renderAnalisis(); return r; }
    const antes = bastAn;
    bastAn = r.state;
    if (bastAn.status === 'LOADING_CONTEXT' && bastAn.contextVersion !== antes.contextVersion) cargarContextoAn(bastAn.contextVersion);
    if (bastAn.status === 'SENDING' && bastAn.requestId !== antes.requestId) pedirAnalisis(bastAn);
    renderAnalisis();
    return r;
  }
  // Se llama en cada render del bastanteo con el JSON vigente.
  function sincronizarAnalisis(j) {
    if (!j) { bastAn = EST.initialState; bastAnFirma = ''; renderAnalisis(); return; }
    const grouping = agrupamientoBast(), firma = grouping + '\n' + JSON.stringify(j);
    if (firma === bastAnFirma && bastAn.status !== 'IDLE') return;
    bastAnFirma = firma;
    aplicarAn(bastAn.status === 'IDLE' ? EST.transition(bastAn, { type: 'LOAD_CONTEXT', grouping }) : EST.transition(bastAn, { type: 'SELECT_GROUPING', grouping }));
  }
  function cargarContextoAn(contextVersion) {
    setTimeout(() => {
      let msg;
      try { const json = jsonV1(); msg = { type: 'CONTEXT_LOADED', contextVersion, data: { json, modelo: M.modeloBastanteo(json) } }; }
      catch (e) { msg = { type: 'CONTEXT_FAILED', contextVersion, error: { message: String(e.message || e) } }; }
      aplicarAn(EST.receive(bastAn, msg));
    }, 0);
  }
  function pedirAnalisis(s) {
    const { requestId, contextVersion } = s, { json, modelo } = s.context.data, ref = bastAnRef && bastAnRef.json;
    setTimeout(() => {
      let msg;
      try { msg = { type: 'RESPONSE', requestId, contextVersion, analysis: M.analizarBastanteo(json, modelo, ref) }; }
      catch (e) { msg = { type: 'FAILURE', requestId, contextVersion, error: { message: String(e.message || e) } }; }
      aplicarAn(EST.receive(bastAn, msg));
    }, 0);
  }
  const nuevoPedidoAn = () => `an-${Date.now()}-${++bastAnPedidos}`;
  function renderAnalisis() {
    const s = bastAn, chip = $('bastAnEstado');
    const [clase, texto] = s.status === 'IDLE' ? ['gris', 'Sin contexto'] : s.status === 'LOADING_CONTEXT' ? ['gris', 'Cargando contexto…'] :
      s.status === 'SENDING' ? ['warn', 'Analizando…'] : s.status === 'ERROR' ? ['bad', s.stage === 'CONTEXT' ? 'Falló la carga del contexto' : 'Falló el análisis'] :
      !s.analysis ? ['gris', 'Listo para analizar'] : s.analysis.status === 'OK' ? ['ok', 'Sin observaciones'] : ['bad', 'Con observaciones'];
    chip.className = 'chip ' + clase; chip.textContent = texto;
    $('btnBastAnalizar').disabled = s.status !== 'READY';
    $('btnBastAnReintentar').classList.toggle('oculto', !(s.status === 'ERROR' && s.stage === 'REQUEST'));
    $('btnBastAnContexto').classList.toggle('oculto', s.status !== 'ERROR');
    $('bastAnRefNombre').innerHTML = bastAnRef ? `contra <b>${esc(bastAnRef.nombre)}</b> <a href="#" id="bastAnRefQuitar">quitar</a>` : '';
    renderChat();
    const an = s.status === 'IDLE' || s.status === 'LOADING_CONTEXT' ? null : s.analysis;
    $('bastAnResultado').innerHTML = (s.status === 'ERROR' ? aviso('bad', esc(s.error.message)) : '') +
      (an ? aviso(an.status === 'OK' ? 'ok' : 'bad', `<b>${esc(an.summary)}</b>${s.status === 'READY' ? '' : ' <span class="sub">(análisis anterior)</span>'}` +
        (an.findings.length ? `<details${an.status === 'OK' ? '' : ' open'}><summary>${an.findings.length} hallazgo${an.findings.length > 1 ? 's' : ''}</summary>` +
          an.findings.map(f => `<div>${esc(f)}</div>`).join('') + '</details>' : '')) : '') +
      (s.status === 'IDLE' ? '' : `<p class="sub" style="margin:0 0 6px">${esc(s.grouping)} · contexto v${s.contextVersion}</p>`);
  }
  $('btnBastAnalizar').addEventListener('click', () => { if (bastAn.status === 'READY') aplicarAn(EST.transition(bastAn, { type: 'SEND', requestId: nuevoPedidoAn() })); });
  $('btnBastAnReintentar').addEventListener('click', () => { if (bastAn.status === 'ERROR') aplicarAn(EST.transition(bastAn, { type: 'RETRY', requestId: nuevoPedidoAn() })); });
  $('btnBastAnContexto').addEventListener('click', () => { if (bastAn.status === 'ERROR') aplicarAn(EST.transition(bastAn, { type: 'RETRY_CONTEXT' })); });
  $('btnBastAnRef').addEventListener('click', () => $('archivoBastRef').click());
  $('archivoBastRef').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      if (!json || !Array.isArray(json.reglasFirma) || !Array.isArray(json.apoderados)) throw new Error('No es un JSON de bastanteo 1.0 (falta apoderados o reglasFirma).');
      bastAnRef = { nombre: f.name, json };
      actualizarSoloSistema();
      renderAnalisis();
      toast('Referencia cargada: tocá Analizar para comparar');
    } catch (err) { informar('JSON de referencia inválido', esc(err.message || err)); }
  });
  $('bastAnRefNombre').addEventListener('click', e => { if (e.target.id === 'bastAnRefQuitar') { e.preventDefault(); bastAnRef = null; actualizarSoloSistema(); renderAnalisis(); } });
  let bastTcAuto = false;
  function renderV1Avisos() {
    if (!bast.poderes.length) { $('bastV1Avisos').innerHTML = ''; sincronizarAnalisis(null); return; }
    const j = jsonV1();
    sincronizarAnalisis(j);
    if (!bastTcAuto && !bastTcActual() && !(bast.cliente && bast.cliente.tc) && j.reglasFirma.some(r => r.monto)) { bastTcAuto = true; setTimeout(() => traerTcBast(false), 0); }
    const conLetras = bast.cliente && bast.cliente.firmantes.some(f => f.uso && f.uso.grupo);
    const ren = Object.entries(j.renombre).filter(([a, b]) => a !== b);
    $('bastV1Avisos').innerHTML = (!conLetras && $('bastFuenteGrupos').value === 'planilla' ? aviso('warn', 'La planilla no designa grupos con letra: se usan los grupos de los poderes (o los armados por agrupamiento).') : '') +
      (ren.length ? aviso('ok', 'Grupos de la planilla: ' + ren.map(([a, b]) => `${esc(a)} del poder → ${esc(b)}`).join(' · ')) : '') +
      (j.avisos.length ? aviso('warn', j.avisos.map(esc).join('<br>')) : '') +
      (j.unificaciones.length ? aviso('ok', '<b>Reglas unificadas:</b><br>' + j.unificaciones.map(esc).join('<br>')) : '') +
      (M.validarJsonBastanteo(j).length ? aviso('bad', '<b>No cumple las reglas del sistema:</b><br>' + M.validarJsonBastanteo(j).map(esc).join('<br>')) : aviso('ok', 'Cumple las reglas del sistema (quorum, grupos y firmantes).')) +
      `<p class="sub">${j.apoderados.length} apoderados · ${j.reglasFirma.length} reglas de firma</p>`;
    mostrarCorrecciones();
    renderVistaAgrupada();
  }
  // Tipo de cambio Com. A 3500 para los topes en dólares y en pesos: el último publicado hasta hoy (API del BCRA, la base
  // o el com3500.xls).
  const bastTcActual = () => { const v = String($('bastTc').value).trim(); const tc = Number(/,/.test(v) ? v.replace(/\./g, '').replace(',', '.') : v);
    return tc > 0 ? { tc, fecha: $('bastTcFecha').value } : null; };
  const refrescarV1 = () => { renderV1Avisos(); if (!$('bastUnicoJson').classList.contains('oculto')) $('bastUnicoJson').textContent = JSON.stringify(jsonV1(), null, 2); };
  function usarTcBast(lista, fuente) {
    const hoy = new Date().toISOString().slice(0, 10);
    const r = lista.filter(x => x.fecha <= hoy).pop() || lista[lista.length - 1];
    if (!r) throw new Error('No hay cotizaciones.');
    $('bastTc').value = String(r.tc).replace('.', ','); $('bastTcFecha').value = r.fecha;
    $('bastTcEstado').innerHTML = aviso('ok', `TC Com. A 3500 del ${esc(fechaAr(r.fecha))}: ${esc(String(r.tc).replace('.', ','))} (${esc(fuente)}).`);
    refrescarV1();
  }
  let bastTcBuscando = false;
  async function traerTcBast(manual) {
    if (bastTcBuscando) return;
    bastTcBuscando = true; $('btnBastTcBcra').disabled = true;
    $('bastTcEstado').innerHTML = '<p class="sub">Buscando el tipo de cambio Com. A 3500…</p>';
    const h = new Date(), desde = new Date(h.getFullYear(), h.getMonth(), h.getDate() - 15).toISOString().slice(0, 10), hasta = h.toISOString().slice(0, 10);
    const errores = [];
    let lista = [], fuente = '';
    for (const v of ['v4.0', 'v3.0']) {
      if (lista.length) break;
      try {
        const r = await fetch(`https://api.bcra.gob.ar/estadisticas/${v}/monetarias/5?desde=${desde}&hasta=${hasta}`, { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        lista = M.leerTcApiBcra(await r.json()); fuente = 'API del BCRA';
      } catch (e) { errores.push(`API ${v}: ${e.message || e}`); }
    }
    if (!lista.length && almacen && typeof almacen.rpc === 'function') {
      try { const j = await almacen.rpc('tc_bcra', { p_desde: desde, p_hasta: hasta }); if (j && j.status === 200) { lista = M.leerTcApiBcra(j); fuente = 'API del BCRA (por la base)'; } else errores.push('base: ' + ((j && j.error) || 'sin respuesta')); }
      catch (e) { errores.push('base: ' + (e.message || e)); }
    }
    if (!lista.length) {
      try { const r = await fetch(URL_COM3500, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status);
        const wb = XLSX.read(await r.arrayBuffer(), { type: 'array' }); lista = M.leerCom3500(wb.SheetNames.flatMap(n => filasHoja(wb.Sheets[n]))); fuente = 'BCRA com3500.xls'; }
      catch (e) { errores.push('com3500.xls: ' + (e.message || e)); }
    }
    bastTcBuscando = false; $('btnBastTcBcra').disabled = false;
    if (lista.length) { usarTcBast(lista, fuente); return; }
    $('bastTcEstado').innerHTML = aviso('warn', `No se pudo traer el tipo de cambio automáticamente. Bajá <a href="${URL_COM3500}" target="_blank" rel="noopener">com3500.xls</a> y subilo con <b>Subir com3500.xls</b>, o escribilo.` +
      (manual ? `<br><span class="sub">${esc(errores.join(' · '))}</span>` : ''));
  }
  $('btnBastTcBcra').addEventListener('click', () => traerTcBast(true));
  // (El TC de la planilla del cliente tiene prioridad: el del BCRA se busca solo si la planilla no lo trae.)
  $('btnBastTcArchivo').addEventListener('click', () => $('archivoBastCom3500').click());
  $('archivoBastCom3500').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }); const l = M.leerCom3500(wb.SheetNames.flatMap(n => filasHoja(wb.Sheets[n])));
      if (!l.length) throw new Error('El archivo no tiene fechas con tipo de cambio (¿es el com3500.xls del BCRA?).'); usarTcBast(l, f.name); }
    catch (err) { $('bastTcEstado').innerHTML = aviso('bad', esc(err.message || err)); }
  });
  ['bastTc', 'bastTcFecha'].forEach(id => $(id).addEventListener('change', refrescarV1));
  function actualizarSoloSistema(e) {
    $('bastSoloSistemaCaja').classList.toggle('oculto', !bastAnRef);
    $('bastCompletarRefCaja').classList.toggle('oculto', !bastAnRef);
    if (bastAnRef && !(e && e.type === 'change')) { $('bastSoloSistema').checked = true; $('bastCompletarRef').checked = true; }
    if (bast.poderes.length) { renderV1Avisos(); if (!$('bastUnicoJson').classList.contains('oculto')) $('bastUnicoJson').textContent = JSON.stringify(jsonV1(), null, 2); }
  }
  $('bastSoloSistema').addEventListener('change', actualizarSoloSistema);
  $('bastCompletarRef').addEventListener('change', actualizarSoloSistema);
  $('bastTodosApod').addEventListener('change', () => { buscarCuilesFaltantes(); renderV1Avisos(); if (!$('bastUnicoJson').classList.contains('oculto')) $('bastUnicoJson').textContent = JSON.stringify(jsonV1(), null, 2); });
  $('bastFuenteGrupos').addEventListener('change', () => { renderV1Avisos(); if (!$('bastUnicoJson').classList.contains('oculto')) $('bastUnicoJson').textContent = JSON.stringify(jsonV1(), null, 2); });
  $('btnBastUnico').addEventListener('click', () => {
    const j = jsonV1(), err = M.validarJsonBastanteo(j);
    if (err.length && !confirm(`El JSON no cumple ${err.length} regla(s) del sistema:\n\n${err.slice(0, 8).join('\n')}\n\n¿Descargarlo igual?`)) return;
    descargar(nombreBast(j.empresa.razonSocial), JSON.stringify(j, null, 2), true); });
  $('btnBastUnicoVer').addEventListener('click', () => { const pre = $('bastUnicoJson'); pre.textContent = JSON.stringify(jsonV1(), null, 2); pre.classList.toggle('oculto'); });
  $('btnBastDetalle').addEventListener('click', () => { const u = jsonUnico(); descargar(nombreBast(u.razon_social, '_detalle'), JSON.stringify(u, null, 2), true); });
  // Marcar corrección: se guarda el JSON generado, el corregido y el comentario (colección bastanteoCorrecciones).
  $('btnBastMarcar').addEventListener('click', () => {
    $('bastCorrJson').value = JSON.stringify(jsonV1(), null, 2);
    $('bastCorrComentario').value = '';
    $('bastCorreccion').classList.remove('oculto');
    $('bastCorrComentario').focus();
  });
  $('btnBastCorrCerrar').addEventListener('click', () => $('bastCorreccion').classList.add('oculto'));
  $('btnBastCorrGuardar').addEventListener('click', async () => {
    let corregido;
    try { corregido = JSON.parse($('bastCorrJson').value); } catch (e) { return informar('JSON inválido', 'El JSON corregido no se puede leer: ' + esc(e.message)); }
    const comentario = $('bastCorrComentario').value.trim();
    const generado = jsonV1();
    if (!comentario && JSON.stringify(corregido) === JSON.stringify(generado)) return toast('Escribí qué estaba mal o corregí el JSON');
    try {
      await almacen.guardarCorreccionBastanteo({ cuit: String(generado.empresa.cuit || '').replace(/\D/g, ''), razonSocial: generado.empresa.razonSocial, comentario,
        fuenteGrupos: $('bastFuenteGrupos').value, origen: bast.pdf || '', planilla: bast.xls || '', generado, corregido, detalle: jsonUnico() });
      $('bastCorreccion').classList.add('oculto');
      toast('Corrección guardada');
      correccionesCache.cuit = null;
      mostrarCorrecciones();
    } catch (e) { informar('No se pudo guardar', esc(e.message || e)); }
  });
  // Correcciones guardadas de la misma empresa: se puede bajar la versión corregida.
  const correccionesCache = { cuit: null, lista: [] };
  async function mostrarCorrecciones() {
    if (!bast.poderes.length || !almacen || typeof almacen.correccionesBastanteo !== 'function') { $('bastCorrecciones').innerHTML = ''; return; }
    const cuit = String(jsonUnico().cuit_empresa || '').replace(/\D/g, '');
    if (!cuit) { $('bastCorrecciones').innerHTML = ''; return; }
    if (correccionesCache.cuit !== cuit) {
      correccionesCache.cuit = cuit;
      try { correccionesCache.lista = await almacen.correccionesBastanteo(cuit); } catch (e) { correccionesCache.lista = []; }
    }
    const l = correccionesCache.lista;
    $('bastCorrecciones').innerHTML = l.length ? aviso('warn', `<b>Hay ${l.length} corrección${l.length > 1 ? 'es' : ''} guardada${l.length > 1 ? 's' : ''} de esta empresa.</b>` +
      l.slice(0, 5).map((c, k) => `<div style="margin-top:4px">${esc(String(c.creado || '').slice(0, 10).split('-').reverse().join('/'))} · ${esc(c.comentario || 'sin comentario')} ` +
        `<a href="#" data-bast-corr="${k}">Descargar la versión corregida</a></div>`).join('')) : '';
  }
  $('bastCorrecciones').addEventListener('click', e => {
    const a = e.target.closest('[data-bast-corr]');
    if (!a) return;
    e.preventDefault();
    const c = correccionesCache.lista[Number(a.dataset.bastCorr)];
    if (c && c.corregido) descargar(nombreBast(c.razonSocial, '_corregido'), JSON.stringify(c.corregido, null, 2), true);
  });
  $('btnBastLimpiar').addEventListener('click', () => {
    $('cmpEstado').innerHTML = ''; $('cmpCuit').value = ''; $('cmpNombre').value = ''; cmp.crudo = null;
    Object.assign(bast, { adjChat: [], propuestas: [], ajustesClave: null, ajustesCompClave: null, ajustes: [], limOrig: null, pdf: null, xls: null, poderes: [], poderesTodos: [], poderPresidente: null, avisoPresidente: '', actas: [], otrosPoderes: [], edPorPoder: {}, cliente: null, ediciones: [], cuitsBase: {}, fuenteCuit: {} });
    $('bastPdfNombre').textContent = 'Arrastrá el PDF o hacé clic';
    $('bastXlsNombre').textContent = 'Arrastrá el Excel o hacé clic';
    $('bastUnicoJson').classList.add('oculto');
    $('bastCorreccion').classList.add('oculto');
    bastAnRef = null; $('bastSoloSistemaCaja').classList.add('oculto'); $('bastCompletarRefCaja').classList.add('oculto'); bastChat = null; bastChats.clear(); cuilBuscado.clear();
    renderBastanteo();
    toast('Bastanteo limpio: cargá los archivos del próximo cliente');
  });
  $('btnBastTodos').addEventListener('click', async () => {
    for (let i = 0; i < bast.poderes.length; i++) {
      const j = jsonDe(i);
      await descargar(nombreJsonPoder(i, j), JSON.stringify(j, null, 2), true);
      await new Promise(r => setTimeout(r, 400));
    }
  });

  // ============================================================ LOTE

  function periodoActual() {
    const d = new Date();
    return String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0');
  }

  let clientePendiente = null; // cliente recién creado para dejarlo seleccionado

  function renderSelectClientes() {
    const sel = $('fCliente');
    const previo = clientePendiente || sel.value;
    clientePendiente = null;
    const clientes = datos().clientes;
    const hay = clientes.length > 0;
    $('sinClientes').classList.toggle('oculto', hay);
    $('cardFormulario').classList.toggle('oculto', !hay);
    $('cardArchivo').classList.toggle('oculto', !hay);
    sel.innerHTML = hay ? '<option value="">Elegí un cliente…</option>' + clientes.map(c =>
      `<option value="${c.id}">${esc(c.nombre)} · Negocio ${esc(c.negocio)} · ${esc(c.cuit)}</option>`).join('') : '';
    if (previo && clientePorId(previo)) sel.value = previo;
    else if (clientes.length === 1) sel.value = clientes[0].id;
    const hSel = $('hCliente');
    const hPrevio = hSel.value;
    hSel.innerHTML = '<option value="">Todos</option>' + clientes.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
    hSel.value = clientePorId(hPrevio) ? hPrevio : '';
    if (sel.value !== clienteFormulario) alCambiarCliente();
  }

  const tipoAccion = () => document.querySelector('input[name="fTipo"]:checked').value;
  let clienteFormulario = null;

  function alCambiarCliente() {
    clienteFormulario = $('fCliente').value;
    const c = clientePorId(clienteFormulario);
    $('fNegocio').value = c ? c.negocio : '';
    $('fCedente').value = c ? c.cuit : '';
    if (c && c.tasa !== '' && c.tasa != null) $('fTasa').value = c.tasa;
    $('fSecuenciaManual').checked = false;
    actualizarFormulario();
  }

  function actualizarFormulario() {
    const c = clientePorId($('fCliente').value);
    if (c) { $('fNegocio').value = c.negocio; $('fCedente').value = c.cuit; }
    const manual = $('fSecuenciaManual').checked;
    $('fSecuencia').readOnly = !manual;
    if (!manual) $('fSecuencia').value = c ? M.calcularSecuenciaLote(c.ultimaSecuencia, tipoAccion()).secuencia : '';
    const sec = Number($('fSecuencia').value);
    $('fLote').value = !c ? '' : tipoAccion() === 'Alta' ? (Number.isInteger(sec) && sec > 0 ? sec : '') : 0;
    $('fLoteAyuda').textContent = tipoAccion() === 'Alta' ? 'Alta: lote = secuencia' : 'Revolving: lote = 0';
    reevaluarArchivo();
  }

  function parametros() {
    return {
      tipoAccion: tipoAccion(),
      periodo: $('fPeriodo').value.trim(),
      secuencia: Number($('fSecuencia').value),
      lote: Number($('fLote').value),
      tasa: $('fTasa').value.trim().replace(',', '.'),
      negocio: $('fNegocio').value,
      cedente: $('fCedente').value,
    };
  }

  function erroresSecuencia(clienteId, secuencia) {
    const usada = lotesDe(clienteId).find(l => l.secuencia === secuencia);
    return usada ? [`La secuencia ${secuencia} ya fue usada por este cliente (lote del ${new Date(usada.fecha).toLocaleDateString('es-AR')}).`] : [];
  }

  function estadoFormulario() {
    const c = clientePorId($('fCliente').value);
    const p = parametros();
    const faltantes = [
      [!c, 'fCliente', 'Cliente'], [!p.periodo, 'fPeriodo', 'Periodo'],
      [!p.tasa, 'fTasa', 'Tasa de descuento'], [!$('fSecuencia').value, 'fSecuencia', 'Secuencia'],
    ];
    faltantes.forEach(([falta, id]) => $(id).classList.toggle('falta', falta));
    const faltan = faltantes.some(([falta]) => falta);
    const errores = c ? M.validarFormulario(Object.assign({}, p, { tasa: p.tasa === '' ? null : Number(p.tasa) })) : [];
    if (c) errores.push(...erroresSecuencia(c.id, p.secuencia));
    return { cliente: c, p, estado: faltan ? 'INCOMPLETO' : errores.length ? 'REVISAR DATOS' : 'LISTO', errores,
      faltantes: faltantes.filter(([falta]) => falta).map(f => f[2]) };
  }

  function renderEstadoFormulario(ef) {
    const clase = ef.estado === 'LISTO' ? 'ok' : ef.estado === 'INCOMPLETO' ? 'gris' : 'bad';
    let html = `<div class="acciones">Estado del formulario: <span class="chip ${clase}">${ef.estado}</span></div>`;
    if (ef.estado === 'INCOMPLETO') html = html.replace('</div>', ` <span class="sub" style="margin:0">Falta completar: <b>${ef.faltantes.join(', ')}</b></span></div>`);
    if (ef.estado === 'REVISAR DATOS') html += aviso('bad', ef.errores.map(esc).join('<br>'));
    $('estadoFormulario').innerHTML = html;
  }

  ['fPeriodo', 'fTasa', 'fSecuencia'].forEach(id => $(id).addEventListener('input', actualizarFormulario));
  $('fCliente').addEventListener('change', alCambiarCliente);
  $('fSecuenciaManual').addEventListener('change', actualizarFormulario);
  document.querySelectorAll('input[name="fTipo"]').forEach(r => r.addEventListener('change', actualizarFormulario));

  // --- archivo del cliente
  let archivo = null;   // { nombre, hojas: [{hoja, formato, cantidad, filas}], conciliacion }
  let preparado = null; // { reporte, cb, errores, total, hoja }

  const zona = $('zonaLote');
  zona.addEventListener('click', () => $('archivoLote').click());
  zona.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('archivoLote').click(); } });
  zona.addEventListener('dragover', e => { e.preventDefault(); zona.classList.add('encima'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
  zona.addEventListener('drop', e => {
    e.preventDefault(); zona.classList.remove('encima');
    if (e.dataTransfer.files.length) cargarArchivoLote(e.dataTransfer.files);
  });
  $('archivoLote').addEventListener('change', e => {
    const fs = [...e.target.files];
    e.target.value = '';
    if (fs.length) cargarArchivoLote(fs);
  });

  async function cargarArchivoLote(lista) {
    const files = [...lista];
    const file = files[0];
    try {
      $('motivoBloqueo').textContent = 'Leyendo ' + (files.length > 1 ? files.length + ' archivos' : file.name) + '…';
      // Archivos de cesión ya generados (Cuotas / Créditos): no son el archivo del cliente, se arma la carta.
      if (files.every(f => /\.(csv|txt)$/i.test(f.name))) {
        const cab = await Promise.all(files.map(async f => (await f.slice(0, 20).text()).replace(/^\uFEFF/, '').trim()));
        if (cab.some(t => /^CAP\b/i.test(t))) {
          $('motivoBloqueo').textContent = '';
          await armarCartaDesdeCsv(files);
          return;
        }
      }
      // TXT de cuotas por banco (esquema MELI): todos los archivos empiezan con la cabecera CUOTAS.
      const txts = files.every(f => /\.txt$/i.test(f.name))
        ? await Promise.all(files.map(async f => ({ nombre: f.name, texto: await f.text() }))) : null;
      if (txts && txts.every(t => /^\uFEFF?CUOTAS/i.test(t.texto))) {
        archivo = { nombre: files.length > 1 ? `${files.length} archivos TXT` : file.name, txtMeli: txts.map(t => M.leerTxtMeli(t.nombre, t.texto)),
          crudas: [], hojas: [], conciliacion: null, interfazDe: undefined };
      } else {
        // Varios archivos (Excel o CSV) del mismo cliente: se leen todos y se consolidan en un solo lote (una exportación de carta y de CSV).
        const unicos = [], vistos = new Set(), repetidos = [];
        files.forEach(f => { const k = `${f.name}|${f.size}`; if (vistos.has(k)) repetidos.push(f.name); else { vistos.add(k); unicos.push(f); } });
        if (repetidos.length) toast(`Se ignoró ${repetidos.length === 1 ? 'un archivo repetido' : repetidos.length + ' archivos repetidos'}: ${repetidos.join(', ')}.`);
        const archivos = [];
        for (const f of unicos) archivos.push({ nombre: f.name, crudas: await leerHojas(f) });
        const concDe = a => { const c = a.crudas.find(h => M.normalizar(h.hoja).startsWith('conciliacion')); return c ? M.leerConciliacion(c.filas) : null; };
        const concs = archivos.map(concDe);
        // Con varios archivos el Bruto de la conciliación es la suma de los de cada archivo (si alguno no lo trae, no se controla).
        const conciliacion = archivos.length === 1 ? concs[0] : concs.every(c => c && c.bruto != null) ? { bruto: M.round2(concs.reduce((t, c) => t + c.bruto, 0)), fechaCesion: concs[0].fechaCesion } : null;
        archivo = { nombre: archivos.length === 1 ? archivos[0].nombre : archivos.map(a => a.nombre).join(' + ').slice(0, 150), crudas: archivos[0].crudas, archivos: archivos.length > 1 ? archivos : null,
          hojas: [], conciliacion, interfazDe: undefined };
      }
      $('aNombre').value = archivo.nombre;
      $('aMonto').innerHTML = Object.entries(M.COLUMNAS_MONTO).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
      // Tipo de acción: si el nombre del archivo lo indica, se toma de ahí.
      const n = M.normalizar(file.name);
      if (/\brevolving\b/.test(n)) document.querySelector('input[name="fTipo"][value="Revolving"]').checked = true;
      else if (/\balta\b/.test(n)) document.querySelector('input[name="fTipo"][value="Alta"]').checked = true;
      $('detalleArchivo').classList.remove('oculto');
      actualizarFormulario();
      if (cartaPendiente) await generarCartaSola();
    } catch (err) {
      archivo = null; preparado = null;
      $('detalleArchivo').classList.add('oculto');
      toast('No se pudo leer el archivo');
      $('motivoBloqueo').innerHTML = `<span style="color:var(--bad)">${esc(err.message || err)}</span>`;
      $('btnProcesar').disabled = true;
    }
  }

  // Detecta las hojas útiles según la interfaz del cliente elegido (o el formato automático).
  // Devuelve un mensaje de error si el archivo no coincide.
  function prepararHojas() {
    const c = clientePorId($('fCliente').value);
    const interfaz = (c && c.interfaz) || null;
    const claveInterfaz = JSON.stringify(interfaz);
    if (archivo.interfazDe === claveInterfaz) return archivo.errorHojas || null;
    archivo.interfazDe = claveInterfaz;
    const esMeli = !!(interfaz && interfaz.tipo === 'meli-txt');
    if (archivo.txtMeli || esMeli) {
      archivo.interfaz = interfaz;
      const cant = archivo.txtMeli ? archivo.txtMeli.reduce((s, t) => s + t.filas.length, 0) : 0;
      archivo.hojas = archivo.txtMeli && esMeli ? [{ hoja: 'TXT MELI', formato: 'meli', cantidad: cant, filas: [] }] : [];
      archivo.errorHojas = !esMeli
        ? `Estos TXT son del esquema MELI y ${c ? c.nombre : 'el cliente'} no usa esa interfaz. Elegí el cliente MELI o cambiale la interfaz en Clientes.`
        : !archivo.txtMeli ? `${c.nombre} usa el esquema MELI: cargá los TXT de cuotas por banco (CUOTA_<BANCO>_<fecha>.txt). Podés elegir varios a la vez.` : null;
      $('aHoja').innerHTML = archivo.hojas.map((h, i) => `<option value="${i}">TXT de cuotas MELI — ${archivo.txtMeli.length} archivos (${fmtEntero(h.cantidad)} filas)</option>`).join('');
      return archivo.errorHojas;
    }
    const detectar = h => (interfaz ? M.detectarHojaInterfaz(h.hoja, h.filas, interfaz) : M.detectarHoja(h.hoja, h.filas));
    let crudasUso = archivo.crudas;
    archivo.avisosFusion = null; archivo.detalleFusion = null;
    if (archivo.archivos) {
      const fu = M.fusionarHojas(archivo.archivos, detectar);
      crudasUso = fu.crudas; archivo.avisosFusion = fu.avisos; archivo.detalleFusion = fu.detalle;
    }
    const hojas = crudasUso.map(h => Object.assign(detectar(h), { filas: h.filas }));
    const utiles = hojas.filter(h => h.formato && M.normalizar(h.hoja) !== 'glosario');
    archivo.hojas = utiles;
    archivo.interfaz = interfaz;
    archivo.errorHojas = utiles.length ? null : interfaz
      ? `El archivo no tiene las columnas de la interfaz de ${c.nombre} (${interfaz.banco}, ${interfaz.fecha}, ${interfaz.monto}). Revisá el archivo o la interfaz del cliente.`
      : 'No se encontró una hoja con los datos esperados (columnas cod_entidad_bancaria / dat_reconciliation_estimated_date, o COD_BANCO / MONTO / FECHA_VENCIMIENTO). Si el cliente usa otro formato, cargale una interfaz en Clientes.';
    // Por defecto: la hoja con más filas (en automático, la de cupones GetNet).
    const porDefecto = (interfaz ? utiles : utiles.filter(h => h.formato === 'getnet' || h.formato === 'getnetCupones')).slice().sort((a, b) => b.cantidad - a.cantidad)[0] || utiles[0];
    $('aHoja').innerHTML = utiles.map((h, i) => `<option value="${i}" ${h === porDefecto ? 'selected' : ''}>${esc(h.hoja)} — ${interfaz ? 'Interfaz ' + esc(interfaz.nombre) : M.FORMATOS[h.formato].nombre} (${fmtEntero(h.cantidad)} filas)</option>`).join('');
    return archivo.errorHojas;
  }
  $('aHoja').addEventListener('change', reevaluarArchivo);
  $('aMonto').addEventListener('change', () => { if (archivo) archivo.columnaManual = true; reevaluarArchivo(); });

  function reevaluarArchivo() {
    if (!almacen || !almacen.datos) return;
    const ef = estadoFormulario();
    renderEstadoFormulario(ef);
    const bloqueos = [];
    if (almacen.puedeEscribir === false) bloqueos.push('tu acceso es de solo lectura');
    if (!ef.cliente) bloqueos.push('elegí el cliente');
    else if (ef.estado !== 'LISTO') bloqueos.push('completá el formulario');
    if (!datos().bancos.length) bloqueos.push('cargá la tabla de bancos');
    if (!archivo) {
      preparado = null;
      bloqueos.push('cargá el archivo del cliente');
      mostrarBloqueo(bloqueos);
      return;
    }
    const errorHojas = prepararHojas();
    if (errorHojas) {
      preparado = null;
      $('resumenArchivo').innerHTML = aviso('bad', esc(errorHojas));
      $('controlBancos').innerHTML = '';
      $('aMontoCaja').classList.add('oculto');
      bloqueos.push('el archivo no coincide con el formato del cliente');
      mostrarBloqueo(bloqueos);
      return;
    }
    const hoja = archivo.hojas[Number($('aHoja').value) || 0];
    $('aMontoCaja').classList.toggle('oculto', hoja.formato !== 'getnet');
    // GetNet: la columna de MONTO se elige sola (coincidencia con el Bruto o monto de la compra repetido en cada cuota); si el usuario la cambia, se respeta.
    let notaColumna = '';
    if (hoja.formato === 'getnet') {
      if (!hoja._colAuto) hoja._colAuto = M.columnaMontoGetnet(hoja.filas, hoja, archivo.conciliacion && archivo.conciliacion.bruto != null ? archivo.conciliacion.bruto : null);
      if (!archivo.columnaManual && $('aMonto').value !== hoja._colAuto.columna) $('aMonto').value = hoja._colAuto.columna;
      if (!archivo.columnaManual && hoja._colAuto.motivo && hoja._colAuto.columna === 'vlu_installment_amount')
        notaColumna = aviso('ok', `Se tomó <b>vlu_installment_amount</b> (monto de la cuota) como MONTO: ${esc(hoja._colAuto.motivo)}. Con <b>vlu_transaction_amount</b> el total sería $ ${fmtMonto(hoja._colAuto.totalTransaccion)}.`);
    }
    let reporte, bancosUso = datos().bancos, meli = null;
    if (hoja.formato === 'meli') {
      meli = armarReporteMeli();
      reporte = meli.reporte;
      bancosUso = M.bancosParaMeli(datos().bancosMeli, datos().bancos);
    } else reporte = M.armarReporte(hoja.filas, hoja, { columnaMonto: $('aMonto').value, interfaz: archivo.interfaz,
      codigoPorNombre: M.crearBuscadorBancoPorNombre(datos().bancos, datos().bancosMeli) });
    const errores = M.controlarReporte(reporte);
    const cb = M.controlarBancos(reporte, bancosUso);
    const total = M.sumaCentavos(reporte.map(r => r.MONTO || 0));
    // Sin Math.min(...fechas): con cientos de miles de filas excede la pila ("Maximum call stack size exceeded").
    const fechas = reporte.map(r => r.FECHA_VENCIMIENTO).filter(f => f != null);
    preparado = { reporte, errores, cb, total, hoja, bancosUso,
      opcCuotas: meli ? { orden: 'nombre' } : null, opcCreditos: meli ? { nombre: 'sinComas' } : null };

    let html = `<div class="kpis">
      <div class="kpi"><b>${fmtEntero(reporte.length)}</b><span>filas del reporte</span></div>
      <div class="kpi"><b>${fmtEntero(cb.detalle.length)}</b><span>bancos distintos</span></div>
      <div class="kpi"><b>${fechas.length ? M.fechaLegible(fechas.reduce((a, b) => b < a ? b : a)) + ' – ' + M.fechaLegible(fechas.reduce((a, b) => b > a ? b : a)) : '—'}</b><span>vencimientos</span></div>
      <div class="kpi"><b>$ ${fmtMonto(total)}</b><span>total MONTO</span></div></div>`;
    if (archivo.conciliacion && archivo.conciliacion.bruto != null && hoja.formato === 'getnet') {
      const bruto = archivo.conciliacion.bruto;
      const cuotas = M.round2(M.armarReporte(hoja.filas, hoja, { columnaMonto: 'vlu_installment_amount' }).reduce((s, r) => s + (r.MONTO || 0), 0));
      html += Math.abs(bruto - total) < 0.01
        ? aviso('ok', `El total coincide con el Bruto de la hoja Conciliación ($ ${fmtMonto(bruto)}).`)
        : aviso('warn', `Atención: el total MONTO ($ ${fmtMonto(total)}) no coincide con el Bruto de la hoja Conciliación ($ ${fmtMonto(bruto)}).` +
          (Math.abs(bruto - cuotas) < 0.01 && $('aMonto').value !== 'vlu_installment_amount' ? ' El Bruto coincide con la suma de <b>vlu_installment_amount</b>; revisá la columna elegida para MONTO.' : ''));
    }
    if (reporte.ignoradas) {
      const pie = (reporte.totalesPie || [])[0];
      html += pie != null && Math.abs(pie - total) >= 0.01
        ? aviso('warn', `Se ignoró ${reporte.ignoradas === 1 ? 'una fila' : reporte.ignoradas + ' filas'} sin banco ni fecha (total al pie). Atención: ese total ($ ${fmtMonto(pie)}) no coincide con la suma de los cupones ($ ${fmtMonto(total)}); revisá el archivo con el cliente.`)
        : aviso('ok', `Se ignoró ${reporte.ignoradas === 1 ? 'una fila' : reporte.ignoradas + ' filas'} sin banco ni fecha${pie != null ? ' (total al pie, coincide con la suma)' : ''}.`);
    }
    if (meli) html += meli.html;
    html += notaColumna;
    if (archivo.detalleFusion) {
      html += aviso('ok', `<b>Lote consolidado de ${archivo.detalleFusion.length} archivos</b> (una sola carta y un solo CSV):<ul style="margin:6px 0 0 18px">${archivo.detalleFusion.map(d => `<li>${esc(d.archivo)} · ${fmtEntero(d.filas)} filas</li>`).join('')}</ul>`);
      if ((archivo.avisosFusion || []).length) html += aviso('warn', archivo.avisosFusion.map(esc).join('<br>'));
    }
    if (errores.length) html += aviso('bad', `<b>El archivo tiene ${errores.length} filas con datos inválidos:</b><ul>${errores.slice(0, 8).map(e => `<li>${esc(e)}</li>`).join('')}${errores.length > 8 ? '<li>…</li>' : ''}</ul>`);
    $('resumenArchivo').innerHTML = html;

    if (cb.conProblemas.length) {
      $('controlBancos').innerHTML = aviso('bad', `<b>ACTUALIZAR BANCOS:</b> ${cb.conProblemas.length} bancos del archivo no están completos en la tabla Bancos. Corregilos para poder procesar.`) +
        `<div class="tabla-caja"><table><thead><tr><th class="num">Cód.</th><th>Nombre en el archivo</th><th class="num">Filas</th><th>Problema</th><th></th></tr></thead><tbody>${
          cb.conProblemas.map(d => `<tr><td class="num">${d.codigo}</td><td>${esc(d.nombreArchivo)}</td><td class="num">${d.filas}</td>
          <td>${esc(d.problemas.join(' · '))}</td><td>${meli ? '<button class="btn chico" data-ir="bancosmeli">Ir a Bancos MELI</button>' : `<button class="btn chico" data-escribe data-arreglar-banco="${d.codigo}">${d.banco ? 'Editar banco' : 'Agregar banco'}</button>`}</td></tr>`).join('')}</tbody></table></div>`;
    } else {
      $('controlBancos').innerHTML = cb.detalle.length ? aviso('ok', `Mapeo de bancos OK: los ${cb.detalle.length} bancos del archivo tienen CUIT, provincia y sucursal.`) : '';
    }
    if (!reporte.length) bloqueos.push('el archivo no tiene filas');
    if (errores.length) bloqueos.push('corregí las filas inválidas del archivo');
    if (cb.conProblemas.length) bloqueos.push('completá los bancos marcados');
    if (meli && meli.sinBanco.length) bloqueos.push('hay TXT sin banco en la tabla Bancos MELI');
    if (meli && meli.conErrores.length) bloqueos.push('hay TXT con errores de formato');
    const choques = M.prefijosRepetidos(cb.detalle.map(d => d.codigo));
    if (choques.length) {
      $('controlBancos').innerHTML += aviso('bad', '<b>Números de crédito repetidos:</b> ' + choques.map(c =>
        `los bancos ${c.bancos.join(' y ')} comparten los 3 dígitos ${c.prefijo}`).join('; ') + '. Revisá los códigos de banco del archivo.');
      bloqueos.push('hay bancos con los mismos 3 dígitos');
    }
    mostrarBloqueo(bloqueos);
    aplicarPermisos();
  }

  // Reporte a partir de los TXT MELI: detecta el banco de cada archivo en la tabla Bancos MELI.
  function armarReporteMeli() {
    const reporte = [], sinBanco = [], conErrores = [], filasTabla = [];
    archivo.txtMeli.forEach(t => {
      const m = M.bancoMeliDeTxt(t, datos().bancosMeli);
      if (t.errores.length) conErrores.push(t);
      if (!m) sinBanco.push(t);
      else t.filas.forEach(f => reporte.push({ ID_LOTE: t.archivo, COD_BANCO: Number(m.banco.numero), NOMBRE_BANCO: t.cobis || m.banco.cobis,
        MONTO: f.monto, FECHA_VENCIMIENTO: f.fecha, PLAZO: null, TNA: null, TEA: null, CFT: null }));
      filasTabla.push(`<tr><td>${esc(t.archivo)}</td><td>${m ? `<b>${esc(m.banco.numero)}</b> · ${esc(m.banco.nombre || m.banco.cobis)}` : '<span class="chip bad">Sin banco</span>'}</td>
        <td>${m ? (m.por === 'nombre' ? 'Nombre del archivo' : 'CUIT de la cabecera') : ''}${m && m.cuitDistinto ? ' <span class="chip warn" title="El CUIT de la cabecera no coincide con el de la tabla">CUIT distinto</span>' : ''}</td>
        <td>${esc(t.cuit)}</td><td class="num">${fmtEntero(t.filas.length)}</td><td class="num">${fmtMonto(t.filas.reduce((s, f) => s + f.monto, 0))}</td>
        <td>${t.errores.length ? `<span class="chip bad" title="${esc(t.errores.join(' · '))}">${esc(t.errores[0])}</span>` : '<span class="chip ok">OK</span>'}</td></tr>`);
    });
    let html = `<h3>Archivos TXT (${archivo.txtMeli.length})</h3><div class="tabla-caja" style="max-height:320px"><table><thead><tr><th>Archivo</th><th>Banco detectado</th><th>Detectado por</th>
      <th>CUIT cabecera</th><th class="num">Registros</th><th class="num">Total</th><th>Control</th></tr></thead><tbody>${filasTabla.join('')}</tbody></table></div>`;
    if (sinBanco.length) html += aviso('bad', `<b>${sinBanco.length} TXT sin banco:</b> ${esc(sinBanco.map(t => t.archivo).join(', '))}. Agregalos en la solapa Bancos MELI (nombre COBIS o CUIT). <button class="btn chico" type="button" data-ir="bancosmeli">Ir a Bancos MELI</button>`);
    if (conErrores.length) html += aviso('bad', `<b>${conErrores.length} TXT con errores:</b><ul>${conErrores.map(t => `<li>${esc(t.archivo)}: ${esc(t.errores.join(' · '))}</li>`).join('')}</ul>`);
    return { reporte, sinBanco, conErrores, html };
  }

  function mostrarBloqueo(bloqueos) {
    $('btnProcesar').disabled = procesando || bloqueos.length > 0;
    $('motivoBloqueo').textContent = bloqueos.length ? 'Para procesar: ' + bloqueos.join(', ') + '.' : '';
  }

  $('controlBancos').addEventListener('click', e => {
    const b = e.target.closest('[data-arreglar-banco]');
    if (!b) return;
    const codigo = Number(b.dataset.arreglarBanco);
    const existente = datos().bancos.find(x => Number(x.codigo) === codigo);
    const det = preparado.cb.detalle.find(d => d.codigo === codigo);
    abrirBanco(existente, { codigo, nombre: String(det.nombreArchivo || '').slice(0, 30), codCredito: M.codigoCreditoPorDefecto(codigo) });
  });

  // --- procesar
  let procesando = false;

  $('btnProcesar').addEventListener('click', async () => {
    const ef = estadoFormulario();
    if (ef.estado !== 'LISTO' || !preparado || preparado.errores.length || preparado.cb.conProblemas.length) { reevaluarArchivo(); return; }
    const c = ef.cliente;
    const p = Object.assign({}, ef.p, { tasa: Number(ef.p.tasa) });
    const manual = $('fSecuenciaManual').checked;
    const firma = [archivo.nombre, preparado.hoja.hoja, preparado.reporte.length, preparado.total].join('|');
    const repetido = lotesDe(c.id).find(l => l.firma === firma);
    let mensaje = `<table style="width:auto"><tbody>
      <tr><td>Cliente</td><td><b>${esc(c.nombre)}</b></td></tr><tr><td>Tipo de acción</td><td><b>${p.tipoAccion}</b></td></tr>
      <tr><td>Secuencia</td><td><b>${p.secuencia}</b></td></tr><tr><td>Lote</td><td><b>${p.lote}</b></td></tr>
      <tr><td>Periodo</td><td>${esc(p.periodo)}</td></tr><tr><td>Tasa</td><td>${p.tasa}</td></tr>
      <tr><td>Total</td><td>$ ${fmtMonto(preparado.total)}</td></tr></tbody></table>`;
    if (repetido) mensaje = aviso('warn', `Este archivo ya se procesó para ${esc(c.nombre)} con la secuencia ${repetido.secuencia}.`) + mensaje;
    if (!await confirmar('Generar lote', mensaje, 'Generar CSV')) return;

    procesando = true;
    $('btnProcesar').disabled = true;
    $('btnProcesar').textContent = 'Procesando…';
    const archivoActual = archivo, prep = preparado, columnaMonto = $('aMonto').value;
    let resultado = null;
    const r = await intentar(() => almacen.registrarLote(c.id, fresco => {
      // Se recalcula con el cliente releído de la base: si otro usuario procesó un lote mientras tanto, se frena.
      const esperada = M.calcularSecuenciaLote(fresco.ultimaSecuencia, p.tipoAccion).secuencia;
      if (!manual && esperada !== p.secuencia) {
        throw new Error(`Otro usuario procesó un lote de ${fresco.nombre} recién: la próxima secuencia ahora es ${esperada}. El formulario ya se actualizó; revisalo y volvé a generar.`);
      }
      if (erroresSecuencia(c.id, p.secuencia).length) throw new Error(`La secuencia ${p.secuencia} ya fue usada por este cliente.`);
      const hoy = new Date();
      const cuotas = M.generarCuotas(prep.reporte, prep.bancosUso, p, hoy, prep.opcCuotas);
      const creditos = M.generarCreditos(cuotas, prep.bancosUso, p, prep.opcCreditos);
      const txtCuotas = M.txtCuotas(cuotas), txtCreditos = M.txtCreditos(creditos);
      resultado = { cuotas, creditos, txtCuotas, txtCreditos };
      return {
        txtCuotas, txtCreditos,
        cambiosCliente: { ultimaSecuencia: Math.max(fresco.ultimaSecuencia, p.secuencia), tasa: p.tasa },
        lote: {
          id: nuevoId(), clienteId: c.id, fecha: hoy.toISOString(), archivo: archivoActual.nombre, hoja: prep.hoja.hoja,
          columnaMonto: prep.hoja.formato === 'getnet' ? columnaMonto : prep.hoja.formato === 'getnetCupones' ? 'MOV_AMOUNT_INSTALL' : prep.hoja.formato === 'interfaz' ? archivoActual.interfaz.monto : prep.hoja.formato === 'meli' ? 'importe TXT' : 'MONTO', firma,
          interfaz: prep.hoja.formato === 'interfaz' ? archivoActual.interfaz.nombre : prep.hoja.formato === 'meli' ? 'MELI (TXT por banco)' : null,
          tipoAccion: p.tipoAccion, secuencia: p.secuencia, lote: p.lote, periodo: p.periodo, tasa: p.tasa,
          secuenciaAnterior: fresco.ultimaSecuencia, filas: prep.reporte.length,
          cantCuotas: cuotas.filas.length, cantCreditos: creditos.filas.length, total: cuotas.encabezado.totalCapital,
          nombreCuotas: M.nombreArchivo('cuotas', hoy, 'csv', c.nombre), nombreCreditos: M.nombreArchivo('creditos', hoy, 'csv', c.nombre),
        },
      };
    }));
    procesando = false;
    $('btnProcesar').textContent = 'Procesar lote y generar CSV';
    if (!r) { refrescar(); return; }
    if (r.aviso) toast(r.aviso);
    mostrarResultado(r.lote, resultado, prep.reporte, prep.total);
    // El archivo ya procesado se descarta para evitar cargarlo dos veces por error.
    archivo = null; preparado = null;
    $('detalleArchivo').classList.add('oculto');
    $('fSecuenciaManual').checked = false;
    refrescar();
    toast(`Lote generado: secuencia ${r.lote.secuencia}`);
  });

  let resultadoActual = null;

  // Limpiar pantalla: descarta el archivo subido y todo lo que se armó con él (carta y resultado).
  $('btnLimpiarPantalla').addEventListener('click', () => {
    if (procesando) return;
    archivo = null; preparado = null; cartaPendiente = false; cartaBase = null; resultadoActual = null;
    $('archivoLote').value = '';
    $('detalleArchivo').classList.add('oculto');
    $('resumenArchivo').innerHTML = ''; $('controlBancos').innerHTML = ''; $('aNombre').value = '';
    $('motivoBloqueo').textContent = '';
    $('cartaCuerpo').classList.add('oculto'); $('cartaEspera').classList.remove('oculto');
    $('cartaVista').textContent = '';
    $('cardResultado').classList.add('oculto');
    $('fSecuenciaManual').checked = false;
    refrescar();
    toast('Pantalla limpia');
  });

  function mostrarResultado(lote, res, reporte, totalMonto) {
    const { cuotas, creditos } = res;
    resultadoActual = { cuotas, creditos, reporte };
    const c = clientePorId(lote.clienteId);
    $('cardResultado').classList.remove('oculto');
    $('resultadoSub').textContent = `${c ? c.nombre : ''} · ${lote.tipoAccion.toUpperCase()} · Secuencia ${lote.secuencia} · Lote ${lote.lote} · Periodo ${lote.periodo} · Archivo ${lote.archivo}`;
    $('descargasResultado').innerHTML = `
      <button class="btn primario" data-descarga="cuotas">Descargar ${esc(lote.nombreCuotas)}</button>
      <button class="btn primario" data-descarga="creditos">Descargar ${esc(lote.nombreCreditos)}</button>`;
    $('descargasResultado').onclick = e => {
      const b = e.target.closest('[data-descarga]');
      if (!b) return;
      if (b.dataset.descarga === 'cuotas') descargar(lote.nombreCuotas, res.txtCuotas);
      else descargar(lote.nombreCreditos, res.txtCreditos);
    };
    const ce = cuotas.encabezado, re = creditos.encabezado;
    const combinaciones = new Set(reporte.filter(r => r.COD_BANCO != null && r.FECHA_VENCIMIENTO != null).map(r => r.COD_BANCO + '|' + r.FECHA_VENCIMIENTO)).size;
    const controles = [
      ['Cantidad de Cuotas = combinaciones únicas banco–fecha', ce.cantidad === combinaciones, `${ce.cantidad} / ${combinaciones}`],
      ['Cantidad de Créditos = números de crédito únicos', re.cantidad === new Set(cuotas.filas.map(f => f.credito)).size, String(re.cantidad)],
      ['Cuotas: total capital = total valor actual = suma MONTO', Math.abs(ce.totalCapital - totalMonto) < 0.005 && Math.abs(ce.totalValor - totalMonto) < 0.005, `$ ${fmtMonto(ce.totalCapital)}`],
      ['Cuotas: total interés a descuento = 0', ce.totalInteres === 0, fmtMonto(ce.totalInteres)],
      ['Créditos: totales iguales a Cuotas', Math.abs(re.totalCapital - ce.totalCapital) < 0.005 && Math.abs(re.totalValor - ce.totalValor) < 0.005 && re.totalInteres === ce.totalInteres, `$ ${fmtMonto(re.totalCapital)}`],
      ['Sin campos obligatorios vacíos', cuotas.filas.every(f => f.sucursal !== '' && f.cuit !== '' && f.credito !== '') && creditos.filas.every(f => f.nombre !== ''), ''],
    ];
    $('controlesResultado').innerHTML = `<h3>Controles antes de usar el archivo</h3><div class="tabla-caja" style="max-height:none"><table><tbody>${
      controles.map(([t, ok, v]) => `<tr><td>${esc(t)}</td><td class="num">${esc(v)}</td><td>${ok ? '<span class="chip ok">OK</span>' : '<span class="chip bad">REVISAR</span>'}</td></tr>`).join('')}</tbody></table></div>`;
    renderTablaResultado('cuotas');
    prepararCarta({ origen: 'lote', cliente: c, lote, datos: M.datosCartaDesdeLote(cuotas, { secuencia: lote.secuencia, tasa: lote.tasa }), emisores: M.emisoresDeReporte(reporte, datos().bancos.concat(datos().bancosMeli || [])),
      archivoCreditos: lote.nombreCreditos, archivoCuotas: lote.nombreCuotas });
    $('cardCarta').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Carta sin generar los archivos, directamente con los Excel que manda el cliente: del reporte se sacan el monto cedido y las fechas de pago
  // (mismo agrupamiento que las cuotas). No hace falta cliente ni formulario completo: lo que falte (cedente, N° de solicitud, tasa) se escribe en los
  // campos de la carta. No se guarda lote, no se consume la secuencia y no se descargan CSV.
  let cartaPendiente = false;
  async function generarCartaSola() {
    cartaPendiente = false;
    reevaluarArchivo();
    if (!preparado || !preparado.reporte.length) { await informar('El archivo no está listo', archivo ? esc(archivo.errorHojas || 'No se encontraron filas válidas en el archivo.') : 'Cargá el archivo del cliente.'); return; }
    if (preparado.errores.length) { await informar('Revisá el archivo', `El archivo tiene ${preparado.errores.length} filas con datos inválidas: corregilas en el Excel antes de armar la carta.`); return; }
    const ef = estadoFormulario(), c = ef.cliente, p = ef.p, hoy = new Date();
    const secuencia = Number($('fSecuencia').value) > 0 ? Number($('fSecuencia').value) : null;
    const tasa = p.tasa !== '' && isFinite(Number(p.tasa)) ? Number(p.tasa) : null;
    try {
      const datos = M.datosCartaDesdeReporte(preparado.reporte, { secuencia, tasa });
      await prepararCarta({ origen: 'archivo', cliente: c, datos, emisores: M.emisoresDeReporte(preparado.reporte, preparado.bancosUso),
        archivoCreditos: c ? M.nombreArchivo('creditos', hoy, 'csv', c.nombre) : '', archivoCuotas: c ? M.nombreArchivo('cuotas', hoy, 'csv', c.nombre) : '' });
      const faltan = [!c && 'el cedente (razón social)', secuencia == null && 'el N° de solicitud', tasa == null && 'la tasa de descuento'].filter(Boolean);
      $('cartaAviso').innerHTML = aviso('ok', `Carta armada con ${archivo.detalleFusion ? 'los ' + archivo.detalleFusion.length + ' archivos' : 'el archivo'} del cliente (${fmtEntero(preparado.reporte.length)} filas, $ ${fmtMonto(datos.total)}). No se generaron los CSV ni se usó la secuencia.`)
        + (faltan.length ? aviso('warn', `Completá en los campos de abajo: ${faltan.join(', ')}.`) : '');
      toast('Carta armada con el Excel del cliente');
      $('cardCarta').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { await informar('No se pudo armar la carta', esc(err.message || err)); }
  }
  $('btnCartaSinArchivos').addEventListener('click', async () => {
    if (!archivo) { cartaPendiente = true; toast('Elegí el o los Excel del cliente: la carta se arma sola al cargarlos.'); $('archivoLote').click(); return; }
    await generarCartaSola();
  });

  // --- Padrones de consulta (IIBB): se suben una vez por mes y reemplazan al anterior. Se guarda el índice compacto en IndexedDB.
  const padronMem = {};
  let padronAbierto = null;
  function padronBD() {
    if (!padronAbierto) padronAbierto = new Promise((res, rej) => {
      if (!window.indexedDB) { rej(new Error('Este navegador no permite guardar el padrón.')); return; }
      const rq = indexedDB.open('valo-padrones', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('padrones', { keyPath: 'id' });
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    return padronAbierto;
  }
  const padronOp = (modo, fn) => padronBD().then(db => new Promise((res, rej) => {
    const tx = db.transaction('padrones', modo), rq = fn(tx.objectStore('padrones'));
    tx.oncomplete = () => res(rq && rq.result);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('No se pudo guardar el padrón.'));
  }));
  // Copia compartida (Supabase Storage): índice en delta + gzip para que todos los usuarios usen el mismo padrón.
  async function gz(bytes, modo) {
    const cs = new (modo === 'c' ? CompressionStream : DecompressionStream)('gzip');
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer());
  }
  async function empacarPadron(ind) {
    const n = ind.filas, meta = { id: ind.id, filas: n, omitidas: ind.omitidas || 0, publicacion: ind.publicacion, desde: ind.desde, hasta: ind.hasta, archivo: ind.archivo || '', cargado: ind.cargado || 0 };
    const d = new Uint32Array(n); let ok = true, prev = 0;
    for (let i = 0; i < n; i++) { const x = ind.cuits[i] - prev; if (x > 4294967295) { ok = false; break; } d[i] = x; prev = ind.cuits[i]; }
    const cuits = ok ? d : Float64Array.from(ind.cuits.subarray(0, n));
    meta.delta = ok;
    const mb = new TextEncoder().encode(JSON.stringify(meta));
    const partes = [new Uint8Array(new Uint32Array([mb.length]).buffer), mb, new Uint8Array(cuits.buffer), new Uint8Array(ind.perc.buffer, 0, n * 2), new Uint8Array(ind.ret.buffer, 0, n * 2), ind.tipo.subarray(0, n)];
    const tot = partes.reduce((a, b) => a + b.length, 0), buf = new Uint8Array(tot); let o = 0;
    partes.forEach(b => { buf.set(b, o); o += b.length; });
    return gz(buf, 'c');
  }
  async function desempacarPadron(zip) {
    const buf = await gz(zip, 'd'), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const ml = dv.getUint32(0, true), meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + ml))), n = meta.filas;
    let o = 4 + ml;
    const tomar = (T, k) => { const b = buf.slice(o, o + k * T.BYTES_PER_ELEMENT); o += b.length; return new T(b.buffer); };
    const c0 = meta.delta ? tomar(Uint32Array, n) : tomar(Float64Array, n), cuits = new Float64Array(n);
    if (meta.delta) { let a = 0; for (let i = 0; i < n; i++) { a += c0[i]; cuits[i] = a; } } else cuits.set(c0);
    const perc = tomar(Uint16Array, n), ret = tomar(Uint16Array, n), tipo = tomar(Uint8Array, n);
    return Object.assign(meta, { cuits, perc, ret, tipo });
  }
  const padronListo = (async () => {
    for (const id of Object.keys(M.PADRONES)) { try { const r = await padronOp('readonly', st => st.get(id)); if (r) padronMem[id] = r; } catch (e) { /* sin almacenamiento */ } }
    renderPadrones();
  })();
  // Si hay una copia compartida más nueva que la de este navegador, se baja y reemplaza a la local (se llama al tener sesión).
  async function sincronizarPadrones() {
    await padronListo;
    if (almacen && almacen.padronBajar && typeof CompressionStream !== 'undefined') {
      for (const id of Object.keys(M.PADRONES)) {
        try {
          const f = await almacen.padronFecha(id);
          if (!f || (padronMem[id] && padronMem[id].compartido === f)) continue;
          const zip = await almacen.padronBajar(id);
          if (!zip) continue;
          const ind = await desempacarPadron(zip); ind.compartido = f;
          padronMem[id] = ind;
          try { await padronOp('readwrite', st => st.put(ind)); } catch (e) { /* sin almacenamiento */ }
          renderPadrones();
        } catch (e) { console.warn('Padrón compartido:', e); }
      }
    }
  }
  const fechaIsoALegible = iso => iso ? iso.split('-').reverse().join('/') : '—';
  function renderPadrones() {
    const caja = $('padronesLista');
    if (!caja) return;
    const d0 = new Date(), hoy = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
    caja.innerHTML = `<table><thead><tr><th>Padrón</th><th>Estado</th><th></th></tr></thead><tbody>` + Object.values(M.PADRONES).map(pd => {
      const ind = padronMem[pd.id];
      const estado = ind
        ? `Vigencia <b>${fechaIsoALegible(ind.desde)}</b> al <b>${fechaIsoALegible(ind.hasta)}</b> · publicado ${fechaIsoALegible(ind.publicacion)} · ${ind.filas.toLocaleString('es-AR')} CUIT`
          + `<br><span class="sub" style="margin:0">${esc(ind.archivo || '')}${ind.cargado ? ' · cargado el ' + new Date(ind.cargado).toLocaleString('es-AR') : ''}</span>`
          + (ind.hasta && ind.hasta < hoy ? `<br><span style="color:var(--bad)">Vencido: subí el padrón del mes.</span>` : '')
          + (almacen && almacen.padronSubir ? (ind.compartido ? `<br><span style="color:var(--ok,#1a7f37)">Compartido con todos los usuarios.</span>` : `<br><span style="color:var(--bad)">Solo en este navegador: los demás usuarios no lo ven.</span>`) : '')
        : '<span style="color:var(--bad)">Sin cargar</span>';
      return `<tr><td><b>${esc(pd.nombre)}</b><br><span class="sub" style="margin:0">${esc(pd.descripcion)}</span></td><td>${estado}</td>
        <td style="white-space:nowrap"><button class="btn chico primario" type="button" data-padron-cargar="${pd.id}">${ind ? 'Reemplazar' : 'Cargar'}</button>
        ${ind && almacen && almacen.padronSubir && !ind.compartido ? `<button class="btn chico primario" type="button" data-padron-compartir="${pd.id}">Compartir con todos</button>` : ''}
        ${ind ? `<button class="btn chico" type="button" data-padron-quitar="${pd.id}">Quitar</button>` : ''}</td></tr>`;
    }).join('') + '</tbody></table>';
  }
  const pausaUI = () => new Promise(r => setTimeout(r, 30));
  let padronObjetivo = 'iibb';
  // Sube a la copia compartida el padrón que ya está en este navegador. Devuelve 'ok' o 'error:<mensaje>'.
  async function compartirPadron(id, ind) {
    const est = $('padronEstado');
    try {
      est.textContent = 'Compartiendo el padrón con los demás usuarios…'; await pausaUI();
      await almacen.padronSubir(id, await empacarPadron(ind), (i, n) => { est.textContent = `Compartiendo el padrón con los demás usuarios… parte ${i} de ${n}`; });
      ind.compartido = await almacen.padronFecha(id);
      try { await padronOp('readwrite', st => st.put(ind)); } catch (e) { /* sin almacenamiento */ }
      return 'ok';
    } catch (e) { return 'error:' + (e.message || e); }
  }
  async function cargarPadron(id, file) {
    const est = $('padronEstado');
    try {
      est.textContent = `Leyendo ${file.name}…`; await pausaUI();
      let bytes = null;
      if (/\.rar$/i.test(file.name)) {
        if (!window.UnrarJs) throw new Error('No se pudo cargar el descompresor de .rar: descomprimí el archivo y subí el .txt.');
        est.textContent = 'Descomprimiendo el .rar (puede tardar unos segundos)…'; await pausaUI();
        const ex = await window.UnrarJs.createExtractorFromData({ data: await file.arrayBuffer(), wasmBinary: window.UnrarJs.wasmBinary });
        for (const f of ex.extract().files) if (!bytes && !f.fileHeader.flags.directory && /\.txt$/i.test(f.fileHeader.name) && f.extraction) bytes = f.extraction;
        if (!bytes) throw new Error('El .rar no trae ningún .txt.');
      } else if (/\.zip$/i.test(file.name)) throw new Error('Subí el .rar tal como se descarga o el .txt descomprimido.');
      else bytes = new Uint8Array(await file.arrayBuffer());
      est.textContent = 'Indexando el padrón…'; await pausaUI();
      const ind = M.indexarPadronAlicuotas(bytes);
      bytes = null;
      if (!ind.filas) throw new Error('El archivo no tiene el formato del padrón de IIBB (CUIT;alícuotas…): no se encontró ninguna línea válida.');
      ind.archivo = file.name; ind.cargado = Date.now();
      padronMem[id] = ind;
      let guardado = true;
      try { await padronOp('readwrite', st => st.put(ind)); } catch (e) { guardado = false; }
      let compartido = '';
      if (almacen && almacen.padronSubir && typeof CompressionStream !== 'undefined') {
        compartido = await compartirPadron(id, ind);
      }
      renderPadrones();
      est.innerHTML = `Padrón cargado: ${ind.filas.toLocaleString('es-AR')} CUIT, vigencia ${fechaIsoALegible(ind.desde)} al ${fechaIsoALegible(ind.hasta)}${ind.omitidas ? ` (${ind.omitidas} líneas omitidas)` : ''}.`
        + (compartido === 'ok' ? ' <b>Compartido con todos los usuarios.</b>' : compartido ? ` <span style="color:var(--bad)">No se pudo compartir (${esc(compartido.slice(6))}): solo lo ven en este navegador.</span>` : '')
        + (guardado ? ' Reemplazó al anterior.' : ' <span style="color:var(--bad)">No se pudo guardar en este navegador: queda disponible hasta que cierres la página.</span>');
      if (cartaBase) recalcularContra();
      toast('Padrón cargado');
    } catch (err) {
      est.innerHTML = `<span style="color:var(--bad)">${esc(err.message || err)}</span>`;
    }
  }
  $('padronesLista').addEventListener('click', async e => {
    const c = e.target.closest('[data-padron-cargar]'), q = e.target.closest('[data-padron-quitar]');
    const sh = e.target.closest('[data-padron-compartir]');
    if (sh && padronMem[sh.dataset.padronCompartir]) {
      sh.disabled = true;
      const r = await compartirPadron(sh.dataset.padronCompartir, padronMem[sh.dataset.padronCompartir]);
      renderPadrones();
      $('padronEstado').innerHTML = r === 'ok' ? '<b>Compartido con todos los usuarios.</b>' : `<span style="color:var(--bad)">No se pudo compartir (${esc(r.slice(6))}).</span>`;
      return;
    }
    if (c) { padronObjetivo = c.dataset.padronCargar; $('archivoPadron').click(); }
    if (q && window.confirm('¿Quitar el padrón cargado? El cálculo de la percepción de IIBB va a pedir la alícuota a mano hasta que cargues uno nuevo.')) {
      delete padronMem[q.dataset.padronQuitar];
      try { await padronOp('readwrite', st => st.delete(q.dataset.padronQuitar)); } catch (err) { /* sin almacenamiento */ }
      try { if (almacen && almacen.padronBorrar) await almacen.padronBorrar(q.dataset.padronQuitar); } catch (err) { /* sin conexión */ }
      renderPadrones(); if (cartaBase) recalcularContra();
    }
  });
  $('archivoPadron').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) cargarPadron(padronObjetivo, f);
  });
  renderPadrones();

  // --- Carta de cesión (Anexo I): se arma con el lote recién procesado o con los CSV de Cuotas y Créditos ya generados.
  let contraManual = false, liquidManual = false, iibbManual = false;
  let cartaBase = null;   // { datos: { secuencia, tasa, total, fechasPago }, clienteId }
  const cartaPrefs = id => { try { return JSON.parse(localStorage.getItem('valo.carta.' + id) || '{}'); } catch (e) { return {}; } };
  const guardarCartaPrefs = (id, v) => { try { localStorage.setItem('valo.carta.' + id, JSON.stringify(v)); } catch (e) { /* sin almacenamiento local */ } };
  const isoHoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const sinExt = n => String(n || '').replace(/\.(csv|txt)$/i, '');
  async function prepararCarta(o) {
    await padronListo;
    cartaBase = { datos: o.datos, clienteId: o.cliente ? o.cliente.id : null, cuit: String(o.cuit || (o.cliente && o.cliente.cuit) || '').replace(/\D/g, '') };
    const pref = cartaPrefs(cartaBase.clienteId || '_');
    const hoy = isoHoy();
    $('cardCarta').classList.remove('oculto'); $('cartaCuerpo').classList.remove('oculto'); $('cartaEspera').classList.add('oculto');
    $('cCedente').value = pref.cedente || (o.cliente ? o.cliente.nombre : '') || '';
    $('cAlias').value = pref.alias != null ? pref.alias : '';
    $('cFechaCarta').value = hoy; $('cFechaProp').value = hoy; $('cFechaAcep').value = hoy;
    $('cNumero').value = o.datos.secuencia != null ? o.datos.secuencia : '';
    $('cArchCreditos').value = sinExt(o.archivoCreditos); $('cArchCuotas').value = sinExt(o.archivoCuotas);
    $('cTotal').value = fmtMonto(o.datos.total);
    $('cTasa').value = o.datos.tasa != null && isFinite(o.datos.tasa) ? String(o.datos.tasa).replace('.', ',') : '';
    $('cContra').value = ''; contraManual = false; liquidManual = false; iibbManual = false; $('cIIBB').value = '';
    $('cLiquid').value = hoy;
    // Modelo Getnet por defecto para el cedente Getnet (o el que se usó la última vez con este cliente); la fecha de la Oferta Marco y los emisores se recuerdan por cliente.
    $('cModelo').value = pref.modelo || (/getnet|payway/i.test($('cCedente').value) ? 'getnet' : 'anexo1');
    $('cFechaOferta').value = pref.fechaOferta || ''; $('cEmisores').value = (o.emisores || []).join(', ');   // todos los bancos del archivo, separados por comas (se puede editar)
    $('cCbu').value = pref.cbu != null ? pref.cbu : (/getnet|payway/i.test($('cCedente').value) ? '0720000720000003779868' : ''); $('cFirmantes').value = pref.firmantes || '';
    $('cRevolving').value = 'NO';   // Revolving lo elige el usuario; por defecto NO
    mostrarCamposModelo();
    $('cBanco').value = pref.banco || 'Banco de Valores S.A.'; $('cDomicilio').value = pref.domicilio || 'Sarmiento 310';
    $('cartaAviso').innerHTML = (o.errores || []).length ? aviso('warn', o.errores.map(esc).join('<br>')) : '';
    recalcularContra();
  }
  const numeroDeCampo = t => { const v = String(t || '').trim().replace(/\./g, '').replace(',', '.'); return v === '' || !isFinite(Number(v)) ? null : Number(v); };
  function datosCarta() {
    const d = cartaBase ? cartaBase.datos : null;
    if (!d) return null;
    return { cedente: $('cCedente').value, alias: $('cAlias').value, fechaCarta: $('cFechaCarta').value, fechaPropuesta: $('cFechaProp').value, fechaAceptacion: $('cFechaAcep').value,
      secuencia: $('cNumero').value.trim() === '' ? null : Number($('cNumero').value), archivoCreditos: $('cArchCreditos').value.trim(), archivoCuotas: $('cArchCuotas').value.trim(),
      modelo: $('cModelo').value, fechaOferta: $('cFechaOferta').value, emisores: $('cEmisores').value.trim(), revolving: $('cRevolving').value, cbu: $('cCbu').value, firmantes: $('cFirmantes').value,
      total: d.total, tasa: numeroDeCampo($('cTasa').value), contraprestacion: numeroDeCampo($('cContra').value), fechasPago: d.fechasPago, banco: $('cBanco').value.trim(), domicilioBanco: $('cDomicilio').value.trim() };
  }
  // Tipo y alícuota de sellos elegidos en pantalla (por defecto operacional 1,2%).
  function opcionesSellos() {
    const p = numeroDeCampo($('cSellosPct').value);
    const instr = $('cSellos').value === 'instrumental';
    const pct = p == null || !isFinite(p) ? (instr ? 0.01 : 0.012) : p / 100;
    return { sellosTipo: $('cSellos').value === 'instrumental' ? 'instrumental' : 'operacional', sellosPct: pct, sellosTna: pct };
  }
  // Excel con el cálculo del desembolso (mismo esquema que "VA Precio Cesión"): fórmulas vivas, se puede retocar tasa y fecha.
  function libroDesembolso(fechasPago, o) {
    const liq = M.aFechaSerial(o.liquidacion), tna = Number(o.tasa) / 100;
    const n = fechasPago.length, ini = 4, fin = ini + n - 1, tot = fin + 1;
    const ws = {}, ref = (c, r) => c + r;
    const num = (c, r, v, z, f) => { ws[ref(c, r)] = Object.assign({ t: 'n', v }, z ? { z } : {}, f ? { f } : {}); };
    const txt = (c, r, v) => { ws[ref(c, r)] = { t: 's', v }; };
    const r2 = x => Math.round(x * 100 + 1e-7) / 100;
    const tea = Math.round((Math.pow(1 + tna * 30 / 365, 365 / 30) - 1) * 10000) / 10000;
    const M2 = '#,##0.00', FE = 'dd/mm/yyyy';
    const instr = o.sellosTipo === 'instrumental';
    txt('G', 1, 'Liquidación'); num('H', 1, liq, FE); num('K', 1, liq, FE, '+H1');
    txt('G', 2, 'TEA'); num('H', 2, tea, '0.00%', 'ROUND((1+(H3*30/365))^(365/30)-1,4)');
    if (!instr) { txt('J', 2, 'TNA sellos'); num('K', 2, o.sellosTna, '0.00%'); }
    txt('A', 3, 'Vto'); txt('B', 3, 'Importe (cuota)'); txt('D', 3, 'IMPORTE'); txt('E', 3, 'VTO CUOTA');
    txt('G', 3, 'TNA'); num('H', 3, tna, '0.00%');
    if (!instr) { txt('J', 3, 'VALOR CESIÓN (sellos)'); txt('K', 3, 'SELLOS'); }
    let sB = 0, sG = 0, sH = 0, sJ = 0, sK = 0;
    fechasPago.forEach((x, i) => {
      const r = ini + i, vto = M.aFechaSerial(x.serial != null ? x.serial : x.fecha), m = Number(x.monto), d = (vto - liq) / 365;
      const g = r2(m / Math.pow(1 + tea, d)), j = r2(m / Math.pow(1 + o.sellosTna, d));
      num('A', r, vto, FE); num('B', r, m, M2); num('D', r, m, M2, '+B' + r); num('E', r, vto, FE, '+A' + r);
      num('G', r, g, M2, `+ROUND(((D${r})*((1/(1+($H$2))^(($E${r}-H$1)/365)))),2)`); num('H', r, m - g, M2, `+D${r}-G${r}`);
      if (!instr) { num('J', r, j, M2, `+ROUND(((D${r})*((1/(1+($K$2))^(($E${r}-K$1)/365)))),2)`); num('K', r, m - j, M2, `+D${r}-J${r}`); }
      sB += m; sG += g; sH += m - g; sJ += j; sK += m - j;
    });
    txt('A', tot, 'Total general');
    (instr ? [['B', sB], ['D', sB], ['G', sG], ['H', sH]] : [['B', sB], ['D', sB], ['G', sG], ['H', sH], ['J', sJ], ['K', sK]]).forEach(([c, v]) => num(c, tot, v, M2, `SUM(${c}${ini}:${c}${fin})`));
    const intereses = sB - sG, rv = tot + 3;
    if (instr) sK = r2(sG) * o.sellosPct;
    const fila = (k, etq, v, f, pct, pctVal) => { txt('A', rv + k, etq); if (pct) num('B', rv + k, pctVal, '0.00%'); num('C', rv + k, v, M2, f); };
    fila(0, 'Valor final de los créditos cedidos', sB, '+D' + tot);
    fila(2, 'Precio de la Cesión (valor presente)', sG, '+G' + tot);
    fila(4, 'INT DESCONTADOS', intereses, `+C${rv}-C${rv + 2}`);
    fila(6, 'IVA sobre Int. Descontados', intereses * o.ivaPct, `+C${rv + 4}*B${rv + 6}`, true, o.ivaPct);
    fila(8, 'IVA Percepción sobre Int. Descontados', intereses * o.ivaPercPct, `+C${rv + 4}*B${rv + 8}`, true, o.ivaPercPct);
    if (instr) fila(10, 'SELLOS INSTRUMENTAL (sobre el precio de la cesión)', sK, `+C${rv + 2}*B${rv + 10}`, true, o.sellosPct);
    else fila(10, 'SELLOS OFERTA', sK, '+K' + tot, true, o.sellosTna);
    fila(12, 'Percepción IIBB (alícuota del padrón)', intereses * o.iibbPct, `+C${rv + 4}*B${rv + 12}`, true, o.iibbPct);
    fila(14, 'IMPORTE A TRANSFERIR (precio neto de impuestos)', sB - intereses - intereses * (o.ivaPct + o.ivaPercPct + o.iibbPct) - sK,
      `+C${rv}-C${rv + 4}-C${rv + 6}-C${rv + 8}-C${rv + 10}-C${rv + 12}`);
    ws['!ref'] = `A1:K${rv + 14}`;
    ws['!cols'] = [{ wch: 44 }, { wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 3 }, { wch: 13 }, { wch: 16 }, { wch: 3 }, { wch: 22 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Desembolso');
    return wb;
  }
  // Precio neto de impuestos (modelo de desembolso): se calcula con la tasa y la fecha de liquidación salvo que se escriba a mano.
  // Alícuota de percepción de IIBB: se consulta en el padrón por el CUIT del cliente (salvo que se escriba a mano).
  function alicuotaCarta() {
    const info = M.alicuotaPercepcionIIBB(padronMem.iibb, cartaBase ? cartaBase.cuit : '', $('cLiquid').value);
    const manual = iibbManual ? numeroDeCampo($('cIIBB').value) : null;
    return { alic: iibbManual ? manual : info.alicuota, info, manual: iibbManual };
  }
  function textoInfoIIBB(r) {
    const f = iso => iso ? iso.split('-').reverse().join('/') : '';
    const pct = v => String(v).replace('.', ',') + '%';
    const cuit = cartaBase && cartaBase.cuit ? formatoCuitPadron(cartaBase.cuit) : '';
    const vig = r.info.desde ? ` (vigencia ${f(r.info.desde)} al ${f(r.info.hasta)})` : '';
    if (r.manual) return `Escrita a mano${r.info.alicuota != null ? `; en el padrón figura ${pct(r.info.alicuota)}` : ''}.`;
    if (r.info.estado === 'ok') return `Padrón de IIBB${vig}, CUIT ${cuit}: ${pct(r.info.alicuota)}.`;
    if (r.info.estado === 'fuera-de-vigencia') return `Padrón de IIBB${vig}, CUIT ${cuit}: ${pct(r.info.alicuota)}. ⚠ La fecha de liquidación está fuera de la vigencia: cargá el padrón del mes en la pestaña Padrones.`;
    if (r.info.estado === 'no-figura') return `⚠ El CUIT ${cuit} no figura en el padrón${vig}: escribí la alícuota a mano.`;
    if (r.info.estado === 'sin-cuit') return '⚠ No se encontró el CUIT del cliente: escribí la alícuota a mano.';
    return '⚠ No hay padrón de IIBB cargado: subilo en la pestaña Padrones o escribí la alícuota a mano.';
  }
  const formatoCuitPadron = c => { const d = String(c).replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : d; };
  function recalcularContra() {
    const d = cartaBase ? cartaBase.datos : null;
    const caja = $('cartaPrecio');
    if (!d) { caja.innerHTML = ''; renderCarta(); return; }
    const al = alicuotaCarta();
    if (!iibbManual) $('cIIBB').value = al.alic != null ? String(al.alic).replace('.', ',') : '';
    $('cIIBBInfo').textContent = textoInfoIIBB(al);
    const calc = al.alic == null ? null : M.precioCesionNeto(d.fechasPago, Object.assign({ tasa: numeroDeCampo($('cTasa').value), liquidacion: $('cLiquid').value, iibbPct: al.alic / 100 }, opcionesSellos()));
    if (!contraManual) $('cContra').value = calc ? fmtMonto(calc.neto) : '';
    const pctTxt = v => (v * 100).toFixed(2).replace('.', ',') + '%';
    caja.innerHTML = calc ? `<details style="margin:8px 0"><summary>Cálculo del desembolso${contraManual ? ' (la contraprestación está escrita a mano)' : ''}</summary>
      <table style="max-width:560px"><tbody>
      <tr><td>Valor final de los créditos cedidos</td><td class="num">${fmtMonto(calc.total)}</td></tr>
      <tr><td>Precio de la cesión (valor presente, TEA ${(calc.tea * 100).toFixed(2).replace('.', ',')}%)</td><td class="num">${fmtMonto(calc.precio)}</td></tr>
      <tr><td>Intereses descontados</td><td class="num">${fmtMonto(calc.intereses)}</td></tr>
      <tr><td>IVA sobre intereses (10,5%)</td><td class="num">${fmtMonto(calc.iva)}</td></tr>
      <tr><td>Percepción IVA (1,5%)</td><td class="num">${fmtMonto(calc.ivaPerc)}</td></tr>
      <tr><td>${calc.sellosTipo === 'instrumental' ? 'Sellos instrumental (' + pctTxt(opcionesSellos().sellosPct) + ' sobre el precio de la cesión)' : 'Sellos operacional (' + pctTxt(opcionesSellos().sellosPct) + ' TNA por cuota)'}</td><td class="num">${fmtMonto(calc.sellos)}</td></tr>
      <tr><td>Percepción IIBB (${pctTxt(al.alic / 100)}, ${al.manual ? 'a mano' : 'padrón'})</td><td class="num">${fmtMonto(calc.iibb)}</td></tr>
      <tr><td><b>Importe a transferir (neto de impuestos)</b></td><td class="num"><b>${fmtMonto(calc.neto)}</b></td></tr></tbody></table></details>`
      : (al.alic == null ? aviso('warn', 'Sin la alícuota de percepción de IIBB no se calcula el importe neto: la contraprestación queda en [●].') : '');
    renderCarta();
  }
  // Los campos propios de cada modelo se muestran solo con ese modelo.
  function mostrarCamposModelo() {
    const g = $('cModelo').value === 'getnet';
    document.querySelectorAll('#cartaCampos .solo-getnet').forEach(e => e.classList.toggle('oculto', !g));
    document.querySelectorAll('#cartaCampos .solo-anexo1').forEach(e => e.classList.toggle('oculto', g));
  }
  function renderCarta() {
    const dc = datosCarta();
    if (!dc) { $('cartaVista').textContent = ''; return; }
    $('cartaVista').textContent = M.textoCartaCesion(M.cartaCesion(dc));
  }
  $('cartaCampos').addEventListener('input', e => {
    if (e.target.id === 'cSellos') $('cSellosPct').value = e.target.value === 'instrumental' ? '1' : '1,2';
    if (e.target.id === 'cContra') contraManual = e.target.value.trim() !== '';
    if (e.target.id === 'cIIBB') iibbManual = e.target.value.trim() !== '';
    if (e.target.id === 'cLiquid') liquidManual = true;
    if (e.target.id === 'cFechaAcep' && !liquidManual) $('cLiquid').value = e.target.value;
    recalcularContra();
    if (e.target.id === 'cModelo') mostrarCamposModelo();
    if (cartaBase) guardarCartaPrefs(cartaBase.clienteId || '_', { cedente: $('cCedente').value, alias: $('cAlias').value, banco: $('cBanco').value, domicilio: $('cDomicilio').value, modelo: $('cModelo').value, fechaOferta: $('cFechaOferta').value, cbu: $('cCbu').value, firmantes: $('cFirmantes').value });
  });
  $('btnCartaWord').addEventListener('click', async () => {
    const dc = datosCarta();
    if (!dc) return;
    const nombre = 'Carta_Cesion_' + String(dc.cedente || 'cliente').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '') + '_N' + (dc.secuencia != null ? dc.secuencia : '') + '.docx';
    const blob = new Blob([M.docxSimple(M.cartaCesion(dc))], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    await descargar(nombre, blob, true);
  });
  $('btnCartaExcel').addEventListener('click', async () => {
    const dc = datosCarta();
    if (!dc || dc.tasa == null || !$('cLiquid').value) { informar('Falta la tasa', '<p>Para calcular el desembolso completá la <b>tasa de descuento</b> y la <b>fecha de liquidación</b>.</p>'); return; }
    const al = alicuotaCarta();
    if (al.alic == null) { informar('Falta la alícuota de IIBB', '<p>' + esc(textoInfoIIBB(al)) + '</p>'); return; }
    const wb = libroDesembolso(dc.fechasPago, Object.assign({ tasa: dc.tasa, liquidacion: $('cLiquid').value, ivaPct: 0.105, ivaPercPct: 0.015, iibbPct: al.alic / 100 }, opcionesSellos()));
    const nombre = 'Desembolso_' + String(dc.cedente || 'cliente').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '') + '_N' + (dc.secuencia != null ? dc.secuencia : '') + '.xlsx';
    await descargarLibro(nombre, wb);
  });
  $('btnCartaCopiar').addEventListener('click', async () => {
    const dc = datosCarta();
    if (!dc) return;
    try { await navigator.clipboard.writeText(M.textoCartaCesion(M.cartaCesion(dc))); toast('Texto de la carta copiado'); }
    catch (e) { informar('Copiá el texto', `<p>Seleccioná el texto de la vista previa y copialo (Ctrl+C).</p>`); }
  });
  $('btnCartaCsv').addEventListener('click', () => $('archivoCartaCsv').click());
  // Arma la carta desde los CSV ya generados (Cuotas + Créditos). Se usa desde la tarjeta 4 y desde "Cargar lote".
  async function armarCartaDesdeCsv(lista) {
    const textos = await Promise.all(lista.map(async f => ({ nombre: f.name, texto: await f.text() })));
    const cuotas = textos.find(t => /^\uFEFF?CUOTAS/i.test(t.texto.trim()));
    const creditos = textos.find(t => /^\uFEFF?CAP\b/i.test(t.texto.trim()));
    if (!cuotas || !creditos) { informar('Faltan archivos', '<p>Elegí a la vez los dos archivos: el de <b>Cuotas</b> (empieza con CUOTAS) y el de <b>Créditos</b> (empieza con CAP).</p>'); return; }
    const r = M.leerArchivosCesion(cuotas.texto, creditos.texto);
    const c = datos().clientes.find(x => String(x.cuit || '') === String(r.cedente)) || (estadoFormulario().cliente || null);
    prepararCarta({ origen: 'csv', cliente: c, cuit: r.cedente, errores: r.errores, datos: { secuencia: r.secuencia, tasa: r.tasa, total: r.total, fechasPago: r.fechasPago }, archivoCreditos: creditos.nombre, archivoCuotas: cuotas.nombre });
    $('cardCarta').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('archivoCartaCsv').addEventListener('change', async e => {
    const lista = [...e.target.files];
    e.target.value = '';
    if (lista.length) await armarCartaDesdeCsv(lista);
  });

  $('pestanasResultado').addEventListener('click', e => {
    const b = e.target.closest('[data-tabla]');
    if (b) renderTablaResultado(b.dataset.tabla);
  });

  function renderTablaResultado(cual) {
    document.querySelectorAll('#pestanasResultado button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tabla === cual)));
    if (!resultadoActual) return;
    const { cuotas, creditos, reporte } = resultadoActual;
    const LIMITE = 1000;
    let html;
    if (cual === 'cuotas') {
      const e = cuotas.encabezado;
      html = `<table><thead><tr><th>Cód. sucursal</th><th>Tipo id.</th><th>Nº identificación</th><th>Nº crédito</th><th class="num">Nº cuota</th><th>Vencimiento</th>
        <th class="num">Importe cuota</th><th class="num">Factor</th><th class="num">Capital</th><th class="num">Valor actual</th><th class="num">Interés a desc.</th></tr></thead><tbody>
        <tr class="enc"><td>${e.tipoArchivo}</td><td>${e.tipoAccion}</td><td>${e.cantidad} registros</td><td>Sec. ${e.secuencia}</td><td class="num">Ces. ${e.cesionario}</td><td>Neg. ${esc(e.negocio)}</td>
        <td class="num" colspan="3">Ced. ${esc(e.cedente)} · $ ${fmtMonto(e.totalCapital)}</td><td class="num">${fmtMonto(e.totalValor)}</td><td class="num">${fmtMonto(e.totalInteres)}</td></tr>
        ${cuotas.filas.slice(0, LIMITE).map(f => `<tr><td>${f.sucursal}</td><td>${f.tipo}</td><td>${esc(f.cuit)}</td><td>${esc(f.credito)}</td><td class="num">${f.cuota}</td>
        <td>${M.fechaYYYYMMDD(f.fecha)}</td><td class="num">${fmtMonto(f.importe)}</td><td class="num">${f.factor}</td><td class="num">${fmtMonto(f.capital)}</td>
        <td class="num">${fmtMonto(f.valor)}</td><td class="num">${fmtMonto(f.interes)}</td></tr>`).join('')}</tbody></table>`;
    } else if (cual === 'creditos') {
      const e = creditos.encabezado;
      html = `<table><thead><tr><th>Nº crédito</th><th>Tipo id.</th><th>Nº identificación</th><th>Apellido y nombres</th><th class="num">Capital</th><th class="num">Plan</th>
        <th class="num">TNA</th><th class="num">TNA pun.</th><th class="num">Importe cuota</th><th>Alta</th><th>1er vto.</th><th>1er vto. impago</th><th class="num">Cuotas rest.</th>
        <th class="num">Monto cedido</th><th class="num">Sucursal</th><th class="num">Saldo capital</th><th class="num">Valor actual</th><th class="num">Interés desc.</th></tr></thead><tbody>
        <tr class="enc"><td>${e.tipoArchivo}</td><td>${e.tipoAccion}</td><td>Motivo ${e.motivo}</td><td>${e.cantidad} registros · Periodo ${e.periodo}</td><td>Sec. ${e.secuencia}</td><td>Lote ${e.lote}</td>
        <td>${e.cesionario}</td><td>Neg. ${esc(e.negocio)}</td><td colspan="2">Ced. ${esc(e.cedente)}</td><td class="num" colspan="2">$ ${fmtMonto(e.totalCapital)}</td><td class="num">Tasa (TEA) ${e.tasa}</td>
        <td class="num" colspan="2">${fmtMonto(e.totalValor)}</td><td class="num" colspan="3">${fmtMonto(e.totalInteres)}</td></tr>
        ${creditos.filas.slice(0, LIMITE).map(f => `<tr><td>${esc(f.credito)}</td><td>${f.tipo}</td><td>${esc(f.cuit)}</td><td>${esc(f.nombre)}</td><td class="num">${fmtMonto(f.capital)}</td>
        <td class="num">${f.plan}</td><td class="num">${f.tna}</td><td class="num">${f.tnaPunitorio}</td><td class="num">${fmtMonto(f.importe)}</td><td>${M.fechaDDMMYY(f.fechaAlta)}</td>
        <td>${M.fechaDDMMYY(f.fechaPrimerVto)}</td><td>${M.fechaDDMMYY(f.fechaPrimerImpago)}</td><td class="num">${f.cuotasRestantes}</td><td class="num">${fmtMonto(f.montoCedido)}</td>
        <td class="num">${f.sucursal}</td><td class="num">${fmtMonto(f.saldoCapital)}</td><td class="num">${fmtMonto(f.valorActual)}</td><td class="num">${fmtMonto(f.interes)}</td></tr>`).join('')}</tbody></table>`;
    } else {
      html = `<table><thead><tr>${M.COLS_REPORTE.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
        reporte.slice(0, LIMITE).map(r => `<tr><td>${esc(r.ID_LOTE)}</td><td>${r.COD_BANCO}</td><td>${esc(r.NOMBRE_BANCO)}</td><td class="num">${fmtMonto(r.MONTO)}</td>
        <td>${r.FECHA_VENCIMIENTO == null ? '' : M.fechaLegible(r.FECHA_VENCIMIENTO)}</td><td>${r.PLAZO == null ? '' : r.PLAZO}</td><td>${r.TNA == null ? '' : r.TNA}</td>
        <td>${r.TEA == null ? '' : r.TEA}</td><td>${r.CFT == null ? '' : r.CFT}</td></tr>`).join('')}</tbody></table>`;
      if (reporte.length > LIMITE) html += `<div class="vacio">Se muestran ${LIMITE} de ${fmtEntero(reporte.length)} filas.</div>`;
    }
    $('tablaResultado').innerHTML = html;
  }

  // ============================================================ HISTORIAL

  function lotesFiltrados() {
    const cli = $('hCliente').value, tipo = $('hTipo').value, anulados = $('hAnulados').checked;
    return datos().lotes.filter(l => (!cli || l.clienteId === cli) && (!tipo || l.tipoAccion === tipo) && (anulados || !l.anulado));
  }

  // Historial de Cartera: lo generado (TXT, JSON, Excel) y los envíos a la API, de todos los usuarios.
  function renderHistorialCartera() {
    const regs = (datos().carteraHist || []).map(r => Object.assign({ tipo: 'gen' }, r));
    const envs = (datos().envios || []).map(e => ({ tipo: 'envio', id: e.id, creado: e.creado || e.fecha, usuarioId: e.usuarioId, accion: 'Envío a la API' + (e.destino ? ` (${e.destino})` : ''),
      estado: e.estado || (e.error ? 'error' : 'terminado'), lineas: e.cantidad || (e.lote && e.lote.operaciones ? e.lote.operaciones.length : ''), valor: e.total != null ? e.total : (e.lote && e.lote.total),
      ingresadas: e.ingresadas, conError: e.conError }));
    const todos = regs.concat(envs).filter(r => r.creado).sort((a, b) => String(b.creado).localeCompare(String(a.creado)));
    const compartido = almacen && almacen.modo === 'compartido';
    $('tablaHistCartera').innerHTML = todos.length ? `<table><thead><tr><th>Fecha</th>${compartido ? '<th>Usuario</th>' : ''}<th>Acción</th><th>Fuente / periodo</th><th class="num">Titulares</th><th class="num">Líneas</th><th class="num">Valor a descuento</th><th>Estado</th><th></th></tr></thead><tbody>` +
      todos.slice(0, 200).map(r => `<tr><td>${esc(new Date(r.creado).toLocaleString('es-AR'))}</td>${compartido ? `<td>${esc(quien(r.usuarioId))}</td>` : ''}<td><b>${esc(r.accion)}</b>${r.nombre ? `<div class="sub" style="margin:0">${esc(r.nombre)}</div>` : ''}</td>` +
        `<td>${esc(r.fuente || '')}${r.periodo ? ' · ' + esc(r.periodo) : ''}</td><td class="num">${r.titulares != null ? fmtEntero(r.titulares) : ''}</td><td class="num">${r.lineas ? fmtEntero(r.lineas) : ''}</td>` +
        `<td class="num">${r.valor != null && r.valor !== '' ? '$ ' + fmtMonto(Number(r.valor)) : ''}</td>` +
        `<td>${r.tipo === 'envio' ? `<span class="chip ${r.estado === 'terminado' && !r.conError ? 'ok' : r.estado === 'error' || r.conError ? 'bad' : 'warn'}">${esc(r.estado)}${r.ingresadas != null ? ` · ${r.ingresadas} ingresadas` : ''}${r.conError ? ` · ${r.conError} con error` : ''}</span>` : ''}</td>` +
        `<td>${r.txt ? `<button class="btn" type="button" data-hist-txt="${esc(r.id)}">Descargar TXT</button>` : ''}</td></tr>`).join('') + '</tbody></table>'
      : '<p class="sub">Todavía no se generó nada desde Cartera.</p>';
  }
  $('tablaHistCartera').addEventListener('click', e => {
    const b = e.target.closest('[data-hist-txt]');
    if (!b) return;
    const r = (datos().carteraHist || []).find(x => x.id === b.dataset.histTxt);
    if (r && r.txt) descargar(r.nombre || 'NoCobis.txt', r.txt, true);
  });

  function renderHistorial() {
    renderHistorialCartera();
    const lista = lotesFiltrados().slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    const vigentes = lista.filter(l => !l.anulado);
    const porTipo = t => vigentes.filter(l => l.tipoAccion === t);
    const kpi = (t, arr) => `<div class="kpi"><b>${fmtEntero(arr.length)}</b><span>${t} · $ ${fmtMonto(arr.reduce((s, l) => s + (l.total || 0), 0))}</span></div>`;
    $('hResumen').innerHTML = kpi('lotes vigentes', vigentes) + kpi('Alta', porTipo('Alta')) + kpi('Revolving', porTipo('Revolving'));
    if (!lista.length) {
      $('tablaHistorial').innerHTML = '<div class="vacio">Todavía no se procesó ningún lote. Los lotes aparecen acá al generar sus CSV en "Carga de lote".</div>';
      return;
    }
    const compartido = almacen.modo === 'compartido';
    const ultimos = new Map();
    datos().clientes.forEach(c => {
      // Último lote VIGENTE del cliente (los anulados no cuentan).
      const ls = lotesDe(c.id).filter(l => !l.anulado).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      if (ls.length) ultimos.set(c.id, ls[ls.length - 1].id);
    });
    $('tablaHistorial').innerHTML = `<table><thead><tr><th>Fecha</th><th>Cliente</th><th>Archivo</th><th>Tipo</th><th class="num">Secuencia</th><th class="num">Lote</th>
      <th class="num">Periodo</th><th class="num">Cuotas</th><th class="num">Créditos</th><th class="num">Total capital</th>${compartido ? '<th>Procesó</th>' : ''}<th>CSV</th><th></th></tr></thead><tbody>${
      lista.map(l => {
        const c = clientePorId(l.clienteId);
        const tieneTxt = compartido ? !!l.txtPartes : !!(l.txtCuotas && l.txtCreditos);
        return `<tr${l.anulado ? ' style="opacity:.55"' : ''}><td>${new Date(l.fecha).toLocaleString('es-AR')}</td><td>${esc(c ? c.nombre : '(borrado)')}</td>
          <td title="Hoja: ${esc(l.hoja)} · MONTO: ${esc(l.columnaMonto)}">${esc(l.archivo)}</td><td>${esc(l.tipoAccion)}</td><td class="num">${l.secuencia}</td><td class="num">${l.lote}</td>
          <td class="num">${esc(l.periodo)}</td><td class="num">${l.cantCuotas}</td><td class="num">${l.cantCreditos}</td><td class="num">${fmtMonto(l.total)}</td>
          ${compartido ? `<td>${esc(quien(l.usuarioId))}</td>` : ''}
          <td>${tieneTxt ? `<button class="btn chico" data-h-cuotas="${l.id}">Cuotas</button> <button class="btn chico" data-h-creditos="${l.id}">Créditos</button>` : '<span class="chip gris">no guardado</span>'}</td>
          <td>${l.anulado ? '<span class="chip gris">Anulado</span>' : ultimos.get(l.clienteId) === l.id ? `<button class="btn chico peligro" data-escribe data-h-anular="${l.id}">Anular</button>`
            : `<button class="btn chico" data-escribe data-h-forzar="${l.id}" title="No es el último lote vigente del cliente: se anula sin cambiar la secuencia">Anular (forzar)</button>`}</td></tr>`;
      }).join('')}</tbody></table>`;
  }
  ['hCliente', 'hTipo', 'hAnulados'].forEach(id => $(id).addEventListener('change', renderHistorial));

  // Exporta todo el historial en un .json ({ formato, docs: [{ path, data }] }); es el mismo formato que acepta "Importar datos".
  $('btnExportarHistorialJson').addEventListener('click', async () => {
    try {
      const cols = ['lotes', 'lotesTxt', 'envios', 'clientes', 'carteraHist', 'maestros'];
      let docs;
      if (almacen.exportarDocs) docs = await almacen.exportarDocs(cols);
      else {
        const d = almacen.exportar();
        docs = [];
        cols.forEach(c => { if (Array.isArray(d[c])) d[c].forEach(x => x && x.id != null && docs.push({ path: c + '/' + x.id, data: x })); });
      }
      if (!docs.length) { toast('No hay historial para exportar'); return; }
      const h = new Date(), f = h.getFullYear() + '-' + String(h.getMonth() + 1).padStart(2, '0') + '-' + String(h.getDate()).padStart(2, '0');
      const cuenta = c => docs.filter(x => x.path.startsWith(c + '/')).length;
      await descargar(`eportfolio-historial-${f}.json`, JSON.stringify({ formato: 'eportfolio-historial', version: 1, exportado: h.toISOString(),
        resumen: { lotes: cuenta('lotes'), archivosLotes: cuenta('lotesTxt'), envios: cuenta('envios'), clientes: cuenta('clientes'), maestros: cuenta('maestros'), carteraHist: cuenta('carteraHist') }, docs }));
      toast(`Historial exportado: ${cuenta('lotes')} lotes, ${cuenta('clientes')} clientes`);
    } catch (e) { informar('No se pudo exportar', esc(e.message || e)); }
  });
  $('btnExportarHistorial').addEventListener('click', () => {
    const lista = lotesFiltrados();
    if (!lista.length) { toast('No hay lotes para exportar'); return; }
    const aoa = [['Fecha', 'Cliente', 'Nº negocio', 'CUIT cedente', 'Tipo de acción', 'Secuencia', 'Lote', 'Periodo', 'Tasa',
      'Archivo', 'Hoja', 'Columna MONTO', 'Filas reporte', 'Registros cuotas', 'Registros créditos', 'Total capital',
      'CSV cuotas', 'CSV créditos', 'Estado', 'Procesó']].concat(lista.map(l => {
      const c = clientePorId(l.clienteId) || {};
      return [new Date(l.fecha), c.nombre || '(borrado)', c.negocio || '', c.cuit || '', l.tipoAccion, l.secuencia, l.lote,
        Number(l.periodo), l.tasa, l.archivo, l.hoja, l.columnaMonto, l.filas, l.cantCuotas, l.cantCreditos, l.total,
        l.nombreCuotas, l.nombreCreditos, l.anulado ? 'Anulado' : 'Vigente', quien(l.usuarioId)];
    }));
    const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'dd/mm/yyyy hh:mm' });
    ws['!cols'] = aoa[0].map((h, i) => ({ wch: i === 9 ? 40 : Math.max(10, h.length + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Lotes');
    descargarLibro('Historial-lotes-VALO.xlsx', wb);
  });

  $('tablaHistorial').addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.hCuotas || b.dataset.hCreditos || b.dataset.hAnular || b.dataset.hForzar;
    const l = datos().lotes.find(x => x.id === id);
    if (!l) return;
    if (b.dataset.hCuotas || b.dataset.hCreditos) {
      b.disabled = true;
      try {
        const t = await almacen.leerTxt(l);
        if (!t) toast('Los CSV de este lote no están guardados');
        else if (b.dataset.hCuotas) await descargar(l.nombreCuotas, t.cuotas);
        else await descargar(l.nombreCreditos, t.creditos);
      } catch (err) {
        toast('No se pudieron leer los CSV: ' + (err.message || err));
      }
      b.disabled = false;
    }
    if (b.dataset.hAnular) {
      const c = clientePorId(l.clienteId);
      if (!await confirmar('Anular lote', `¿Anular el lote con secuencia <b>${l.secuencia}</b>? La última secuencia de ${esc(c ? c.nombre : 'el cliente')} vuelve a <b>${l.secuenciaAnterior}</b>.`, 'Anular', true)) return;
      await intentar(() => almacen.anularLote(l.id, { anulado: true, anuladoEn: new Date().toISOString() }), 'Lote anulado');
    }
    if (b.dataset.hForzar) {
      const c = clientePorId(l.clienteId);
      if (!await confirmar('Anular lote (forzado)', `<p>El lote con secuencia <b>${l.secuencia}</b> (${esc(l.archivo || '')}) <b>no es el último lote vigente</b> de ${esc(c ? c.nombre : 'el cliente')}.</p>` +
        `<p>Se marca como <b>anulado</b> y deja de contar en el historial, pero <b>la última secuencia del cliente no cambia</b> (sigue en <b>${c ? c.ultimaSecuencia : '?'}</b>). ` +
        'Si necesitás corregirla, editá el cliente en la pestaña Clientes.</p>', 'Anular igual', true)) return;
      await intentar(() => almacen.anularLote(l.id, { anulado: true, anuladoEn: new Date().toISOString(), anuladoForzado: true }, { forzar: true }), 'Lote anulado');
    }
  });

  // ============================================================ NO COBIS FCIC MELI
  // Reporte de cupones (importe actual por banco) + patrimonio del fondo → solapa DG → TXT NO COBIS (FCICMELI).
  const fcic = { rep: null, archivo: '', res: null };
  const fcicCfg = () => Object.assign({}, M.FCIC_MELI_INICIAL, (datos() && datos().fcicMeliCfg) || {});
  const fcicPuede = () => !!almacen && almacen.puedeEscribir !== false;
  // Número escrito a mano: "306.638.098.912,04", "306638098912,04" o "306638098912.04".
  const fcicNumero = t => { let s = String(t || '').trim().replace(/[$\s]/g, ''); if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    return Number(s); };
  const isoDe = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const deIso = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const fBarra = d => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '';

  function fcicFechasHoy() {
    const f = M.fechasFcicMeli(new Date());
    $('fcicConcesion').value = isoDe(f.concesion); $('fcicVto').value = isoDe(f.vencimiento);
  }
  fcicFechasHoy();
  $('btnFcicFechas').addEventListener('click', () => { fcicFechasHoy(); fcicInvalidar(); fcicSaldoAuto(true); });
  // Al abrir la pantalla: saldo del día hábil anterior (la concesión por defecto), si hay conexión y el campo está vacío.
  function fcicSaldoAuto(siempre) {
    const cf = fcicCfg(), f = datos().nocobisFlujo || {};
    if (!(cf.saldoUrl && cf.saldoClave) && !(f.pbiUrl && f.pbiClave)) return;
    if (!siempre && $('fcicPatrimonio').value.trim()) return;
    // Si hay una consulta en curso, se repite al terminar (con la fecha que quedó).
    if ($('btnFcicSaldoPbi').disabled) { fcic.otraVez = true; return; }
    $('btnFcicSaldoPbi').click();
  }
  function alAbrirFcic() { fcicSaldoAuto(false); }
  // Al cambiar la concesión a mano, el vencimiento se recalcula con la misma regla.
  function fcicSetConcesion(c) {
    $('fcicConcesion').value = isoDe(c);
    $('fcicVto').value = isoDe(M.fechasNoCobis(c, M.FERIADOS_AR).vencimiento);
    fcicInvalidar();
    fcicSaldoAuto(true);   // el saldo de esa fecha
  }
  $('fcicConcesion').addEventListener('change', () => {
    const c = deIso($('fcicConcesion').value);
    if (c) fcicSetConcesion(c); else fcicInvalidar();
  });
  $('fcicVto').addEventListener('change', fcicInvalidar);

  function fcicBase() {
    // Saldo de la cuenta 121049010 (celda C7 de la planilla No Cobis): se reparte tal cual, cada saldo se redondea después.
    const p = fcicNumero($('fcicPatrimonio').value);
    return isFinite(p) && p > 0 ? p : NaN;
  }
  function fcicInvalidar() {
    fcic.res = null;
    const b = fcicBase();
    $('fcicBase').textContent = isFinite(b) ? '$ ' + fmtMonto(b) : '—';
    $('btnFcicArmar').disabled = !(fcic.rep && isFinite(b) && deIso($('fcicConcesion').value) && deIso($('fcicVto').value));
    $('btnFcicTxt').disabled = $('btnFcicExcelRed').disabled = $('btnFcicExcel').disabled = true;
    $('fcicTabla').innerHTML = ''; $('fcicKpis').innerHTML = ''; $('fcicEstado').innerHTML = '';
  }
  $('fcicPatrimonio').addEventListener('input', () => { $('fcicSaldoEstado').innerHTML = ''; fcicInvalidar(); });
  // Saldo de la cuenta 121049010 desde el modelo semántico de Power BI (tabla SaldoCuenta121049010, importada del cubo
  // SaldosContables). Va por el flujo de Power BI de Cartera con "modelo": "saldosContables" (ver powerautomate/POWERBI.md).
  $('btnFcicSaldoPbi').addEventListener('click', async () => {
    // Flujo propio (recibe solo la fecha y arma la consulta) o, si no está, el de Power BI de Cartera con modelo = saldosContables.
    const f = datos().nocobisFlujo || {}, cf = fcicCfg();
    const propio = !!(cf.saldoUrl && cf.saldoClave);
    if (!propio && (!f.pbiUrl || !f.pbiClave)) return informar('Falta la conexión', 'Cargá el flujo <b>VALO Saldo cuenta 121049010</b> en <b>Lista DG y nombres de bancos</b> (abajo).');
    const c = deIso($('fcicConcesion').value) || M.diaHabilAnterior(new Date());
    const dax = `EVALUATE TOPN ( 1, FILTER ( SaldoCuenta121049010, SaldoCuenta121049010[Fecha] <= DATE ( ${c.getFullYear()}, ${c.getMonth() + 1}, ${c.getDate()} ) ), SaldoCuenta121049010[Fecha], DESC )`;
    $('fcicSaldoEstado').innerHTML = aviso('warn', 'Consultando Power BI…');
    $('btnFcicSaldoPbi').disabled = true;
    try {
      const j = propio ? await llamarFlujo({ fecha: isoDe(c) }, { url: cf.saldoUrl, clave: cf.saldoClave })
        : await llamarFlujo({ accion: 'consultar', modelo: 'saldosContables', consulta: dax }, { url: f.pbiUrl, clave: f.pbiClave });
      if (j && j.ok === false) throw new Error(j.mensaje || 'El flujo informó un error.');
      const filas = M.leerFilasPowerBI(j).datos;
      if (!filas.length) throw new Error(`El modelo no tiene saldo hasta el ${fBarra(c)}.`);
      const saldo = Number(filas[0].Saldo), fecha = new Date(filas[0].Fecha);
      // Patrimonio del fondo (tabla PatrimonioFondo1897), si la consulta lo trae: por fecha (columna FechaPatrimonio) o un
      // único valor (el del último día hábil del modelo).
      const claves = Object.keys(filas[0]);
      const kPat = claves.find(k => /^patrimonio$/i.test(k)) || claves.find(k => /patrimonio/i.test(k) && !/fecha/i.test(k));
      const patrimonio = kPat ? Number(String(filas[0][kPat]).replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.')) : NaN;
      const fPat = filas[0].FechaPatrimonio ? new Date(filas[0].FechaPatrimonio) : null;
      const diaUtc = d => d && !isNaN(d) ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : null;
      if (!isFinite(saldo)) throw new Error('La respuesta no trae la columna Saldo: revisar que el flujo consulte el modelo de saldos (modelo = saldosContables).');
      $('fcicPatrimonio').value = saldo.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const igual = !isNaN(fecha) && isoDe(new Date(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate())) === isoDe(c);
      fcicInvalidar();
      $('fcicSaldoEstado').innerHTML = aviso(igual ? 'ok' : 'warn', `Saldo de Power BI al ${isNaN(fecha) ? '?' : fBarra(new Date(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()))}: $ ${fmtMonto(saldo)}`
        + (igual ? '' : ` — <b>no hay saldo del ${fBarra(c)}</b>: se tomó el último anterior. Revisá que el modelo esté actualizado.`)
        + (isFinite(patrimonio) && patrimonio > 0 ? `<br>Patrimonio pesificado del fondo ${fPat ? 'al ' + fBarra(diaUtc(fPat)) : '(último día hábil del modelo)'}: $ ${fmtMonto(patrimonio)} · el saldo es el <b>${(saldo / patrimonio * 100).toFixed(2).replace('.', ',')} %</b>`
          + (fPat && !isNaN(fecha) && isoDe(diaUtc(fPat)) !== isoDe(diaUtc(fecha)) ? ' — <b>el patrimonio es de otra fecha que el saldo</b>' : '') : ''));
    } catch (e) {
      $('fcicSaldoEstado').innerHTML = aviso('bad', esc(e.message || e));
    } finally {
      $('btnFcicSaldoPbi').disabled = false;
      if (fcic.otraVez) { fcic.otraVez = false; $('btnFcicSaldoPbi').click(); }
    }
  });

  $('fcicArchivo').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const hojas = await leerHojas(f);
      const cfg = fcicCfg();
      // La hoja con más filas del fondo (el reporte trae una sola).
      const rep = hojas.map(h => M.leerReporteCupones(h.filas, cfg.fondo)).sort((a, b) => b.cheques - a.cheques)[0];
      if (!rep || !rep.cheques) throw new Error(`No se encontraron cheques del fondo ${cfg.fondo} (columna Fondo) con importe actual.`);
      fcic.rep = rep; fcic.archivo = f.name;
      // La concesión es la fecha del reporte (como en la planilla: reporte del 23/09 → concesión 23/09).
      const fr = rep.fecha instanceof Date ? rep.fecha : (m => m ? new Date(+m[3], +m[2] - 1, +m[1]) : null)(String(rep.fecha || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/));
      if (fr && !isNaN(fr) && isoDe(fr) !== $('fcicConcesion').value) setTimeout(() => fcicSetConcesion(fr), 0);
      $('fcicReporte').innerHTML = aviso('ok', `<b>${esc(f.name)}</b>: ${fmtEntero(rep.cheques)} cheques del fondo ${esc(rep.fondo)} · ${rep.grupos.length} bancos · importe actual total $ ${fmtMonto(rep.total)}`
        + (rep.excluidos ? ` · <b>${fmtEntero(rep.excluidos)} excluidos</b> (fecha igual a la fecha de compra)` : '')
        + (rep.fecha ? ` · fecha del reporte ${esc(rep.fecha instanceof Date ? fBarra(rep.fecha) : String(rep.fecha))}` : ''));
    } catch (err) {
      fcic.rep = null;
      $('fcicReporte').innerHTML = aviso('bad', esc(err.message || err));
    }
    fcicInvalidar();
  });

  $('btnFcicArmar').addEventListener('click', () => {
    const fechas = { concesion: deIso($('fcicConcesion').value), vencimiento: deIso($('fcicVto').value) };
    if (fechas.vencimiento < fechas.concesion) return informar('Fechas', 'El vencimiento no puede ser anterior a la concesión.');
    try { fcic.res = M.armarNoCobisFcic(fcic.rep, fcicBase(), fechas, fcicCfg()); }
    catch (err) { return informar('No se pudo armar el TXT', esc(err.message || err)); }
    renderFcic();
  });

  function renderFcic() {
    const r = fcic.res;
    if (!r) return;
    const avisos = [];
    if (r.sinCuit.length) avisos.push(aviso('bad', `<b>${r.sinCuit.length} banco(s) del reporte sin CUIT</b> (su parte no va al TXT): `
      + r.sinCuit.map(g => `${esc(g.banco)} ($ ${fmtMonto(g.monto)}, ${(g.porcentaje * 100).toFixed(4)} %)`).join('; ') + '. Cargalos en <b>Nombres de bancos</b> y volvé a armar.'));
    if (r.fueraDg.length) avisos.push(aviso('bad', `<b>${r.fueraDg.length} banco(s) con cheques que no están en la lista DG</b> (no van al TXT): `
      + r.fueraDg.map(x => `${esc(x.bancos.join(', '))} — CUIT ${esc(M.formatoCuit(x.cuit))}, saldo $ ${fmtMonto(x.saldo)}`).join('; ') + '. Agregalos a la lista DG con su ente.'));
    if (r.sinEnte.length) avisos.push(aviso('bad', `<b>${r.sinEnte.length} CUIT de la lista DG sin ente COBIS</b> (no van al TXT): ` + r.sinEnte.map(f => esc(M.formatoCuit(f.cuit))).join(', ')));
    const repartido = r.filas.reduce((t, f) => t + f.saldo, 0);
    if (!avisos.length) avisos.push(aviso('ok', `TXT listo: ${r.filas.filter(f => f.linea).length} líneas (${r.filas.filter(f => f.conDatos).length} bancos con cheques, el resto en 0).`));
    $('fcicEstado').innerHTML = avisos.join('');
    $('fcicKpis').innerHTML = [['Monto a distribuir', '$ ' + fmtMonto(r.base)], ['Total del TXT', '$ ' + fmtMonto(r.total)],
      ['Diferencia (redondeo / sin informar)', '$ ' + fmtMonto(Math.round((r.base - repartido) * 100) / 100 || 0)],
      ['Concesión / vencimiento', `${fBarra(r.fechas.concesion)} → ${fBarra(r.fechas.vencimiento)}`]]
      .map(([t, v]) => `<div class="kpi"><b>${v}</b><span>${t}</span></div>`).join('');
    $('fcicTabla').innerHTML = '<table><thead><tr><th>Ente</th><th>CUIT</th><th>Banco</th><th class="num">Importe actual cheques</th><th class="num">%</th><th class="num">Saldo de capital</th><th>Línea TXT</th></tr></thead><tbody>'
      + r.filas.map(f => `<tr${f.conDatos ? '' : ' style="color:var(--muted)"'}><td>${esc(f.ente) || '<span class="chip bad">sin ente</span>'}</td><td>${esc(M.formatoCuit(f.cuit))}</td><td>${esc(f.nombre)}</td>`
        + `<td class="num">${f.conDatos ? fmtMonto(f.monto) : ''}</td><td class="num">${f.conDatos ? (f.porcentaje * 100).toFixed(4) : '0'}</td><td class="num">${fmtMonto(f.saldo)}</td>`
        + `<td style="font-family:monospace;font-size:11px">${esc(f.linea)}</td></tr>`).join('') + '</tbody></table>';
    $('btnFcicTxt').disabled = !r.texto;
    $('btnFcicExcel').disabled = $('btnFcicExcelRed').disabled = false;
  }
  // Nombre como en la solapa FORMATO: fideico_nocobis_aaaammdd.txt (fecha de hoy).
  const fcicNombreTxt = () => { const h = new Date(); return `fideico_nocobis_${h.getFullYear()}${String(h.getMonth() + 1).padStart(2, '0')}${String(h.getDate()).padStart(2, '0')}.txt`; };
  $('btnFcicTxt').addEventListener('click', () => {
    if (!fcic.res || !fcic.res.texto) return;
    descargar(fcicNombreTxt(), fcic.res.texto, true);
  });
  // Guardar también en la carpeta de red \\dmbi2019db\comercial. El navegador no puede escribir en una ruta por su
  // cuenta: la carpeta se elige una vez (Edge / Chrome) y queda recordada en este navegador; después se pide permiso
  // de escritura cuando hace falta.
  const CARPETA_FCIC = '\\\\dmbi2019db\\comercial';
  const carpetasDb = () => new Promise((ok, mal) => {
    const r = indexedDB.open('valo-carpetas', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
  });
  const carpetasSesion = {};
  async function carpetaGuardada(clave) {
    if (carpetasSesion[clave]) return carpetasSesion[clave];
    try { const db = await carpetasDb(); return await new Promise(ok => { const q = db.transaction('h').objectStore('h').get(clave); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); }
    catch (e) { return null; }
  }
  async function recordarCarpeta(clave, h) {
    carpetasSesion[clave] = h;
    try { const db = await carpetasDb(); await new Promise(ok => { const t = db.transaction('h', 'readwrite'); t.objectStore('h').put(h, clave); t.oncomplete = ok; t.onerror = ok; }); } catch (e) { /* queda solo para esta vez */ }
  }
  async function elegirCarpetaFcic() {
    await informar('Elegí la carpeta de red', `En la ventana que se abre, escribí <b>${esc(CARPETA_FCIC)}</b> en la barra de dirección, entrá a la carpeta y tocá <b>Seleccionar carpeta</b> (y después <b>Permitir</b> / <b>Ver archivos</b>). Queda recordada en este navegador.`);
    const h = await window.showDirectoryPicker({ id: 'fcicComercial', mode: 'readwrite' });
    if (!/^comercial$/i.test(h.name) && !confirm(`Elegiste la carpeta "${h.name}", no "comercial". ¿Usarla igual?`)) return null;
    await recordarCarpeta('fcicComercial', h);
    return h;
  }
  async function mostrarCarpetaFcic() {
    if (!window.showDirectoryPicker) { $('fcicCarpetaEstado').textContent = 'Para guardar en la carpeta de red usá Edge o Chrome (fuera de claude.ai).'; return; }
    const h = await carpetaGuardada('fcicComercial');
    $('fcicCarpetaEstado').innerHTML = h ? `Carpeta de red: <b>${esc(h.name)}</b> · <a href="#" id="fcicCambiarCarpeta">cambiar</a>` : `La primera vez que guardes en ${esc(CARPETA_FCIC)} se te pide elegir la carpeta.`;
  }
  $('fcicCarpetaEstado').addEventListener('click', async e => {
    if (!e.target.closest('#fcicCambiarCarpeta')) return;
    e.preventDefault();
    try { await elegirCarpetaFcic(); } catch (err) { if (err.name !== 'AbortError') informar('No se pudo elegir la carpeta', esc(err.message || err)); }
    mostrarCarpetaFcic();
  });
  // Espera como máximo `ms` por una operación de la carpeta de red (si el servidor no responde, el navegador puede quedar colgado sin avisar).
  const conLimite = (prom, ms, que) => Promise.race([prom, new Promise((_, mal) => setTimeout(() => mal(Object.assign(new Error(`${que} no respondió en ${Math.round(ms / 1000)} segundos`), { name: 'TimeoutRed' })), ms))]);
  $('btnFcicExcelRed').addEventListener('click', async () => {
    const paso = t => { $('fcicEstado').innerHTML = aviso('warn', esc(t)); };   // el estado queda a la vista hasta que termine (el aviso emergente dura 3 segundos)
    paso('Guardando en la carpeta de red… preparando el Excel.');
    let libro, nombre, contenido, bajar;
    try {
      libro = fcicLibro();
      if (!libro) { $('fcicEstado').innerHTML = ''; return informar('No hay datos para guardar', 'Armá el TXT NO COBIS primero.'); }
      nombre = libro.nombre;
      contenido = new Blob([XLSX.write(libro.wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      bajar = () => descargarLibro(libro.nombre, libro.wb);
    } catch (e) { $('fcicEstado').innerHTML = ''; return informar('No se pudo armar el Excel', `<b>${esc(e.name || 'Error')}</b>: ${esc(e.message || e)}`); }
    // Salida sin guardar en la red: el archivo se descarga igual y se explica el motivo (antes algunas salidas eran silenciosas).
    const sinRed = (titulo, motivo) => { bajar(); $('fcicEstado').innerHTML = aviso('warn', `<b>No se guardó en ${esc(CARPETA_FCIC)}.</b> ${motivo} Se descargó <b>${esc(nombre)}</b>: copialo a la carpeta de red.`); toast(titulo); };
    if (!window.showDirectoryPicker) {
      bajar();
      $('fcicEstado').innerHTML = '';
      return informar('No se pudo guardar en la carpeta de red', `Este navegador no permite que la página escriba en carpetas. Se descargó <b>${esc(nombre)}</b>: copialo a ${esc(CARPETA_FCIC)}, o abrí la página en Edge / Chrome (desde el sitio, no dentro de claude.ai).`);
    }
    try {
      // Primero la carpeta (el permiso necesita el clic), después la descarga.
      let h = await carpetaGuardada('fcicComercial');
      if (h) paso(`Guardando en la carpeta de red… verificando el permiso sobre "${h.name}".`);
      if (h && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') h = null;
      if (!h) { paso('Elegí la carpeta de red en la ventana que se abre…'); h = await elegirCarpetaFcic(); }
      if (!h) return sinRed('No se eligió la carpeta', 'No elegiste la carpeta de red (o no confirmaste el nombre).');
      paso(`Guardando en "${h.name}"… (si la red no responde, esto se corta solo a los 25 segundos)`);
      let existe = false;
      try { await conLimite(h.getFileHandle(nombre), 25000, `La carpeta "${h.name}"`); existe = true; } catch (e) { if (e.name === 'TimeoutRed') throw e; /* no existe */ }
      if (existe && !confirm(`Ya hay un ${nombre} en ${h.name}. ¿Reemplazarlo?`)) return sinRed('No se reemplazó', `Ya había un ${esc(nombre)} y elegiste no reemplazarlo.`);
      // El navegador escribe en un temporal (.crswap) y lo renombra; en carpetas de red eso puede fallar
      // (InvalidStateError) si el archivo ya existe o quedó bloqueado: se borra y se vuelve a intentar una vez.
      const escribir = async () => {
        const f = await h.getFileHandle(nombre, { create: true });
        const w = await f.createWritable({ keepExistingData: false });
        try { await w.write(contenido); await w.close(); }
        catch (e) { try { await w.abort(); } catch (x) { /* ya cerrado */ } throw e; }
      };
      try { await conLimite(escribir(), 25000, `La carpeta "${h.name}"`); }
      catch (e) {
        if (e.name !== 'InvalidStateError' && e.name !== 'NoModificationAllowedError') throw e;
        try { await h.removeEntry(nombre); } catch (x) { /* no estaba o no se puede borrar */ }
        try { await h.removeEntry(nombre + '.crswap'); } catch (x) { /* sin temporal */ }
        await conLimite(escribir(), 25000, `La carpeta "${h.name}"`);
      }
      toast(`Guardado en ${h.name}\\${nombre}`);
      $('fcicEstado').innerHTML = aviso('ok', `Excel guardado en <b>${esc(CARPETA_FCIC)}\\${esc(nombre)}</b> (carpeta elegida: ${esc(h.name)}) y descargado.`);
      mostrarCarpetaFcic();
      bajar();
    } catch (e) {
      $('fcicEstado').innerHTML = '';
      if (e.name === 'AbortError') return sinRed('Selección cancelada', 'Cerraste la ventana de selección de carpeta sin elegir ninguna.');
      bajar();
      const causa = e.name === 'TimeoutRed' ? `${esc(e.message)}: el servidor no contestó (red o VPN caída, o la carpeta ya no está disponible). Probá abrir ${esc(CARPETA_FCIC)} en el Explorador; si abre, tocá <b>cambiar</b> y elegí la carpeta de nuevo.`
        : e.name === 'InvalidStateError' || e.name === 'NoModificationAllowedError'
        ? 'La carpeta no deja que el navegador termine de grabar el archivo: Edge/Chrome escriben primero un temporal (<i>.crswap</i>) y después lo renombran, y en esa carpeta compartida no se puede renombrar o borrar (permiso de <b>Modificar</b>), o el archivo está abierto.'
        : e.name === 'NotAllowedError' ? 'El navegador no dio permiso de escritura sobre la carpeta (tocá Permitir cuando lo pida).'
        : e.name === 'SecurityError' ? 'El navegador no permite elegir esa carpeta (Chrome bloquea carpetas del sistema o con ciertos archivos). Elegí la carpeta <b>comercial</b> o una subcarpeta propia.'
        : `Revisá que tengas acceso de escritura a ${esc(CARPETA_FCIC)}.`;
      informar('No se pudo guardar en la carpeta de red', `<b>${esc(e.name || 'Error')}</b>: ${esc(e.message || e)}<br><br>${causa}<br><br>Se descargó <b>${esc(nombre)}</b> igual: copialo a ${esc(CARPETA_FCIC)}.`);
    }
  });
  mostrarCarpetaFcic();
  // Excel de detalle: solapas DG, Reporte por banco y TXT DE NO COBIS.
  function fcicLibro() {
    const r = fcic.res; if (!r) return null;
    const dg = [['Ultimo dia habil del mes', fBarra(r.fechas.concesion)], ['vto de producto', fBarra(r.fechas.vencimiento)], ['Saldo cuenta 121049010', r.base], [],
      ['Ente', 'CUIT', 'Banco', 'Importe actual cheques', 'Porcentaje', 'Saldo de capital', 'Línea TXT']]
      .concat(r.filas.map(f => [Number(f.ente) || '', Number(f.cuit), f.nombre, f.conDatos ? f.monto : 0, f.porcentaje, f.saldo, f.linea]));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dg), 'DG');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Banco', 'Monto', 'Porcentaje']].concat(fcic.rep.grupos.map(g => [g.banco, g.monto, g.porcentaje]))), 'Reporte por banco');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(r.filas.filter(f => f.linea).map(f => [f.linea])), 'TXT DE NO COBIS');
    return { nombre: `NoCobis_FCIC_MELI_${isoDe(r.fechas.concesion).replace(/-/g, '')}.xlsx`, wb };
  }
  $('btnFcicExcel').addEventListener('click', () => { const l = fcicLibro(); if (l) descargarLibro(l.nombre, l.wb); });

  // ---- lista DG y nombres de bancos (base compartida)
  function renderFcicCfg() {
    const c = fcicCfg();
    $('fcicCfgEstado').innerHTML = `<span class="chip gris">${c.dg.length} CUIT · ${c.bancos.length} nombres</span>`;
    const quitar = (tipo, k) => `<button class="btn chico peligro" type="button" data-fcic-quitar="${tipo}" data-k="${esc(k)}" ${fcicPuede() ? '' : 'disabled'}>Quitar</button>`;
    $('fcicDgTabla').innerHTML = '<table><thead><tr><th>Ente</th><th>CUIT</th><th>Nombre</th><th></th></tr></thead><tbody>'
      + c.dg.map(x => `<tr><td>${esc(x.ente) || '<span class="chip bad">sin ente</span>'}</td><td>${esc(M.formatoCuit(x.cuit))}</td><td>${esc(x.nombre || '')}</td><td>${quitar('dg', x.cuit)}</td></tr>`).join('') + '</tbody></table>';
    $('fcicBcoTabla').innerHTML = '<table><thead><tr><th>Nombre en el reporte</th><th>CUIT</th><th></th></tr></thead><tbody>'
      + c.bancos.map(x => `<tr><td>${esc(x.nombre)}</td><td>${esc(M.formatoCuit(x.cuit))}</td><td>${quitar('banco', x.nombre)}</td></tr>`).join('') + '</tbody></table>';
    ['btnFcicDgAgregar', 'btnFcicBcoAgregar', 'btnFcicCfgRestaurar', 'btnFcicSaldoGuardar'].forEach(id => { $(id).disabled = !fcicPuede(); });
    if (document.activeElement !== $('fcicSaldoUrl')) $('fcicSaldoUrl').value = c.saldoUrl || '';
    if (document.activeElement !== $('fcicSaldoClave')) $('fcicSaldoClave').value = c.saldoClave || '';
  }
  async function guardarFcicCfg(cambios, ok) {
    if (!fcicPuede()) return informar('Solo lectura', 'Tu acceso es de solo lectura.');
    const c = fcicCfg();
    const r = await intentar(() => almacen.guardarFcicMeliCfg({ dg: c.dg, bancos: c.bancos, fondo: c.fondo, tipoCredito: c.tipoCredito,
      saldoUrl: c.saldoUrl || '', saldoClave: c.saldoClave || '', ...cambios }), ok);
    if (r && fcic.res) $('btnFcicArmar').click();
    return r;
  }
  $('btnFcicSaldoGuardar').addEventListener('click', () => {
    const saldoUrl = $('fcicSaldoUrl').value.trim();
    if (saldoUrl && !/^https:\/\/\S+$/i.test(saldoUrl)) return informar('Dirección inválida', 'La dirección del flujo tiene que empezar con <code>https://</code>.');
    guardarFcicCfg({ saldoUrl, saldoClave: $('fcicSaldoClave').value }, 'Conexión del saldo guardada');
  });
  $('btnFcicDgAgregar').addEventListener('click', () => {
    const cuit = $('fcicDgCuit').value.replace(/\D/g, ''), ente = $('fcicDgEnte').value.replace(/\D/g, ''), nombre = $('fcicDgNombre').value.trim();
    if (cuit.length !== 11 || !ente) return informar('Datos incompletos', 'Cargá un CUIT de 11 dígitos y el ente COBIS.');
    const dg = fcicCfg().dg.filter(x => String(x.cuit) !== cuit).concat([{ cuit, ente, nombre }]);
    guardarFcicCfg({ dg }, 'Lista DG actualizada').then(() => ['fcicDgCuit', 'fcicDgEnte', 'fcicDgNombre'].forEach(id => { $(id).value = ''; }));
  });
  $('btnFcicBcoAgregar').addEventListener('click', () => {
    const nombre = $('fcicBcoNombre').value.trim(), cuit = $('fcicBcoCuit').value.replace(/\D/g, '');
    if (!nombre || cuit.length !== 11) return informar('Datos incompletos', 'Cargá el nombre tal como figura en el reporte y un CUIT de 11 dígitos.');
    const k = M.normalizar(nombre);
    const bancos = fcicCfg().bancos.filter(x => M.normalizar(x.nombre) !== k).concat([{ nombre, cuit }]);
    guardarFcicCfg({ bancos }, 'Nombre de banco guardado').then(() => ['fcicBcoNombre', 'fcicBcoCuit'].forEach(id => { $(id).value = ''; }));
  });
  $('btnFcicCfgRestaurar').addEventListener('click', async () => {
    if (await confirmar('Volver a la carga inicial', 'Se reemplazan la lista DG y los nombres de bancos por los de las planillas originales.', 'Restaurar', true))
      guardarFcicCfg({ dg: M.FCIC_MELI_INICIAL.dg, bancos: M.FCIC_MELI_INICIAL.bancos }, 'Carga inicial restaurada');
  });
  $('fcicCfg').addEventListener('click', async e => {
    const b = e.target.closest('[data-fcic-quitar]');
    if (!b) return;
    const c = fcicCfg(), k = b.dataset.k;
    if (!(await confirmar('Quitar', `¿Quitar <b>${esc(b.dataset.fcicQuitar === 'dg' ? M.formatoCuit(k) : k)}</b>?`, 'Quitar', true))) return;
    if (b.dataset.fcicQuitar === 'dg') guardarFcicCfg({ dg: c.dg.filter(x => String(x.cuit) !== k) }, 'Quitado de la lista DG');
    else guardarFcicCfg({ bancos: c.bancos.filter(x => x.nombre !== k) }, 'Nombre quitado');
  });

  // ============================================================ DESCUENTO DE CHEQUES (eCheq)
  // Consulta de eCheqs (el mismo flujo de la gestión ALYC), interfaz COBIS y aceptación de a un cheque por llamada al
  // flujo "Aceptar echeq desde VALO": así cada resultado se ve en la grilla apenas responde el banco y un corte no deja
  // un lote a medias sin saber qué pasó.
  const chq = { filas: [], sel: new Set(), res: new Map(), corriendo: false, detener: false, consultado: false };
  const CHQ_COLS = [['banco', 'Banco'], ['sucursal', 'Sucursal'], ['chequeId', 'Cheque ID'], ['chequeNumero', 'N.º cheque'], ['emisorCuit', 'CUIT emisor'],
    ['emisorNombre', 'Emisor'], ['beneficiarioDocumento', 'CUIT beneficiario'], ['beneficiarioNombre', 'Beneficiario'], ['cobis', 'Código COBIS'],
    ['fechaPago', 'Fecha pago'], ['monto', 'Monto'], ['monedaDesc', 'Moneda']];
  const chqCfg = () => (datos() && datos().chequesCfg) || {};
  const chqClientes = () => Array.isArray(chqCfg().clientes) ? chqCfg().clientes : [];
  const chqCodigo = c => { const d = String(c.beneficiarioDocumento || '').replace(/\D/g, ''); const x = chqClientes().find(k => k.cuit === d); return x ? x.codigo : ''; };
  const chqPuede = () => !!almacen && almacen.puedeEscribir !== false;
  const chqMonto = l => l.reduce((s, c) => s + (Number(c.monto) || 0), 0);

  function chqVisibles() {
    const q = $('chqBuscar').value.trim().toLowerCase(), ce = $('chqCuitEmisor').value.replace(/\D/g, ''), cb = $('chqCuitBenef').value.replace(/\D/g, '');
    return chq.filas.filter(c => (!q || CHQ_COLS.some(([k]) => String(k === 'cobis' ? chqCodigo(c) : c[k] == null ? '' : c[k]).toLowerCase().includes(q)))
      && (!ce || String(c.emisorCuit).replace(/\D/g, '').includes(ce)) && (!cb || String(c.beneficiarioDocumento).replace(/\D/g, '').includes(cb)));
  }
  const chqSeleccionados = () => chq.filas.filter(c => chq.sel.has(c.chequeId));
  // Seleccionados que ya pasaron por la aceptación (con su resultado): son los que van a la constancia.
  const chqConResultado = () => chqSeleccionados().filter(c => ['ok', 'ko', 'duda'].includes((chq.res.get(c.chequeId) || {}).estado))
    .map(c => Object.assign({}, c, chq.res.get(c.chequeId)));

  function renderCheques() {
    const vis = chqVisibles(), sel = chqSeleccionados();
    const acept = [...chq.res.values()].filter(r => r.estado === 'ok').length, rech = [...chq.res.values()].filter(r => r.estado === 'ko' || r.estado === 'duda').length;
    $('chqKpis').innerHTML = chq.consultado ? [['Visibles', fmtEntero(vis.length)], ['Importe visible', '$ ' + fmtMonto(chqMonto(vis))],
      ['Seleccionados', fmtEntero(sel.length)], ['Importe seleccionado', '$ ' + fmtMonto(chqMonto(sel))]]
      .concat(chq.res.size ? [['Aceptados / no aceptados', `${fmtEntero(acept)} / ${fmtEntero(rech)}`]] : [])
      .map(([t, v]) => `<div class="kpi"><b>${v}</b><span>${t}</span></div>`).join('') : '';
    $('btnChqExportar').disabled = !vis.length;
    $('btnChqCobis').disabled = !sel.length || chq.corriendo;
    // Solo se envían a aceptar los seleccionados que todavía no se enviaron (o que el banco rechazó).
    $('btnChqAceptar').disabled = !sel.some(c => !chqBloqueado(c)) || chq.corriendo || !chqPuede();
    $('btnChqPdf').disabled = chq.corriendo || !chqConResultado().length;
    $('btnChqConsultar').disabled = chq.corriendo;
    if (!chq.consultado) { $('chqTabla').innerHTML = '<div class="vacio">Pulsá <b>Consultar cheques</b> para traer los eCheqs.</div>'; return; }
    if (!vis.length) { $('chqTabla').innerHTML = '<div class="vacio">No hay cheques' + (chq.filas.length ? ' con esos filtros' : '') + '.</div>'; return; }
    const todos = vis.length && vis.every(c => chq.sel.has(c.chequeId));
    const est = r => !r ? '' : r.estado === 'ok' ? '<span class="chip ok">Aceptado</span>' : r.estado === 'ko' ? '<span class="chip bad">No aceptado</span>'
      : r.estado === 'duda' ? '<span class="chip warn">Sin respuesta</span>' : r.estado === 'enviando' ? '<span class="chip warn">Aceptando…</span>' : '<span class="chip gris">En cola</span>';
    $('chqTabla').innerHTML = `<table><thead><tr><th><input type="checkbox" id="chqTodos" ${todos ? 'checked' : ''} ${chq.corriendo ? 'disabled' : ''} aria-label="Seleccionar visibles"></th>`
      + CHQ_COLS.map(([k, t]) => `<th${k === 'monto' ? ' class="num"' : ''}>${t}</th>`).join('') + '<th>Aceptación</th><th>Detalle</th></tr></thead><tbody>'
      + vis.map(c => {
        const r = chq.res.get(c.chequeId), s = chq.sel.has(c.chequeId), cod = chqCodigo(c);
        const cls = r && r.estado === 'ok' ? 'chq-ok' : r && (r.estado === 'ko' || r.estado === 'duda') ? 'chq-ko' : r && r.estado === 'enviando' ? 'chq-enc' : s ? 'chq-sel' : '';
        return `<tr class="${cls}"><td><input type="checkbox" class="chqPick" data-id="${esc(c.chequeId)}" ${s ? 'checked' : ''} ${chq.corriendo ? 'disabled' : ''} title="${chqBloqueado(c) ? 'Ya enviado a aceptar: se puede elegir para la interfaz COBIS y la constancia, no se vuelve a aceptar' : ''}"></td>`
          + CHQ_COLS.map(([k]) => k === 'monto' ? `<td class="num">${fmtMonto(c.monto)}</td>` : k === 'cobis' ? `<td>${cod ? esc(cod) : '<span class="chip warn">sin código</span>'}</td>`
            : k === 'fechaPago' ? `<td>${esc(M.fechaEcheq(c.fechaPago))}</td>` : `<td>${esc(c[k])}</td>`).join('')
          + `<td>${est(r)}</td><td style="white-space:normal;min-width:220px">${r && r.mensaje ? esc(r.mensaje) : ''}</td></tr>`;
      }).join('') + '</tbody></table>';
  }
  // Un cheque ya aceptado (o con resultado dudoso) no se puede volver a enviar sin consultar de nuevo.
  const chqBloqueado = c => { const r = chq.res.get(c.chequeId); return !!r && (r.estado === 'ok' || r.estado === 'duda'); };

  $('chqTabla').addEventListener('change', e => {
    if (e.target.id === 'chqTodos') {
      chqVisibles().forEach(c => e.target.checked ? chq.sel.add(c.chequeId) : chq.sel.delete(c.chequeId));
    } else if (e.target.classList.contains('chqPick')) {
      e.target.checked ? chq.sel.add(e.target.dataset.id) : chq.sel.delete(e.target.dataset.id);
    } else return;
    renderCheques();
  });
  ['chqBuscar', 'chqCuitEmisor', 'chqCuitBenef'].forEach(id => $(id).addEventListener('input', renderCheques));

  // ---- conexión y clientes COBIS (base compartida)
  function renderChequesCfg() {
    const f = chqCfg();
    if (document.activeElement !== $('chqUrlConsulta')) $('chqUrlConsulta').value = f.consultaUrl || '';
    if (document.activeElement !== $('chqUrlAceptar')) $('chqUrlAceptar').value = f.aceptarUrl || '';
    if (document.activeElement !== $('chqClave')) $('chqClave').value = f.clave || '';
    const listo = !!(f.consultaUrl && f.aceptarUrl && f.clave);
    $('chqConexionEstado').innerHTML = listo ? '<span class="chip ok">configurada</span>' : '<span class="chip warn">falta configurar</span>';
    if (!listo && !$('chqConexion').dataset.abierto) { $('chqConexion').open = true; $('chqConexion').dataset.abierto = '1'; }
    const cl = chqClientes();
    $('chqClientesEstado').innerHTML = `<span class="chip gris">${fmtEntero(cl.length)}</span>`;
    $('chqCliTabla').innerHTML = cl.length ? '<table><thead><tr><th>CUIT</th><th>Código COBIS</th><th>Nombre</th><th></th></tr></thead><tbody>'
      + cl.map(x => `<tr><td>${esc(M.formatoCuit(x.cuit))}</td><td>${esc(x.codigo)}</td><td>${esc(x.nombre || '')}</td><td><button class="btn chico peligro" type="button" data-chq-borrar="${esc(x.cuit)}" ${chqPuede() ? '' : 'disabled'}>Quitar</button></td></tr>`).join('')
      + '</tbody></table>' : '<div class="vacio">Sin clientes COBIS: importá la Hoja2 del Excel de eCheqs o agregalos a mano.</div>';
    ['btnChqConexion', 'btnChqCliAgregar'].forEach(id => { $(id).disabled = !chqPuede(); });
    renderCheques();
  }
  async function guardarChqCfg(cambios, ok) {
    if (!chqPuede()) return informar('Solo lectura', 'Tu acceso es de solo lectura.');
    return intentar(() => almacen.guardarChequesCfg(Object.assign({}, chqCfg(), cambios)), ok);
  }
  $('btnChqConexion').addEventListener('click', () => {
    const consultaUrl = $('chqUrlConsulta').value.trim(), aceptarUrl = $('chqUrlAceptar').value.trim(), clave = $('chqClave').value;
    const malo = [consultaUrl, aceptarUrl].find(u => u && !/^https:\/\/[^\s]+$/i.test(u));
    if (malo) return informar('Dirección inválida', 'Las direcciones de los flujos tienen que empezar con <code>https://</code>.');
    guardarChqCfg({ consultaUrl, aceptarUrl, clave }, 'Conexión guardada');
  });
  async function guardarChqClientes(lista, ok) {
    const m = new Map(chqClientes().map(x => [x.cuit, x]));
    lista.forEach(x => m.set(x.cuit, Object.assign({}, m.get(x.cuit), x)));
    await guardarChqCfg({ clientes: [...m.values()].sort((a, b) => String(a.nombre || a.cuit).localeCompare(String(b.nombre || b.cuit))) }, ok);
  }
  $('btnChqCliAgregar').addEventListener('click', () => {
    const l = M.leerClientesCobis([[$('chqCliCuit').value, $('chqCliCodigo').value, $('chqCliNombre').value]]);
    if (!l.length) return informar('Datos incompletos', 'Cargá un CUIT de 11 dígitos y el código COBIS.');
    guardarChqClientes(l, 'Cliente COBIS guardado').then(() => { ['chqCliCuit', 'chqCliCodigo', 'chqCliNombre'].forEach(id => { $(id).value = ''; }); });
  });
  $('chqCliArchivo').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const hojas = await leerHojas(f);
      // La hoja con más pares CUIT / código (en el Excel de eCheqs, Hoja2).
      const mejor = hojas.map(h => M.leerClientesCobis(h.filas)).sort((a, b) => b.length - a.length)[0] || [];
      if (!mejor.length) return informar('Sin datos', 'No se encontraron filas con CUIT (columna A) y código COBIS (columna B).');
      if (await confirmar('Importar clientes COBIS', `Se agregan o actualizan <b>${fmtEntero(mejor.length)}</b> clientes (CUIT → código).`, 'Importar'))
        await guardarChqClientes(mejor, `${mejor.length} clientes COBIS importados`);
    } catch (err) { informar('No se pudo leer el archivo', esc(err.message || err)); }
  });
  $('btnChqCliExportar').addEventListener('click', () => {
    const ws = XLSX.utils.aoa_to_sheet([['CUIT', 'Código COBIS', 'Nombre']].concat(chqClientes().map(x => [Number(x.cuit), Number(x.codigo), x.nombre || ''])));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Clientes COBIS');
    descargarLibro('Clientes_COBIS_eCheq.xlsx', wb);
  });
  $('chqCliTabla').addEventListener('click', async e => {
    const b = e.target.closest('[data-chq-borrar]');
    if (!b) return;
    if (await confirmar('Quitar cliente COBIS', `¿Quitar el CUIT <b>${esc(M.formatoCuit(b.dataset.chqBorrar))}</b>?`, 'Quitar', true))
      guardarChqCfg({ clientes: chqClientes().filter(x => x.cuit !== b.dataset.chqBorrar) }, 'Cliente quitado');
  });

  // ---- llamadas a los flujos
  async function chqPost(url, cuerpo, conClave, segundos) {
    if (!/^https:\/\//i.test(url || '')) throw new Error('Falta configurar la dirección del flujo (Conexión con los flujos de Power Automate).');
    const ctl = new AbortController(), reloj = setTimeout(() => ctl.abort(), (segundos || 120) * 1000);
    let r;
    try {
      // El flujo de consulta es el mismo de la gestión ALYC (JSON); el de aceptación lleva la clave y va como texto
      // (sin pedido previo de CORS), como el flujo NO COBIS.
      r = await fetch(url, conClave ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(Object.assign({ clave: chqCfg().clave }, cuerpo)), signal: ctl.signal }
        : { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(cuerpo), signal: ctl.signal });
    } catch (e) {
      const err = new Error(e.name === 'AbortError' ? 'El flujo no respondió a tiempo' : 'No se pudo llamar al flujo (' + (e.message || e) + ')');
      err.sinRespuesta = true; throw err;
    } finally { clearTimeout(reloj); }
    const texto = await r.text();
    let j = null;
    try { j = JSON.parse(texto); } catch (e) { /* no JSON */ }
    if (r.status === 401) throw new Error((j && j.mensaje) || 'El flujo rechazó la clave compartida.');
    if (!r.ok && !(j && j.chequeId)) { const err = new Error(`El flujo respondió HTTP ${r.status}: ${(j && j.mensaje) || texto.slice(0, 200)}`); err.sinRespuesta = r.status === 502 || r.status === 504; throw err; }
    if (!j) throw new Error('El flujo respondió algo que no es JSON: ' + texto.slice(0, 200));
    return j;
  }
  $('btnChqConsultar').addEventListener('click', async () => {
    $('chqEstado').innerHTML = '';
    $('btnChqConsultar').disabled = true;
    chqEspera('Consultando eCheqs…', 'Esperando la respuesta del banco.');
    try {
      const j = await chqPost(chqCfg().consultaUrl, {}, false, 150);
      const vistos = new Set();
      chq.filas = M.echeqsDeRespuesta(j).map(M.normalizarEcheq).filter(c => c.chequeId && !vistos.has(c.chequeId) && vistos.add(c.chequeId));
      chq.sel = new Set([...chq.sel].filter(id => vistos.has(id)));
      chq.res = new Map([...chq.res].filter(([id, r]) => vistos.has(id) && r.estado !== 'ok'));
      chq.consultado = true;
      $('chqEstado').innerHTML = aviso('ok', `Consulta: ${fmtEntero(chq.filas.length)} cheques por $ ${fmtMonto(chqMonto(chq.filas))}.`);
    } catch (e) {
      $('chqEstado').innerHTML = aviso('bad', esc(e.message || e));
    } finally { chqEspera(null); $('btnChqConsultar').disabled = false; renderCheques(); }
  });
  $('btnChqExportar').addEventListener('click', () => {
    const vis = chqVisibles();
    const aoa = [CHQ_COLS.map(c => c[1]).concat(['Aceptación', 'Detalle'])].concat(vis.map(c => { const r = chq.res.get(c.chequeId);
      return CHQ_COLS.map(([k]) => k === 'monto' ? Number(c.monto) || 0 : k === 'cobis' ? chqCodigo(c) : k === 'fechaPago' ? M.fechaEcheq(c.fechaPago) : c[k])
        .concat([r ? ({ ok: 'Aceptado', ko: 'No aceptado', duda: 'Sin respuesta' }[r.estado] || '') : '', r ? r.mensaje || '' : '']); }));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'eCheqs');
    descargarLibro(`Descuento_cheques_${new Date().toISOString().slice(0, 10)}.xlsx`, wb);
  });

  // ---- interfaz COBIS (formato de la columna AD de la hoja MENU del Excel de eCheqs)
  let chqCobis = null;
  $('btnChqCobis').addEventListener('click', () => {
    // Los no aceptados no van a la interfaz.
    const lista = chqSeleccionados().filter(c => { const r = chq.res.get(c.chequeId); return !r || r.estado === 'ok' || r.estado === 'cola'; });
    chqCobis = M.interfazCobisEcheq(lista, chqClientes(), new Date());
    const fuera = chqSeleccionados().length - lista.length;
    $('chqCobisAviso').innerHTML = (chqCobis.sinCodigo.length ? aviso('warn', `<b>${chqCobis.sinCodigo.length} cheque(s) sin código COBIS</b> (no van a la interfaz): `
      + esc([...new Set(chqCobis.sinCodigo.map(c => `${c.beneficiarioNombre} (${c.beneficiarioDocumento})`))].join(', ')) + '. Cargá el CUIT en <b>Clientes COBIS</b>.') : '')
      + (fuera ? aviso('warn', `${fuera} cheque(s) seleccionados no fueron aceptados y quedaron afuera.`) : '')
      + aviso(chqCobis.lineas.length ? 'ok' : 'bad', `${fmtEntero(chqCobis.lineas.length)} líneas para COBIS, de los ${fmtEntero(chqSeleccionados().length)} cheques seleccionados.`);
    $('chqCobisTabla').innerHTML = chqCobis.lineas.length ? '<table><thead><tr><th>#</th><th>Línea</th></tr></thead><tbody>'
      + chqCobis.lineas.map((l, i) => `<tr><td class="num">${i + 1}</td><td style="font-family:monospace">${esc(l)}</td></tr>`).join('') + '</tbody></table>' : '';
    $('btnChqCobisTxt').disabled = !chqCobis.lineas.length;
    $('chqCobisCard').classList.remove('oculto');
    $('chqCobisCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('btnChqCobisTxt').addEventListener('click', () => {
    if (!chqCobis || !chqCobis.lineas.length) return;
    const d = new Date(), f = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    descargar(`COBIS_echeq_${f}.txt`, chqCobis.texto, true);
  });
  $('btnChqCobisCerrar').addEventListener('click', () => $('chqCobisCard').classList.add('oculto'));

  // ---- espera: el isotipo del banco gira mientras se espera la respuesta del flujo
  function chqEspera(titulo, detalle, opc) {
    opc = opc || {};
    const caja = $('chqEspera');
    if (!titulo) { caja.classList.add('oculto'); return; }
    if (!$('chqGiro').src) $('chqGiro').src = window.VALO_ISOTIPO_PNG || '';
    $('chqEsperaTitulo').textContent = titulo;
    $('chqEsperaDetalle').textContent = detalle || '';
    const conAvance = opc.total != null;
    $('chqEsperaBarra').parentNode.classList.toggle('oculto', !conAvance);
    $('chqEsperaCuentas').classList.toggle('oculto', !conAvance);
    if (conAvance) {
      $('chqEsperaBarra').style.width = Math.round((opc.hechos || 0) / Math.max(opc.total, 1) * 100) + '%';
      $('chqEsperaCuentas').innerHTML = `${opc.hechos || 0} de ${opc.total} · <span style="color:var(--ok)">aceptados ${opc.acept || 0}</span> · <span style="color:var(--bad)">no aceptados ${opc.noAcept || 0}</span>`;
    }
    $('chqEsperaLista').innerHTML = (opc.lista || []).slice().reverse().map(x => `<li><span class="chip ${x.estado === 'ok' ? 'ok' : x.estado === 'duda' ? 'warn' : 'bad'}">${x.estado === 'ok' ? 'Aceptado' : x.estado === 'duda' ? 'Sin respuesta' : 'No aceptado'}</span> `
      + `${esc(x.chequeNumero || x.chequeId)} · ${esc(x.beneficiarioNombre)} · $ ${esc(fmtMonto(x.monto))}${x.estado === 'ok' ? '' : ' — ' + esc(x.mensaje || '')}</li>`).join('');
    $('chqEsperaLista').classList.toggle('oculto', !(opc.lista || []).length);
    $('btnChqDetener').classList.toggle('oculto', !opc.detener);
    caja.classList.remove('oculto');
  }

  // ---- constancia PDF de la última tanda de aceptaciones
  async function chqConstanciaPdf() {
    // Solo los cheques seleccionados que tienen resultado de aceptación.
    const items = chqConResultado();
    if (!items.length) return informar('Sin cheques para la constancia', 'Seleccioná cheques que ya hayas enviado a aceptar.');
    const u = chq.ultima || {};
    const t = { items, inicio: u.inicio || new Date(), fin: u.fin || new Date(), usuario: u.usuario || almacen.email || '', pendientes: 0 };
    try {
      await cargarLibreria('jspdf'); await cargarLibreria('autotable');
      const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
      const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M0 = 12;
      const acept = t.items.filter(x => x.estado === 'ok'), noAcept = t.items.filter(x => x.estado !== 'ok');
      const fh = d => d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'medium' });
      if (window.VALO_LOGO_PNG) doc.addImage(window.VALO_LOGO_PNG, 'PNG', M0, 8, 42, 14);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(...MARCA.rojoRgb);
      doc.text('Constancia de aceptación de eCheqs', W - M0, 15, { align: 'right' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MARCA.grisRgb);
      doc.text('Descuento de cheques', W - M0, 20.5, { align: 'right' });
      doc.setDrawColor(...MARCA.rojoRgb); doc.setLineWidth(0.6); doc.line(M0, 25, W - M0, 25);
      // Datos de la tanda en recuadros.
      const datosT = [['Inicio', fh(t.inicio)], ['Fin', fh(t.fin || new Date())], ['Usuario', t.usuario || '—'],
        ['Cheques', String(t.items.length)],
        ['Aceptados', `${acept.length} · $ ${fmtMonto(chqMonto(acept))}`], ['No aceptados', `${noAcept.length} · $ ${fmtMonto(chqMonto(noAcept))}`]];
      const anchoC = (W - 2 * M0 - 5 * 3) / 6;
      datosT.forEach(([k, v], i) => {
        const x = M0 + i * (anchoC + 3);
        doc.setDrawColor(215); doc.setLineWidth(0.2); doc.setFillColor(248, 248, 249); doc.roundedRect(x, 29, anchoC, 13, 1.5, 1.5, 'FD');
        doc.setFontSize(7); doc.setTextColor(...MARCA.grisRgb); doc.text(k.toUpperCase(), x + 2.5, 33.5);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(30); doc.text(doc.splitTextToSize(v, anchoC - 5)[0], x + 2.5, 39);
        doc.setFont('helvetica', 'normal');
      });
      const filas = t.items.map((x, i) => [i + 1, x.hora || '', x.chequeId, x.chequeNumero, x.beneficiarioNombre, M.formatoCuit(x.beneficiarioDocumento) || x.beneficiarioDocumento,
        x.emisorNombre, M.fechaEcheq(x.fechaPago), fmtMonto(x.monto), x.estado === 'ok' ? 'ACEPTADO' : x.estado === 'duda' ? 'SIN RESPUESTA' : 'NO ACEPTADO', x.estado === 'ok' ? '' : x.mensaje || '']);
      doc.autoTable({
        startY: 47, margin: { left: M0, right: M0, bottom: 16 },
        head: [['#', 'Hora', 'Cheque ID', 'N.º cheque', 'Beneficiario', 'CUIT beneficiario', 'Emisor', 'Fecha pago', 'Monto', 'Resultado', 'Detalle']],
        body: filas,
        foot: [['', '', '', '', '', '', '', 'Total aceptado', fmtMonto(chqMonto(acept)), `${acept.length} de ${t.items.length}`, '']],
        styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.6, overflow: 'linebreak', textColor: 40 },
        headStyles: { fillColor: MARCA.grisRgb, textColor: 255, fontStyle: 'bold' },
        footStyles: { fillColor: [242, 242, 243], textColor: 30, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 248, 249] },
        columnStyles: { 0: { halign: 'right', cellWidth: 7 }, 1: { cellWidth: 14 }, 8: { halign: 'right' }, 9: { fontStyle: 'bold' }, 10: { cellWidth: 52 } },
        didParseCell: d => { if (d.section === 'body' && d.column.index === 9) d.cell.styles.textColor = t.items[d.row.index].estado === 'ok' ? [29, 122, 70] : [163, 20, 31]; },
      });
      const n = doc.getNumberOfPages();
      for (let p = 1; p <= n; p++) {
        doc.setPage(p);
        doc.setDrawColor(...MARCA.rojoRgb); doc.setLineWidth(0.4); doc.line(M0, H - 11, W - M0, H - 11);
        doc.setFontSize(7.5); doc.setTextColor(...MARCA.grisRgb);
        doc.text(`Banco de Valores S.A. · Generado el ${fh(new Date())}`, M0, H - 7);
        doc.text(`Página ${p} de ${n}`, W - M0, H - 7, { align: 'right' });
      }
      const d = t.inicio, f = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      await descargar(`Constancia_aceptacion_echeqs_${f}.pdf`, doc.output('blob'), true);
    } catch (e) { informar('No se pudo generar la constancia', esc(e.message || e)); }
  }
  $('btnChqPdf').addEventListener('click', chqConstanciaPdf);

  // ---- aceptación
  function chqProgreso(hechos, total, texto) {
    $('chqProgreso').classList.toggle('oculto', !total);
    $('chqProgresoBarra').style.width = total ? Math.round(hechos / total * 100) + '%' : '0';
    $('chqProgresoTexto').textContent = texto || '';
  }
  $('btnChqDetener').addEventListener('click', () => { chq.detener = true; $('btnChqDetener').disabled = true; $('btnChqDetener').textContent = 'Deteniendo…'; $('chqProgresoTexto').textContent += ' · deteniendo después del cheque en curso…'; });
  $('btnChqAceptar').addEventListener('click', async () => {
    const cfg = chqCfg();
    if (!cfg.aceptarUrl || !cfg.clave) return informar('Falta la conexión', 'Configurá el flujo de aceptación y la clave en <b>Conexión con los flujos de Power Automate</b>.');
    const lista = chqSeleccionados().filter(c => !chqBloqueado(c));
    if (!lista.length) return;
    const sinCod = lista.filter(c => !chqCodigo(c)).length;
    const ok = await confirmar('Aceptar eCheqs', `Se van a <b>aceptar ${fmtEntero(lista.length)} eCheq(s)</b> por <b>$ ${fmtMonto(chqMonto(lista))}</b> en el banco. La aceptación no se puede deshacer.`
      + (sinCod ? `<p>${sinCod} de ellos no tienen código COBIS (se aceptan igual, pero no van a la interfaz hasta que cargues el código).</p>` : ''), 'Aceptar cheques', true);
    if (!ok) return;
    chq.corriendo = true; chq.detener = false;
    lista.forEach(c => chq.res.set(c.chequeId, { estado: 'cola' }));
    $('btnChqDetener').disabled = false; $('btnChqDetener').textContent = 'Detener después de este cheque';
    chq.ultima = { inicio: new Date(), fin: null, usuario: almacen.email || '', items: [], pendientes: 0 };
    $('chqEstado').innerHTML = '';
    let hechos = 0, acept = 0, noAcept = 0;
    const resultados = [];
    renderCheques();
    // De a uno: cada llamada ingresa al banco, acepta y registra en el histórico. Sin reintentos automáticos (un
    // reintento después de un corte podría aceptar dos veces): lo que queda "sin respuesta" se verifica en el banco.
    for (const c of lista) {
      if (chq.detener) break;
      chq.res.set(c.chequeId, { estado: 'enviando' });
      chqProgreso(hechos, lista.length, `Aceptando ${hechos + 1} de ${lista.length}: ${c.chequeNumero || c.chequeId} · ${c.beneficiarioNombre} · $ ${fmtMonto(c.monto)}`);
      chqEspera(`Aceptando eCheq ${hechos + 1} de ${lista.length}`, `${c.chequeNumero || c.chequeId} · ${c.beneficiarioNombre} · $ ${fmtMonto(c.monto)}`,
        { hechos, total: lista.length, acept, noAcept, lista: chq.ultima.items, detener: !chq.detener });
      renderCheques();
      let r;
      try {
        const j = await chqPost(cfg.aceptarUrl, { accion: 'aceptar', cheque: { chequeId: c.chequeId, chequeNumero: c.chequeNumero, beneficiarioDocumento: c.beneficiarioDocumento,
          beneficiarioNombre: c.beneficiarioNombre, fechaPago: M.fechaEcheq(c.fechaPago), monto: Number(c.monto) || 0 } }, true, 115);
        const a = M.resultadoAceptacion(j);
        r = { estado: a.aceptado ? 'ok' : 'ko', mensaje: a.mensaje + (a.historico ? '' : ' · no se pudo registrar en el histórico de SharePoint'), fecha: a.fecha };
      } catch (e) {
        r = e.sinRespuesta ? { estado: 'duda', mensaje: `${e.message}: verificá en el banco si quedó aceptado antes de volver a enviarlo.` } : { estado: 'ko', mensaje: e.message || String(e) };
        if (/clave/i.test(r.mensaje)) chq.detener = true;
      }
      r.hora = new Date().toLocaleTimeString('es-AR', { hour12: false });
      chq.res.set(c.chequeId, r);
      if (r.estado === 'ok') { acept++; chq.sel.delete(c.chequeId); } else noAcept++;
      hechos++;
      resultados.push({ chequeId: c.chequeId, chequeNumero: c.chequeNumero, beneficiarioNombre: c.beneficiarioNombre, beneficiarioDocumento: c.beneficiarioDocumento,
        fechaPago: M.fechaEcheq(c.fechaPago), monto: fmtMonto(c.monto), estado: { ok: 'ACEPTADO', ko: 'NO ACEPTADO', duda: 'SIN RESPUESTA' }[r.estado], detalle: r.mensaje, aceptado: r.estado === 'ok' });
      chq.ultima.items.push(Object.assign({}, c, { estado: r.estado, mensaje: r.mensaje, hora: new Date().toLocaleTimeString('es-AR', { hour12: false }) }));
      chqProgreso(hechos, lista.length, `${hechos} de ${lista.length} · aceptados ${acept} · no aceptados ${noAcept}`);
      renderCheques();
    }
    lista.filter(c => (chq.res.get(c.chequeId) || {}).estado === 'cola').forEach(c => chq.res.delete(c.chequeId));
    // Los aceptados vuelven a quedar seleccionados para armar la interfaz COBIS.
    lista.filter(c => (chq.res.get(c.chequeId) || {}).estado === 'ok').forEach(c => chq.sel.add(c.chequeId));
    chq.corriendo = false;
    chq.ultima.fin = new Date(); chq.ultima.pendientes = lista.length - hechos;
    let avisoNotif = '';
    if (resultados.length) {
      chqEspera('Enviando el aviso por Teams y correo…', `${acept} aceptados · ${noAcept} no aceptados`, { hechos, total: lista.length, acept, noAcept, lista: chq.ultima.items });
      try {
        const n = await chqPost(cfg.aceptarUrl, { accion: 'notificar', resultados, aceptados: acept, rechazados: noAcept, usuario: almacen.email || '' }, true, 110);
        avisoNotif = n.teams === false || n.correo === false ? ` Aviso: ${n.teams === false ? 'no se pudo avisar por Teams' : ''}${n.teams === false && n.correo === false ? ' ni ' : ''}${n.correo === false ? 'no se pudo enviar el correo' : ''}.`
          : ' Se avisó por Teams y correo.';
      } catch (e) { avisoNotif = ' No se pudo enviar el aviso por Teams / correo: ' + (e.message || e) + '.'; }
    }
    chqEspera(null);
    chqProgreso(hechos, lista.length, `Terminado: ${hechos} de ${lista.length} · aceptados ${acept} · no aceptados ${noAcept}`);
    $('chqEstado').innerHTML = aviso(noAcept ? 'warn' : 'ok', `Aceptación terminada: <b>${acept}</b> aceptados, <b>${noAcept}</b> no aceptados${hechos < lista.length ? `, ${lista.length - hechos} sin enviar (detenido)` : ''}.${esc(avisoNotif)}`
      + (acept ? ' Los aceptados quedaron seleccionados: <b>Interfaz COBIS</b> arma el archivo.' : '') + ' La constancia en PDF se descargó (botón <b>Constancia PDF</b> para volver a bajarla).');
    renderCheques();
    if (chq.ultima.items.length) chqConstanciaPdf();
  });

  // ============================================================ RESPALDO (solo modo local)

  $('btnRespaldo').addEventListener('click', () => {
    const d = new Date();
    const f = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    descargar(`respaldo-valo-${f}.json`, JSON.stringify(almacen.exportar(), null, 1));
  });
  $('btnRestaurar').addEventListener('click', () => $('archivoRespaldo').click());
  $('archivoRespaldo').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const nuevo = JSON.parse(await file.text());
      if (!nuevo || !Array.isArray(nuevo.clientes) || !Array.isArray(nuevo.bancos) || !Array.isArray(nuevo.lotes)) throw new Error('formato inválido');
      if (!await confirmar('Restaurar respaldo', `El respaldo tiene ${nuevo.clientes.length} clientes, ${nuevo.bancos.length} bancos y ${nuevo.lotes.length} lotes. Reemplaza los datos actuales.`, 'Restaurar', true)) return;
      await almacen.importar(nuevo);
      toast('Respaldo restaurado');
    } catch (err) {
      informar('No se pudo restaurar', esc(err.message || err));
    }
  });

  // ============================================================ inicio

  function aplicarPermisos() {
    const soloLectura = almacen && almacen.puedeEscribir === false;
    document.querySelectorAll('[data-escribe]').forEach(el => { el.disabled = soloLectura; });
    $('avisoSoloLectura').classList.toggle('oculto', !soloLectura);
  }

  async function refrescar() {
    if (almacen.error) {
      $('estadoBase').innerHTML = '<span class="chip bad">Sin conexión</span>';
      $('errorBase').innerHTML = aviso('bad', 'Se perdió la conexión con la base compartida. Recargá la página.');
      return;
    }
    if (almacen.modo === 'compartido') {
      const ids = [...new Set(datos().lotes.map(l => l.usuarioId).concat(datos().clientes.map(c => c.creadoPor), (datos().envios || []).map(e => e.usuarioId), (datos().carteraHist || []).map(e => e.usuarioId)).filter(Boolean))];
      nombresUsuarios = await almacen.nombres(ids);
    }
    renderSelectClientes();
    renderClientes();
    renderBancos();
    renderBancosMeli();
    if (cartera) renderCartera(); else renderExtraccion();
    renderHistorial();
    renderChequesCfg();
    renderFcicCfg();
    actualizarFormulario();
    aplicarPermisos();
  }

  // Aviso de versión nueva: en el sitio publicado se relee la página (sin caché) cada 5 minutos y se compara la versión.
  function vigilarVersion() {
    if (!/^https?:/.test(location.protocol)) return;
    const actual = ($('versionPagina').textContent.match(/\d{4}-\d{2}-\d{2}\.\d+/) || [])[0];
    if (!actual) return;
    const revisar = async () => {
      try {
        const r = await fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' });
        const nueva = ((await r.text()).match(/id="versionPagina">versión (\d{4}-\d{2}-\d{2}\.\d+)/) || [])[1];
        if (nueva && nueva !== actual) { $('avisoVersionNum').textContent = nueva; $('avisoVersion').classList.remove('oculto'); }
      } catch (e) { /* sin conexión: se reintenta */ }
    };
    setTimeout(revisar, 20000);
    setInterval(revisar, 300000);
  }
  // Limpiar pantalla: recarga la página sin caché (como un inicio nuevo); la sesión y los datos guardados quedan.
  $('btnLimpiarPantalla').addEventListener('click', async () => {
    const ok = await confirmar('Limpiar pantalla', 'Se borran de la pantalla los archivos cargados, búsquedas, filtros y resultados (Carga de lote, Cartera, Inventario, Bastanteo). <b>No</b> se cierra la sesión ni se borra nada guardado en la base.', 'Limpiar');
    if (ok) location.replace(location.pathname + '?v=' + Date.now());
  });
  $('btnRecargarVersion').addEventListener('click', () => { location.replace(location.pathname + '?v=' + Date.now()); });
  vigilarVersion();

  async function iniciar() {
    $('fPeriodo').value = periodoActual();
    try {
      almacen = await window.ValoAlmacen.iniciar();
    } catch (e) {
      almacen = { modo: 'sin-conexion' };
    }
    $('errorCarga').classList.add('oculto');
    if (almacen.padronBajar) sincronizarPadrones().then(() => { if (cartaBase) recalcularContra(); }, () => {});
    if (almacen.modo === 'sin-conexion') {
      $('estadoBase').innerHTML = '<span class="chip bad">Sin base</span>';
      $('errorBase').innerHTML = aviso('bad', window.VALO_WEB ? 'No se pudo conectar con la base compartida. Revisá la conexión y recargá la página.'
        : 'No se pudo abrir la base compartida. Iniciá sesión en claude.ai y volvé a abrir el link de la página.');
      $('cargandoBase').classList.add('oculto');
      return;
    }
    if (almacen.modo === 'sin-configurar') {
      $('estadoBase').innerHTML = '<span class="chip bad">Sin base</span>';
      $('errorBase').innerHTML = aviso('bad', 'Falta configurar la base de datos (Supabase) de este sitio.');
      $('cargandoBase').classList.add('oculto');
      return;
    }
    if (almacen.modo === 'login') {
      $('estadoBase').innerHTML = '<span class="chip gris">Sin sesión</span>';
      $('cargandoBase').classList.add('oculto');
      $('cardLogin').classList.remove('oculto');
      $('loginEmail').focus();
      $('formLogin').addEventListener('submit', async e => {
        e.preventDefault();
        $('btnLogin').disabled = true;
        $('loginError').innerHTML = '';
        try {
          await almacen.ingresar($('loginEmail').value, $('loginClave').value);
          location.reload();
        } catch (err) {
          $('loginError').innerHTML = aviso('bad', esc(err.message || err));
          $('btnLogin').disabled = false;
        }
      });
      return;
    }
    if (almacen.proveedor === 'supabase') iniciarWeb();
    if (window.claude && typeof window.claude.use === 'function') descargas = await window.claude.use('downloads');
    const compartido = almacen.modo === 'compartido';
    $('avisoViejo').classList.toggle('oculto', !(compartido && almacen.proveedor !== 'supabase'));
    $('estadoBase').innerHTML = compartido
      ? '<span class="chip ok" title="Clientes, secuencias, bancos e historial se comparten con todos los usuarios de esta página">Base compartida</span>'
      : '<span class="chip gris" title="Los datos quedan solo en este navegador">Datos en este navegador</span>';
    document.querySelectorAll('[data-solo-local]').forEach(el => el.classList.toggle('oculto', compartido));
    if (compartido && !descargas && !almacen.descargaLibre) $('errorBase').innerHTML = aviso('warn', 'Tu usuario no puede descargar archivos desde esta página (claude.ai las permite solo a los miembros de la organización dueña). Cuando descargues, se te va a ofrecer copiar el contenido para pegarlo en el Bloc de notas o en Excel.');
    let primera = true;
    $('cajaFlujo').classList.toggle('oculto', !flujoDisponible());
    $('cardVerifApi').classList.toggle('oculto', !flujoDisponible());
    $('cajaVerifCmd').classList.toggle('oculto', almacen.proveedor !== 'supabase');
    $('cajaPbi').classList.toggle('oculto', !flujoDisponible());
    $('cajaCola').classList.toggle('oculto', almacen.proveedor !== 'supabase');
    $('detPA').open = almacen.modo === 'local';
    renderAgente();
    setInterval(renderCola, 60000); // "última conexión hace N min"
    almacen.alCambiar(() => {
      aplicarCfgCompartida();
      if (flujoDisponible()) { cargarFlujo(); cargarPbi(); }
      if (inventario.length) renderInvContable();
      renderCola();
      if (primera) { primera = false; $('cargandoBase').classList.add('oculto'); $('contenido').classList.remove('oculto'); }
      refrescar();
      menuRefrescar();
      renderVerifLista();
    });
    menuIniciar();
    if (!compartido) {
      if (flujoDisponible()) { cargarFlujo(); cargarPbi(); }
      $('cargandoBase').classList.add('oculto');
      $('contenido').classList.remove('oculto');
      refrescar();
      if (!almacen.guardarDisponible()) toast('Este navegador no permite guardar datos: usá "Descargar respaldo" al terminar.');
    }
  }

  // Sitio propio (Supabase): usuario, contraseña, salir e importación de los datos de claude.ai.
  function iniciarWeb() {
    document.querySelectorAll('[data-solo-web]').forEach(el => el.classList.remove('oculto'));
    $('webUsuario').textContent = almacen.email;
    $('btnSalir').addEventListener('click', async () => { await almacen.salir(); location.reload(); });
    $('btnCambiarClave').addEventListener('click', async () => {
      const ok = await confirmar('Cambiar contraseña', '<label class="campo">Nueva contraseña (mínimo 8 caracteres) <input id="nuevaClave" type="password" autocomplete="new-password"></label>', 'Cambiar');
      const nueva = ok ? document.getElementById('nuevaClave').value : '';
      if (!ok) return;
      if (nueva.length < 8) return informar('Cambiar contraseña', 'La contraseña tiene que tener al menos 8 caracteres.');
      try { await almacen.cambiarClave(nueva); toast('Contraseña cambiada'); } catch (e) { informar('No se pudo cambiar la contraseña', esc(e.message || e)); }
    });
    $('btnImportarMigracion').addEventListener('click', () => $('archivoMigracion').click());
    $('archivoMigracion').addEventListener('change', async e => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        const docs = (Array.isArray(j) ? j : j.docs || []).filter(d => d && typeof d.path === 'string' && d.data && typeof d.data === 'object');
        if (!docs.length) throw new Error('el archivo no tiene datos para importar');
        const cuenta = c => docs.filter(d => d.path.startsWith(c + '/')).length;
        if (!await confirmar('Importar datos', `El archivo trae <b>${cuenta('clientes')}</b> clientes, <b>${cuenta('lotes')}</b> lotes del historial y <b>${cuenta('maestros')}</b> tablas maestras (bancos, Bancos MELI, configuración de Cartera). ` +
          'Los registros con la misma clave se reemplazan.', 'Importar')) return;
        await almacen.importarDocs(docs, (n, total) => { $('estadoBase').innerHTML = `<span class="chip gris">Importando ${n} de ${total}…</span>`; });
        $('estadoBase').innerHTML = '<span class="chip ok">Base compartida</span>';
        toast('Datos importados');
      } catch (err) {
        informar('No se pudo importar', esc(err.message || err));
      }
    });
  }

  // Aviso de versión nueva: el navegador puede servir una copia vieja de la página (por ejemplo desde un enlace con ?v=…). Se compara
  // la versión de esta página con la publicada y, si difieren, se ofrece actualizar (sin esto, los arreglos nuevos no se ven).
  (async () => {
    try {
      if (!/^https?:/.test(location.protocol)) return;
      const r = await fetch(location.pathname, { cache: 'no-store' });
      const m = (await r.text()).match(/id="versionPagina">versión ([0-9.\-]+)</);
      const mia = (($('versionPagina') || {}).textContent || '').replace(/^versión\s*/, '').trim();
      if (!m || !mia || m[1] === mia) return;
      const b = document.createElement('div');
      b.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99999;background:#b42318;color:#fff;padding:10px 16px;font:600 14px sans-serif;text-align:center';
      b.innerHTML = `Estás viendo una versión vieja de la página (${mia}); la última es la ${m[1]}. <button type="button" style="margin-left:10px;padding:4px 12px;font-weight:700;cursor:pointer">Actualizar ahora</button>`;
      b.querySelector('button').addEventListener('click', () => { location.href = `${location.pathname}?v=${Date.now()}`; });
      document.body.appendChild(b);
    } catch (e) { /* sin red o sin permiso: no se avisa */ }
  })();
  // Solo para pruebas: con ?depurar=1 se exponen algunas piezas internas del bastanteo (no hay otro modo de recorrer el flujo completo).
  if (/[?&]depurar=1/.test(location.search)) window.__valo = { M, bast, prepararBastanteo, renderBastanteo, renderControlResumen, renderVistaAgrupada, jsonV1, jsonUnico, ajustesGuardados, aplicarPropuestas, claveDePoder, renderChat: () => renderChat(), setVista: v => { bastVista = v; } };
  iniciar();
})();
