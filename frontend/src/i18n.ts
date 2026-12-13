// The single dictionary of every user-facing string.
//
// Spanish is the default because the users are Colombian families; English is a
// complete second copy, not a partial translation. `MessageKey` is derived from
// the Spanish object, so a component that names a key the dictionary does not
// have fails the type check instead of rendering a blank label. The parity test
// (`i18n.test.ts`) pins the other half: both languages have exactly the same
// keys and no value is empty.
//
// Strings that come from the off-chain library (validator reasons, contract
// messages) are English by construction and are NOT translated here. The UI
// wraps them through `contractText`, which prefixes the localized "Del contrato"
// label so the reader knows that sentence was not written by this page.

/** The two languages the app ships. Spanish first: it is the default. */
export type Lang = "es" | "en";

export const LANGS: readonly Lang[] = ["es", "en"];

/** The language a browser with no preference gets. */
export const DEFAULT_LANG: Lang = "es";

/** The storage key the choice is persisted under. */
export const LANG_STORAGE_KEY = "natillera.lang.v1";

/** The browser storage surface this module needs (tests pass a fake). */
export type LangStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function defaultStorage(): LangStorage | null {
  const store = (globalThis as { localStorage?: LangStorage }).localStorage;
  return store ?? null;
}

/** A stored language, or the default; an unknown stored value is ignored. */
export function loadLang(storage: LangStorage | null = defaultStorage()): Lang {
  if (storage === null) return DEFAULT_LANG;
  let raw: string | null = null;
  try {
    raw = storage.getItem(LANG_STORAGE_KEY);
  } catch {
    return DEFAULT_LANG;
  }
  return raw === "en" || raw === "es" ? raw : DEFAULT_LANG;
}

/** Remember the choice; a browser that refuses storage keeps it for this visit. */
export function saveLang(lang: Lang, storage: LangStorage | null = defaultStorage()): void {
  if (storage === null) return;
  try {
    storage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // The page keeps the language in memory; nothing to report.
  }
}

