/* ============================================================
 * Mis Finanzas · backend/script/js.js
 * Lógica de la aplicación (JavaScript puro, sin librerías).
 *
 * Organización:
 *   1. Configuración
 *   2. Utilidades (formato, fechas, parseo de valores)
 *   3. Almacenamiento y capa de datos  ← aquí se conectará Google Sheets
 *   4. Cuentas y sesión (login y registro)
 *   5. Estado y referencias al DOM
 *   6. Renderizado
 *   7. Eventos
 *   8. Inicio
 * ============================================================ */
(() => {
  'use strict';

  /* ============================================================
   * 1. Configuración
   * ============================================================ */
  const metaApi = document.querySelector('meta[name="finanzas-api-url"]');
  const CONFIG = {
    locale: 'es-CO',
    moneda: 'COP',
    // URL /exec del Apps Script (apps-script.gs), leída desde:
    //   <meta name="finanzas-api-url" content="https://script.google.com/macros/s/.../exec">
    // Si está vacía, las cuentas funcionan en modo local (solo este navegador).
    apiUrl: metaApi && metaApi.getAttribute('content') ? metaApi.getAttribute('content').trim() : '',
  };

  // La sesión y los datos de cada usuario se guardan por separado en localStorage.
  let usuarioActivo = '';

  const prefijoUsuario = (usuario) => `mis-finanzas:${usuario || 'anonimo'}`;
  const CLAVES = {
    gastos: () => `${prefijoUsuario(usuarioActivo)}:gastos`,
    presupuestos: () => `${prefijoUsuario(usuarioActivo)}:presupuestos`,
    usuariosLocal: 'mis-finanzas:usuarios-local',
    claveLocal: 'mis-finanzas:clave-local',
    sesion: 'mis-finanzas:sesion',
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

    eliminar(clave) {
      try {
        localStorage.removeItem(clave);
        return true;
      } catch (error) {
        console.error(`No se pudo eliminar "${clave}"`, error);
        return false;
      }
    },
  };

  const Datos = {
    /** Devuelve todos los gastos guardados (limpia registros corruptos). */
    obtenerGastos() {
      const gastos = Almacen.leer(CLAVES.gastos(), []);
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

      if (!Almacen.escribir(CLAVES.gastos(), gastos)) {
        throw new Error('No se pudo guardar el gasto en este navegador.');
      }
      return nuevo;
    },

    eliminarGasto(id) {
      const gastos = this.obtenerGastos().filter((gasto) => gasto.id !== id);
      if (!Almacen.escribir(CLAVES.gastos(), gastos)) {
        throw new Error('No se pudo eliminar el gasto.');
      }
    },

    obtenerPresupuestos() {
      const presupuestos = Almacen.leer(CLAVES.presupuestos(), {});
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

      if (!Almacen.escribir(CLAVES.presupuestos(), presupuestos)) {
        throw new Error('No se pudo guardar el presupuesto en este navegador.');
      }
    },
  };

  /* ============================================================
   * 4. Cuentas y sesión
   * ============================================================
   * Dos modos:
   *   - Google Sheets: si CONFIG.apiUrl tiene la URL /exec del
   *     Apps Script (apps-script.gs), se llama con fetch.
   *   - Local: si no hay URL, las cuentas viven en localStorage y
   *     la contraseña se cifra con AES-256-GCM (Web Crypto).
   * ============================================================ */
  const REGEX_USUARIO = /^[\p{L}\p{N}._-]{3,20}$/u;
  const REGEX_TELEFONO = /^[0-9+().\-\s]{7,20}$/;
  const LIMITES_CUENTA = { nombre: 40, apellidos: 50, telefono: 20, minClave: 6, maxClave: 72 };

  function limpiarTexto(valor) {
    return String(valor === null || valor === undefined ? '' : valor).trim().replace(/\s+/g, ' ');
  }

  function claveUsuario(valor) {
    return limpiarTexto(valor).toLowerCase();
  }

  /** Mismas reglas que validarRegistro_ en apps-script.gs. */
  function validarRegistro(campos) {
    const nombre = limpiarTexto(campos.nombre).toUpperCase();
    const apellidos = limpiarTexto(campos.apellidos).toUpperCase();
    const telefono = limpiarTexto(campos.telefono);
    const usuario = limpiarTexto(campos.usuario);
    const clave = campos.clave === null || campos.clave === undefined ? '' : String(campos.clave);

    if (nombre.length < 2) {
      return { campo: 'nombre', error: 'El nombre debe tener al menos 2 caracteres.' };
    }
    if (nombre.length > LIMITES_CUENTA.nombre) {
      return { campo: 'nombre', error: `El nombre no puede superar los ${LIMITES_CUENTA.nombre} caracteres.` };
    }
    if (apellidos.length < 2) {
      return { campo: 'apellidos', error: 'Los apellidos deben tener al menos 2 caracteres.' };
    }
    if (apellidos.length > LIMITES_CUENTA.apellidos) {
      return { campo: 'apellidos', error: `Los apellidos no pueden superar los ${LIMITES_CUENTA.apellidos} caracteres.` };
    }

    const digitos = telefono.replace(/\D/g, '');
    if (!REGEX_TELEFONO.test(telefono) || digitos.length < 7 || digitos.length > 15) {
      return { campo: 'telefono', error: 'Ingresa un teléfono válido (entre 7 y 15 dígitos).' };
    }
    if (telefono.length > LIMITES_CUENTA.telefono) {
      return { campo: 'telefono', error: 'El teléfono es demasiado largo.' };
    }

    if (!REGEX_USUARIO.test(usuario)) {
      return {
        campo: 'usuario',
        error: 'El usuario debe tener entre 3 y 20 caracteres: letras, números, punto, guion o guion bajo.',
      };
    }
    if (clave.length < LIMITES_CUENTA.minClave) {
      return { campo: 'clave', error: `La contraseña debe tener al menos ${LIMITES_CUENTA.minClave} caracteres.` };
    }
    if (clave.length > LIMITES_CUENTA.maxClave) {
      return { campo: 'clave', error: `La contraseña no puede superar los ${LIMITES_CUENTA.maxClave} caracteres.` };
    }

    return { datos: { nombre, apellidos, telefono, usuario, clave } };
  }

  /* ---------- Cifrado local de contraseñas (AES-256-GCM) ---------- */
  const CryptoLocal = {
    promesaClave: null,

    disponible() {
      return typeof window !== 'undefined' && !!(window.crypto && window.crypto.subtle);
    },

    aBase64(bytes) {
      let binario = '';
      for (let i = 0; i < bytes.length; i++) binario += String.fromCharCode(bytes[i]);
      return btoa(binario);
    },

    deBase64(texto) {
      const binario = atob(texto);
      const bytes = new Uint8Array(binario.length);
      for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
      return bytes;
    },

    async obtenerClave() {
      if (!this.disponible()) {
        throw new Error('Este navegador no permite cifrar contraseñas en modo local. Configura la URL de Google Sheets.');
      }
      if (!this.promesaClave) {
        this.promesaClave = (async () => {
          let bytes = null;
          try {
            const guardada = localStorage.getItem(CLAVES.claveLocal);
            if (guardada && /^[A-Za-z0-9+/]+=*$/.test(guardada)) {
              try {
                bytes = this.deBase64(guardada);
              } catch (error) {
                bytes = null;
              }
            }
          } catch (error) {
            bytes = null;
          }
          if (!bytes || bytes.length !== 32) {
            bytes = window.crypto.getRandomValues(new Uint8Array(32));
            try {
              localStorage.setItem(CLAVES.claveLocal, this.aBase64(bytes));
            } catch (error) {
              console.warn('No se pudo guardar la clave local de cifrado', error);
            }
          }
          return window.crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
        })();
      }
      try {
        return await this.promesaClave;
      } catch (error) {
        this.promesaClave = null;
        throw error;
      }
    },

    /** Devuelve base64(iv de 12 bytes + cifrado con etiqueta GCM), sin prefijo. */
    async cifrar(textoClave) {
      const clave = await this.obtenerClave();
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const datos = new TextEncoder().encode(String(textoClave));
      const cifrado = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, clave, datos));
      const salida = new Uint8Array(iv.length + cifrado.length);
      salida.set(iv, 0);
      salida.set(cifrado, iv.length);
      return this.aBase64(salida);
    },

    async descifrar(guardado) {
      try {
        const valor = String(guardado === null || guardado === undefined ? '' : guardado).trim();
        let iv;
        let cifrado;

        if (valor.indexOf(':') !== -1) {
          // Formato anterior: "aes256gcm:<iv b64>:<cifrado b64>" (cuentas ya creadas).
          const partes = valor.split(':');
          if (partes.length !== 3 || partes[0] !== 'aes256gcm') return null;
          iv = this.deBase64(partes[1]);
          cifrado = this.deBase64(partes[2]);
        } else {
          // Formato actual: base64(iv + cifrado), sin indicar el algoritmo.
          const datos = this.deBase64(valor);
          if (datos.length < 12 + 16) return null;
          iv = datos.slice(0, 12);
          cifrado = datos.slice(12);
        }

        if (iv.length !== 12 || cifrado.length < 16) return null;
        const clave = await this.obtenerClave();
        const plano = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, clave, cifrado);
        return new TextDecoder().decode(plano);
      } catch (error) {
        return null;
      }
    },
  };

  /* ---------- Cuentas en modo local (sin URL de Sheets) ---------- */
  const UsuariosLocal = {
    leer() {
      const lista = Almacen.leer(CLAVES.usuariosLocal, []);
      return Array.isArray(lista)
        ? lista.filter((u) => u && typeof u === 'object' && typeof u.usuario === 'string')
        : [];
    },

    async registrar(datos) {
      const usuarios = this.leer();
      const buscado = claveUsuario(datos.usuario);
      if (usuarios.some((u) => claveUsuario(u.usuario) === buscado)) {
        return { ok: false, campo: 'usuario', error: 'Ese usuario ya está registrado. Elige otro.' };
      }

      let claveCifrada;
      try {
        claveCifrada = await CryptoLocal.cifrar(datos.clave);
      } catch (error) {
        return { ok: false, error: error.message || 'No se pudo cifrar la contraseña en este navegador.' };
      }

      usuarios.push({
        nombre: datos.nombre,
        apellidos: datos.apellidos,
        telefono: datos.telefono,
        usuario: datos.usuario,
        clave: claveCifrada,
        creadoEn: new Date().toISOString(),
      });

      if (!Almacen.escribir(CLAVES.usuariosLocal, usuarios)) {
        return { ok: false, error: 'No se pudo guardar la cuenta en este navegador.' };
      }

      return {
        ok: true,
        usuario: { usuario: datos.usuario, nombre: datos.nombre, apellidos: datos.apellidos },
      };
    },

    async iniciarSesion(usuario, clave) {
      const generico = { ok: false, error: 'Usuario o contraseña incorrectos.' };
      const buscado = claveUsuario(usuario);
      const encontrado = this.leer().find((u) => claveUsuario(u.usuario) === buscado);
      if (!encontrado) return generico;

      const descifrada = await CryptoLocal.descifrar(encontrado.clave);
      if (descifrada === null || descifrada !== clave) return generico;

      return {
        ok: true,
        usuario: {
          usuario: encontrado.usuario,
          nombre: typeof encontrado.nombre === 'string' ? encontrado.nombre : '',
          apellidos: typeof encontrado.apellidos === 'string' ? encontrado.apellidos : '',
        },
      };
    },
  };

  /* ---------- Llamadas al Apps Script (Google Sheets) ---------- */
  async function llamarApi(cuerpo) {
    const controlador = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const temporizador = controlador ? setTimeout(() => controlador.abort(), 20000) : null;
    let respuesta;

    try {
      // text/plain evita la petición CORS de verificación (preflight).
      respuesta = await fetch(CONFIG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(cuerpo),
        redirect: 'follow',
        signal: controlador ? controlador.signal : undefined,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new Error('El servidor tardó demasiado en responder. Revisa tu conexión e inténtalo de nuevo.');
      }
      throw new Error('No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      if (temporizador) clearTimeout(temporizador);
    }

    if (!respuesta.ok) {
      throw new Error('El servidor no respondió correctamente. Inténtalo de nuevo en unos momentos.');
    }

    let datos;
    try {
      datos = await respuesta.json();
    } catch (error) {
      throw new Error('La respuesta del servidor no es válida. Revisa la dirección de Google Sheets configurada.');
    }
    if (!datos || typeof datos !== 'object') {
      throw new Error('La respuesta del servidor no es válida. Revisa la dirección de Google Sheets configurada.');
    }
    return datos;
  }

  /** Normaliza la respuesta del Apps Script: { ok, usuario?, error?, campo? }. */
  function normalizarRespuestaApi(respuesta, accion) {
    if (respuesta.ok === true) {
      const u = respuesta.usuario;
      if (!u || typeof u.usuario !== 'string' || !u.usuario.trim()) {
        return { ok: false, error: 'El servidor no devolvió los datos de la cuenta. Inténtalo de nuevo.' };
      }
      return {
        ok: true,
        usuario: {
          usuario: u.usuario.trim(),
          nombre: typeof u.nombre === 'string' ? u.nombre : '',
          apellidos: typeof u.apellidos === 'string' ? u.apellidos : '',
        },
      };
    }

    const mensaje =
      typeof respuesta.error === 'string' && respuesta.error.trim()
        ? respuesta.error.trim()
        : 'No se pudo completar la solicitud. Inténtalo de nuevo.';
    const resultado = { ok: false, error: mensaje };
    if (accion === 'registrar' && /ya est[aá] registrado|ya existe/i.test(mensaje)) {
      resultado.campo = 'usuario';
    }
    return resultado;
  }

  const Usuarios = {
    usaApi() {
      return CONFIG.apiUrl !== '';
    },

    async registrar(campos) {
      const validacion = validarRegistro(campos);
      if (validacion.error) {
        return { ok: false, campo: validacion.campo, error: validacion.error };
      }
      if (this.usaApi()) {
        const respuesta = await llamarApi({ accion: 'registrar', ...validacion.datos });
        return normalizarRespuestaApi(respuesta, 'registrar');
      }
      return UsuariosLocal.registrar(validacion.datos);
    },

    async iniciarSesion(usuario, clave) {
      const nombreUsuario = limpiarTexto(usuario);
      const claveTexto = clave === null || clave === undefined ? '' : String(clave);
      if (!nombreUsuario || !claveTexto) {
        return { ok: false, error: 'Escribe tu usuario y tu contraseña.' };
      }
      if (this.usaApi()) {
        const respuesta = await llamarApi({ accion: 'login', usuario: nombreUsuario, clave: claveTexto });
        return normalizarRespuestaApi(respuesta, 'login');
      }
      return UsuariosLocal.iniciarSesion(nombreUsuario, claveTexto);
    },
  };

  /* ---------- Sesión y datos por usuario ---------- */
  // Claves de la versión anterior (sin login). Se migran al primer usuario que entre.
  const CLAVES_LEGADAS = ['mis-finanzas:gastos', 'mis-finanzas:presupuestos'];

  function migrarDatosLegados() {
    if (!usuarioActivo) return;
    const destinos = [CLAVES.gastos(), CLAVES.presupuestos()];
    CLAVES_LEGADAS.forEach((legada, indice) => {
      try {
        const crudo = localStorage.getItem(legada);
        if (crudo === null) return;
        if (localStorage.getItem(destinos[indice]) === null) {
          localStorage.setItem(destinos[indice], crudo);
        }
        localStorage.removeItem(legada);
      } catch (error) {
        console.warn('No se pudieron migrar los datos anteriores', error);
      }
    });
  }

  function leerSesionGuardada() {
    const sesion = Almacen.leer(CLAVES.sesion, null);
    if (!sesion || typeof sesion !== 'object') return null;
    const usuario = limpiarTexto(sesion.usuario);
    if (!usuario) return null;
    return {
      usuario,
      nombre: limpiarTexto(sesion.nombre),
      apellidos: limpiarTexto(sesion.apellidos),
    };
  }

  /* ============================================================
   * 5. Estado y referencias al DOM
   * ============================================================ */
  const estado = {
    mes: mesActual(),
    ocupadoLogin: false,
    ocupadoRegistro: false,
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

      // Acceso y sesión
      vistaLogin: 'vista-login',
      vistaApp: 'vista-app',
      panelLogin: 'panel-login',
      panelRegistro: 'panel-registro',
      formLogin: 'form-login',
      loginUsuario: 'login-usuario',
      loginClave: 'login-clave',
      errorLogin: 'error-login',
      btnLogin: 'btn-login',
      irRegistro: 'ir-registro',
      formRegistro: 'form-registro',
      registroNombre: 'registro-nombre',
      registroApellidos: 'registro-apellidos',
      registroTelefono: 'registro-telefono',
      registroUsuario: 'registro-usuario',
      registroClave: 'registro-clave',
      errorRegistro: 'error-registro',
      btnRegistro: 'btn-registro',
      irLogin: 'ir-login',
      authModo: 'auth-modo',
      sesion: 'sesion',
      sesionAvatar: 'sesion-avatar',
      sesionNombre: 'sesion-nombre',
      btnSalir: 'btn-salir',
      pieTexto: 'pie-texto',

      toast: 'toast',
    };

    for (const [propiedad, id] of Object.entries(ids)) {
      el[propiedad] = document.getElementById(id);
    }
  }

  /* ============================================================
   * 6. Renderizado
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
   * 7. Eventos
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

  /* ---------- Cuentas: login, registro y sesión ---------- */
  function mostrarVista(vista) {
    const enApp = vista === 'app';
    el.vistaApp.hidden = !enApp;
    el.vistaLogin.hidden = enApp;
  }

  function mostrarPanel(panel, enfocar) {
    const esLogin = panel === 'login';
    el.panelLogin.hidden = !esLogin;
    el.panelRegistro.hidden = esLogin;
    ocultarError(el.errorLogin);
    ocultarError(el.errorRegistro);
    if (enfocar) {
      const primero = esLogin ? el.loginUsuario : el.registroNombre;
      if (primero) primero.focus();
    }
  }

  function actualizarNotaModo() {
    if (Usuarios.usaApi()) {
      el.authModo.textContent = 'Conectado a Google Sheets: tu cuenta se guarda en la hoja de usuarios.';
      el.pieTexto.textContent =
        'Tu cuenta se guarda en Google Sheets. Los gastos y el presupuesto se guardan en este navegador.';
    } else {
      el.authModo.textContent =
        'Modo local: las cuentas se guardan solo en este navegador. Configura la URL de Google Sheets para usar la hoja.';
      el.pieTexto.textContent =
        'Tus datos se guardan solo en este navegador. Próximamente: sincronización de gastos y presupuesto con Google Sheets.';
    }
  }

  function actualizarSesionUI(sesion) {
    if (!sesion) {
      el.sesion.hidden = true;
      el.sesionAvatar.textContent = '';
      el.sesionNombre.textContent = '';
      el.sesion.removeAttribute('title');
      return;
    }

    const inicial = (texto) => {
      const caracteres = Array.from(limpiarTexto(texto));
      return caracteres.length ? caracteres[0].toUpperCase() : '';
    };
    const iniciales = `${inicial(sesion.nombre)}${inicial(sesion.apellidos)}` || inicial(sesion.usuario) || '?';
    const nombreCompleto = `${sesion.nombre} ${sesion.apellidos}`.trim() || sesion.usuario;

    el.sesionAvatar.textContent = iniciales;
    el.sesionNombre.textContent = sesion.nombre || sesion.usuario;
    el.sesion.title = nombreCompleto;
    el.sesion.hidden = false;
  }

  function establecerVerClave(input, boton, mostrar) {
    if (!input) return;
    input.type = mostrar ? 'text' : 'password';
    if (boton) {
      boton.setAttribute('aria-pressed', String(mostrar));
      const etiqueta = mostrar ? 'Ocultar contraseña' : 'Mostrar contraseña';
      boton.setAttribute('aria-label', etiqueta);
      boton.title = etiqueta;
    }
  }

  function configurarVerClaves() {
    document.querySelectorAll('.btn-ver').forEach((boton) => {
      boton.addEventListener('click', () => {
        const input = document.getElementById(boton.dataset.ver);
        if (!input) return;
        establecerVerClave(input, boton, input.type === 'password');
      });
    });
  }

  function botonVerDe(input) {
    return document.querySelector(`.btn-ver[data-ver="${input.id}"]`);
  }

  function bloquearBoton(boton, ocupado, textoOcupado) {
    const texto = boton.querySelector('.btn__texto');
    if (!texto) return;
    if (ocupado) {
      if (!boton.dataset.textoOriginal) boton.dataset.textoOriginal = texto.textContent;
      texto.textContent = textoOcupado || texto.textContent;
      boton.disabled = true;
      boton.setAttribute('aria-busy', 'true');
    } else {
      texto.textContent = boton.dataset.textoOriginal || texto.textContent;
      delete boton.dataset.textoOriginal;
      boton.disabled = false;
      boton.removeAttribute('aria-busy');
    }
  }

  function resetearFormulariosApp() {
    el.formGasto.reset();
    el.gastoCategoria.value = CATEGORIA_POR_DEFECTO;
    el.formPresupuesto.reset();
    ocultarError(el.errorGasto);
    ocultarError(el.errorPresupuesto);
  }

  function resetearFormulariosCuenta() {
    el.formLogin.reset();
    el.formRegistro.reset();
    ocultarError(el.errorLogin);
    ocultarError(el.errorRegistro);
    for (const input of [el.loginClave, el.registroClave]) {
      establecerVerClave(input, botonVerDe(input), false);
    }
  }

  function iniciarSesion(usuario, opciones = {}) {
    const sesion = {
      usuario: limpiarTexto(usuario && usuario.usuario),
      nombre: limpiarTexto(usuario && usuario.nombre),
      apellidos: limpiarTexto(usuario && usuario.apellidos),
    };
    if (!sesion.usuario) return;

    usuarioActivo = claveUsuario(sesion.usuario);
    if (opciones.guardar !== false) Almacen.escribir(CLAVES.sesion, sesion);
    migrarDatosLegados();

    resetearFormulariosCuenta();
    resetearFormulariosApp();

    const hoy = fechaISO(new Date());
    estado.mes = hoy.slice(0, 7);
    el.gastoFecha.value = hoy;

    actualizarSesionUI(sesion);
    mostrarVista('app');
    renderizar();

    if (opciones.saludo !== false) {
      mostrarToast(`Hola, ${sesion.nombre || sesion.usuario}.`, 'exito');
    }
  }

  function cerrarSesion() {
    Almacen.eliminar(CLAVES.sesion);
    usuarioActivo = '';
    estado.mes = mesActual();

    resetearFormulariosCuenta();
    resetearFormulariosApp();
    actualizarSesionUI(null);

    // No dejamos datos del usuario anterior visibles en el DOM.
    el.listaGastos.replaceChildren();
    el.listaCategorias.replaceChildren();
    el.contadorGastos.textContent = '0 gastos';

    mostrarPanel('login', false);
    mostrarVista('login');
    mostrarToast('Sesión cerrada.', 'info');
  }

  async function manejarEnvioLogin(evento) {
    evento.preventDefault();
    if (estado.ocupadoLogin) return;
    ocultarError(el.errorLogin);

    const usuario = el.loginUsuario.value.trim();
    const clave = el.loginClave.value;
    if (!usuario || !clave) {
      mostrarError(
        el.errorLogin,
        'Escribe tu usuario y tu contraseña.',
        !usuario ? el.loginUsuario : el.loginClave
      );
      return;
    }

    estado.ocupadoLogin = true;
    bloquearBoton(el.btnLogin, true, 'Ingresando…');
    try {
      const resultado = await Usuarios.iniciarSesion(usuario, clave);
      if (!resultado.ok) {
        establecerVerClave(el.loginClave, botonVerDe(el.loginClave), false);
        el.loginClave.value = '';
        mostrarError(
          el.errorLogin,
          resultado.error || 'Usuario o contraseña incorrectos.',
          el.loginClave
        );
        return;
      }
      iniciarSesion(resultado.usuario, { saludo: false });
      mostrarToast(`Hola, ${resultado.usuario.nombre || resultado.usuario.usuario}.`, 'exito');
    } catch (error) {
      mostrarError(
        el.errorLogin,
        error && error.message ? error.message : 'No se pudo iniciar sesión. Inténtalo de nuevo.',
        null
      );
    } finally {
      estado.ocupadoLogin = false;
      bloquearBoton(el.btnLogin, false);
    }
  }

  async function manejarEnvioRegistro(evento) {
    evento.preventDefault();
    if (estado.ocupadoRegistro) return;
    ocultarError(el.errorRegistro);

    const campos = {
      nombre: el.registroNombre.value,
      apellidos: el.registroApellidos.value,
      telefono: el.registroTelefono.value,
      usuario: el.registroUsuario.value,
      clave: el.registroClave.value,
    };
    const entradas = {
      nombre: el.registroNombre,
      apellidos: el.registroApellidos,
      telefono: el.registroTelefono,
      usuario: el.registroUsuario,
      clave: el.registroClave,
    };

    const validacion = validarRegistro(campos);
    if (validacion.error) {
      mostrarError(el.errorRegistro, validacion.error, entradas[validacion.campo] || null);
      return;
    }

    estado.ocupadoRegistro = true;
    bloquearBoton(el.btnRegistro, true, 'Creando cuenta…');
    try {
      const resultado = await Usuarios.registrar(campos);
      if (!resultado.ok) {
        mostrarError(
          el.errorRegistro,
          resultado.error || 'No se pudo crear la cuenta. Inténtalo de nuevo.',
          entradas[resultado.campo] || null
        );
        return;
      }
      iniciarSesion(resultado.usuario, { saludo: false });
      mostrarToast(`Cuenta creada. ¡Hola, ${resultado.usuario.nombre || resultado.usuario.usuario}!`, 'exito');
    } catch (error) {
      mostrarError(
        el.errorRegistro,
        error && error.message ? error.message : 'No se pudo crear la cuenta. Inténtalo de nuevo.',
        null
      );
    } finally {
      estado.ocupadoRegistro = false;
      bloquearBoton(el.btnRegistro, false);
    }
  }

  /* ============================================================
   * 8. Inicio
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

    // Acceso y sesión
    el.formLogin.addEventListener('submit', manejarEnvioLogin);
    el.formRegistro.addEventListener('submit', manejarEnvioRegistro);
    el.irRegistro.addEventListener('click', () => mostrarPanel('registro', true));
    el.irLogin.addEventListener('click', () => mostrarPanel('login', true));
    el.btnSalir.addEventListener('click', cerrarSesion);
    configurarVerClaves();
    actualizarNotaModo();

    const sesionGuardada = leerSesionGuardada();
    if (sesionGuardada) {
      iniciarSesion(sesionGuardada, { guardar: false, saludo: false });
    } else {
      actualizarSesionUI(null);
      mostrarPanel('login', false);
      mostrarVista('login');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();
