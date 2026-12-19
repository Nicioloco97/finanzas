/* ============================================================
 * Mis Finanzas · backend/script/js.js
 * Lógica de la aplicación (JavaScript puro, sin librerías).
 *
 * Organización:
 *   1. Configuración
 *   2. Utilidades (formato, fechas, parseo de valores)
 *   3. Almacenamiento y capa de datos  ← aquí se conectará Google Sheets
 *   4. Estado y referencias al DOM
 *   5. Renderizado
 *   6. Eventos
 *   7. Inicio
 * ============================================================ */
(() => {
  'use strict';

  /* ============================================================
   * 1. Configuración
   * ============================================================ */
  const CONFIG = {
    locale: 'es-CO',
    moneda: 'COP',
    // Cuando conectemos Google Sheets (Apps Script), aquí irá la URL /exec.
    // Por ahora los datos viven en localStorage del navegador.
    apiUrl: '',
  };

  const CLAVES = {
    gastos: 'mis-finanzas:gastos',
    presupuestos: 'mis-finanzas:presupuestos',
  };

  const CATEGORIAS = [
    { nombre: 'Alimentación', color: '#f97316' },
    { nombre: 'Transporte', color: '#3b82f6' },
    { nombre: 'Vivienda', color: '#8b5cf6' },
    { nombre: 'Servicios', color: '#06b6d4' },
    { nombre: 'Salud', color: '#ef4444' },
    { nombre: 'Ocio', color: '#ec4899' },
    { nombre: 'Educación', color: '#10b981' },
    { nombre: 'Otros', color: '#64748b' },
  ];
  const CATEGORIA_POR_DEFECTO = 'Otros';
  const MAPA_CATEGORIAS = new Map(CATEGORIAS.map((categoria) => [categoria.nombre, categoria]));

  const LIMITE_VALOR = 1e12; // un billón: límite razonable para un valor
  const MAX_NOMBRE = 60;

  const ICONO_ELIMINAR =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>' +
    '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

  /* ============================================================
   * 2. Utilidades
   * ============================================================ */
  const $ = (selector) => document.querySelector(selector);

  const formatoMoneda = new Intl.NumberFormat(CONFIG.locale, {
    style: 'currency',
    currency: CONFIG.moneda,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  function formatearMoneda(valor) {
    return formatoMoneda.format(valor);
  }

  /** Crea un elemento con clase y texto opcionales (evita innerHTML con datos del usuario). */
  function crear(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  /* ---------- Fechas (siempre en hora local, nunca UTC) ---------- */
  function fechaISO(fecha) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }

  function mesActual() {
    return fechaISO(new Date()).slice(0, 7);
  }

  function esMesValido(mes) {
    return typeof mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes);
  }

  function esFechaValida(fecha) {
    if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    const [anio, mes, dia] = fecha.split('-').map(Number);
    const comprobacion = new Date(anio, mes - 1, dia);
    return (
      comprobacion.getFullYear() === anio &&
      comprobacion.getMonth() === mes - 1 &&
      comprobacion.getDate() === dia
    );
  }

  /** Suma (o resta) meses a una clave "YYYY-MM". */
  function sumarMeses(mes, cantidad) {
    const [anio, numeroMes] = mes.split('-').map(Number);
    const fecha = new Date(anio, numeroMes - 1 + cantidad, 1);
    return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}`;
  }

  /** "2026-12" → "Diciembre de 2026" */
  function formatearMes(mes) {
    const [anio, numeroMes] = mes.split('-').map(Number);
    const texto = new Intl.DateTimeFormat(CONFIG.locale, {
      month: 'long',
      year: 'numeric',
    }).format(new Date(anio, numeroMes - 1, 1));
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  /** "2026-12-18" → "Hoy", "Ayer" o "18 dic" */
  function formatearFecha(fechaTexto) {
    if (fechaTexto === fechaISO(new Date())) return 'Hoy';

    const ayer = new Date();
    ayer.setDate(ayer.getDate() - 1);
    if (fechaTexto === fechaISO(ayer)) return 'Ayer';

    const [anio, mes, dia] = fechaTexto.split('-').map(Number);
    return new Intl.DateTimeFormat(CONFIG.locale, {
      day: 'numeric',
      month: 'short',
    }).format(new Date(anio, mes - 1, dia));
  }

  /* ---------- Lectura de valores escritos por el usuario ---------- */
  /**
   * Convierte texto en número aceptando las formas más comunes de escribir dinero:
   *   "25000" → 25000 | "25.000" → 25000 | "25.000,50" → 25000.5 | "25,5" → 25.5
   * Si solo hay un tipo de separador y todos los grupos tras él tienen 3 dígitos,
   * se interpreta como separador de miles (así "25.000" son veinticinco mil).
   * Devuelve NaN si el texto no representa un número válido.
   */
  function analizarValor(texto) {
    const limpio = String(texto).trim().replace(/\s/g, '').replace(/^\$/, '');
    if (limpio === '' || !/^[0-9.,]+$/.test(limpio)) return NaN;
    if (!/[0-9]/.test(limpio)) return NaN;

    const tienePunto = limpio.includes('.');
    const tieneComa = limpio.includes(',');
    let normalizado;

    if (tienePunto && tieneComa) {
      // El último separador que aparece es el decimal; el otro es de miles.
      const ultimoPunto = limpio.lastIndexOf('.');
      const ultimaComa = limpio.lastIndexOf(',');
      normalizado =
        ultimaComa > ultimoPunto
          ? limpio.replace(/\./g, '').replace(',', '.')
          : limpio.replace(/,/g, '');
    } else if (tienePunto || tieneComa) {
      const separador = tienePunto ? '.' : ',';
      const partes = limpio.split(separador);
      const esFormatoDeMiles =
        partes.length > 1 &&
        partes[0].length >= 1 &&
        partes[0].length <= 3 &&
        partes.slice(1).every((parte) => parte.length === 3);

      if (esFormatoDeMiles) {
        normalizado = partes.join('');
      } else if (partes.length === 2) {
        normalizado = partes.join('.');
      } else {
        return NaN;
      }
    } else {
      normalizado = limpio;
    }

    const numero = Number(normalizado);
    return Number.isFinite(numero) ? numero : NaN;
  }

  function redondear(valor) {
    return Math.round(valor * 100) / 100;
  }

  function generarId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  /* ============================================================
   * 3. Almacenamiento y capa de datos
   * ============================================================
   * Única sección que toca los datos. Cuando conectemos Google Sheets
   * (Google Apps Script publicado como aplicación web), estas funciones
   * pasarán a ser async y usarán fetch(CONFIG.apiUrl); el resto de la
   * aplicación no debería necesitar cambios grandes.
   * ============================================================ */
  const Almacen = {
    leer(clave, porDefecto) {
      try {
        const crudo = localStorage.getItem(clave);
        return crudo === null ? porDefecto : JSON.parse(crudo);
      } catch (error) {
        console.warn(`No se pudo leer "${clave}"`, error);
        return porDefecto;
      }
    },

    escribir(clave, valor) {
      try {
        localStorage.setItem(clave, JSON.stringify(valor));
        return true;
      } catch (error) {
        console.error(`No se pudo guardar "${clave}"`, error);
        return false;
      }
    },
  };

  const Datos = {
    /** Devuelve todos los gastos guardados (limpia registros corruptos). */
    obtenerGastos() {
      const gastos = Almacen.leer(CLAVES.gastos, []);
      if (!Array.isArray(gastos)) return [];

      return gastos
        .filter((gasto) => gasto && typeof gasto === 'object')
        .map((gasto) => ({
          id: typeof gasto.id === 'string' ? gasto.id : generarId(),
          nombre: typeof gasto.nombre === 'string' ? gasto.nombre : 'Gasto',
          valor: Number.isFinite(Number(gasto.valor)) ? Number(gasto.valor) : 0,
          categoria: MAPA_CATEGORIAS.has(gasto.categoria) ? gasto.categoria : CATEGORIA_POR_DEFECTO,
          fecha: esFechaValida(gasto.fecha) ? gasto.fecha : fechaISO(new Date()),
          creadoEn: typeof gasto.creadoEn === 'string' ? gasto.creadoEn : '',
        }));
    },

    agregarGasto(datosGasto) {
      const gastos = this.obtenerGastos();
      const nuevo = {
        id: generarId(),
        nombre: datosGasto.nombre,
        valor: datosGasto.valor,
        categoria: datosGasto.categoria,
        fecha: datosGasto.fecha,
        creadoEn: new Date().toISOString(),
      };
      gastos.push(nuevo);

      if (!Almacen.escribir(CLAVES.gastos, gastos)) {
        throw new Error('No se pudo guardar el gasto en este navegador.');
      }
      return nuevo;
    },

    eliminarGasto(id) {
      const gastos = this.obtenerGastos().filter((gasto) => gasto.id !== id);
      if (!Almacen.escribir(CLAVES.gastos, gastos)) {
        throw new Error('No se pudo eliminar el gasto.');
      }
    },

    obtenerPresupuestos() {
      const presupuestos = Almacen.leer(CLAVES.presupuestos, {});
      const esObjeto = presupuestos && typeof presupuestos === 'object' && !Array.isArray(presupuestos);
      return esObjeto ? presupuestos : {};
    },

    /** Presupuesto del mes indicado; 0 significa "sin definir". */
    obtenerPresupuesto(mes) {
      const valor = Number(this.obtenerPresupuestos()[mes]);
      return Number.isFinite(valor) && valor > 0 ? valor : 0;
    },

    guardarPresupuesto(mes, valor) {
      const presupuestos = this.obtenerPresupuestos();
      if (valor > 0) {
        presupuestos[mes] = valor;
      } else {
        delete presupuestos[mes];
      }

      if (!Almacen.escribir(CLAVES.presupuestos, presupuestos)) {
        throw new Error('No se pudo guardar el presupuesto en este navegador.');
      }
    },
  };

  /* ============================================================
   * 4. Estado y referencias al DOM
   * ============================================================ */
  const estado = {
    mes: mesActual(),
  };

  const el = {};

  function obtenerElementos() {
    const ids = {
      selectorMes: 'selector-mes',
      mesAnterior: 'mes-anterior',
      mesSiguiente: 'mes-siguiente',

      resumenPresupuesto: 'resumen-presupuesto',
      resumenPresupuestoPista: 'resumen-presupuesto-pista',
      resumenGastado: 'resumen-gastado',
      resumenGastadoPista: 'resumen-gastado-pista',
      resumenDisponible: 'resumen-disponible',
      resumenDisponiblePista: 'resumen-disponible-pista',
      cardDisponible: 'card-disponible',

      progresoPorcentaje: 'progreso-porcentaje',
      barraProgreso: 'barra-progreso',
      barraRelleno: 'barra-relleno',
      progresoMensaje: 'progreso-mensaje',

      formGasto: 'form-gasto',
      gastoNombre: 'gasto-nombre',
      gastoValor: 'gasto-valor',
      gastoCategoria: 'gasto-categoria',
      gastoFecha: 'gasto-fecha',
      errorGasto: 'error-gasto',

      formPresupuesto: 'form-presupuesto',
      presupuestoValor: 'presupuesto-valor',
      presupuestoDescripcion: 'presupuesto-descripcion',
      errorPresupuesto: 'error-presupuesto',

      listaGastos: 'lista-gastos',
      listaVacia: 'lista-vacia',
      listaVaciaTitulo: 'lista-vacia-titulo',
      listaDescripcion: 'lista-descripcion',
      contadorGastos: 'contador-gastos',

      listaCategorias: 'lista-categorias',
      categoriasVacio: 'categorias-vacio',

      toast: 'toast',
    };

    for (const [propiedad, id] of Object.entries(ids)) {
      el[propiedad] = document.getElementById(id);
    }
  }

  /* ============================================================
   * 5. Renderizado
   * ============================================================ */
  function renderizar() {
    const gastosMes = Datos.obtenerGastos().filter((gasto) => gasto.fecha.slice(0, 7) === estado.mes);
    const presupuesto = Datos.obtenerPresupuesto(estado.mes);
    const resumen = calcularResumen(gastosMes, presupuesto);

    el.selectorMes.value = estado.mes;

    renderResumen(gastosMes, presupuesto, resumen);
    renderGastos(gastosMes);
    renderCategorias(gastosMes, resumen.gastado);
    renderFormularioPresupuesto(presupuesto);
    renderTextosMes();
  }

  function calcularResumen(gastosMes, presupuesto) {
    const gastado = gastosMes.reduce((total, gasto) => total + gasto.valor, 0);
    const tienePresupuesto = presupuesto > 0;
    const disponible = tienePresupuesto ? presupuesto - gastado : null;
    const porcentaje = tienePresupuesto ? (gastado / presupuesto) * 100 : null;

    return { gastado, tienePresupuesto, disponible, porcentaje };
  }

  function renderResumen(gastosMes, presupuesto, resumen) {
    const { gastado, tienePresupuesto, disponible, porcentaje } = resumen;
    const mesTexto = formatearMes(estado.mes).toLowerCase();

    /* --- Tarjeta: Presupuesto --- */
    el.resumenPresupuesto.textContent = tienePresupuesto ? formatearMoneda(presupuesto) : 'Sin definir';
    el.resumenPresupuesto.classList.toggle('stat__valor--vacio', !tienePresupuesto);
    el.resumenPresupuestoPista.textContent = tienePresupuesto
      ? `Límite para ${mesTexto}`
      : 'Defínelo en el panel de presupuesto';

    /* --- Tarjeta: Gastado --- */
    el.resumenGastado.textContent = formatearMoneda(gastado);
    el.resumenGastadoPista.textContent =
      gastosMes.length === 0
        ? 'Aún no registras gastos'
        : `${gastosMes.length} ${gastosMes.length === 1 ? 'gasto registrado' : 'gastos registrados'}`;

    /* --- Tarjeta: Disponible --- */
    el.cardDisponible.classList.remove('stat--ok', 'stat--alerta', 'stat--peligro');
    el.resumenDisponible.classList.toggle('stat__valor--vacio', false);

    if (!tienePresupuesto) {
      el.resumenDisponible.textContent = '—';
      el.resumenDisponible.classList.add('stat__valor--vacio');
      el.resumenDisponiblePista.textContent = 'Sin presupuesto definido';
    } else if (disponible < 0) {
      el.cardDisponible.classList.add('stat--peligro');
      el.resumenDisponible.textContent = `-${formatearMoneda(Math.abs(disponible))}`;
      el.resumenDisponiblePista.textContent = 'Te pasaste del presupuesto';
    } else if (disponible === 0) {
      el.cardDisponible.classList.add('stat--alerta');
      el.resumenDisponible.textContent = formatearMoneda(0);
      el.resumenDisponiblePista.textContent = 'Presupuesto agotado';
    } else if (porcentaje >= 80) {
      el.cardDisponible.classList.add('stat--alerta');
      el.resumenDisponible.textContent = formatearMoneda(disponible);
      el.resumenDisponiblePista.textContent = 'Último tramo del presupuesto';
    } else {
      el.cardDisponible.classList.add('stat--ok');
      el.resumenDisponible.textContent = formatearMoneda(disponible);
      el.resumenDisponiblePista.textContent = 'Disponible para gastar';
    }

    /* --- Barra de progreso --- */
    el.barraProgreso.classList.remove('barra--alerta', 'barra--peligro');
    el.progresoPorcentaje.classList.remove('progreso__porcentaje--alerta', 'progreso__porcentaje--peligro');

    if (!tienePresupuesto) {
      el.barraRelleno.style.width = '0%';
      el.barraProgreso.setAttribute('aria-valuenow', '0');
      el.progresoPorcentaje.textContent = '—';
      el.progresoMensaje.textContent =
        'Define tu presupuesto mensual para ver qué porcentaje llevas gastado.';
      return;
    }

    const porcentajeVisible = Math.min(porcentaje, 100);
    const porcentajeTexto = porcentaje > 0 && porcentaje < 1 ? '<1%' : `${Math.floor(porcentaje)}%`;

    el.barraRelleno.style.width = `${porcentajeVisible}%`;
    el.barraProgreso.setAttribute('aria-valuenow', String(Math.min(100, Math.round(porcentaje))));
    el.progresoPorcentaje.textContent = porcentajeTexto;

    if (porcentaje >= 100) {
      el.barraProgreso.classList.add('barra--peligro');
      el.progresoPorcentaje.classList.add('progreso__porcentaje--peligro');
      el.progresoMensaje.textContent =
        disponible < 0
          ? `Te pasaste del presupuesto por ${formatearMoneda(Math.abs(disponible))}.`
          : 'Usaste el 100% de tu presupuesto. No te queda margen este mes.';
    } else if (porcentaje >= 70) {
      el.barraProgreso.classList.add('barra--alerta');
      el.progresoPorcentaje.classList.add('progreso__porcentaje--alerta');
      el.progresoMensaje.textContent = `Has usado el ${porcentajeTexto} de tu presupuesto. Te quedan ${formatearMoneda(disponible)}.`;
    } else {
      el.progresoMensaje.textContent = `Has usado el ${porcentajeTexto} de tu presupuesto. Te quedan ${formatearMoneda(disponible)} disponibles.`;
    }
  }

  function renderGastos(gastosMes) {
    // Más recientes primero; si comparten fecha, el último agregado va arriba.
    const ordenados = [...gastosMes].sort((a, b) => {
      if (a.fecha !== b.fecha) return a.fecha < b.fecha ? 1 : -1;
      return (b.creadoEn || '').localeCompare(a.creadoEn || '');
    });

    el.contadorGastos.textContent = `${ordenados.length} ${ordenados.length === 1 ? 'gasto' : 'gastos'}`;
    el.listaGastos.replaceChildren();
    el.listaGastos.hidden = ordenados.length === 0;
    el.listaVacia.hidden = ordenados.length > 0;

    if (ordenados.length === 0) return;

    const fragmento = document.createDocumentFragment();
    for (const gasto of ordenados) {
      fragmento.appendChild(crearItemGasto(gasto));
    }
    el.listaGastos.appendChild(fragmento);
  }

  function crearItemGasto(gasto) {
    const categoria = MAPA_CATEGORIAS.get(gasto.categoria) || MAPA_CATEGORIAS.get(CATEGORIA_POR_DEFECTO);

    const item = crear('li', 'gasto');
    item.dataset.id = gasto.id;

    const punto = crear('span', 'gasto__punto');
    punto.style.backgroundColor = categoria.color;
    punto.setAttribute('aria-hidden', 'true');

    const info = crear('div', 'gasto__info');

    const nombre = crear('p', 'gasto__nombre', gasto.nombre);
    nombre.title = gasto.nombre;

    const meta = crear('p', 'gasto__meta');
    const badge = crear('span', 'badge', categoria.nombre);
    badge.style.setProperty('--badge-color', categoria.color);
    meta.append(badge, document.createTextNode(`· ${formatearFecha(gasto.fecha)}`));

    info.append(nombre, meta);

    const valor = crear('span', 'gasto__valor', formatearMoneda(gasto.valor));

    const botonEliminar = crear('button', 'gasto__eliminar');
    botonEliminar.type = 'button';
    botonEliminar.dataset.accion = 'eliminar';
    botonEliminar.title = 'Eliminar gasto';
    botonEliminar.setAttribute('aria-label', `Eliminar gasto ${gasto.nombre}`);
    botonEliminar.innerHTML = ICONO_ELIMINAR;

    item.append(punto, info, valor, botonEliminar);
    return item;
  }

  function renderCategorias(gastosMes, totalGastado) {
    const totales = new Map();
    for (const gasto of gastosMes) {
      const nombreCategoria = MAPA_CATEGORIAS.has(gasto.categoria) ? gasto.categoria : CATEGORIA_POR_DEFECTO;
      totales.set(nombreCategoria, (totales.get(nombreCategoria) || 0) + gasto.valor);
    }

    const filas = [...totales.entries()]
      .map(([nombre, total]) => ({ nombre, total, color: MAPA_CATEGORIAS.get(nombre).color, porcentaje: 0 }))
      .sort((a, b) => b.total - a.total);

    el.listaCategorias.replaceChildren();
    el.listaCategorias.hidden = filas.length === 0;
    el.categoriasVacio.hidden = filas.length > 0;

    if (filas.length === 0) return;

    const maximo = filas[0].total;
    const fragmento = document.createDocumentFragment();

    for (const fila of filas) {
      const porcentaje = totalGastado > 0 ? (fila.total / totalGastado) * 100 : 0;
      const ancho = maximo > 0 ? Math.max((fila.total / maximo) * 100, 2) : 0;

      const item = crear('li', 'categoria');

      const cabecera = crear('div', 'categoria__cabecera');

      const nombre = crear('span', 'categoria__nombre');
      const punto = crear('span', 'categoria__punto');
      punto.style.backgroundColor = fila.color;
      punto.setAttribute('aria-hidden', 'true');
      nombre.append(punto, document.createTextNode(fila.nombre));

      const valores = crear('span', 'categoria__valores');
      valores.append(crear('strong', '', formatearMoneda(fila.total)));
      valores.append(crear('span', '', `${Math.round(porcentaje)}%`));

      cabecera.append(nombre, valores);

      const barra = crear('div', 'categoria__barra');
      barra.setAttribute('aria-hidden', 'true');
      const relleno = crear('div', 'categoria__relleno');
      relleno.style.width = `${ancho}%`;
      relleno.style.backgroundColor = fila.color;
      barra.appendChild(relleno);

      item.append(cabecera, barra);
      fragmento.appendChild(item);
    }

    el.listaCategorias.appendChild(fragmento);
  }

  function renderFormularioPresupuesto(presupuesto) {
    el.presupuestoValor.value = presupuesto > 0 ? String(presupuesto) : '';
    el.presupuestoDescripcion.textContent = `Define cuánto quieres gastar en ${formatearMes(estado.mes).toLowerCase()}.`;
  }

  function renderTextosMes() {
    const mesTexto = formatearMes(estado.mes).toLowerCase();
    el.listaDescripcion.textContent = `Movimientos registrados en ${mesTexto}.`;
    el.listaVaciaTitulo.textContent = `Aún no hay gastos en ${mesTexto}`;
  }

  /* ============================================================
   * 6. Eventos
   * ============================================================ */
  function llenarCategorias() {
    const fragmento = document.createDocumentFragment();
    for (const categoria of CATEGORIAS) {
      const opcion = crear('option', '', categoria.nombre);
      opcion.value = categoria.nombre;
      fragmento.appendChild(opcion);
    }
    el.gastoCategoria.appendChild(fragmento);
    el.gastoCategoria.value = CATEGORIA_POR_DEFECTO;
  }

  function mostrarError(elementoError, mensaje, campo) {
    elementoError.textContent = mensaje;
    elementoError.hidden = false;
    if (campo) {
      campo.setAttribute('aria-invalid', 'true');
      campo.focus();
    }
  }

  function ocultarError(elementoError) {
    elementoError.hidden = true;
    elementoError.textContent = '';
    const formulario = elementoError.closest('form');
    if (formulario) {
      formulario.querySelectorAll('[aria-invalid="true"]').forEach((campo) => {
        campo.removeAttribute('aria-invalid');
      });
    }
  }

  let temporizadorToast = null;

  function mostrarToast(mensaje, tipo = 'info') {
    el.toast.textContent = mensaje;
    el.toast.className = `toast toast--visible toast--${tipo}`;
    clearTimeout(temporizadorToast);
    temporizadorToast = setTimeout(() => {
      el.toast.classList.remove('toast--visible');
    }, 3200);
  }

  /* ---------- Cambio de mes ---------- */
  function cambiarMes(nuevoMes) {
    if (!esMesValido(nuevoMes)) return;
    estado.mes = nuevoMes;

    // La fecha del formulario debe caer en el mes que se está viendo,
    // para que el gasto nuevo aparezca de inmediato en la lista.
    const hoy = fechaISO(new Date());
    if (hoy.slice(0, 7) === nuevoMes) {
      el.gastoFecha.value = hoy;
    } else if (el.gastoFecha.value.slice(0, 7) !== nuevoMes) {
      el.gastoFecha.value = `${nuevoMes}-01`;
    }

    ocultarError(el.errorGasto);
    ocultarError(el.errorPresupuesto);
    renderizar();
  }

  function manejarCambioMes() {
    if (esMesValido(el.selectorMes.value)) {
      cambiarMes(el.selectorMes.value);
    } else {
      // Entrada vacía o inválida (por ejemplo, al escribir a mano en navegadores sin selector nativo)
      el.selectorMes.value = estado.mes;
    }
  }

  /* ---------- Registrar gasto ---------- */
  function manejarEnvioGasto(evento) {
    evento.preventDefault();
    ocultarError(el.errorGasto);

    const nombre = el.gastoNombre.value.trim().replace(/\s+/g, ' ');
    const valor = redondear(analizarValor(el.gastoValor.value));
    const categoria = MAPA_CATEGORIAS.has(el.gastoCategoria.value)
      ? el.gastoCategoria.value
      : CATEGORIA_POR_DEFECTO;
    const fecha = el.gastoFecha.value;

    if (nombre.length < 2) {
      mostrarError(el.errorGasto, 'Escribe un nombre para el gasto (mínimo 2 caracteres).', el.gastoNombre);
      return;
    }
    if (nombre.length > MAX_NOMBRE) {
      mostrarError(el.errorGasto, `El nombre no puede superar los ${MAX_NOMBRE} caracteres.`, el.gastoNombre);
      return;
    }
    if (!Number.isFinite(valor) || valor <= 0) {
      mostrarError(el.errorGasto, 'Ingresa un valor mayor a 0 (por ejemplo: 25000 o 25.000).', el.gastoValor);
      return;
    }
    if (valor > LIMITE_VALOR) {
      mostrarError(el.errorGasto, 'El valor es demasiado grande. Revisa la cifra.', el.gastoValor);
      return;
    }
    if (!esFechaValida(fecha)) {
      mostrarError(el.errorGasto, 'Selecciona una fecha válida.', el.gastoFecha);
      return;
    }

    let nuevoGasto;
    try {
      nuevoGasto = Datos.agregarGasto({ nombre, valor, categoria, fecha });
    } catch (error) {
      mostrarToast(error.message, 'error');
      return;
    }

    // Limpiamos el formulario (conservamos categoría y fecha para agilizar varios registros)
    el.gastoNombre.value = '';
    el.gastoValor.value = '';
    el.gastoNombre.focus();

    const mesDelGasto = fecha.slice(0, 7);
    if (mesDelGasto !== estado.mes) {
      // El gasto quedó en otro mes: llevamos la vista allí para que el usuario lo vea.
      cambiarMes(mesDelGasto);
      mostrarToast(`"${nuevoGasto.nombre}" se guardó en ${formatearMes(mesDelGasto).toLowerCase()}.`, 'exito');
    } else {
      renderizar();
      mostrarToast(`"${nuevoGasto.nombre}" agregado por ${formatearMoneda(nuevoGasto.valor)}.`, 'exito');
    }
  }

  /* ---------- Guardar presupuesto ---------- */
  function manejarEnvioPresupuesto(evento) {
    evento.preventDefault();
    ocultarError(el.errorPresupuesto);

    const valor = redondear(analizarValor(el.presupuestoValor.value));

    if (!Number.isFinite(valor) || valor < 0) {
      mostrarError(
        el.errorPresupuesto,
        'Ingresa un presupuesto válido, por ejemplo 1500000 o 1.500.000.',
        el.presupuestoValor
      );
      return;
    }
    if (valor > LIMITE_VALOR) {
      mostrarError(el.errorPresupuesto, 'El presupuesto es demasiado grande. Revisa la cifra.', el.presupuestoValor);
      return;
    }

    try {
      Datos.guardarPresupuesto(estado.mes, valor);
    } catch (error) {
      mostrarToast(error.message, 'error');
      return;
    }

    renderizar();
    mostrarToast(
      valor > 0
        ? `Presupuesto de ${formatearMes(estado.mes).toLowerCase()} guardado.`
        : `Presupuesto de ${formatearMes(estado.mes).toLowerCase()} eliminado.`,
      'exito'
    );
  }

  /* ---------- Eliminar gasto (delegación de eventos) ---------- */
  function manejarClicLista(evento) {
    const boton = evento.target.closest('[data-accion="eliminar"]');
    if (!boton) return;

    const item = boton.closest('.gasto');
    if (!item) return;

    const id = item.dataset.id;
    const gasto = Datos.obtenerGastos().find((g) => g.id === id);

    try {
      Datos.eliminarGasto(id);
    } catch (error) {
      mostrarToast(error.message, 'error');
      return;
    }

    renderizar();
    mostrarToast(gasto ? `Se eliminó "${gasto.nombre}".` : 'Gasto eliminado.', 'info');
  }

  /* ============================================================
   * 7. Inicio
   * ============================================================ */
  function iniciar() {
    obtenerElementos();
    llenarCategorias();

    const hoy = fechaISO(new Date());
    estado.mes = hoy.slice(0, 7);
    el.gastoFecha.value = hoy;

    el.formGasto.addEventListener('submit', manejarEnvioGasto);
    el.formPresupuesto.addEventListener('submit', manejarEnvioPresupuesto);

    el.mesAnterior.addEventListener('click', () => cambiarMes(sumarMeses(estado.mes, -1)));
    el.mesSiguiente.addEventListener('click', () => cambiarMes(sumarMeses(estado.mes, 1)));
    el.selectorMes.addEventListener('change', manejarCambioMes);

    el.listaGastos.addEventListener('click', manejarClicLista);

    renderizar();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
