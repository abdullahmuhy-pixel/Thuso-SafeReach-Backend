"""Spain ICP catalogue: provinces (INE codes, used as ?p= in citar URLs) and procedures."""
from __future__ import annotations

from ...filters import norm

PROVINCES: dict[int, str] = {
    1: "Araba/Álava", 2: "Albacete", 3: "Alicante", 4: "Almería", 5: "Ávila", 6: "Badajoz",
    7: "Illes Balears", 8: "Barcelona", 9: "Burgos", 10: "Cáceres", 11: "Cádiz", 12: "Castellón",
    13: "Ciudad Real", 14: "Córdoba", 15: "A Coruña", 16: "Cuenca", 17: "Girona", 18: "Granada",
    19: "Guadalajara", 20: "Gipuzkoa", 21: "Huelva", 22: "Huesca", 23: "Jaén", 24: "León",
    25: "Lleida", 26: "La Rioja", 27: "Lugo", 28: "Madrid", 29: "Málaga", 30: "Murcia",
    31: "Navarra", 32: "Ourense", 33: "Asturias", 34: "Palencia", 35: "Las Palmas", 36: "Pontevedra",
    37: "Salamanca", 38: "Santa Cruz de Tenerife", 39: "Cantabria", 40: "Segovia", 41: "Sevilla",
    42: "Soria", 43: "Tarragona", 44: "Teruel", 45: "Toledo", 46: "Valencia", 47: "Valladolid",
    48: "Bizkaia", 49: "Zamora", 50: "Zaragoza", 51: "Ceuta", 52: "Melilla",
}
_ALIASES = {"alava": 1, "baleares": 7, "mallorca": 7, "palma": 7, "coruna": 15, "la coruna": 15,
            "guipuzcoa": 20, "vizcaya": 48, "bilbao": 48, "tenerife": 38, "gran canaria": 35,
            "castellon de la plana": 12, "valencia/valencia": 46, "malaga": 29}


def province_code(value: int | str) -> int:
    if isinstance(value, int) or str(value).isdigit():
        code = int(value)
        if code in PROVINCES:
            return code
        raise ValueError(f"unknown province code {value}")
    n = norm(str(value))
    for code, name in PROVINCES.items():
        if norm(name) == n or n in [norm(p) for p in name.split("/")]:
            return code
    if n in _ALIASES:
        return _ALIASES[n]
    raise ValueError(f"unknown province {value!r}; run `slotwatch catalog spain_icp` to list them")


# Procedure key -> tokens that must ALL appear in the portal's option text (accent/case-insensitive).
# Portal wording drifts; matching on tokens rather than exact strings survives most edits.
PROCEDURES: dict[str, dict] = {
    "huellas": {"tokens": ["toma de huellas"], "label": "Policía – Toma de huellas (TIE: inicial, renovación, duplicado)"},
    "nie": {"tokens": ["asignacion", "n.i.e"], "label": "Policía – Asignación de NIE"},
    "certificado_ue": {"tokens": ["certificado", "ciudadano", "u.e"], "label": "Policía – Certificado de registro de ciudadano UE"},
    "recogida_tie": {"tokens": ["recogida", "tarjeta"], "label": "Policía – Recogida de TIE"},
    "autorizacion_regreso": {"tokens": ["autorizacion de regreso"], "label": "Policía – Autorización de regreso"},
    "certificados_nie": {"tokens": ["certificados", "nie"], "label": "Policía – Certificados (residencia, no residencia, concordancia)"},
}


def option_matches(option_text: str, tokens: list[str]) -> bool:
    t = norm(option_text).replace(" .", ".")
    return all(norm(tok) in t for tok in tokens)
