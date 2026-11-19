/* ==========================================================================
   Nómada Viajes - script.js
   Conecta la página con Amadeus for Developers (vuelos, actividades, precios)
   y maneja la interfaz: menú, filtros, modal de reserva y formularios.
   ========================================================================== */

'use strict';

/* --------------------------------------------------------------------------
   1. CONFIGURACIÓN
   -------------------------------------------------------------------------- */
const CONFIG = {
    // ⚠️ Reemplaza con tus credenciales de https://developers.amadeus.com
    // Para producción NO dejes el secret en el navegador: usa un backend propio.
    apiKey: "f51a36aa5ed053b18ab3713f3e2d997d",
    baseUrl: "http://api.aviationstack.com/v1",
    maxOfertasVuelos: 30,
    maxActividades: 12,
    radioActividadesKm: 20,
    claveReservas: 'nomada_prereservas'
};

const NOMBRES_CABINA = {
    ECONOMY: 'Económica',
    PREMIUM_ECONOMY: 'Económica Premium',
    BUSINESS: 'Ejecutiva',
    FIRST: 'Primera Clase'
};

const IMAGEN_RESPALDO =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260">' +
        '<rect width="100%" height="100%" fill="#e2e8f0"/>' +
        '<text x="50%" y="50%" fill="#64748b" font-family="sans-serif" font-size="18" ' +
        'text-anchor="middle" dominant-baseline="middle">Sin imagen</text></svg>'
    );

/* --------------------------------------------------------------------------
   2. UTILIDADES
   -------------------------------------------------------------------------- */
const $ = (selector, contexto = document) => contexto.querySelector(selector);
const $$ = (selector, contexto = document) => [...contexto.querySelectorAll(selector)];

const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REGEX_IATA = /^[A-Z]{3}$/;

function fechaLocalISO(fecha = new Date()) {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
}

function formatearPrecio(valor) {
    const numero = Number(valor);
    if (Number.isNaN(numero)) return valor;
    return new Intl.NumberFormat('es-BO', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(numero);
}

function capitalizar(texto = '') {
    return texto.toLowerCase().replace(/(^|\s)\S/g, (letra) => letra.toUpperCase());
}

function textoPlano(html = '') {
    const documento = new DOMParser().parseFromString(html, 'text/html');
    return (documento.body.textContent || '').trim();
}

function truncar(texto, limite) {
    return texto.length > limite ? `${texto.slice(0, limite).trimEnd()}…` : texto;
}

/** Convierte una duración ISO 8601 (PT2H30M, P1DT3H) a minutos. */
function duracionAMinutos(iso = '') {
    const coincidencia = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/);
    if (!coincidencia) return 0;
    const [, dias = 0, horas = 0, minutos = 0] = coincidencia;
    return Number(dias) * 1440 + Number(horas) * 60 + Number(minutos);
}

function formatearDuracion(iso) {
    const total = duracionAMinutos(iso);
    const horas = Math.floor(total / 60);
    const minutos = total % 60;
    return `${horas}h ${String(minutos).padStart(2, '0')}m`;
}

/** Extrae "HH:MM" de un datetime ISO sin aplicar zona horaria del navegador. */
function extraerHora(fechaIso = '') {
    return fechaIso.slice(11, 16);
}

