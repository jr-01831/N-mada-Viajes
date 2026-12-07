'use strict';

// 1. CONFIGURACIÓN
const CONFIG = {
    apiKey: "f51a36aa5ed053b18ab3713f3e2d997d",
    baseUrl: "http://api.aviationstack.com/v1",
    resultadosPorPagina: 6,
    limiteApi: 30,
    claveReservas: 'nomada_prereservas',
    claveTema: 'nomada_tema'
};

const ESTADOS_VUELO = {
    scheduled: 'Programado',
    active: 'En vuelo',
    landed: 'Aterrizado',
    cancelled: 'Cancelado',
    incident: 'Incidencia',
    diverted: 'Desviado'
};

const IMAGEN_RESPALDO =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260">' +
        '<rect width="100%" height="100%" fill="#e2e8f0"/>' +
        '<text x="50%" y="50%" fill="#64748b" font-family="sans-serif" font-size="18" ' +
        'text-anchor="middle" dominant-baseline="middle">Sin imagen</text></svg>'
    );

// 2. UTILIDADES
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

function extraerHora(fechaIso = '') {
    if (!fechaIso || fechaIso.length < 16) return '--:--';
    return fechaIso.slice(11, 16);
}

function mostrarBloque(elemento, visible) {
    if (!elemento) return;
    elemento.style.display = visible ? '' : 'none';
}

function mostrarMensaje(elemento, texto, tipo = '') {
    if (!elemento) return;
    elemento.textContent = texto;
    elemento.classList.remove('exito', 'error');
    if (tipo) elemento.classList.add(tipo);
}

let temporizadorNotificacion = null;

function notificar(mensaje) {
    const aviso = $('#notification');
    if (!aviso) return;
    aviso.textContent = mensaje;
    aviso.classList.add('visible', 'notification--visible');
    clearTimeout(temporizadorNotificacion);
    temporizadorNotificacion = setTimeout(() => {
        aviso.classList.remove('visible', 'notification--visible');
    }, 3000);
}

// 3. CLIENTE AVIATIONSTACK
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
    }
    return `Error ${respuesta.status} al consultar Aviationstack.`;
}

