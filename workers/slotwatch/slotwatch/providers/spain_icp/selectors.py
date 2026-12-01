"""Every CSS selector and marker phrase for the ICP portal, in ONE place.

When the portal changes, this is usually the only file to edit. Use
`slotwatch check <watch> --save-pages always` to capture fresh HTML, then
update the values below and the fixtures in tests/fixtures/spain_icp.
"""

BASE = "https://icp.administracionelectronica.gob.es"
CITAR = BASE + "/icpplus/citar?p={province}&locale=es"
PUBLIC_ENTRY = BASE + "/icpplus/index.html"

SEL = {
    "office": "#sede",
    "procedure_selects": "select[id^='tramiteGrupo']",
    "accept": "#btnAceptar",
    "enter": "#btnEntrar",
    "doc_nie": "#rdbTipoDocNie",
    "doc_passport": "#rdbTipoDocPas",
    "doc_dni": "#rdbTipoDocDni",
    "doc_number": "#txtIdCitado",
    "full_name": "#txtDesCitado",
    "country": "#txtPaisNac",
    "birth_year": "#txtAnnoCitado",
    "send": "#btnEnviar",
    "consult": "#btnConsultar",
    "office_choice": "#idSede",
    "next": "#btnSiguiente",
    "phone": "#txtTelefonoCitado",
    "email1": "#emailUNO",
    "email2": "#emailDOS",
    "slot_radio": "input[name^='rdbCita']",
    "exit": "#btnSalir",
}

# Phrases are compared after accent-stripping + lowercasing.
PHRASES = {
    "no_slots": ["no hay citas disponibles"],
    "blocked": ["the requested url was rejected", "too many requests", "demasiadas peticiones", "access denied"],
    "captcha": ["no es un robot", "verificacion de seguridad", "captcha incorrecto"],
    "maintenance": ["en mantenimiento", "servicio no disponible", "fuera de servicio"],
    "session_expired": ["sesion ha caducado", "su sesion ha expirado"],
}