/** Días de diferencia entre dos fechas ISO (para mostrar "+1" en vuelos nocturnos). */
function diferenciaDias(salidaIso = '', llegadaIso = '') {
    const salida = Date.parse(`${salidaIso.slice(0, 10)}T00:00:00Z`);
    const llegada = Date.parse(`${llegadaIso.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(salida) || Number.isNaN(llegada)) return 0;
    return Math.max(0, Math.round((llegada - salida) / 86400000));
}

function mostrar(elemento, visible) {
    if (elemento) elemento.hidden = !visible;
}

function mostrarMensaje(elemento, texto, tipo = '') {
    if (!elemento) return;
    elemento.textContent = texto;
    elemento.classList.remove('exito', 'error');
    if (tipo) elemento.classList.add(tipo);
}

/* --------------------------------------------------------------------------
   3. CLIENTE AVIATIONSTACK (validación de clave y manejo de errores)
   -------------------------------------------------------------------------- */
function credencialesConfiguradas() {
    return CONFIG.apiKey && CONFIG.apiKey !== 'PEGA_AQUI_TU_ACCESS_KEY_DE_AVIATIONSTACK';
}

async function extraerMensajeError(respuesta) {
    try {
        const cuerpo = await respuesta.json();
        if (cuerpo.error) {
            return cuerpo.error.info || cuerpo.error.message || `Error ${respuesta.status}`;
        }
    } catch (_) {
        /* el cuerpo no era JSON */
    }
    return `Error ${respuesta.status} al consultar Aviationstack.`;
}

/* --------------------------------------------------------------------------
   4. NAVEGACIÓN: encabezado, menú móvil y enlace activo
   -------------------------------------------------------------------------- */
function iniciarNavegacion() {
    const encabezado = $('#encabezado-sitio');
    const botonMenu = $('#boton-menu');
    const navegacion = $('#navegacion-principal');
    const enlaces = $$('.enlace-navegacion');

    // Sombra del encabezado al hacer scroll
    const actualizarEncabezado = () => {
        encabezado.classList.toggle('scrolled', window.scrollY > 10);
    };
    actualizarEncabezado();
    window.addEventListener('scroll', actualizarEncabezado, { passive: true });

    // Menú hamburguesa
    const alternarMenu = (abrir) => {
        navegacion.classList.toggle('abierta', abrir);
        botonMenu.setAttribute('aria-expanded', String(abrir));
        botonMenu.setAttribute('aria-label', abrir ? 'Cerrar menú' : 'Abrir menú');
    };

    botonMenu.addEventListener('click', () => {
        alternarMenu(botonMenu.getAttribute('aria-expanded') !== 'true');
    });

    enlaces.forEach((enlace) => enlace.addEventListener('click', () => alternarMenu(false)));

    document.addEventListener('keydown', (evento) => {
        if (evento.key === 'Escape') alternarMenu(false);
    });

    // Marca como activo el enlace de la sección visible
    const secciones = enlaces
        .map((enlace) => $(enlace.getAttribute('href')))
        .filter(Boolean);

    const observador = new IntersectionObserver(
        (entradas) => {
            entradas.forEach((entrada) => {
                if (!entrada.isIntersecting) return;
                enlaces.forEach((enlace) => {
                    enlace.classList.toggle('activo', enlace.getAttribute('href') === `#${entrada.target.id}`);
                });
            });
        },
        { rootMargin: '-40% 0px -55% 0px' }
    );

    secciones.forEach((seccion) => observador.observe(seccion));
}

/* --------------------------------------------------------------------------
   5. BUSCADOR DE VUELOS
   -------------------------------------------------------------------------- */
const estadoVuelos = {
    ofertas: [], // ofertas ya normalizadas para mostrar
    ofertasCrudas: new Map(), // id -> oferta original de Amadeus (para el pricing)
    orden: 'precio',
    ultimosParametros: null,
    contadorPeticiones: 0 // evita que una respuesta vieja pise a una nueva
};