const es = {
  // --- Shell -------------------------------------------------------------
  "app.title": "Natillera",
  "app.tagline": "El pozo vive en el contrato, no en una persona.",
  "app.controls.label": "Preferencias de la página",
  "app.controls.language": "Idioma",
  "app.controls.theme": "Tema",
  "lang.es": "Español",
  "lang.en": "English",
  "theme.system": "Como el sistema",
  "theme.light": "Claro",
  "theme.dark": "Oscuro",
  "app.footer":
    "Las lecturas y los envíos pasan por el proveedor compatible con Blockfrost configurado. La lógica del contrato es la de la librería off-chain: esta página solo la muestra.",
  "app.networkBadgeTitle": "Red configurada en VITE_CARDANO_NETWORK",
  "app.documentTitle": "Natillera — ahorro rotativo en Cardano",
  "reglamento.ratePlaceholder": "4.500",
  "reglamento.amountPlaceholder": "45.000",

  // --- Wallet ------------------------------------------------------------
  "wallet.heading": "Billetera",
  "wallet.blurb":
    "Una billetera CIP-30 en este navegador (Eternl, Lace, Nami). Solo de red de pruebas: la página arma para la red {network}.",
  "wallet.noneFound":
    "No hay ninguna billetera CIP-30 instalada. Instale Eternl, Lace o Nami y recargue la página.",
  "wallet.selectLabel": "Billetera instalada",
  "wallet.connect": "Conectar la billetera",
  "wallet.connecting": "Conectando…",
  "wallet.disconnect": "Desconectar",
  "wallet.connected": "Conectada:",
  "wallet.networkId": "(red {id}{demo})",
  "wallet.demoTag": " · firma de demostración",
  "wallet.demoWarning":
    "La firma de demostración firma con una llave guardada en la configuración de esta página, así que cualquiera que lea esta página puede usarla. Sirve solo para una demostración en testnet: un despliegue real debe usar una billetera CIP-30.",
  "wallet.demoUse": "Usar la firma de demostración",
  "wallet.demoConnecting": "Conectando…",
  "wallet.mainnetWarning":
    "Esta billetera está en mainnet (red 1) pero la página arma para {network}. Cambie la billetera a una red de pruebas, o cambie VITE_CARDANO_NETWORK en el .env de la raíz.",
  "wallet.pickFirst": "Elija primero una billetera instalada.",
  "wallet.connectFirst": "Conecte una billetera primero.",

  // --- Seed --------------------------------------------------------------
  "seed.heading": "Natillera",
  "seed.blurb":
    "Una natillera se identifica por el seed UTxO con el que se parametrizó su política de token de estado. Péguelo como txHash#índice.",
  "seed.storageNote":
    "El seed de una natillera creada en este navegador queda guardado aquí, por red; VITE_NATILLERA_SEED es el respaldo cuando no hay ninguno guardado.",
  "seed.label": "Seed UTxO",
  "seed.placeholder": "hash de transacción de 64 hex#índice del output",
  "seed.load": "Cargar el estado",
  "seed.reading": "Leyendo…",
  "seed.noneLoaded":
    "No hay ninguna natillera cargada. Pegue su seed UTxO arriba y pulse “Cargar el estado”.",
  "seed.readingState": "Leyendo el UTxO de estado…",
  "seed.recovered": "Recuperamos lo que llevaba escrito en este navegador.",

  // --- Actions -----------------------------------------------------------
  "actions.heading": "Acciones",
  "actions.blurb":
    "Cada acción arma la transacción con la librería off-chain, la firma con la billetera conectada y la envía por el proveedor.",
  "actions.label.contribute": "Aportar",
  "actions.label.collect": "Cobrar",
  "actions.label.reorder": "Reordenar",
  "actions.label.close": "Cerrar",
  "actions.label.create": "Crear",
  "actions.contribute": "Aportar {amount}",
  "actions.contribute.help":
    "Suma exactamente un aporte al pozo y registra a este socio como pagado en la ronda.",
  "actions.contribute.noWallet": "Conecte una billetera para aportar.",
  "actions.collect": "Cobrar el pozo",
  "actions.collect.help": "Paga {amount} a este socio y avanza la ronda.",
  "actions.collect.noWallet": "Conecte una billetera para cobrar el pozo.",
  "actions.collect.orderPending":
    "El orden de los turnos todavía no se sorteó: el contrato lo sortea cuando los {n} socios completan la primera ronda, cada uno con su compromiso. Hasta entonces no hay a quién pagarle.",
  "actions.collect.notTurn":
    "El turno es de {payee}, no suyo (esta billetera es {you}). Solo el socio al que le toca puede cobrar el pozo.",
  "actions.reorder": "Reordenar los turnos",
  "actions.reorder.help":
    "Reemplaza el orden de los turnos futuros. Los turnos que ya cobraron conservan su posición.",
  "actions.reorder.noWallet": "Conecte una billetera para reordenar los turnos.",
  "actions.reorder.notOrganizer":
    "Solo el organizador ({organizer}) puede reordenar los turnos; esta billetera es {you}.",
  "actions.reorder.orderLabel": "Nuevo orden de turnos",
  "actions.reorder.orderPlaceholder": "hash de llave de cada socio, separados por coma, en orden",
  "actions.reorder.orderMissing":
    "Escriba abajo el nuevo orden: el hash de llave de cada socio, separado por coma, en orden.",
  "actions.reorder.signersLabel":
    "Firmas de socios que usted puede aportar (el organizador se agrega solo)",
  "actions.reorder.signersPlaceholder": "hashes de llave de 56 hex, separados por coma",
  "actions.cancel": "Cancelar la ronda vencida",
  "actions.cancel.help":
    "Cuando el plazo de la ronda venció y no pagaron todos, cualquier socio que haya aportado puede cancelar: cada uno recupera su parte y el token de estado se quema. Nadie gana, nadie queda con la plata trabada.",
  "actions.cancel.noWallet": "Conecte una billetera: la cancelación la firma un socio que haya aportado.",
  "actions.label.cancel": "cancelar la ronda",
  "actions.close": "Cerrar la natillera",
  "actions.close.help":
    "Quema el token de estado y devuelve los {amount} restantes al organizador.",
  "actions.close.notFinished": "Se puede cerrar cuando todas las rondas se hayan pagado.",
  "actions.close.noWallet": "Conecte una billetera para cerrar la natillera.",
  "actions.needsSignature":
    "{label}: la transacción está armada pero todavía le falta la firma de {missing}. No se envió.",
  "actions.needsSignature.anotherKey": "otra llave",
  "actions.submitted": "{label} enviada: {hash}",
  "actions.failed": "{label} falló: {error}",

  // --- State -------------------------------------------------------------
  "state.heading": "Estado de la natillera",
  "state.blurb":
    "Leído del UTxO de estado en la dirección del validador. Todo lo que aparece aquí es público.",
  "state.organizer": "Organizador",
  "state.round": "Ronda",
  "state.roundFinished": "terminada",
  "state.roundOf": "{round} de {count}",
  "state.contribution": "Cuota",
  "state.contributionValue": "{amount} por socio, por ronda",
  "state.commission": "Comisión",
  "state.commissionThisRound": "({amount} esta ronda)",
  "state.whoseTurn": "A quién le toca",
  "state.none": "—",
  "state.collects": "Cobra esta ronda",
  "state.potOf": "de un pozo de {amount}",
  "state.pot": "Pozo en el validador",
  "state.paidThisRound": "Pagaron esta ronda",
  "state.paidCount": "{paid} de {count} socios",
  "state.membersCaption":
    "Los socios, su turno y — para esta ronda — quién pagó y quién cobró.",
  "state.col.turn": "Turno",
  "state.col.member": "Hash de llave del socio",
  "state.col.paid": "Pagó esta ronda",
  "state.col.collected": "Cobró",
  "state.tagYou": "usted",
  "state.tagOrganizer": "organizador",
  "state.turnOrder": "Orden de los turnos: {order}",
  "state.alert.ahead": "El plazo de esta ronda vence en {time}.",
  "state.alert.expired":
    "El plazo de esta ronda venció hace {time}. La ronda expiró: cualquier socio que haya aportado puede cancelarla y recuperar su aporte.",
  "state.alert.lessThanHour": "menos de una hora",

  // --- Create ------------------------------------------------------------
  "create.heading": "Crear una natillera",
  "create.blurb":
    "Acuña el token de estado one-shot a partir del seed UTxO de arriba, así que el seed es la identidad de la natillera: todos los demás la direccionan con el mismo seed. El organizador es la llave de pago de la billetera conectada. Al menos tres socios.",
  "create.rosterEmpty":
    "La lista de socios está vacía: pegue las llaves abajo, o llene la lista en el reglamento.",
  "create.rosterReady":
    "{withKey} de {total} socios de la lista {verb} llave. Una natillera necesita al menos {min} socios con llave; los demás quedan como socios del libro.",
  "create.rosterHas": "tiene",
  "create.rosterHave": "tienen",
  "create.useBookKeys": "Usar las llaves del libro ({count})",
  "create.bookOrder": "Orden de los turnos en el libro: {order}",
  "create.what.members": "Socios",
  "create.what.order": "Orden de los turnos",
  "create.membersLabel": "Socios — hashes de llave de verificación de 56 hex",
  "create.membersPlaceholder": "uno por línea, o separados por coma",
  "create.expected": "El reglamento prevé {expected} socio(s).",
  "create.keysNote":
    "Las llaves no se pueden inventar: se pegan aquí o se toman de la lista cuando la lista ya las tiene.",
  "create.countMismatch":
    " Hay {found} clave(s) pegada(s) y el reglamento prevé {expected}. No bloquea la creación; ajuste el reglamento o la lista.",
  "create.orderLabel": "Orden de los turnos (opcional — vacío usa el orden de la lista)",
  "create.orderPlaceholder": "cada socio exactamente una vez, en el orden de los turnos",
  "create.contributionLabel": "Cuota por socio, por ronda (ADA)",
  "create.commissionLabel": "Comisión del organizador (%)",
  "create.commissionCap":
    "La comisión está limitada en la cadena a {percent}% del pozo de la ronda. La cuota y la comisión abren con lo que dice el reglamento; aquí se pueden cambiar para esta natillera.",
  "create.submit": "Crear la natillera",
  "create.help":
    "Arma, firma y envía la transacción con la billetera conectada. El seed se guarda y la natillera se da por creada solo cuando su estado ya se puede leer en la cadena.",
  "create.noWallet":
    "Conecte una billetera para crear la natillera: la creación se firma con esa billetera.",
  "create.noSeed":
    "Pegue el seed UTxO arriba: la natillera se crea gastando ese UTxO, así que es lo que la identifica. Si la billetera no lo tiene, la creación se detiene antes de armar nada.",
  "create.failed": "No pudimos crear la natillera: {error}",

  // --- Chain / contract --------------------------------------------------
  "chain.readMissing":
    "No hay ninguna natillera con ese seed UTxO: o no se ha creado todavía, o el seed está mal escrito. Revise el seed y vuelva a intentar.",
  "chain.readClosed":
    "Esta natillera está cerrada: su token de estado se quemó y no queda nada por hacer.",
  "chain.prepareFailed": "No pudimos preparar los validadores: {error}",
  "chain.readFailed":
    "No pudimos leer la cadena, así que no sabemos cómo va esta natillera. Revise la red y el proveedor: {error}",
  "chain.stateFailed": "No pudimos leer el estado de esta natillera: {error}",
  "chain.noPaymentKey": "La dirección {address} de la billetera no tiene hash de llave de pago.",
  "chain.readOnly":
    "Esta sesión es de solo lectura: conecte una billetera antes de armar una transacción.",
  "contract.prefix": "Del contrato: {message}",
  "chainBook.heading": "Qué queda en la cadena y qué queda en el libro",
  "chainBook.blurb":
    "La cadena hace cumplir tres parámetros del reglamento. Todo lo demás vive en este navegador y la cadena no lo lee ni lo puede hacer cumplir.",
  "chainBook.chainTitle": "En la cadena (lo verifica el contrato)",
  "chainBook.chainMembers":
    "Socios — las llaves members: quién está y quién puede firmar. Sin llave no hay voto ni turno en la cadena.",
  "chainBook.chainContribution":
    "Cuota — contribution: lo que aporta cada socio en cada ronda. Debe ser mayor que cero.",
  "chainBook.chainCommission":
    "Comisión del organizador — commission_bps: con tope de 10% del pozo, fija desde la creación.",
  "chainBook.bookTitle": "En el libro (este navegador, este reglamento)",
  "chainBook.bookParams":
    "Los otros 21 parámetros: mora, préstamos, tasas, fechas, reparto, modalidad y días de gracia.",
  "chainBook.bookNames":
    "Los nombres, cédulas y teléfonos de los socios, y la tasa de cambio que ustedes declaran.",
  "chainBook.bookEnforce":
    "Si algo del libro se incumple, se arregla entre ustedes: el contrato no lo mira.",
  "chainBook.orderNote":
    "El orden de los turnos también va en la cadena, en el dato del contrato: es la única regla de turno que el contrato verifica en cada cobro.",

  // --- Settings del protocolo (contracts-library) ------------------------
  "settings.heading": "Settings del protocolo",
  "settings.blurb":
    "La pausa del protocolo vive en la instancia de Settings de contracts-library: el validador de esta natillera la lee antes de pagar un cobro. Esta página busca esa instancia en la cadena por su token y le muestra lo que dice.",
  "settings.paused":
    "El club está en pausa: los aportes y la cancelación siguen funcionando; cobrar no se puede.",
  "settings.missing":
    "No encontramos la instancia de Settings en esta red. Sin ella el contrato no sabe si el club está en pausa ni puede cobrar: revise VITE_SETTINGS_POLICY, VITE_SETTINGS_TOKEN_NAME y VITE_SETTINGS_ADDRESS en el .env de la raíz.",
  "settings.failed":
    "No pudimos leer la instancia de Settings en esta red: {error}",
  "settings.status": "Instancia de Settings: {state}",
  "settings.statePaused": "en pausa",
  "settings.stateActive": "sin pausa",

  // --- Config ------------------------------------------------------------
  "config.badNetwork":
    'VITE_CARDANO_NETWORK="{found}" no es una red conocida. Use una de {names}; mientras tanto se arma para "{network}".',
  "config.noProvider":
    "No hay proveedor de lectura configurado: las lecturas fallarán hasta que el .env de la raíz defina VITE_PROVIDER_URL (una URL base compatible con Blockfrost) o VITE_DEMETER_API_KEY (una llave de recurso de Demeter), o VITE_PROVIDER_PROXY (un proxy que firma la llamada). Reinicie `just frontend` después de editar el .env.",
  "config.noProviderThrow":
    "No hay proveedor de lectura configurado. Ponga VITE_PROVIDER_URL, VITE_PROVIDER_PROXY o VITE_DEMETER_API_KEY en el .env de la raíz y reinicie `just frontend`.",
  "config.settingsPolicy":
    'VITE_SETTINGS_POLICY="{found}" no es un policy id de 56 caracteres hex. Use el policy id de la instancia de Settings de su red, o deje la variable vacía para usar la instancia de este despliegue.',

  // --- Rulebook: schema labels, groups, units, options -------------------
  "group.grupo.label": "Grupo — socios y roles",
  "group.plata.label": "Plata — cuota, frecuencia y modalidad",
  "group.mora.label": "Mora — multa y días de gracia",
  "group.prestamos.label": "Préstamos — habilitado, límite, tasa y externos",
  "group.cierre.label": "Cierre — liquidación y retiro anticipado",
  "group.grupo.step": "Socios",
  "group.plata.step": "Cuota y pozo",
  "group.mora.step": "Mora",
  "group.prestamos.step": "Préstamos",
  "group.cierre.step": "Cierre",
  "group.review.step": "Revisión",
  "group.review.title": "Revisión — así queda su natillera",

  "unit.socios": "socios",
  "unit.cop": "COP",
  "unit.dia": "día",
  "unit.dias": "días",
  "unit.hora": "hora",
  "unit.horas": "horas",
  "unit.meses": "meses",
  "unit.percent": "%",
  "common.yes": "Sí",
  "common.no": "No",

  "option.administrador": "Administrador",
  "option.tesorero": "Tesorero",
  "option.asamblea": "Asamblea",
  "option.semanal": "Semanal",
  "option.quincenal": "Quincenal",
  "option.mensual": "Mensual",
  "option.rotativa": "Rotativa (turnos)",
  "option.ahorro_devolucion": "Ahorro con devolución",
  "option.ahorro": "Hasta el ahorro",
  "option.doble_ahorro": "Hasta el doble del ahorro",
  "option.monto_fijo": "Un monto fijo",
  "option.equitativo": "Equitativo entre los que cumplieron",
  "option.proporcional_ahorro": "Proporcional al ahorro",

  "field.socios.label": "Número de socios",
  "field.socios.help":
    "Cuántas personas forman la natillera. El contrato exige al menos 3; pasado 20 el reglamento habla de captación masiva.",
  "field.quienApruebaPrestamos.label": "Quién aprueba los préstamos",
  "field.quienApruebaPrestamos.help":
    "Elija quién autoriza un préstamo: el administrador, el tesorero o la asamblea completa. Así nadie presta la plata del pozo por su cuenta.",
  "field.revisorActivo.label": "¿Hay un revisor que audita?",
  "field.revisorActivo.help": "Un socio que ve todos los movimientos y no maneja plata.",
  "field.cuota.label": "Cuota por socio, por ronda",
  "field.cuota.help":
    "Lo que aporta cada socio en cada ronda: es la base de todo el pozo, así que debe ser mayor que cero. La escribe en pesos y se guarda en lovelace, la unidad de la cadena.",
  "field.frecuencia.label": "Frecuencia de pago",
  "field.frecuencia.help":
    "Cada cuánto se paga la cuota. Es calendario del grupo, no una regla de la cadena.",
  "field.diaDePago.label": "Día de pago",
  "field.diaDePago.help":
    "Día del mes en que vence la cuota (1 a 31): el día en que la familia se reúne o consigna.",
  "field.modalidad.label": "Modalidad",
  "field.modalidad.help":
    "Rotativa es la que corre en la cadena: cada ronda un socio se lleva el pozo. Ahorro con devolución todavía no está en la cadena; queda como libro contable.",
  "field.comisionBps.label": "Comisión del organizador",
  "field.comisionBps.help":
    "Porcentaje del pozo que se lleva quien organiza. La cadena la limita a 10% (1000 puntos básicos) y queda fija al crear la natillera.",
  "field.permiteAportesExtraordinarios.label": "¿Se permiten aportes extraordinarios?",
  "field.permiteAportesExtraordinarios.help":
    "Ahorro voluntario aparte de la cuota: se registra aparte y entra en la liquidación, sin voto adicional.",
  "field.recaudoExtraPublico.label": "¿El recaudo extra se abre al público?",
  "field.recaudoExtraPublico.help":
    "Rifas, bingos o ventas por fuera del grupo. Se registran aparte de las cuotas.",
  "field.multaPorDia.label": "Multa por día de mora",
  "field.multaPorDia.help":
    "Monto fijo por cada día de atraso, en pesos. Cero significa que la mora no tiene multa fija.",
  "field.multaPorcentajeCuota.label": "Multa como porcentaje de la cuota",
  "field.multaPorcentajeCuota.help":
    "La otra forma de cobrar la mora: un porcentaje de la cuota. Deje en cero la que no use, para que la familia sepa cuál aplica.",
  "field.diasDeGracia.label": "Días de gracia",
  "field.diasDeGracia.help":
    "Días que pasan después del vencimiento antes de cobrar la mora.",
  "field.prestamosHabilitados.label": "¿El reglamento permite préstamos?",
  "field.prestamosHabilitados.help":
    "Si está apagado, el fondo solo se reparte en turnos y no se presta.",
  "field.limitePrestamo.label": "Límite del préstamo",
  "field.limitePrestamo.help":
    "Hasta cuánto puede pedir un socio: hasta su ahorro, hasta el doble, o un monto fijo que apruebe la asamblea.",
  "field.limiteFijo.label": "Monto fijo del límite",
  "field.limiteFijo.help":
    "Solo aplica cuando el límite es un monto fijo, en pesos. Déjelo en cero cuando no aplique.",
  "field.tasaInteresMensual.label": "Tasa de interés mensual",
  "field.tasaInteresMensual.help":
    "La tasa que cobra la natillera por un préstamo. La usura la certifica la Superfinanciera cada mes y esta app no la conoce: se compara contra la que escriba abajo.",
  "field.tasaUsuraReferencia.label": "Tasa de usura vigente que declara el grupo",
  "field.tasaUsuraReferencia.help":
    "Escríbala usted: cambia cada mes y la app no la conoce. Con este número el reglamento le avisa si la tasa de interés se pasa.",
  "field.prestamosAExternosConFiador.label": "¿Se presta a externos con fiador?",
  "field.prestamosAExternosConFiador.help":
    "Un préstamo a alguien que no es socio, siempre con un socio que responda.",
  "field.plazoMeses.label": "Plazo máximo",
  "field.plazoMeses.help":
    "Meses que tiene un socio para pagar un préstamo, contados desde que lo recibe.",
  "field.fechaInicio.label": "Inicio del ciclo",
  "field.fechaInicio.help":
    "Primer día de la natillera, en formato AAAA-MM-DD (por ejemplo 2026-02-01).",
  "field.fechaCierre.label": "Fecha de liquidación",
  "field.fechaCierre.help":
    "El día del cierre y reparto del pozo, en formato AAAA-MM-DD. Después de esa fecha cada socio queda con su paz y salvo.",
  "field.repartoUtilidades.label": "Reparto de utilidades",
  "field.repartoUtilidades.help":
    "Cómo se reparte lo que sobra al cerrar: por partes iguales entre quienes cumplieron, o en proporción a lo que cada uno ahorró.",
  "field.permiteRetiroAnticipado.label": "¿Se permite el retiro anticipado?",
  "field.permiteRetiroAnticipado.help":
    "Derecho al capital ahorrado, sin utilidades ni intereses, y con paz y salvo del deudor si el socio es fiador.",

  // --- Rulebook: validation ---------------------------------------------
  "rule.missing": "{label}: falta el valor.",
  "rule.amount.number": "{label}: escriba un monto en pesos, sin decimales.",
  "rule.amount.negative": "{label}: un monto no puede ser negativo.",
  "rule.percent.number":
    "{label}: escriba un porcentaje con máximo dos decimales (por ejemplo 2,5).",
  "rule.percent.range": "{label}: debe quedar entre 0% y {max}: más que eso no cabe en el reglamento.",
  "rule.integer.number": "{label}: escriba un número entero, sin signos ni decimales.",
  "rule.integer.min": "{label}: debe ser {min} o más.",
  "rule.integer.max": "{label}: debe ser {max} o menos.",
  "rule.date.invalid":
    "{label}: escriba una fecha real en formato AAAA-MM-DD (por ejemplo 2026-02-01).",
  "rule.select.invalid": "{label}: elija una de estas opciones: {options}.",
  "rule.boolean.invalid": "{label}: responda sí o no.",
  "rule.text.empty": "{label}: no puede quedar vacío.",
  "rule.cuota.positive": "La cuota debe ser mayor que cero: es la base de todo el pozo.",
  "rule.socios.min":
    "La natillera necesita al menos 3 socios: con menos no hay turnos que repartir.",
  "warn.socios.many":
    "Más de 20 socios: el reglamento habla de captación masiva. Si el grupo se abre a desconocidos, conviene revisarlo con un contador o un abogado.",
  "warn.modalidad.ahorro":
    "La modalidad de ahorro con devolución no está en la cadena: hoy la cadena solo hace natillera rotativa. El reglamento queda como libro contable.",
  "warn.recaudo.public":
    "Una rifa o bingo abierto al público puede requerir permiso de Coljuegos. Registre ese recaudo aparte de las cuotas.",
  "warn.multa.greater":
    "La mora por día cuesta más que la cuota: confirme que la asamblea lo aprobó.",
  "warn.multa.both":
    "El reglamento multa por día o como porcentaje de la cuota, no las dos: confirme cuál aplica y deje la otra en cero.",
  "warn.gracia.many":
    "Más de 30 días de gracia: un socio podría pasar más de un mes sin aportar al pozo.",
  "warn.usura.missing":
    "No ha escrito la tasa de usura vigente. La app no la conoce ni la inventa: escríbala para poder avisarle si la tasa de interés se pasa.",
  "warn.tasa.over":
    "La tasa mensual ({rate}) supera la usura que usted declaró ({usury}). La usura la certifica la Superfinanciera cada mes: confírmela antes de prestar.",
  "warn.fecha.order":
    "La fecha de liquidación es anterior al inicio de la natillera: el pozo quedaría cerrado antes de empezar.",
  "rule.unknownParameter": '"{key}" no es un parámetro del reglamento; se ignoró.',

  // --- Rulebook: persistence and import ---------------------------------
  "reglamento.storageUnavailable":
    "Este navegador no expone localStorage: el reglamento no se puede guardar aquí.",
  "reglamento.loadStorage": "No pude leer el reglamento guardado: {error}",
  "reglamento.loadIgnored":
    "Se ignoraron {count} valor(es) inválido(s): {fields}.",
  "reglamento.loadCorrupt":
    "No pude leer el reglamento guardado en este navegador y usé los valores por defecto: {error}",
  "reglamento.notJson":
    "El archivo importado no es JSON válido: revisá que sea el archivo que exportó la app, sin cortarlo ni pegarlo a medias.",
  "reglamento.notReglamento":
    'El archivo importado no es un reglamento: debe ser un objeto JSON con la clave "reglamento".',
  "reglamento.wrongFormat":
    'El formato del archivo es "{found}", no "{expected}". Importa un reglamento exportado por esta app.',
  "reglamento.wrongVersion":
    "La versión del archivo es {found} y esta app lee la {expected}.",
  "reglamento.noBody":
    'El archivo no trae el reglamento: falta la clave "reglamento" con los parámetros.',

  // --- Rulebook: summary and panel --------------------------------------
  "reglamento.summaryHeading": "Reglamento",
  "reglamento.summaryBlurb":
    "El reglamento de la natillera, guardado en este navegador. No vive en la cadena: la cadena solo lleva socios, cuota, comisión y orden de turnos.",
  "reglamento.errorOne": "Hay un valor que la cadena no puede aceptar.",
  "reglamento.errorMany": "Hay {count} valores que la cadena no puede aceptar.",
  "reglamento.errorBlocks": "El reglamento no se guarda hasta corregirlos.",
  "reglamento.warningsTitle": "Advertencias — legales o prudenciales. No impiden guardar:",
  "reglamento.fill": "Llenar el reglamento",
  "reglamento.heading": "Reglamento de la natillera",
  "reglamento.blurb":
    "Cinco pasos cortos y una revisión final. Puede devolverse cuando quiera: nada de lo que escriba se pierde.",
  "reglamento.stepCounter": "Paso {step} de {total}",
  "reglamento.minutes.zero": "últimos toques",
  "reglamento.minutes.one": "falta 1 minuto",
  "reglamento.minutes.many": "faltan {minutes} minutos",
  "reglamento.stepsLabel": "Pasos del reglamento",
  "reglamento.stepTitle": "{step}. {title}",
  "reglamento.stepBlurb":
    "{group}. Este paso toma unos {minutes} minutos. Escriba lo que sepa; puede volver.",
  "reglamento.reviewBlurb":
    "Lea esto en voz alta: si suena a la natillera que quiere, guárdela.",
  "reglamento.imported": "Reglamento importado.",
  "reglamento.importedAll": " Todos sus valores se aceptaron.",
  "reglamento.importedIgnored": " Se ignoraron {count} valor(es):",
  "reglamento.rateLabel": "Tasa de cambio: pesos por 1 ADA",
  "reglamento.rateEmpty":
    "Escríbala usted: la tasa cambia y esta app no la inventa. Con ella pasamos sus pesos a ADA, que es lo que guarda la cadena.",
  "reglamento.rateSet": "Con 1 ADA a {rate} pesos, así se ven los montos de este paso.",
  "reglamento.previous": "Anterior",
  "reglamento.next": "Siguiente",
  "reglamento.save": "Guardar el reglamento",
  "reglamento.close": "Cerrar",
  "reglamento.autosave":
    "Se guarda solo mientras escribe: no hay botón que se pueda olvidar.",
  "reglamento.blocked":
    "Hay valores que la cadena no puede aceptar. Se marcan en rojo en su paso; las advertencias no impiden guardar.",
  "reglamento.savedWithMembers":
    "Reglamento guardado en este navegador, con {count} socios en la lista.",
  "reglamento.saved": "Reglamento guardado en este navegador.",
  "reglamento.saveFailed": "No se pudo guardar: {error}",
  "reglamento.exported": "Reglamento exportado como reglamento-natillera.json.",
  "reglamento.tools": "Más opciones del reglamento",
  "reglamento.export": "Exportar JSON",
  "reglamento.importFile": "Importar archivo JSON",
  "reglamento.reset": "Volver a los valores por defecto",
  "reglamento.pasteLabel": "O pegue aquí un reglamento exportado",
  "reglamento.pastePlaceholder": '{"format":"natillera-reglamento","version":1,"reglamento":{…}}',
  "reglamento.importText": "Importar desde el texto",
  "reglamento.draftSaved": "Borrador guardado en este navegador · {time}",
  "reglamento.draftFailed": "No se pudo guardar el borrador: {error}",
  "reglamento.errorPrefix": "Corregir",
  "reglamento.reviewPrefix": "Revisar",
  "reglamento.reviewErrors": "Falta corregir {count} antes de guardar:",
  "reglamento.reviewErrorOne": "un valor",
  "reglamento.reviewErrorMany": "{count} valores",
  "reglamento.reviewWarnings":
    "Advertencias — legales o prudenciales. No impiden guardar; decida usted si las acepta:",
  "reglamento.reviewNoWarnings":
    "Sin advertencias: el reglamento está completo y es posible.",
  "reglamento.reviewFooter":
    "La cuota se paga {frequency}; la cadena guarda la cuota y la comisión, y el resto es el acuerdo del grupo.",
  "reglamento.rateHint": "Guardado: {amount}. Escriba la tasa de cambio para verlo y editarlo en pesos.",
  "reglamento.rateFirst":
    "Escriba primero la tasa de cambio (pesos por 1 ADA): sin ella no se puede pasar esta cifra a ADA.",
  "reglamento.amountTooBig": "{label}: el monto es demasiado grande para la cadena.",
  "reglamento.parsePercent": "{label}: escriba un porcentaje, por ejemplo 2,5.",
  "reglamento.parseInteger": "{label}: escriba un número entero.",
  "reglamento.parseIntegerDigits": "{label}: escriba un número entero, sin signos ni decimales.",

  // --- Review screen -----------------------------------------------------
  "review.socios": "Socios",
  "review.cuota": "Cuota por socio, por ronda",
  "review.pozo": "Pozo de cada ronda",
  "review.frequency": "Cada cuánto se paga",
  "review.frequencyValue": "{frequency}, día {day} de cada mes",
  "review.turn": "Turno",
  "review.turnValue": "{modality}: un socio se lleva el pozo por ronda",
  "review.mora": "Mora",
  "review.moraFixed": "{amount} por cada día de atraso, después de {days} día(s) de gracia",
  "review.moraPercent": "{percent} de la cuota, después de {days} día(s) de gracia",
  "review.moraNone": "Sin multa por mora",
  "review.commission": "Comisión del organizador",
  "review.commissionValue": "{value} del pozo",
  "review.loans": "Préstamos",
  "review.loanYes": "Sí: {limit}, a {rate}",
  "review.loanNoInterest": "sin interés",
  "review.loanRate": "{rate} mensual",
  "review.loanNo": "No: el pozo solo se reparte por turnos",
  "review.usury": "Tasa de usura que usted declaró",
  "review.cycle": "Ciclo",
  "review.cycleValue": "Del {start} al {end}",
  "review.sharing": "Reparto de utilidades",
  "review.early": "Retiro anticipado",
  "review.earlyYes": "Sí, con paz y salvo del deudor si el socio es fiador",
  "review.earlyNo": "No se permite",
  "review.rate": "Tasa de cambio usada",
  "review.rateNone": "Sin tasa: los montos se leen en ADA",
  "review.rateValue": "1 ADA = {rate} pesos",
  "review.pesos": "pesos",
  "reglamento.lovelace": "lovelace",

  // --- Roster capture ----------------------------------------------------
  "roster.pasteLabel": "Pegue la lista de socios",
  "roster.placeholder":
    "Un nombre por línea, o Nombre, cédula, teléfono, llave\nAna Gómez, 12345678, 3001234567, 4f6b… (56 hex)\nBeto Ruiz; 87654321; 3109876543",
  "roster.help":
    "Sirve lo que ya tiene: una línea por persona, o las columnas separadas por coma, punto y coma o tabulación (así se pega desde Excel o WhatsApp). La cuarta columna es la llave del socio: 56 caracteres hexadecimales. Un socio sin llave queda como socio del libro y no puede usarse en la cadena.",
  "roster.read": "Leer la lista",
  "roster.addOne": "Agregar 1 socio",
  "roster.addMany": "Agregar {count} socios",
  "roster.discard": "Descartar el texto",
  "roster.emptyPaste": "No se leyó ningún socio: revise que cada línea tenga un nombre.",
  "roster.readyOne": "1 socio listo para agregar",
  "roster.readyMany": "{count} socios listos para agregar",
  "roster.readyBroken": "; {count} con algo por corregir.",
  "roster.previewCaption": "Lo que se entendió de su lista",
  "roster.col.line": "Línea",
  "roster.col.name": "Nombre",
  "roster.col.cedula": "Cédula",
  "roster.col.phone": "Teléfono",
  "roster.col.key": "Llave (56 hex)",
  "roster.col.status": "Estado",
  "roster.col.order": "Orden",
  "roster.aria.name": "Nombre de la línea {line}",
  "roster.aria.cedula": "Cédula de la línea {line}",
  "roster.aria.phone": "Teléfono de la línea {line}",
  "roster.aria.key": "Llave de la línea {line}",
  "roster.ready": "Listo",
  "roster.remove": "Quitar",
  "roster.listTitle": "Socios en la lista: {total}",
  "roster.listKeys": "con llave: {withKey}",
  "roster.draw": "Previsualizar el orden de los turnos",
  "roster.drawNote":
    "Solo entran al sorteo los socios con llave: el orden de los turnos es una regla que el contrato sí verifica.",
  "roster.drawn": "Orden de la vista previa: {order}",
  "roster.noMembers":
    "Todavía no hay socios. Pegue la lista o escriba el número abajo.",
  "roster.noKey": "Sin llave (socio del libro)",
  "roster.addedOne": "Se agregó 1 socio a la lista.",
  "roster.addedMany": "Se agregaron {count} socios a la lista.",
  "roster.drawNone":
    "No hay ningún socio con llave en la lista: sin llaves no hay turnos que sortear. Pegue las llaves en la cuarta columna.",
  "roster.drawShort":
    "Sorteamos {drawn} socio(s) con llave. Una natillera necesita al menos {min} socios con llave.",
  "roster.drawSaved":
    "Orden de la vista previa guardado en la lista. El orden real lo sortea el contrato cuando los socios completan la primera ronda, cada uno con su compromiso: eso queda en la cadena y cualquiera puede recalcularlo.",
  "roster.optional": "opcional",

  // --- Members (parser) --------------------------------------------------
  "members.problem.name": "Falta el nombre: es lo único obligatorio de cada socio.",
  "members.problem.nameLong":
    "El nombre ocupa {length} caracteres y el máximo es {max}: escriba el nombre como lo llama la familia.",
  "members.problem.cedula":
    "La cédula de {name} debe ser solo números, entre 5 y 15 dígitos (puede dejarla vacía).",
  "members.problem.phone":
    "El teléfono de {name} debe tener entre 7 y 15 dígitos; puede dejarlo vacío.",
  "members.problem.key":
    "La llave de {name} debe ser un key hash de 56 caracteres hexadecimales (28 bytes), sin prefijo. Si todavía no la tiene, deje la cuarta columna vacía: queda como socio del libro.",
  "members.problem.repeated":
    "Ya hay un socio llamado {name}: un nombre repetido no se distingue a la hora del turno.",
  "members.problem.extraColumns":
    "Sobran columnas: use Nombre, cédula, teléfono, llave — en ese orden y separados por coma, punto y coma o tabulación.",
  "members.noCrypto":
    "Este navegador no ofrece crypto.getRandomValues, que es de donde sale el sorteo. Actualice el navegador para poder sortear los turnos.",
  "members.drawRange": "No se puede sortear un número menor que {upper}.",

  // --- Format and money --------------------------------------------------
  "format.ada.empty": "Escriba el aporte en ADA, por ejemplo 10.",
  "format.ada.invalid":
    '"{text}" no es un monto en ADA. Use dígitos con máximo 6 decimales, por ejemplo 10 o 2.5.',
  "format.percent.invalid":
    '"{text}" no es un porcentaje. Use dígitos con máximo 2 decimales, por ejemplo 0 o 2.5.',
  "format.keylist.invalid":
    '{what}: "{value}" no es un hash de llave de verificación. Cada uno son 56 caracteres hexadecimales (28 bytes), sin prefijo.',
  "format.seed.invalid":
    '"{text}" no es una referencia de seed UTxO. Use el hash de la transacción y el índice del output como <64 caracteres hex>#<índice>, por ejemplo 3f2a…c1#0.',
  "format.seed.index": '"{index}" no es un índice de output válido para el seed UTxO.',
  "format.pesos": "pesos",
  "money.cop.cents":
    '"{text}" no sirve como monto en pesos: escriba pesos completos, sin decimales (por ejemplo 45.000).',
  "money.cop.invalid":
    '"{text}" no es un monto en pesos: escriba solo números, por ejemplo 45.000.',
  "money.rate.format":
    "La tasa de cambio es cuántos pesos vale 1 ADA (por ejemplo 4.500). Escríbala como un número entero de pesos.",
  "money.rate.required":
    "La tasa de cambio es cuántos pesos vale 1 ADA (por ejemplo 4.500). Escríbala: la app no la inventa.",
  "money.rate.missing":
    "No hay tasa de cambio: son los pesos por 1 ADA, y hace falta para pasar la cuota a ADA.",
  "money.rate.missingDisplay":
    "No hay tasa de cambio: son los pesos por 1 ADA, y hace falta para mostrar los montos en pesos.",
  "money.cop.negative": "Un monto en pesos no puede ser negativo.",

  // --- Create flow messages ---------------------------------------------
  "create.flow.noSeed":
    "Falta el seed UTxO. Pegue el hash de la transacción y el índice del output (`<64 hex>#<índice>`): es lo que identifica la natillera que va a crear.",
  "create.flow.badSeed": "El seed UTxO «{seed}» no sirve: {reason}",
  "create.flow.noWallet":
    "Conecte una billetera: la natillera se crea con la llave de esa billetera.",
  "create.flow.foreignSeed":
    "El seed UTxO {seed} no está en la billetera conectada. La creación gasta ese UTxO, así que tiene que ser uno que esta billetera pueda gastar: revise el seed o conecte la billetera que lo tiene.",
  "create.flow.unsigned":
    "La transacción se armó pero no quedó firmada, así que no se envió y la natillera no se creó. No se guardó ningún seed.",
  "create.flow.noHash":
    "El envío no devolvió el hash de la transacción, así que no podemos afirmar que la natillera exista. No se guardó ningún seed.",
  "create.flow.unconfirmed":
    "La transacción {hash} se envió, pero la natillera todavía no se puede leer con el seed {seed}: {reason} No se guardó ningún seed. Cuando la transacción aparezca en la cadena, pegue el seed y cargue el estado.",
  "create.flow.created":
    "Natillera creada: la transacción {hash} se envió y el estado ya se lee con el seed que guardamos en este navegador.",

  // --- Demo signer -------------------------------------------------------
  "demo.refusalMainnet":
    "La firma de demostración se niega a trabajar en mainnet: la llave está guardada en la configuración de esta página, así que cualquiera que la lea puede gastar, y un error aquí cuesta dinero real. Use una billetera CIP-30 en mainnet.",
  "demo.noMnemonic":
    "La firma de demostración necesita las palabras de VITE_DEMO_MNEMONIC en la configuración; no hay ninguna.",
  "demo.productionRefused":
    "VITE_DEMO_MNEMONIC está definida y esto es una compilación de producción. La firma de demostración es una llave privada compilada en el bundle: cualquiera que abra la página puede gastar con ella, así que no debe existir en producción. Quite VITE_DEMO_MNEMONIC del .env y vuelva a compilar; para una demostración use `npm run dev`.",

  // --- Audit log ---------------------------------------------------------
  "audit.heading": "Registro de acciones",
  "audit.blurb":
    "Todo lo que se hizo desde este navegador, en orden y sin editar. Es un libro, no una cadena: cualquiera con acceso a este navegador puede leerlo y nadie fuera de él lo verifica.",
  "audit.empty": "Todavía no hay acciones registradas en este navegador.",
  "audit.col.when": "Cuándo",
  "audit.col.who": "Quién",
  "audit.col.what": "Qué",
  "audit.col.why": "Por qué / con qué",
  "audit.export": "Exportar el registro",
  "audit.anonymous": "sin billetera",
  "audit.action.rulebookSave": "Guardó el reglamento",
  "audit.action.seedLoad": "Cargó un estado",
  "audit.action.create": "Creó la natillera",
  "audit.action.contribute": "Aportó",
  "audit.action.collect": "Cobró",
  "audit.action.reorder": "Reordenó los turnos",
  "audit.action.close": "Cerró la natillera",
  "audit.action.share": "Cargó un enlace compartido",
  "audit.detail.save": "{count} socios en la lista",
  "audit.detail.loaded": "Seed {seed}",
  "audit.detail.loadFailed": "Seed {seed}: {reason}",
  "audit.detail.action": "Ronda {round}, seed {seed}",
  "audit.detail.failed": "Ronda {round}: {reason}",
  "audit.detail.share": "{members} socios, {rejected} valor(es) rechazado(s)",

  // --- Share link --------------------------------------------------------
  "share.button": "Copiar enlace para compartir",
  "share.copied": "Enlace copiado. Compártalo por WhatsApp: la familia abre el mismo reglamento y la misma lista.",
  "share.copyFailed": "No se pudo copiar solo. Copie el enlace de la caja de abajo y envíelo.",
  "share.label": "Enlace para compartir (reglamento y lista en el fragmento)",
  "share.loadLabel": "O pegue un enlace compartido para cargarlo",
  "share.loadButton": "Cargar el enlace",
  "share.loaded": "Enlace cargado: {members} socios y el reglamento.",
  "share.rejected": " Se rechazaron {count} valor(es):",
  "share.hashBanner":
    "Este enlace trae un reglamento y una lista de socios compartidos.",
  "share.hashApply": "Aplicar el reglamento compartido",
  "share.hashDismiss": "Descartar",
  "share.invalid":
    "El enlace no trae un reglamento compartido válido: {error}",
  "share.notShare": "El texto no es un enlace de natillera.",
  "share.badBase64": "El fragmento del enlace no se puede leer.",
  "share.badDocument": "El enlace no trae un documento de natillera.",
  "share.memberProblem": "Socio de la línea {line}: {problem}",
} as const;

