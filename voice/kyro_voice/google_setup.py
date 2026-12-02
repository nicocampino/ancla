"""Conecta tu Google a OpenJarvis para KYRO, solo con permisos de LECTURA.

    python -m kyro_voice.google_setup            # conectar (o volver a conectar)
    python -m kyro_voice.google_setup status     # ¿conectado? ¿funciona?
    python -m kyro_voice.google_setup disconnect # borra los tokens de este Mac

Usa el flujo de inicio de sesión de OpenJarvis (navegador + respuesta en 127.0.0.1:8789) sin tocar su
código: solo cambia, dentro de este proceso, la lista de permisos que pide. OpenJarvis pediría también
modificar el calendario y mover correos a la papelera; KYRO solo necesita leer.

El ID y el secreto del cliente los escribes tú (el secreto no se ve al escribirlo). OpenJarvis los guarda
en ~/.openjarvis/connectors/ junto con los tokens.
"""

from __future__ import annotations

import dataclasses
import getpass
import sys
from datetime import date

READ_ONLY_SCOPES = [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/drive.readonly",
]

HOW_TO = """
Primero, en Google Cloud (el proyecto de KYRO, ancla-516216):
  1. APIs y servicios → Biblioteca: activa «Google Calendar API», «Gmail API» y «Google Drive API».
  2. APIs y servicios → Credenciales → Crear credenciales → ID de cliente de OAuth
     → Tipo de aplicación: «App de escritorio» → nombre «KYRO Mac» → Crear.
  3. Copia el ID de cliente y el secreto de cliente de la ventana que aparece.
"""


def _status() -> int:
    from .google import GoogleReader

    from .config import load_config

    reader = GoogleReader(load_config().google_main_account)
    if not reader.connected():
        print("Google no está conectado a OpenJarvis. Conéctalo con: bash ~/m1/scripts/kyro-google.sh")
        return 1
    print("Google conectado (solo lectura).")
    for account, _ in reader.accounts():
        print(f"Cuenta «{account}»:")
        for name, check in (
            ("Calendar", lambda: f"{len(reader.events(date.today(), 7, account=account))} eventos en los próximos 7 días"),
            ("Gmail", lambda: f"{len(reader.important_mail(5, account=account))} correos importantes sin leer"),
            ("Drive", lambda: "búsqueda disponible" if isinstance(reader.drive_search("a", 1, account=account), list) else "?"),
        ):
            try:
                print(f"  {name}: {check()}")
            except Exception as exc:  # noqa: BLE001 — se informa y se sigue con el resto
                print(f"  {name}: no funciona ({str(exc)[:120]}). ¿Está activada su API en Google Cloud?")
    return 0


def _disconnect(quiet: bool = False) -> int:
    from openjarvis.connectors import oauth

    for filename in oauth.OAUTH_PROVIDERS["google"].credential_files:
        oauth.delete_tokens(str(oauth._CONNECTORS_DIR / filename))  # noqa: SLF001
    if not quiet:
        print("Desconectado: se han borrado de este Mac los tokens de Google y el cliente guardado.")
        print("Para quitar también el acceso en tu cuenta: https://myaccount.google.com/permissions")
    return 0


def _connect() -> int:
    from openjarvis.connectors import oauth

    provider = oauth.OAUTH_PROVIDERS["google"]
    creds = oauth.get_client_credentials(provider)
    if creds and all(creds):
        client_id, client_secret = creds
        print("Uso el cliente de Google que ya tenías guardado.")
    else:
        print(HOW_TO)
        client_id = input("ID de cliente: ").strip()
        client_secret = getpass.getpass("Secreto de cliente (no se verá al escribir): ").strip()
        if not client_id.endswith(".apps.googleusercontent.com") or not client_secret:
            print("Eso no parece un ID de cliente de Google (termina en .apps.googleusercontent.com).")
            return 1
        oauth.save_client_credentials(provider, client_id, client_secret)

    # Solo lectura: se cambia la lista de permisos en este proceso, sin tocar el código de OpenJarvis.
    oauth.OAUTH_PROVIDERS["google"] = dataclasses.replace(provider, scopes=READ_ONLY_SCOPES)
    print("\nSe abre el navegador para que inicies sesión en Google y aceptes el acceso de SOLO LECTURA.")
    print("Como la app está en modo de prueba, Google avisará de que no está verificada: es la tuya.")
    try:
        tokens = oauth.run_connector_oauth("gcalendar", client_id, client_secret)
    except Exception as exc:  # noqa: BLE001
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (400, 401):
            # Google aceptó tu permiso pero rechazó el par ID/secreto: se olvida para volver a pedirlo.
            _disconnect(quiet=True)
            print("\nGoogle ha rechazado el secreto: no corresponde a ese ID de cliente.")
            print("Abre el cliente «KYRO mac» en Google Cloud → «Secretos de cliente» → «Añadir secreto»,")
            print("copia el secreto nuevo (empieza por GOCSPX-) y vuelve a ejecutar: bash ~/m1/scripts/kyro-google.sh")
            return 1
        raise
    granted = set((tokens.get("scope") or "").split())
    writes = [s for s in granted if s.endswith(("/auth/calendar", "/auth/gmail.modify", "/auth/drive"))]
    if writes:
        print(f"Aviso: Google ha concedido permisos de escritura que no se pidieron: {writes}")
    print("\nConectado.")
    return _status()


def account_file(name: str) -> str:
    """Archivo de credenciales de una cuenta extra («trabajo» → kyro-trabajo.json)."""
    import re

    clean = re.sub(r"[^a-z0-9]", "", name.lower())
    return f"kyro-{clean or 'trabajo'}.json"


def _add_account(name: str) -> int:
    """Conecta otra cuenta de Google (solo lectura) con el mismo cliente, en su propio archivo."""
    from openjarvis.connectors import oauth

    base = oauth.OAUTH_PROVIDERS["google"]
    creds = oauth.get_client_credentials(base)
    if not (creds and all(creds)):
        print("Primero conecta la cuenta principal: bash ~/m1/scripts/kyro-google.sh")
        return 1
    filename = account_file(name)
    oauth.OAUTH_PROVIDERS["google"] = dataclasses.replace(
        base, scopes=READ_ONLY_SCOPES, credential_files=(filename,),
        extra_auth_params={"access_type": "offline", "prompt": "consent select_account"},
    )
    print(f"\nSe abre el navegador: elige la cuenta de «{name}» y acepta el acceso de SOLO LECTURA.")
    try:
        oauth.run_connector_oauth("gcalendar", *creds)
    except Exception as exc:  # noqa: BLE001
        print(f"\nNo se pudo conectar: {str(exc)[:200]}")
        return 1
    print(f"\nCuenta «{name}» conectada ({filename}).")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:] or ["connect"]
    action = args[0]
    if action == "add":
        return _add_account(args[1] if len(args) > 1 else "trabajo")
    if action == "status":
        return _status()
    if action == "disconnect":
        return _disconnect()
    if action == "connect":
        return _connect()
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main())