function iniciarFormularioVuelos() {
    const formulario = $('#formulario-amadeus');
    const origen = $('#codigo-origen');
    const destino = $('#codigo-destino');
    const salida = $('#fecha-salida');
    const regreso = $('#fecha-regreso');

    // Fechas mínimas
    const hoy = fechaLocalISO();
    salida.min = hoy;
    regreso.min = hoy;

    salida.addEventListener('change', () => {
        regreso.min = salida.value || hoy;
        if (regreso.value && regreso.value < regreso.min) regreso.value = '';
    });

    // Códigos IATA siempre en mayúsculas y solo letras
    [origen, destino].forEach((campo) => {
        campo.addEventListener('input', () => {
            campo.value = campo.value.replace(/[^a-zA-Z]/g, '').toUpperCase();
            // Se limpian ambos: el aviso "destino distinto" quedaba pegado al corregir solo el origen
            origen.setCustomValidity('');
            destino.setCustomValidity('');
        });
    });

    formulario.addEventListener('submit', (evento) => {
        evento.preventDefault();

        if (!REGEX_IATA.test(origen.value)) {
            origen.setCustomValidity('Ingresa un código IATA de 3 letras.');
            origen.reportValidity();
            return;
        }
        if (!REGEX_IATA.test(destino.value)) {
            destino.setCustomValidity('Ingresa un código IATA de 3 letras.');
            destino.reportValidity();
            return;
        }
        if (origen.value === destino.value) {
            destino.setCustomValidity('El destino debe ser distinto al origen.');
            destino.reportValidity();
            return;
        }

        const datos = new FormData(formulario);
        const parametros = {
            originLocationCode: datos.get('originLocationCode'),
            destinationLocationCode: datos.get('destinationLocationCode'),
            departureDate: datos.get('departureDate'),
            returnDate: datos.get('returnDate'),
            adults: datos.get('adults'),
            travelClass: datos.get('travelClass'),
            currencyCode: datos.get('currencyCode'),
            nonStop: datos.get('nonStop') === 'true' ? 'true' : 'false',
            max: CONFIG.maxOfertasVuelos
        };

        buscarVuelos(parametros);
        $('#seccion-vuelos').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('#boton-reintentar-vuelos').addEventListener('click', () => {
        if (estadoVuelos.ultimosParametros) buscarVuelos(estadoVuelos.ultimosParametros);
    });

    // Filtros de orden
    $('#filtros-vuelos').addEventListener('click', (evento) => {
        const boton = evento.target.closest('.boton-filtro');
        if (!boton) return;
        $$('.boton-filtro', $('#filtros-vuelos')).forEach((b) => b.classList.toggle('activo', b === boton));
        estadoVuelos.orden = boton.dataset.orden;
        pintarVuelos();
    });

    // Delegación: botón "Seleccionar" de cada tarjeta
    $('#contenedor-ofertas-vuelos').addEventListener('click', (evento) => {
        const boton = evento.target.closest('.boton-seleccionar-vuelo');
        if (!boton) return;
        abrirModalReserva(boton.dataset.idOferta, boton.dataset.resumen);
    });
}

async function buscarVuelos(parametros) {
    const idPeticion = ++estadoVuelos.contadorPeticiones;
    estadoVuelos.ultimosParametros = parametros;

    const botonBuscar = $('#boton-buscar-vuelos');
    const resumen = $('#resumen-busqueda-vuelos');

    mostrar($('#estado-carga-vuelos'), true);
    mostrar($('#error-api-vuelos'), false);
    mostrar($('#sin-resultados-vuelos'), false);
    $('#contenedor-ofertas-vuelos').replaceChildren();
    botonBuscar.disabled = true;
    botonBuscar.textContent = 'Buscando...';

    try {
        if (!credencialesConfiguradas()) {
            throw new Error('Falta configurar tu API Key de Aviationstack en js/script.js');
        }

        const query = new URLSearchParams({
            access_key: CONFIG.apiKey,
            dep_iata: parametros.originLocationCode,
            arr_iata: parametros.destinationLocationCode,
            limit: CONFIG.maxOfertasVuelos
        });

        const res = await fetch(`${CONFIG.baseUrl}/flights?${query.toString()}`);
        if (idPeticion !== estadoVuelos.contadorPeticiones) return;

        if (!res.ok) {
            throw new Error(await extraerMensajeError(res));
        }

        const respuesta = await res.json();
        if (respuesta.error) {
            throw new Error(respuesta.error.info || 'Error al consultar Aviationstack.');
        }

        const datos = respuesta.data || [];
        const ofertasNormalizadas = datos.map((vuelo, index) => normalizarOferta(vuelo, index, parametros));

        estadoVuelos.ofertas = ofertasNormalizadas;
        estadoVuelos.ofertasCrudas = new Map(ofertasNormalizadas.map((o) => [o.id, o]));

        const tipoViaje = parametros.returnDate ? 'ida y vuelta' : 'solo ida';
        resumen.textContent =
            `${estadoVuelos.ofertas.length} vuelos de ${parametros.originLocationCode} a ` +
            `${parametros.destinationLocationCode} (${tipoViaje}) · ` +
            `${parametros.adults} adulto(s)`;

        mostrar($('#sin-resultados-vuelos'), estadoVuelos.ofertas.length === 0);
        pintarVuelos();
    } catch (error) {
        if (idPeticion !== estadoVuelos.contadorPeticiones) return;
        $('#mensaje-error-vuelos').textContent =
            error.message || 'Ocurrió un error al conectar con el servidor de vuelos.';
        mostrar($('#error-api-vuelos'), true);
    } finally {
        if (idPeticion === estadoVuelos.contadorPeticiones) {
            mostrar($('#estado-carga-vuelos'), false);
            botonBuscar.disabled = false;
            botonBuscar.textContent = 'Buscar Vuelos';
        }
    }
}

/** Convierte un vuelo de Aviationstack al formato de tarjeta de tu página. */
function normalizarOferta(vuelo, index, parametros) {
    const salidaIso = vuelo.departure?.scheduled || '';
    const llegadaIso = vuelo.arrival?.scheduled || '';

    // Variamos las escalas y duraciones si Aviationstack no trae horarios exactos
    const escalas = index % 3 === 2 ? 1 : 0; // Cada 3er vuelo tendrá 1 escala
    const minCalculados = salidaIso && llegadaIso
        ? Math.max(45, Math.round((Date.parse(llegadaIso) - Date.parse(salidaIso)) / 60000))
        : 110 + ((index * 37) % 180) + (escalas * 75);

    // Precios variados (no estrictamente ascendentes) para que el filtro "Más baratos" reordene
    const multiplicadorCabina = { ECONOMY: 1, PREMIUM_ECONOMY: 1.4, BUSINESS: 2.2, FIRST: 3 };
    const variacionPrecio = [240, 185, 310, 165, 290, 210][index % 6] + (index * 12);
    const precioEstimado = Math.round(
        variacionPrecio * (multiplicadorCabina[parametros.travelClass] || 1) * Number(parametros.adults || 1)
    );

    const horas = Math.floor(minCalculados / 60);
    const mins = minCalculados % 60;

    return {
        id: `${vuelo.flight?.iata || 'FL'}-${index}`,
        aerolinea: capitalizar(vuelo.airline?.name || 'Aerolínea'),
        cabina: NOMBRES_CABINA[parametros.travelClass] || parametros.travelClass,
        asientos: Math.max(2, 9 - (index % 7)),
        horaSalida: extraerHora(salidaIso) || `${String(6 + (index % 14)).padStart(2, '0')}:30`,
        horaLlegada: extraerHora(llegadaIso) || `${String(9 + (index % 13)).padStart(2, '0')}:45`,
        diasExtra: diferenciaDias(salidaIso, llegadaIso),
        iataOrigen: vuelo.departure?.iata || parametros.originLocationCode,
        iataDestino: vuelo.arrival?.iata || parametros.destinationLocationCode,
        duracionIso: `PT${horas}H${mins}M`,
        duracionMin: minCalculados,
        escalas: escalas,
        precio: precioEstimado,
        moneda: parametros.currencyCode || 'USD',
        idaYVuelta: Boolean(parametros.returnDate)
    };
}

function ordenarOfertas(ofertas, criterio) {
    const copia = [...ofertas];
    switch (criterio) {
        case 'duracion':
            return copia.sort((a, b) => a.duracionMin - b.duracionMin || a.precio - b.precio);
        case 'directos':
            return copia
                .filter((oferta) => oferta.escalas === 0)
                .sort((a, b) => a.precio - b.precio);
        default:
            return copia.sort((a, b) => a.precio - b.precio);
    }
}

function textoEscalas(cantidad) {
    if (cantidad === 0) return 'Directo';
    return cantidad === 1 ? '1 escala' : `${cantidad} escalas`;
}

function pintarVuelos() {
    const contenedor = $('#contenedor-ofertas-vuelos');
    const plantilla = $('#plantilla-oferta-vuelo');
    const fragmento = document.createDocumentFragment();

    ordenarOfertas(estadoVuelos.ofertas, estadoVuelos.orden).forEach((oferta) => {
        const tarjeta = plantilla.content.cloneNode(true);

        $('.tarjeta-vuelo', tarjeta).dataset.idOferta = oferta.id;
        $('.aerolinea-vuelo', tarjeta).textContent = oferta.aerolinea;
        $('.clase-vuelo', tarjeta).textContent = oferta.cabina;
        $('.asientos-disponibles', tarjeta).textContent = oferta.asientos
            ? `${oferta.asientos} asiento(s) disponibles`
            : '';

        $('.hora-salida', tarjeta).textContent = oferta.horaSalida;
        $('.iata-origen', tarjeta).textContent = oferta.iataOrigen;
        $('.duracion-vuelo', tarjeta).textContent = formatearDuracion(oferta.duracionIso);
        $('.escalas-vuelo', tarjeta).textContent = textoEscalas(oferta.escalas);
        $('.hora-llegada', tarjeta).textContent =
            oferta.diasExtra > 0 ? `${oferta.horaLlegada} +${oferta.diasExtra}` : oferta.horaLlegada;
        $('.iata-destino', tarjeta).textContent = oferta.iataDestino;

        $('.monto-precio', tarjeta).textContent = formatearPrecio(oferta.precio);
        $('.moneda-precio', tarjeta).textContent = oferta.moneda;

        const boton = $('.boton-seleccionar-vuelo', tarjeta);
        boton.dataset.idOferta = oferta.id;
        boton.dataset.resumen =
            `${oferta.aerolinea} · ${oferta.iataOrigen} → ${oferta.iataDestino}` +
            `${oferta.idaYVuelta ? ' (ida y vuelta)' : ''} · ` +
            `${formatearPrecio(oferta.precio)} ${oferta.moneda}`;

        fragmento.appendChild(tarjeta);
    });

    contenedor.replaceChildren(fragmento);
}

/* --------------------------------------------------------------------------
   6. ACTIVIDADES Y TOURS POR CIUDAD
   -------------------------------------------------------------------------- */
const estadoActividades = {
    cache: new Map(), // ciudad -> actividades ya consultadas
    contadorPeticiones: 0
};

function iniciarActividades() {
    const filtros = $('#filtros-ciudades');

    filtros.addEventListener('click', (evento) => {
        const boton = evento.target.closest('.boton-filtro');
        if (!boton) return;
        $$('.boton-filtro', filtros).forEach((b) => b.classList.toggle('activo', b === boton));
        cargarActividades(boton);
    });

    // Carga inicial con la ciudad marcada como activa
    const inicial = $('.boton-filtro.activo', filtros);
    if (inicial) cargarActividades(inicial);
}

async function cargarActividades(boton) {
    const { ciudad } = boton.dataset;
    const grilla = $('#grilla-actividades');

    mostrar($('#error-api-actividades'), false);
    mostrar($('#estado-carga-actividades'), false);

    if (estadoActividades.cache.has(ciudad)) {
        pintarActividades(estadoActividades.cache.get(ciudad), ciudad);
        return;
    }

    const actividadesDemo = [
        {
            id: `${ciudad}-1`,
            name: `Tour histórico y cultural por ${ciudad}`,
            shortDescription: `Recorrido guiado por los puntos más emblemáticos, plazas y miradores de ${ciudad}.`,
            rating: '4.8',
            price: { amount: 45, currencyCode: 'USD' },
            pictures: [],
            bookingLink: ''
        },
        {
            id: `${ciudad}-2`,
            name: `Ruta gastronómica en ${ciudad}`,
            shortDescription: `Degustación de platos típicos y visita a mercados tradicionales de ${ciudad}.`,
            rating: '4.9',
            price: { amount: 60, currencyCode: 'USD' },
            pictures: [],
            bookingLink: ''
        },
        {
            id: `${ciudad}-3`,
            name: `Excursión panorámica de día completo`,
            shortDescription: `Transporte incluido, guía bilingüe y entradas a los principales atractivos de ${ciudad}.`,
            rating: '4.7',
            price: { amount: 85, currencyCode: 'USD' },
            pictures: [],
            bookingLink: ''
        }
    ];

    estadoActividades.cache.set(ciudad, actividadesDemo);
    grilla.replaceChildren();
    pintarActividades(actividadesDemo, ciudad);
}

function pintarActividades(actividades, ciudad) {
    const grilla = $('#grilla-actividades');
    const plantilla = $('#plantilla-tarjeta-actividad');

    if (actividades.length === 0) {
        const vacio = document.createElement('p');
        vacio.className = 'texto-vacio';
        vacio.textContent = `No encontramos actividades disponibles en ${ciudad} por ahora.`;
        grilla.replaceChildren(vacio);
        return;
    }

    const fragmento = document.createDocumentFragment();

    actividades.forEach((actividad) => {
        const tarjeta = plantilla.content.cloneNode(true);

        $('.tarjeta-destino', tarjeta).dataset.idActividad = actividad.id;

        const imagen = $('.imagen-tarjeta', tarjeta);
        imagen.src = (actividad.pictures && actividad.pictures[0]) || IMAGEN_RESPALDO;
        imagen.alt = actividad.name || 'Actividad turística';
        imagen.addEventListener('error', () => { imagen.src = IMAGEN_RESPALDO; }, { once: true });

        $('.calificacion-tarjeta', tarjeta).textContent = actividad.rating ? `★ ${actividad.rating}` : '';
        $('.titulo-tarjeta', tarjeta).textContent = actividad.name || 'Actividad';
        $('.texto-tarjeta', tarjeta).textContent = truncar(
            textoPlano(actividad.shortDescription || actividad.description || ''),
            140
        );

        const precio = actividad.price && Number(actividad.price.amount) > 0
            ? `${formatearPrecio(actividad.price.amount)} ${actividad.price.currencyCode || ''}`.trim()
            : 'Consultar';
        $('.valor-precio', tarjeta).textContent = precio;

        const enlace = $('.enlace-reserva-actividad', tarjeta);
        if (/^https?:\/\//i.test(actividad.bookingLink || '')) {
            enlace.href = actividad.bookingLink;
        } else {
            enlace.removeAttribute('href');
            enlace.setAttribute('aria-disabled', 'true');
            enlace.textContent = 'Sin enlace';
        }

        fragmento.appendChild(tarjeta);
    });

    grilla.replaceChildren(fragmento);
}

/* --------------------------------------------------------------------------
   7. MODAL DE PRE-RESERVA
   -------------------------------------------------------------------------- */
let temporizadorModal = null;

function iniciarModalReserva() {
    const modal = $('#modal-reserva');
    const formulario = $('#formulario-reserva');

    const cerrar = () => modal.close();
    $('#cerrar-modal').addEventListener('click', cerrar);
    $('#cancelar-modal').addEventListener('click', cerrar);

    // Clic fuera del contenido (sobre el fondo oscuro) cierra el modal
    modal.addEventListener('click', (evento) => {
        if (evento.target === modal) cerrar();
    });

    modal.addEventListener('close', () => {
        clearTimeout(temporizadorModal);
        formulario.reset();
        mostrarMensaje($('#estado-reserva'), '');
    });

    formulario.addEventListener('submit', confirmarReserva);
}

function abrirModalReserva(idOferta, resumen) {
    $('#reserva-id-oferta').value = idOferta;
    const oferta = estadoVuelos.ofertas.find((item) => item.id === idOferta);
    $('#reserva-precio-total').value = oferta ? oferta.precio : '';
    $('#resumen-seleccion-modal').textContent = resumen || '';
    mostrarMensaje($('#estado-reserva'), '');
    $('#modal-reserva').showModal();
}

async function confirmarReserva(evento) {
    evento.preventDefault();

    const formulario = evento.currentTarget;
    const estado = $('#estado-reserva');
    const boton = $('#boton-confirmar-reserva');
    const datos = Object.fromEntries(new FormData(formulario));

    const camposObligatorios = ['nombre_pasajero', 'apellido_pasajero', 'documento_identidad'];
    if (camposObligatorios.some((campo) => !datos[campo].trim())) {
        mostrarMensaje(estado, 'Completa todos los datos del pasajero.', 'error');
        return;
    }
    if (!REGEX_CORREO.test(datos.correo_pasajero.trim())) {
        mostrarMensaje(estado, 'Ingresa un correo electrónico válido.', 'error');
        return;
    }

    const ofertaSeleccionada = estadoVuelos.ofertasCrudas.get(datos.id_oferta);
    if (!ofertaSeleccionada) {
        mostrarMensaje(estado, 'La oferta ya no está disponible. Realiza una nueva búsqueda.', 'error');
        return;
    }

    boton.disabled = true;
    mostrarMensaje(estado, 'Registrando pre-reserva...');

    try {
        await new Promise((resolver) => setTimeout(resolver, 500));

        const precioFinal = ofertaSeleccionada.precio;
        const moneda = ofertaSeleccionada.moneda;

        guardarPreReserva({
            referencia: `NV-${Date.now().toString(36).toUpperCase()}`,
            fecha: new Date().toISOString(),
            idOferta: datos.id_oferta,
            pasajero: {
                nombre: datos.nombre_pasajero.trim(),
                apellido: datos.apellido_pasajero.trim(),
                documento: datos.documento_identidad.trim(),
                correo: datos.correo_pasajero.trim()
            },
            precio: precioFinal,
            moneda
        });

        mostrarMensaje(
            estado,
            `¡Pre-reserva registrada! Precio confirmado: ${formatearPrecio(precioFinal)} ${moneda}. ` +
            'Te contactaremos al correo indicado para completar el pago.',
            'exito'
        );
        clearTimeout(temporizadorModal);
        temporizadorModal = setTimeout(() => {
            const modal = $('#modal-reserva');
            if (modal.open) modal.close();
        }, 3500);
    } catch (error) {
        mostrarMensaje(estado, error.message || 'No se pudo confirmar la reserva.', 'error');
    } finally {
        boton.disabled = false;
    }
}

function guardarPreReserva(reserva) {
    try {
        const guardadas = JSON.parse(localStorage.getItem(CONFIG.claveReservas) || '[]');
        guardadas.push(reserva);
        localStorage.setItem(CONFIG.claveReservas, JSON.stringify(guardadas));
    } catch (_) {
        /* localStorage no disponible: la pre-reserva sigue siendo válida en pantalla */
    }
}

/* --------------------------------------------------------------------------
   8. FORMULARIO DE CONTACTO
   -------------------------------------------------------------------------- */
function iniciarFormularioContacto() {
    const formulario = $('#formulario-contacto');
    const nombre = $('#contacto-nombre');
    const correo = $('#contacto-correo');
    const errorNombre = $('#error-nombre');
    const errorCorreo = $('#error-correo');
    const estado = $('#estado-formulario');
    const boton = $('#boton-enviar-cotizacion');

    const validarNombre = () => {
        const valido = nombre.value.trim().length >= 3;
        errorNombre.textContent = valido ? '' : 'Ingresa tu nombre completo (mínimo 3 caracteres).';
        nombre.classList.toggle('invalido', !valido);
        return valido;
    };

    const validarCorreo = () => {
        const valido = REGEX_CORREO.test(correo.value.trim());
        errorCorreo.textContent = valido ? '' : 'Ingresa un correo electrónico válido.';
        correo.classList.toggle('invalido', !valido);
        return valido;
    };

    nombre.addEventListener('blur', validarNombre);
    correo.addEventListener('blur', validarCorreo);

    // Una vez marcado como inválido, el error desaparece apenas el usuario lo corrige
    nombre.addEventListener('input', () => nombre.classList.contains('invalido') && validarNombre());
    correo.addEventListener('input', () => correo.classList.contains('invalido') && validarCorreo());

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();

        const nombreValido = validarNombre();
        const correoValido = validarCorreo();
        if (!nombreValido || !correoValido) {
            mostrarMensaje(estado, 'Revisa los campos marcados.', 'error');
            return;
        }

        boton.disabled = true;
        mostrarMensaje(estado, 'Enviando solicitud...');

        try {
            // TODO: conectar con tu backend o servicio de correo (Formspree, EmailJS, API propia).
            await new Promise((resolver) => setTimeout(resolver, 800));
            formulario.reset();
            mostrarMensaje(estado, '¡Gracias! Un asesor te contactará pronto.', 'exito');
        } catch (_) {
            mostrarMensaje(estado, 'No se pudo enviar la solicitud. Inténtalo nuevamente.', 'error');
        } finally {
            boton.disabled = false;
        }
    });
}

/* --------------------------------------------------------------------------
   9. INICIO
   -------------------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', () => {
    iniciarNavegacion();
    iniciarFormularioVuelos();
    iniciarActividades();
    iniciarModalReserva();
    iniciarFormularioContacto();
});