/** Every user-facing key. A component naming any other key does not compile. */
export type MessageKey = keyof typeof es;

const en: Record<MessageKey, string> = {
  // --- Shell -------------------------------------------------------------
  "app.title": "Natillera",
  "app.tagline": "The pot lives in the contract, not with a person.",
  "app.controls.label": "Page preferences",
  "app.controls.language": "Language",
  "app.controls.theme": "Theme",
  "lang.es": "Español",
  "lang.en": "English",
  "theme.system": "Follow the system",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "app.footer":
    "Reads and submissions go through the configured Blockfrost-compatible provider. Contract logic is the off-chain library's — this page only renders it.",
  "app.networkBadgeTitle": "Network configured in VITE_CARDANO_NETWORK",
  "app.documentTitle": "Natillera — rotating savings club on Cardano",
  "reglamento.ratePlaceholder": "4.500",
  "reglamento.amountPlaceholder": "45.000",

  // --- Wallet ------------------------------------------------------------
  "wallet.heading": "Wallet",
  "wallet.blurb":
    "A CIP-30 wallet in this browser (Eternl, Lace, Nami). Testnet wallets only: the app builds for {network}.",
  "wallet.noneFound":
    "No CIP-30 wallet found. Install Eternl, Lace or Nami, then reload this page.",
  "wallet.selectLabel": "Installed wallet",
  "wallet.connect": "Connect wallet",
  "wallet.connecting": "Connecting…",
  "wallet.disconnect": "Disconnect",
  "wallet.connected": "Connected:",
  "wallet.networkId": "(network {id}{demo})",
  "wallet.demoTag": " · demo signer",
  "wallet.demoWarning":
    "The demo signer signs with a key kept in this page's configuration, so anyone who reads this page can use it. It is only for a testnet demo: a real deployment must use a CIP-30 wallet.",
  "wallet.demoUse": "Use the demo signer",
  "wallet.demoConnecting": "Connecting…",
  "wallet.mainnetWarning":
    "This wallet is on mainnet (network id 1) but the app builds for {network}. Switch the wallet to a testnet, or change VITE_CARDANO_NETWORK in the root .env.",
  "wallet.pickFirst": "Pick an installed wallet first.",
  "wallet.connectFirst": "Connect a wallet first.",

  // --- Seed --------------------------------------------------------------
  "seed.heading": "Natillera",
  "seed.blurb":
    "A natillera is identified by the seed UTxO its state-token policy was parameterised with. Paste it as txHash#index.",
  "seed.storageNote":
    "The seed of a natillera created in this browser is remembered here, per network; VITE_NATILLERA_SEED is the fallback when none is stored.",
  "seed.label": "Seed UTxO",
  "seed.placeholder": "64-hex transaction hash#output index",
  "seed.load": "Load state",
  "seed.reading": "Reading…",
  "seed.noneLoaded":
    "No natillera loaded. Paste its seed UTxO above and press “Load state”.",
  "seed.readingState": "Reading the state UTxO…",
  "seed.recovered": "We restored what was written in this browser.",

  // --- Actions -----------------------------------------------------------
  "actions.heading": "Actions",
  "actions.blurb":
    "Each action builds the transaction with the off-chain library, signs it with the connected wallet, and submits it through the provider.",
  "actions.label.contribute": "Contribute",
  "actions.label.collect": "Collect",
  "actions.label.reorder": "Reorder",
  "actions.label.close": "Close",
  "actions.label.create": "Create",
  "actions.contribute": "Contribute {amount}",
  "actions.contribute.help":
    "Adds exactly one contribution to the pot and records this member as paid for the round.",
  "actions.contribute.noWallet": "Connect a wallet to contribute.",
  "actions.collect": "Collect the pot",
  "actions.collect.help": "Pays {amount} to this member and advances the round.",
  "actions.collect.noWallet": "Connect a wallet to collect the pot.",
  "actions.collect.orderPending":
    "The turn order has not been drawn yet: the contract draws it when the {n} members complete the first round, each with their commitment. Until then there is nobody to pay.",
  "actions.collect.notTurn":
    "It is {payee}'s turn, not yours (this wallet is {you}). Only the member whose turn it is can collect the pot.",
  "actions.reorder": "Reorder turns",
  "actions.reorder.help":
    "Replaces the future turn order. Turns that already collected keep their position.",
  "actions.reorder.noWallet": "Connect a wallet to reorder the turns.",
  "actions.reorder.notOrganizer":
    "Only the organizer ({organizer}) can reorder the turns; this wallet is {you}.",
  "actions.reorder.orderLabel": "New turn order",
  "actions.reorder.orderPlaceholder": "every member key hash, comma separated, in order",
  "actions.reorder.orderMissing":
    "Type the new turn order below: every member key hash, comma separated, in order.",
  "actions.reorder.signersLabel":
    "Member signatures you can provide (the organizer is added automatically)",
  "actions.reorder.signersPlaceholder": "56-hex member key hashes, comma separated",
  "actions.cancel": "Cancel the expired round",
  "actions.cancel.help":
    "Once the round's deadline has passed and not everybody paid, any member who contributed can cancel: each one recovers their share and the state token is burned. Nobody wins, nobody is left with money stuck.",
  "actions.cancel.noWallet": "Connect a wallet: the cancellation is signed by a member who contributed.",
  "actions.label.cancel": "cancel the round",
  "actions.close": "Close the natillera",
  "actions.close.help":
    "Burns the state token and returns the remaining {amount} to the organizer.",
  "actions.close.notFinished": "Close is available once every round has been paid.",
  "actions.close.noWallet": "Connect a wallet to close the natillera.",
  "actions.needsSignature":
    "{label}: the transaction is built but still needs a signature from {missing}. It was NOT submitted.",
  "actions.needsSignature.anotherKey": "another key",
  "actions.submitted": "{label} submitted: {hash}",
  "actions.failed": "{label} failed: {error}",

  // --- State -------------------------------------------------------------
  "state.heading": "Natillera state",
  "state.blurb":
    "Read from the state UTxO at the validator address. Everything here is public.",
  "state.organizer": "Organizer",
  "state.round": "Round",
  "state.roundFinished": "finished",
  "state.roundOf": "{round} of {count}",
  "state.contribution": "Contribution",
  "state.contributionValue": "{amount} per member, per round",
  "state.commission": "Commission",
  "state.commissionThisRound": "({amount} this round)",
  "state.whoseTurn": "Whose turn",
  "state.none": "—",
  "state.collects": "Collects this round",
  "state.potOf": "of a {amount} pot",
  "state.pot": "Pot at the validator",
  "state.paidThisRound": "Paid this round",
  "state.paidCount": "{paid} of {count} members",
  "state.membersCaption":
    "Members, their turn, and — for this round — who has paid and who has collected.",
  "state.col.turn": "Turn",
  "state.col.member": "Member key hash",
  "state.col.paid": "Paid this round",
  "state.col.collected": "Collected",
  "state.tagYou": "you",
  "state.tagOrganizer": "organizer",
  "state.turnOrder": "Turn order: {order}",
  "state.alert.ahead": "This round's deadline is in {time}.",
  "state.alert.expired":
    "This round's deadline passed {time} ago. The round expired: any member who has paid can cancel it and recover their contribution.",
  "state.alert.lessThanHour": "less than an hour",

  // --- Create ------------------------------------------------------------
  "create.heading": "Create a natillera",
  "create.blurb":
    "Mints the one-shot state token from the seed UTxO above, so the seed is the natillera's identity: everyone else addresses it with the same seed. The organizer is the connected wallet's payment key. At least three members.",
  "create.rosterEmpty":
    "The roster is empty: paste the keys below, or fill the roster in the rulebook.",
  "create.rosterReady":
    "{withKey} of {total} members on the roster {verb} a key. A natillera needs at least {min} members with a key; the rest stay as book members.",
  "create.rosterHas": "has",
  "create.rosterHave": "have",
  "create.useBookKeys": "Use the rulebook's keys ({count})",
  "create.bookOrder": "Turn order in the book: {order}",
  "create.what.members": "Members",
  "create.what.order": "Turn order",
  "create.membersLabel": "Members — 56-hex verification key hashes",
  "create.membersPlaceholder": "one per line, or comma separated",
  "create.expected": "The rulebook expects {expected} member(s).",
  "create.keysNote":
    "Keys cannot be invented: they are pasted here or taken from the roster when the roster already has them.",
  "create.countMismatch":
    " There are {found} pasted key(s) and the rulebook expects {expected}. It does not block creation; adjust the rulebook or the roster.",
  "create.orderLabel": "Turn order (optional — leave blank to use the roster order)",
  "create.orderPlaceholder": "every member exactly once, in turn order",
  "create.contributionLabel": "Contribution per member, per round (ADA)",
  "create.commissionLabel": "Organizer commission (%)",
  "create.commissionCap":
    "The commission is capped on chain at {percent}% of the round pot. The contribution and commission open with what the rulebook says; they can be changed here for this natillera.",
  "create.submit": "Create the natillera",
  "create.help":
    "Builds, signs and submits the transaction with the connected wallet. The seed is saved and the natillera counts as created only when its state can already be read on chain.",
  "create.noWallet":
    "Connect a wallet to create the natillera: the creation is signed with that wallet.",
  "create.noSeed":
    "Paste the seed UTxO above: the natillera is created by spending that UTxO, so it is what identifies it. If the wallet does not hold it, creation stops before building anything.",
  "create.failed": "We could not create the natillera: {error}",

  // --- Chain / contract --------------------------------------------------
  "chain.readMissing":
    "There is no natillera with that seed UTxO: either it has not been created yet, or the seed is mistyped. Check the seed and try again.",
  "chain.readClosed":
    "This natillera is closed: its state token was burned and there is nothing left to do.",
  "chain.prepareFailed": "We could not prepare the validators: {error}",
  "chain.readFailed":
    "We could not read the chain, so we do not know how this natillera is doing. Check the network and the provider: {error}",
  "chain.stateFailed": "We could not read this natillera's state: {error}",
  "chain.noPaymentKey": "The wallet address {address} has no payment key hash.",
  "chain.readOnly":
    "This session is read-only: connect a wallet before building a transaction.",
  "contract.prefix": "From the contract: {message}",
  "chainBook.heading": "What stays on chain and what stays in the book",
  "chainBook.blurb":
    "The chain enforces three rulebook parameters. Everything else lives in this browser and the chain neither reads nor enforces it.",
  "chainBook.chainTitle": "On chain (the contract verifies it)",
  "chainBook.chainMembers":
    "Members — the members keys: who is in and who can sign. Without a key there is no vote or turn on chain.",
  "chainBook.chainContribution":
    "Contribution — contribution: what each member contributes every round. It must be greater than zero.",
  "chainBook.chainCommission":
    "Organizer commission — commission_bps: capped at 10% of the pot, fixed from creation.",
  "chainBook.bookTitle": "In the book (this browser, this rulebook)",
  "chainBook.bookParams":
    "The other 21 parameters: late fees, loans, rates, dates, profit sharing, modality and grace days.",
  "chainBook.bookNames":
    "Members' names, cédulas and phones, and the exchange rate you declare.",
  "chainBook.bookEnforce":
    "If something in the book is broken, you settle it among yourselves: the contract does not look at it.",
  "chainBook.orderNote":
    "The turn order also goes on chain, in the contract's datum: it is the only turn rule the contract verifies on every collection.",

  // --- Protocol Settings (contracts-library) ------------------------------
  "settings.heading": "Protocol Settings",
  "settings.blurb":
    "The protocol pause lives in the contracts-library Settings instance: this natillera's validator reads it before paying a collection. This page finds that instance on chain by its token and shows what it says.",
  "settings.paused":
    "The club is paused: contributions and cancellation still work; collecting does not.",
  "settings.missing":
    "We could not find the Settings instance on this network. Without it the contract cannot tell whether the club is paused or collect: check VITE_SETTINGS_POLICY, VITE_SETTINGS_TOKEN_NAME and VITE_SETTINGS_ADDRESS in the root .env.",
  "settings.failed":
    "We could not read the Settings instance on this network: {error}",
  "settings.status": "Settings instance: {state}",
  "settings.statePaused": "paused",
  "settings.stateActive": "not paused",

  // --- Config ------------------------------------------------------------
  "config.badNetwork":
    'VITE_CARDANO_NETWORK="{found}" is not a known network. Use one of {names}; building for "{network}" until then.',
  "config.noProvider":
    "No read provider configured: reads will fail until the root .env sets VITE_PROVIDER_URL (a Blockfrost-compatible base URL), VITE_PROVIDER_PROXY (a proxy that signs the call) or VITE_DEMETER_API_KEY (a Demeter resource key). Restart `just frontend` after editing .env.",
  "config.noProviderThrow":
    "No read provider configured. Put VITE_PROVIDER_URL, VITE_PROVIDER_PROXY or VITE_DEMETER_API_KEY in the root .env and restart `just frontend`.",
  "config.settingsPolicy":
    'VITE_SETTINGS_POLICY="{found}" is not a 56-hex-character policy id. Use the policy id of your network\'s Settings instance, or leave the variable empty to use this deployment\'s instance.',

  // --- Rulebook: schema labels, groups, units, options -------------------
  "group.grupo.label": "Group — members and roles",
  "group.plata.label": "Money — contribution, frequency and modality",
  "group.mora.label": "Late fees — fine and grace days",
  "group.prestamos.label": "Loans — enabled, limit, rate and outsiders",
  "group.cierre.label": "Closing — settlement and early withdrawal",
  "group.grupo.step": "Members",
  "group.plata.step": "Contribution and pot",
  "group.mora.step": "Late fees",
  "group.prestamos.step": "Loans",
  "group.cierre.step": "Closing",
  "group.review.step": "Review",
  "group.review.title": "Review — this is your natillera",

  "unit.socios": "members",
  "unit.cop": "COP",
  "unit.dia": "day",
  "unit.dias": "days",
  "unit.hora": "hour",
  "unit.horas": "hours",
  "unit.meses": "months",
  "unit.percent": "%",
  "common.yes": "Yes",
  "common.no": "No",

  "option.administrador": "Administrator",
  "option.tesorero": "Treasurer",
  "option.asamblea": "Assembly",
  "option.semanal": "Weekly",
  "option.quincenal": "Fortnightly",
  "option.mensual": "Monthly",
  "option.rotativa": "Rotating (turns)",
  "option.ahorro_devolucion": "Savings with refund",
  "option.ahorro": "Up to the savings",
  "option.doble_ahorro": "Up to twice the savings",
  "option.monto_fijo": "A fixed amount",
  "option.equitativo": "Equally among those who kept up",
  "option.proporcional_ahorro": "Proportional to savings",

  "field.socios.label": "Number of members",
  "field.socios.help":
    "How many people make up the natillera. The contract requires at least 3; past 20 the rulebook talks about mass fundraising.",
  "field.quienApruebaPrestamos.label": "Who approves loans",
  "field.quienApruebaPrestamos.help":
    "Choose who authorises a loan: the administrator, the treasurer or the whole assembly. That way nobody lends the pot's money on their own.",
  "field.revisorActivo.label": "Is there an auditor?",
  "field.revisorActivo.help": "A member who sees every movement and handles no money.",
  "field.cuota.label": "Contribution per member, per round",
  "field.cuota.help":
    "What each member contributes every round: it is the base of the whole pot, so it must be greater than zero. You write it in pesos and it is stored in lovelace, the chain's unit.",
  "field.frecuencia.label": "Payment frequency",
  "field.frecuencia.help":
    "How often the contribution is paid. It is the group's calendar, not a chain rule.",
  "field.diaDePago.label": "Payment day",
  "field.diaDePago.help":
    "Day of the month the contribution is due (1 to 31): the day the family meets or transfers.",
  "field.modalidad.label": "Modality",
  "field.modalidad.help":
    "Rotating is the one that runs on chain: each round one member takes the pot. Savings with refund is not on chain yet; it stays as bookkeeping.",
  "field.comisionBps.label": "Organizer commission",
  "field.comisionBps.help":
    "Percentage of the pot taken by whoever organises. The chain caps it at 10% (1000 basis points) and it is fixed when the natillera is created.",
  "field.permiteAportesExtraordinarios.label": "Are extraordinary contributions allowed?",
  "field.permiteAportesExtraordinarios.help":
    "Voluntary savings apart from the contribution: recorded separately and included in the settlement, with no extra vote.",
  "field.recaudoExtraPublico.label": "Is the extra fundraising open to the public?",
  "field.recaudoExtraPublico.help":
    "Raffles, bingos or sales outside the group. They are recorded apart from the contributions.",
  "field.multaPorDia.label": "Fine per day of late payment",
  "field.multaPorDia.help":
    "Fixed amount for each day of delay, in pesos. Zero means late payment has no fixed fine.",
  "field.multaPorcentajeCuota.label": "Fine as a percentage of the contribution",
  "field.multaPorcentajeCuota.help":
    "The other way of charging late fees: a percentage of the contribution. Leave the one you do not use at zero, so the family knows which applies.",
  "field.diasDeGracia.label": "Grace days",
  "field.diasDeGracia.help":
    "Days that pass after the due date before the late fee is charged.",
  "field.prestamosHabilitados.label": "Does the rulebook allow loans?",
  "field.prestamosHabilitados.help":
    "When off, the fund is only handed out in turns and nothing is lent.",
  "field.limitePrestamo.label": "Loan limit",
  "field.limitePrestamo.help":
    "How much a member may ask for: up to their savings, up to twice that, or a fixed amount the assembly approves.",
  "field.limiteFijo.label": "Fixed limit amount",
  "field.limiteFijo.help":
    "Only applies when the limit is a fixed amount, in pesos. Leave it at zero when it does not apply.",
  "field.tasaInteresMensual.label": "Monthly interest rate",
  "field.tasaInteresMensual.help":
    "The rate the natillera charges for a loan. The usury rate is certified monthly by the Superfinanciera and this app does not know it: it is compared against the one you write below.",
  "field.tasaUsuraReferencia.label": "Current usury rate declared by the group",
  "field.tasaUsuraReferencia.help":
    "You write it: it changes every month and the app does not know it. With this number the rulebook warns you if the interest rate goes past it.",
  "field.prestamosAExternosConFiador.label": "Are loans made to outsiders with a guarantor?",
  "field.prestamosAExternosConFiador.help":
    "A loan to someone who is not a member, always with a member who answers for it.",
  "field.plazoMeses.label": "Maximum term",
  "field.plazoMeses.help":
    "Months a member has to repay a loan, counted from when they receive it.",
  "field.fechaInicio.label": "Cycle start",
  "field.fechaInicio.help":
    "First day of the natillera, in YYYY-MM-DD format (for example 2026-02-01).",
  "field.fechaCierre.label": "Settlement date",
  "field.fechaCierre.help":
    "The day the pot is closed and shared out, in YYYY-MM-DD format. After that date every member is up to date.",
  "field.repartoUtilidades.label": "Profit sharing",
  "field.repartoUtilidades.help":
    "How what is left at closing is shared: equally among those who kept up, or in proportion to what each one saved.",
  "field.permiteRetiroAnticipado.label": "Is early withdrawal allowed?",
  "field.permiteRetiroAnticipado.help":
    "A right to the saved capital, without profits or interest, and up to date with the debtor if the member is a guarantor.",

  // --- Rulebook: validation ---------------------------------------------
  "rule.missing": "{label}: value is missing.",
  "rule.amount.number": "{label}: enter an amount in pesos, without decimals.",
  "rule.amount.negative": "{label}: an amount cannot be negative.",
  "rule.percent.number":
    "{label}: enter a percentage with at most two decimals (for example 2.5).",
  "rule.percent.range": "{label}: it must be between 0% and {max}: more than that does not fit the rulebook.",
  "rule.integer.number": "{label}: enter a whole number, without signs or decimals.",
  "rule.integer.min": "{label}: it must be {min} or more.",
  "rule.integer.max": "{label}: it must be {max} or less.",
  "rule.date.invalid":
    "{label}: enter a real date in YYYY-MM-DD format (for example 2026-02-01).",
  "rule.select.invalid": "{label}: choose one of these options: {options}.",
  "rule.boolean.invalid": "{label}: answer yes or no.",
  "rule.text.empty": "{label}: it cannot be left empty.",
  "rule.cuota.positive": "The contribution must be greater than zero: it is the base of the whole pot.",
  "rule.socios.min": "The natillera needs at least 3 members: with fewer there are no turns to share.",
  "warn.socios.many":
    "More than 20 members: the rulebook talks about mass fundraising. If the group opens to strangers, it is worth reviewing with an accountant or a lawyer.",
  "warn.modalidad.ahorro":
    "The savings-with-refund modality is not on chain: today the chain only does rotating natillera. The rulebook stays as bookkeeping.",
  "warn.recaudo.public":
    "A raffle or bingo open to the public may require a Coljuegos permit. Record that fundraising apart from the contributions.",
  "warn.multa.greater":
    "The daily late fee costs more than the contribution: confirm the assembly approved it.",
  "warn.multa.both":
    "The rulebook charges late fees per day or as a percentage of the contribution, not both: confirm which applies and leave the other at zero.",
  "warn.gracia.many":
    "More than 30 grace days: a member could go more than a month without contributing to the pot.",
  "warn.usura.missing":
    "You have not written the current usury rate. The app neither knows nor invents it: write it so it can warn you if the interest rate goes past it.",
  "warn.tasa.over":
    "The monthly rate ({rate}) exceeds the usury rate you declared ({usury}). The usury rate is certified monthly by the Superfinanciera: confirm it before lending.",
  "warn.fecha.order":
    "The settlement date is before the natillera starts: the pot would be closed before it begins.",
  "rule.unknownParameter": '"{key}" is not a rulebook parameter; it was ignored.',

  // --- Rulebook: persistence and import ---------------------------------
  "reglamento.storageUnavailable":
    "This browser does not expose localStorage: the rulebook cannot be stored here.",
  "reglamento.loadStorage": "We could not read the stored rulebook: {error}",
  "reglamento.loadIgnored": "{count} invalid value(s) were ignored: {fields}.",
  "reglamento.loadCorrupt":
    "We could not read the rulebook stored in this browser, so the defaults were used: {error}",
  "reglamento.notJson":
    "The imported file is not valid JSON: check that it is the file the app exported, not cut or half pasted.",
  "reglamento.notReglamento":
    'The imported file is not a rulebook: it must be a JSON object with the key "reglamento".',
  "reglamento.wrongFormat":
    'The file format is "{found}", not "{expected}". Import a rulebook exported by this app.',
  "reglamento.wrongVersion":
    "The file version is {found} and this app reads {expected}.",
  "reglamento.noBody":
    'The file does not carry the rulebook: the key "reglamento" with the parameters is missing.',

  // --- Rulebook: summary and panel --------------------------------------
  "reglamento.summaryHeading": "Rulebook",
  "reglamento.summaryBlurb":
    "The natillera's rulebook, stored in this browser. It does not live on chain: the chain only carries members, contribution, commission and turn order.",
  "reglamento.errorOne": "One value cannot be accepted by the chain.",
  "reglamento.errorMany": "{count} values cannot be accepted by the chain.",
  "reglamento.errorBlocks": "The rulebook is not saved until they are fixed.",
  "reglamento.warningsTitle": "Warnings — legal or prudential. They do not block saving:",
  "reglamento.fill": "Fill in the rulebook",
  "reglamento.heading": "The natillera's rulebook",
  "reglamento.blurb":
    "Five short steps and a final review. You can go back whenever you want: nothing you write is lost.",
  "reglamento.stepCounter": "Step {step} of {total}",
  "reglamento.minutes.zero": "last touches",
  "reglamento.minutes.one": "1 minute left",
  "reglamento.minutes.many": "{minutes} minutes left",
  "reglamento.stepsLabel": "Rulebook steps",
  "reglamento.stepTitle": "{step}. {title}",
  "reglamento.stepBlurb":
    "{group}. This step takes about {minutes} minutes. Write what you know; you can come back.",
  "reglamento.reviewBlurb":
    "Read this out loud: if it sounds like the natillera you want, save it.",
  "reglamento.imported": "Rulebook imported.",
  "reglamento.importedAll": " All its values were accepted.",
  "reglamento.importedIgnored": " {count} value(s) were ignored:",
  "reglamento.rateLabel": "Exchange rate: pesos per 1 ADA",
  "reglamento.rateEmpty":
    "You write it: the rate changes and this app does not invent it. With it we turn your pesos into ADA, which is what the chain stores.",
  "reglamento.rateSet": "With 1 ADA at {rate} pesos, this is how this step's amounts look.",
  "reglamento.previous": "Previous",
  "reglamento.next": "Next",
  "reglamento.save": "Save the rulebook",
  "reglamento.close": "Close",
  "reglamento.autosave":
    "It saves itself while you type: there is no button to forget.",
  "reglamento.blocked":
    "Some values cannot be accepted by the chain. They are marked in red in their step; warnings do not block saving.",
  "reglamento.savedWithMembers":
    "Rulebook saved in this browser, with {count} members on the roster.",
  "reglamento.saved": "Rulebook saved in this browser.",
  "reglamento.saveFailed": "Could not save: {error}",
  "reglamento.exported": "Rulebook exported as reglamento-natillera.json.",
  "reglamento.tools": "More rulebook options",
  "reglamento.export": "Export JSON",
  "reglamento.importFile": "Import a JSON file",
  "reglamento.reset": "Back to the default values",
  "reglamento.pasteLabel": "Or paste an exported rulebook here",
  "reglamento.pastePlaceholder": '{"format":"natillera-reglamento","version":1,"reglamento":{…}}',
  "reglamento.importText": "Import from the text",
  "reglamento.draftSaved": "Draft saved in this browser · {time}",
  "reglamento.draftFailed": "Could not save the draft: {error}",
  "reglamento.errorPrefix": "Fix",
  "reglamento.reviewPrefix": "Review",
  "reglamento.reviewErrors": "{count} to fix before saving:",
  "reglamento.reviewErrorOne": "one value",
  "reglamento.reviewErrorMany": "{count} values",
  "reglamento.reviewWarnings":
    "Warnings — legal or prudential. They do not block saving; you decide whether to accept them:",
  "reglamento.reviewNoWarnings":
    "No warnings: the rulebook is complete and possible.",
  "reglamento.reviewFooter":
    "The contribution is paid {frequency}; the chain stores the contribution and the commission, and the rest is the group's agreement.",
  "reglamento.rateHint": "Stored: {amount}. Write the exchange rate to see and edit it in pesos.",
  "reglamento.rateFirst":
    "Write the exchange rate first (pesos per 1 ADA): without it this figure cannot be turned into ADA.",
  "reglamento.amountTooBig": "{label}: the amount is too large for the chain.",
  "reglamento.parsePercent": "{label}: write a percentage, for example 2.5.",
  "reglamento.parseInteger": "{label}: write a whole number.",
  "reglamento.parseIntegerDigits": "{label}: write a whole number, without signs or decimals.",

  // --- Review screen -----------------------------------------------------
  "review.socios": "Members",
  "review.cuota": "Contribution per member, per round",
  "review.pozo": "Pot each round",
  "review.frequency": "How often it is paid",
  "review.frequencyValue": "{frequency}, day {day} of each month",
  "review.turn": "Turn",
  "review.turnValue": "{modality}: one member takes the pot per round",
  "review.mora": "Late fees",
  "review.moraFixed": "{amount} for each day of delay, after {days} grace day(s)",
  "review.moraPercent": "{percent} of the contribution, after {days} grace day(s)",
  "review.moraNone": "No late fee",
  "review.commission": "Organizer commission",
  "review.commissionValue": "{value} of the pot",
  "review.loans": "Loans",
  "review.loanYes": "Yes: {limit}, at {rate}",
  "review.loanNoInterest": "no interest",
  "review.loanRate": "{rate} monthly",
  "review.loanNo": "No: the pot is only shared in turns",
  "review.usury": "Usury rate you declared",
  "review.cycle": "Cycle",
  "review.cycleValue": "From {start} to {end}",
  "review.sharing": "Profit sharing",
  "review.early": "Early withdrawal",
  "review.earlyYes": "Yes, up to date with the debtor if the member is a guarantor",
  "review.earlyNo": "Not allowed",
  "review.rate": "Exchange rate used",
  "review.rateNone": "No rate: amounts are read in ADA",
  "review.rateValue": "1 ADA = {rate} pesos",
  "review.pesos": "pesos",
  "reglamento.lovelace": "lovelace",

  // --- Roster capture ----------------------------------------------------
  "roster.pasteLabel": "Paste the roster",
  "roster.placeholder":
    "One name per line, or Name, cédula, phone, key\nAna Gómez, 12345678, 3001234567, 4f6b… (56 hex)\nBeto Ruiz; 87654321; 3109876543",
  "roster.help":
    "Whatever you already have works: one line per person, or the columns separated by comma, semicolon or tab (that is how Excel or WhatsApp pastes). The fourth column is the member's key: 56 hexadecimal characters. A member without a key stays as a book member and cannot be used on chain.",
  "roster.read": "Read the roster",
  "roster.addOne": "Add 1 member",
  "roster.addMany": "Add {count} members",
  "roster.discard": "Discard the text",
  "roster.emptyPaste": "No member was read: check that every line has a name.",
  "roster.readyOne": "1 member ready to add",
  "roster.readyMany": "{count} members ready to add",
  "roster.readyBroken": "; {count} with something to fix.",
  "roster.previewCaption": "What was understood from your roster",
  "roster.col.line": "Line",
  "roster.col.name": "Name",
  "roster.col.cedula": "Cédula",
  "roster.col.phone": "Phone",
  "roster.col.key": "Key (56 hex)",
  "roster.col.status": "Status",
  "roster.col.order": "Order",
  "roster.aria.name": "Name on line {line}",
  "roster.aria.cedula": "Cédula on line {line}",
  "roster.aria.phone": "Phone on line {line}",
  "roster.aria.key": "Key on line {line}",
  "roster.ready": "Ready",
  "roster.remove": "Remove",
  "roster.listTitle": "Members on the roster: {total}",
  "roster.listKeys": "with a key: {withKey}",
  "roster.draw": "Preview the turn order",
  "roster.drawNote":
    "Only members with a key enter the draw: the turn order is a rule the contract does enforce.",
  "roster.drawn": "Preview order: {order}",
  "roster.noMembers": "There are no members yet. Paste the roster or type the number below.",
  "roster.noKey": "No key (book member)",
  "roster.addedOne": "1 member was added to the roster.",
  "roster.addedMany": "{count} members were added to the roster.",
  "roster.drawNone":
    "No member on the roster has a key: without keys there is no turn order to draw. Paste the keys in the fourth column.",
  "roster.drawShort":
    "We drew {drawn} member(s) with a key. A natillera needs at least {min} members with a key.",
  "roster.drawSaved":
    "Order drawn and saved in the roster: the roster is now in turn order.",
  "roster.optional": "optional",

  // --- Members (parser) --------------------------------------------------
  "members.problem.name": "The name is missing: it is the only required field for each member.",
  "members.problem.nameLong":
    "The name is {length} characters long and the maximum is {max}: write the name as the family calls them.",
  "members.problem.cedula":
    "{name}'s cédula must be digits only, between 5 and 15 digits (it can be left empty).",
  "members.problem.phone":
    "{name}'s phone must have between 7 and 15 digits; it can be left empty.",
  "members.problem.key":
    "{name}'s key must be a 56-character hexadecimal key hash (28 bytes), without a prefix. If they do not have one yet, leave the fourth column empty: they stay as a book member.",
  "members.problem.repeated":
    "There is already a member named {name}: a repeated name cannot be told apart at turn time.",
  "members.problem.extraColumns":
    "There are extra columns: use Name, cédula, phone, key — in that order and separated by comma, semicolon or tab.",
  "members.noCrypto":
    "This browser does not offer crypto.getRandomValues, which is where the draw comes from. Update the browser to draw the turn order.",
  "members.drawRange": "Cannot draw a number below {upper}.",

  // --- Format and money --------------------------------------------------
  "format.ada.empty": "Enter the contribution in ADA, e.g. 10.",
  "format.ada.invalid":
    '"{text}" is not an ADA amount. Use digits with at most 6 decimals, e.g. 10 or 2.5.',
  "format.percent.invalid":
    '"{text}" is not a percentage. Use digits with at most 2 decimals, e.g. 0 or 2.5.',
  "format.keylist.invalid":
    '{what}: "{value}" is not a verification key hash. Each one is 56 hex characters (28 bytes), without a prefix.',
  "format.seed.invalid":
    '"{text}" is not a seed UTxO reference. Use the transaction hash and the output index as <64 hex characters>#<index>, e.g. 3f2a…c1#0.',
  "format.seed.index": '"{index}" is not a valid output index for the seed UTxO.',
  "format.pesos": "pesos",
  "money.cop.cents":
    '"{text}" does not work as an amount in pesos: write whole pesos, without decimals (for example 45,000).',
  "money.cop.invalid":
    '"{text}" is not an amount in pesos: write digits only, for example 45,000.',
  "money.rate.format":
    "The exchange rate is how many pesos 1 ADA is worth (for example 4,500). Write it as a whole number of pesos.",
  "money.rate.required":
    "The exchange rate is how many pesos 1 ADA is worth (for example 4,500). Write it: the app does not invent it.",
  "money.rate.missing":
    "There is no exchange rate: it is pesos per 1 ADA, and it is needed to turn the contribution into ADA.",
  "money.rate.missingDisplay":
    "There is no exchange rate: it is pesos per 1 ADA, and it is needed to show amounts in pesos.",
  "money.cop.negative": "An amount in pesos cannot be negative.",

  // --- Create flow messages ---------------------------------------------
  "create.flow.noSeed":
    "The seed UTxO is missing. Paste the transaction hash and the output index (`<64 hex>#<index>`): it is what identifies the natillera you are about to create.",
  "create.flow.badSeed": "The seed UTxO «{seed}» does not work: {reason}",
  "create.flow.noWallet": "Connect a wallet: the natillera is created with that wallet's key.",
  "create.flow.foreignSeed":
    "The seed UTxO {seed} is not in the connected wallet. The creation spends that UTxO, so it has to be one this wallet can spend: check the seed or connect the wallet that holds it.",
  "create.flow.unsigned":
    "The transaction was built but was not signed, so it was not submitted and the natillera was not created. No seed was stored.",
  "create.flow.noHash":
    "The submission did not return the transaction hash, so we cannot claim the natillera exists. No seed was stored.",
  "create.flow.unconfirmed":
    "Transaction {hash} was submitted, but the natillera cannot be read yet with seed {seed}: {reason} No seed was stored. When the transaction appears on chain, paste the seed and load the state.",
  "create.flow.created":
    "Natillera created: transaction {hash} was submitted and the state is already readable with the seed we stored in this browser.",

  // --- Demo signer -------------------------------------------------------
  "demo.refusalMainnet":
    "The demo signer refuses to work on mainnet: the key is kept in this page's configuration, so anyone who reads it can spend, and a mistake here costs real money. Use a CIP-30 wallet on mainnet.",
  "demo.noMnemonic":
    "The demo signer needs the words from VITE_DEMO_MNEMONIC in the configuration; there are none.",
  "demo.productionRefused":
    "VITE_DEMO_MNEMONIC is set and this is a production build. The demo signer is a private key compiled into the bundle: anyone who opens the page can spend with it, so it must not exist in production. Remove VITE_DEMO_MNEMONIC from .env and build again; for a demo use `npm run dev`.",

  // --- Audit log ---------------------------------------------------------
  "audit.heading": "Action log",
  "audit.blurb":
    "Everything done from this browser, in order and unedited. It is a book, not a chain: anyone with access to this browser can read it and nobody outside it verifies it.",
  "audit.empty": "No actions recorded in this browser yet.",
  "audit.col.when": "When",
  "audit.col.who": "Who",
  "audit.col.what": "What",
  "audit.col.why": "Why / with what",
  "audit.export": "Export the log",
  "audit.anonymous": "no wallet",
  "audit.action.rulebookSave": "Saved the rulebook",
  "audit.action.seedLoad": "Loaded a state",
  "audit.action.create": "Created the natillera",
  "audit.action.contribute": "Contributed",
  "audit.action.collect": "Collected",
  "audit.action.reorder": "Reordered the turns",
  "audit.action.close": "Closed the natillera",
  "audit.action.share": "Loaded a shared link",
  "audit.detail.save": "{count} members on the roster",
  "audit.detail.loaded": "Seed {seed}",
  "audit.detail.loadFailed": "Seed {seed}: {reason}",
  "audit.detail.action": "Round {round}, seed {seed}",
  "audit.detail.failed": "Round {round}: {reason}",
  "audit.detail.share": "{members} members, {rejected} rejected value(s)",

  // --- Share link --------------------------------------------------------
  "share.button": "Copy a share link",
  "share.copied": "Link copied. Send it by WhatsApp: the family opens the same rulebook and the same roster.",
  "share.copyFailed": "Could not copy automatically. Copy the link from the box below and send it.",
  "share.label": "Share link (rulebook and roster in the fragment)",
  "share.loadLabel": "Or paste a shared link to load it",
  "share.loadButton": "Load the link",
  "share.loaded": "Link loaded: {members} members and the rulebook.",
  "share.rejected": " {count} value(s) were rejected:",
  "share.hashBanner": "This link carries a shared rulebook and roster.",
  "share.hashApply": "Apply the shared rulebook",
  "share.hashDismiss": "Discard",
  "share.invalid": "The link does not carry a valid shared rulebook: {error}",
  "share.notShare": "The text is not a natillera link.",
  "share.badBase64": "The link fragment cannot be read.",
  "share.badDocument": "The link does not carry a natillera document.",
  "share.memberProblem": "Member on line {line}: {problem}",
};

/** Every string, in both languages. */
export const DICTIONARY: Readonly<Record<Lang, Readonly<Record<MessageKey, string>>>> = {
  es,
  en,
};

/** Which values a message may interpolate. */
export type MessageParams = Readonly<Record<string, string | number>>;

/**
 * A key's sentence in one language, with `{name}` placeholders filled in.
 * A missing key returns the key itself so the gap is visible in the page, never
 * an empty label.
 */
export function translate(lang: Lang, key: MessageKey, params: MessageParams = {}): string {
  const template = DICTIONARY[lang][key] ?? DICTIONARY[DEFAULT_LANG][key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

/**
 * A sentence produced by the off-chain library, labelled so the reader knows it
 * came from the contract and not from this page. The sentence itself is not
 * translated: the contract speaks English by construction.
 */
export function contractText(lang: Lang, message: string): string {
  return translate(lang, "contract.prefix", { message });
}