// 4. NAVEGACIÓN Y TEMA
function iniciarNavegacion() {
    const encabezado = $('#encabezado-sitio');
    const botonMenu = $('#boton-menu');
    const navegacion = $('#navegacion-principal');
    const enlaces = $$('.nav__link');
    const botonTema = $('#theme-toggle');

    const aplicarTema = (oscuro) => {
        document.body.classList.toggle('dark-theme', oscuro);
        document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
        if (botonTema) {
            botonTema.textContent = oscuro ? '☀️' : '🌙';
            botonTema.setAttribute('aria-label', oscuro ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
        }
        try {
            localStorage.setItem(CONFIG.claveTema, oscuro ? 'dark' : 'light');
        } catch (_) {
        }
    };

    try {
        aplicarTema(localStorage.getItem(CONFIG.claveTema) === 'dark');
    } catch (_) {
        aplicarTema(false);
    }

    if (botonTema) {
        botonTema.addEventListener('click', () => {
            aplicarTema(!document.body.classList.contains('dark-theme'));
        });
    }

    const actualizarEncabezado = () => {
        encabezado.classList.toggle('scrolled', window.scrollY > 10);
    };
    actualizarEncabezado();
    window.addEventListener('scroll', actualizarEncabezado, { passive: true });

    const alternarMenu = (abrir) => {
        navegacion.classList.toggle('nav--open', abrir);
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

    const secciones = enlaces
        .map((enlace) => $(enlace.getAttribute('href')))
        .filter(Boolean);

    const observador = new IntersectionObserver(
        (entradas) => {
            entradas.forEach((entrada) => {
                if (!entrada.isIntersecting) return;
                enlaces.forEach((enlace) => {
                    enlace.classList.toggle(
                        'nav__link--active',
                        enlace.getAttribute('href') === `#${entrada.target.id}`
                    );
                });
            });
        },
        { rootMargin: '-40% 0px -55% 0px' }
    );

    secciones.forEach((seccion) => observador.observe(seccion));
}

// 5. BUSCADOR DE VUELOS
const estadoVuelos = {
    vuelos: [],
    vuelosPorId: new Map(),
    filtroEstado: 'todos',
    paginaActual: 1,
    ultimosParametros: null,
    contadorPeticiones: 0
};

function iniciarFormularioVuelos() {
    const formulario = $('#formulario-aviationstack');
    const origen = $('#codigo-origen');
    const destino = $('#codigo-destino');
    const sugerencias = $('#aeropuertos-sugeridos');
    const fecha = $('#fecha-vuelo');
    const botonLimpiar = $('#limpiar-busqueda');

    const hoy = fechaLocalISO();
    fecha.min = hoy;
    fecha.value = hoy;

    [origen, destino].forEach((campo) => {
        campo.addEventListener('input', () => {
            campo.value = campo.value.replace(/[^a-zA-Z]/g, '').toUpperCase();
            origen.setCustomValidity('');
            destino.setCustomValidity('');
        });
    });

    sugerencias.addEventListener('change', () => {
        if (!sugerencias.value) return;
        const [iataOrigen, iataDestino] = sugerencias.value.split('-');
        origen.value = iataOrigen || '';
        destino.value = iataDestino || '';
        origen.setCustomValidity('');
        destino.setCustomValidity('');
    });

    botonLimpiar.addEventListener('click', () => {
        formulario.reset();
        fecha.min = hoy;
        fecha.value = hoy;
        origen.setCustomValidity('');
        destino.setCustomValidity('');
        estadoVuelos.vuelos = [];
        estadoVuelos.vuelosPorId.clear();
        estadoVuelos.filtroEstado = 'todos';
        estadoVuelos.paginaActual = 1;
        $$('.filters__btn', $('#filtros-vuelos')).forEach((btn, i) => {
            btn.classList.toggle('filters__btn--active', i === 0);
        });
        $('#contenedor-vuelos').replaceChildren();
        $('#contador-vuelos').textContent = '';
        $('#resumen-busqueda-vuelos').textContent =
            'Ingresa un código IATA de origen y destino para consultar vuelos con AviationStack.';
        mostrarBloque($('#error-vuelos'), false);
        mostrarBloque($('#sin-resultados-vuelos'), false);
        actualizarPaginacion(0);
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
            dep_iata: origen.value,
            arr_iata: destino.value,
            flight_date: datos.get('flight_date'),
            viajeros: Number(datos.get('viajeros') || 4),
            flight_status: datos.get('flight_status') || '',
            airline_name: (datos.get('airline_name') || '').trim(),
            solo_activos: datos.get('solo_activos') === 'true'
        };

        estadoVuelos.paginaActual = 1;
        buscarVuelos(parametros);
        $('#seccion-vuelos').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('#reintentar-vuelos').addEventListener('click', () => {
        if (estadoVuelos.ultimosParametros) buscarVuelos(estadoVuelos.ultimosParametros);
    });

    $('#filtros-vuelos').addEventListener('click', (evento) => {
        const boton = evento.target.closest('.filters__btn');
        if (!boton) return;
        $$('.filters__btn', $('#filtros-vuelos')).forEach((b) => {
            b.classList.toggle('filters__btn--active', b === boton);
        });
        estadoVuelos.filtroEstado = boton.dataset.estado;
        estadoVuelos.paginaActual = 1;
        pintarVuelos();
    });

    $('#prev-page').addEventListener('click', () => {
        if (estadoVuelos.paginaActual > 1) {
            estadoVuelos.paginaActual -= 1;
            pintarVuelos();
        }
    });

    $('#next-page').addEventListener('click', () => {
        const totalFiltrados = obtenerVuelosFiltrados().length;
        const totalPaginas = Math.max(1, Math.ceil(totalFiltrados / CONFIG.resultadosPorPagina));
        if (estadoVuelos.paginaActual < totalPaginas) {
            estadoVuelos.paginaActual += 1;
            pintarVuelos();
        }
    });

    $('#contenedor-vuelos').addEventListener('click', (evento) => {
        const boton = evento.target.closest('.btn-reservar-vuelo');
        if (!boton) return;
        abrirModalReserva(boton.dataset.idVuelo);
    });
}

async function buscarVuelos(parametros) {
    const idPeticion = ++estadoVuelos.contadorPeticiones;
    estadoVuelos.ultimosParametros = parametros;

    const botonBuscar = $('#boton-buscar-vuelos');
    const resumen = $('#resumen-busqueda-vuelos');

    mostrarBloque($('#loading-vuelos'), true);
    mostrarBloque($('#error-vuelos'), false);
    mostrarBloque($('#sin-resultados-vuelos'), false);
    $('#contenedor-vuelos').replaceChildren();
    $('#contador-vuelos').textContent = '';
    actualizarPaginacion(0);
    botonBuscar.disabled = true;
    botonBuscar.value = 'Buscando...';

    try {
        if (!credencialesConfiguradas()) {
            throw new Error('Falta configurar tu API Key de Aviationstack en js/script.js.');
        }

        const query = new URLSearchParams({
            access_key: CONFIG.apiKey,
            dep_iata: parametros.dep_iata,
            arr_iata: parametros.arr_iata,
            limit: CONFIG.limiteApi
        });

        if (parametros.flight_status) {
            query.set('flight_status', parametros.flight_status);
        }
        if (parametros.airline_name) {
            query.set('airline_name', parametros.airline_name);
        }

        const res = await fetch(`${CONFIG.baseUrl}/flights?${query.toString()}`);
        if (idPeticion !== estadoVuelos.contadorPeticiones) return;

        if (!res.ok) {
            throw new Error(await extraerMensajeError(res));
        }

        const respuesta = await res.json();
        if (respuesta.error) {
            throw new Error(respuesta.error.info || 'Error al consultar Aviationstack.');
        }

        let normalizados = (respuesta.data || []).map((vuelo, index) =>
            normalizarVuelo(vuelo, index, parametros)
        );

        if (parametros.solo_activos) {
            normalizados = normalizados.filter((v) => v.estado === 'active' || v.estado === 'scheduled');
        }

        estadoVuelos.vuelos = normalizados;
        estadoVuelos.vuelosPorId = new Map(normalizados.map((v) => [v.id, v]));

        resumen.textContent =
            `Ruta ${parametros.dep_iata} → ${parametros.arr_iata} · ` +
            `Fecha: ${parametros.flight_date} · Grupo: ${parametros.viajeros} integrante(s)`;

        pintarVuelos();
    } catch (error) {
        if (idPeticion !== estadoVuelos.contadorPeticiones) return;
        $('#mensaje-error-vuelos').textContent =
            error.message || 'Ocurrió un error al conectar con la API de Aviationstack.';
        mostrarBloque($('#error-vuelos'), true);
    } finally {
        if (idPeticion === estadoVuelos.contadorPeticiones) {
            mostrarBloque($('#loading-vuelos'), false);
            botonBuscar.disabled = false;
            botonBuscar.value = '🔍 Buscar Vuelos';
        }
    }
}

function normalizarVuelo(vuelo, index, parametros) {
    const numeroVuelo = vuelo.flight?.iata || vuelo.flight?.number || `V-${index + 1}`;
    const estadoCrudo = (vuelo.flight_status || 'scheduled').toLowerCase();

    return {
        id: `${numeroVuelo}-${index}`,
        numeroVuelo,
        aerolinea: capitalizar(vuelo.airline?.name || 'Aerolínea'),
        estado: estadoCrudo,
        estadoTexto: ESTADOS_VUELO[estadoCrudo] || capitalizar(estadoCrudo),
        iataOrigen: vuelo.departure?.iata || parametros.dep_iata,
        iataDestino: vuelo.arrival?.iata || parametros.arr_iata,
        terminalSalida: vuelo.departure?.terminal || '-',
        puertaSalida: vuelo.departure?.gate || '-',
        horaSalida: extraerHora(vuelo.departure?.scheduled),
        horaLlegada: extraerHora(vuelo.arrival?.scheduled),
        viajeros: parametros.viajeros
    };
}

function obtenerVuelosFiltrados() {
    if (estadoVuelos.filtroEstado === 'todos') {
        return estadoVuelos.vuelos;
    }
    return estadoVuelos.vuelos.filter((vuelo) => vuelo.estado === estadoVuelos.filtroEstado);
}

function actualizarPaginacion(totalItems) {
    const totalPaginas = Math.max(1, Math.ceil(totalItems / CONFIG.resultadosPorPagina));
    if (estadoVuelos.paginaActual > totalPaginas) {
        estadoVuelos.paginaActual = totalPaginas;
    }

    const info = $('#page-info');
    const btnPrev = $('#prev-page');
    const btnNext = $('#next-page');

    if (totalItems === 0) {
        info.textContent = 'Página 1 de 1';
        btnPrev.disabled = true;
        btnNext.disabled = true;
        return;
    }

    info.textContent = `Página ${estadoVuelos.paginaActual} de ${totalPaginas}`;
    btnPrev.disabled = estadoVuelos.paginaActual <= 1;
    btnNext.disabled = estadoVuelos.paginaActual >= totalPaginas;
}

function pintarVuelos() {
    const contenedor = $('#contenedor-vuelos');
    const contador = $('#contador-vuelos');
    const filtrados = obtenerVuelosFiltrados();

    contador.textContent =
        estadoVuelos.vuelos.length > 0
            ? `Mostrando ${filtrados.length} de ${estadoVuelos.vuelos.length} vuelo(s)`
            : '';

    if (filtrados.length === 0) {
        contenedor.replaceChildren();
        mostrarBloque($('#sin-resultados-vuelos'), estadoVuelos.ultimosParametros !== null);
        actualizarPaginacion(0);
        return;
    }

    mostrarBloque($('#sin-resultados-vuelos'), false);
    actualizarPaginacion(filtrados.length);

    const inicio = (estadoVuelos.paginaActual - 1) * CONFIG.resultadosPorPagina;
    const pagina = filtrados.slice(inicio, inicio + CONFIG.resultadosPorPagina);
    const fragmento = document.createDocumentFragment();

    pagina.forEach((vuelo) => {
        const tarjeta = document.createElement('article');
        tarjeta.className = 'flight-card';
        tarjeta.dataset.idVuelo = vuelo.id;

        const cabecera = document.createElement('div');
        cabecera.className = 'flight-card__header';

        const aerolinea = document.createElement('strong');
        aerolinea.textContent = `${vuelo.aerolinea} (${vuelo.numeroVuelo})`;

        const estado = document.createElement('span');
        estado.className = `flight-card__status flight-card__status--${vuelo.estado}`;
        estado.textContent = vuelo.estadoTexto;

        cabecera.append(aerolinea, estado);

        const ruta = document.createElement('div');
        ruta.className = 'flight-card__route';
        ruta.innerHTML =
            `<div><strong>${vuelo.horaSalida}</strong> <span>${vuelo.iataOrigen}</span></div>` +
            `<span>→</span>` +
            `<div><strong>${vuelo.horaLlegada}</strong> <span>${vuelo.iataDestino}</span></div>`;

        const meta = document.createElement('p');
        meta.className = 'flight-card__meta';
        meta.textContent = `Terminal: ${vuelo.terminalSalida} · Puerta: ${vuelo.puertaSalida}`;

        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'btn btn--primary btn-reservar-vuelo';
        boton.dataset.idVuelo = vuelo.id;
        boton.textContent = 'Pre-reservar grupo';

        tarjeta.append(cabecera, ruta, meta, boton);
        fragmento.appendChild(tarjeta);
    });

    contenedor.replaceChildren(fragmento);
}

// 6. ACTIVIDADES Y DESTINOS GRUPALES
const estadoActividades = {
    cache: new Map()
};

function iniciarActividades() {
    const filtros = $('#filtros-ciudades');

    filtros.addEventListener('click', (evento) => {
        const boton = evento.target.closest('.filters__btn');
        if (!boton) return;
        $$('.filters__btn', filtros).forEach((b) => {
            b.classList.toggle('filters__btn--active', b === boton);
        });
        cargarActividades(boton.dataset.ciudad);
    });
}

async function cargarActividades(ciudad) {
    mostrarBloque($('#error-actividades'), false);
    mostrarBloque($('#loading-actividades'), true);

    await new Promise((resolver) => setTimeout(resolver, 200));

    if (estadoActividades.cache.has(ciudad)) {
        mostrarBloque($('#loading-actividades'), false);
        pintarActividades(estadoActividades.cache.get(ciudad), ciudad);
        return;
    }

    const actividades = [
        {
            id: `${ciudad}-1`,
            name: `Recorrido grupal por ${ciudad}`,
            description: `Visita guiada por los puntos principales y miradores de ${ciudad} para grupos y familias.`,
            touristType: 'Ideal para grupos desde 4 personas',
            image: IMAGEN_RESPALDO
        },
        {
            id: `${ciudad}-2`,
            name: `Ruta gastronómica en ${ciudad}`,
            description: `Experiencia culinaria en mercados y restaurantes locales de ${ciudad} con reserva grupal.`,
            touristType: 'Ideal para amigos y equipos',
            image: IMAGEN_RESPALDO
        },
        {
            id: `${ciudad}-3`,
            name: `Excursión de día completo en ${ciudad}`,
            description: `Transporte coordinado y acompañamiento para delegaciones, estudios o eventos en ${ciudad}.`,
            touristType: 'Ideal para grupos grandes y empresas',
            image: IMAGEN_RESPALDO
        }
    ];

    estadoActividades.cache.set(ciudad, actividades);
    mostrarBloque($('#loading-actividades'), false);
    pintarActividades(actividades, ciudad);
}

function pintarActividades(actividades, ciudad) {
    const grilla = $('#grilla-actividades');
    if (!actividades.length) {
        grilla.textContent = `No hay actividades disponibles en ${ciudad}.`;
        return;
    }

    const fragmento = document.createDocumentFragment();

    actividades.forEach((act) => {
        const articulo = document.createElement('article');
        articulo.className = 'activity-card';
        articulo.setAttribute('itemscope', '');
        articulo.setAttribute('itemtype', 'https://schema.org/TouristTrip');

        const img = document.createElement('img');
        img.src = act.image || IMAGEN_RESPALDO;
        img.alt = act.name;
        img.setAttribute('itemprop', 'image');
        img.addEventListener('error', () => { img.src = IMAGEN_RESPALDO; }, { once: true });

        const titulo = document.createElement('h3');
        titulo.setAttribute('itemprop', 'name');
        titulo.textContent = act.name;

        const desc = document.createElement('p');
        desc.setAttribute('itemprop', 'description');
        desc.textContent = truncar(textoPlano(act.description), 140);

        const tipo = document.createElement('span');
        tipo.setAttribute('itemprop', 'touristType');
        tipo.textContent = act.touristType;

        articulo.append(img, titulo, desc, tipo);
        fragmento.appendChild(articulo);
    });

    grilla.replaceChildren(fragmento);
}

// 7. MODAL DE PRE-RESERVA
let temporizadorModal = null;

function iniciarModalReserva() {
    const modal = $('#modal-reserva');
    const formulario = $('#formulario-reserva');
    const cerrarBtn = $('#modal-close');
    const cancelarBtn = $('#cancelar-modal');
    const overlay = $('#modal-overlay');

    const cerrar = () => {
        clearTimeout(temporizadorModal);
        mostrarBloque(modal, false);
        modal.classList.remove('modal--open');
        formulario.reset();
        mostrarMensaje($('#estado-reserva'), '');
    };

    cerrarBtn.addEventListener('click', cerrar);
    cancelarBtn.addEventListener('click', cerrar);
    overlay.addEventListener('click', cerrar);

    document.addEventListener('keydown', (evento) => {
        if (evento.key === 'Escape' && modal.classList.contains('modal--open')) {
            cerrar();
        }
    });

    formulario.addEventListener('submit', confirmarReserva);
}

function abrirModalReserva(idVuelo) {
    const vuelo = estadoVuelos.vuelosPorId.get(idVuelo);
    if (!vuelo) {
        notificar('No se encontró el vuelo seleccionado.');
        return;
    }

    const viajerosActuales = Number($('#cantidad-viajeros')?.value || vuelo.viajeros || 4);
    $('#reserva-numero-vuelo').value = vuelo.numeroVuelo;
    $('#reserva-personas').value = viajerosActuales;
    $('#resumen-seleccion-modal').textContent =
        `${vuelo.aerolinea} ${vuelo.numeroVuelo} (${vuelo.iataOrigen} → ${vuelo.iataDestino})`;

    mostrarMensaje($('#estado-reserva'), '');
    const modal = $('#modal-reserva');
    modal.classList.add('modal--open');
    mostrarBloque(modal, true);
}

async function confirmarReserva(evento) {
    evento.preventDefault();

    const formulario = evento.currentTarget;
    const estado = $('#estado-reserva');
    const boton = $('#boton-confirmar-reserva');
    const datos = Object.fromEntries(new FormData(formulario));

    const obligatorios = ['nombre_pasajero', 'apellido_pasajero', 'documento_identidad'];
    if (obligatorios.some((campo) => !String(datos[campo] || '').trim())) {
        mostrarMensaje(estado, 'Completa todos los datos del coordinador.', 'error');
        return;
    }
    if (!REGEX_CORREO.test(String(datos.correo_pasajero || '').trim())) {
        mostrarMensaje(estado, 'Ingresa un correo electrónico válido.', 'error');
        return;
    }

    boton.disabled = true;
    mostrarMensaje(estado, 'Registrando pre-reserva grupal...');

    try {
        await new Promise((resolver) => setTimeout(resolver, 500));

        const referencia = `NV-${Date.now().toString(36).toUpperCase()}`;
        guardarPreReserva({
            referencia,
            fecha: new Date().toISOString(),
            numeroVuelo: datos.numero_vuelo,
            cantidadPasajeros: Number(datos.cantidad_pasajeros || 2),
            coordinador: {
                nombre: datos.nombre_pasajero.trim(),
                apellido: datos.apellido_pasajero.trim(),
                documento: datos.documento_identidad.trim(),
                correo: datos.correo_pasajero.trim()
            }
        });

        mostrarMensaje(
            estado,
            `Pre-reserva registrada (${referencia}). Te enviaremos los detalles al correo indicado.`,
            'exito'
        );
        notificar(`Pre-reserva ${referencia} guardada`);

        clearTimeout(temporizadorModal);
        temporizadorModal = setTimeout(() => {
            const modal = $('#modal-reserva');
            mostrarBloque(modal, false);
            modal.classList.remove('modal--open');
            formulario.reset();
            mostrarMensaje(estado, '');
        }, 2500);
    } catch (error) {
        mostrarMensaje(estado, error.message || 'No se pudo registrar la pre-reserva.', 'error');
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
    }
}

// 8. FORMULARIO DE CONTACTO
function iniciarFormularioContacto() {
    const formulario = $('#formulario-contacto');
    const nombre = $('#contacto-nombre');
    const correo = $('#contacto-correo');
    const mensaje = $('#contacto-mensaje');
    const terminos = $('#terminos');
    const estado = $('#estado-formulario');
    const boton = $('#boton-enviar-cotizacion');

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();

        if (nombre.value.trim().length < 3) {
            mostrarMensaje(estado, 'Ingresa tu nombre completo (mínimo 3 caracteres).', 'error');
            return;
        }
        if (!REGEX_CORREO.test(correo.value.trim())) {
            mostrarMensaje(estado, 'Ingresa un correo electrónico válido.', 'error');
            return;
        }
        if (mensaje.value.trim().length < 10) {
            mostrarMensaje(estado, 'Describe los detalles del viaje (mínimo 10 caracteres).', 'error');
            return;
        }
        if (!terminos.checked) {
            mostrarMensaje(estado, 'Debes aceptar los términos y condiciones.', 'error');
            return;
        }

        boton.disabled = true;
        mostrarMensaje(estado, 'Enviando solicitud...');

        try {
            await new Promise((resolver) => setTimeout(resolver, 700));
            formulario.reset();
            mostrarMensaje(estado, '¡Solicitud enviada! Un asesor te contactará pronto.', 'exito');
            notificar('Solicitud de cotización enviada');
        } catch (_) {
            mostrarMensaje(estado, 'No se pudo enviar la solicitud. Inténtalo de nuevo.', 'error');
        } finally {
            boton.disabled = false;
        }
    });
}

// 9. INICIO
document.addEventListener('DOMContentLoaded', () => {
    iniciarNavegacion();
    iniciarFormularioVuelos();
    iniciarActividades();
    iniciarModalReserva();
    iniciarFormularioContacto();
});
