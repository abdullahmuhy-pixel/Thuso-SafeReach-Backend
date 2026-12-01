"""What to have ready when the alert fires. Sent with every 'slots available' alert.

Verify against the official resolution / sede pages; requirements differ by province and case.
"""

COMMON = [
    "Book within minutes: the portal holds offered slots only briefly.",
    "Have your NIE/passport number and full name exactly as on the document.",
]

CHECKLISTS: dict[str, list[str]] = {
    "huellas": [
        "Form EX-17 (solicitud de TIE), filled and signed",
        "Tasa 790 código 012 paid (sede.policia.gob.es/Tasa790_012)",
        "Passport (original + copy) and favourable resolution",
        "One recent colour passport photo",
        "Empadronamiento if your office asks for it",
        "Note: since Oct 2026 police pilot auto-assign some huellas appointments by email/SMS; if none arrives within 20 days of your resolution, book here.",
    ],
    "nie": [
        "Form EX-15, filled and signed",
        "Tasa 790 código 012 paid",
        "Passport (original + copy)",
        "Document showing why you need a NIE (job offer, purchase deposit, etc.)",
    ],
    "certificado_ue": [
        "Form EX-18, filled and signed",
        "Tasa 790 código 012 paid",
        "Passport or national ID (original + copy)",
        "Proof of work/study/means + health cover as applicable",
    ],
    "recogida_tie": [
        "Resguardo de huellas (the receipt from your fingerprint appointment)",
        "Passport",
    ],
    "autorizacion_regreso": [
        "Form EX-14 (check current form number)",
        "Tasa 790 código 012 paid",
        "Passport + proof of pending renewal / reason for travel",
    ],
    "certificados_nie": ["Form EX-15 or as indicated", "Tasa 790 código 012 paid", "Passport"],
}


def checklist(procedure: str) -> list[str]:
    return CHECKLISTS.get(procedure, []) + COMMON
