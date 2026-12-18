"""Login commands for the owner of the machine (``./scripts/bublex.sh reset-password`` runs this).

    python -m app.auth_cli reset-password [--yes]   remove the password, the second factor, every session,
                                                    script token and recovery code, and print a new setup code
    python -m app.auth_cli status                   is a password set, is the switch on

It works while Bublex runs and when it is stopped; it only touches the login file (``auth.db``), never the notes.
Whoever can run this can read ``notes.db`` too, so it gives no access that person did not have.
"""
import sys

from app.services import auth_service as auth


def main(argv) -> int:
    command = argv[0] if argv else ""
    # `docker exec` runs as root; files root creates next to the login file would lock the server out
    from app import container

    container.drop_to_owner(auth.db_path())
    if command == "status":
        print(f"Login file     : {auth.db_path()}")
        print(f"Password set   : {'yes' if auth.password_set() else 'no'}")
        print(f"Require login  : {'on' if auth.switch_on() else 'off'}  (BUBLEX_LOGIN={auth.env_mode()})")
        print(f"Recovery codes : {auth.recovery_codes_left()} left")
        print(f"Second factor  : {'on' if auth.totp_enabled() else 'off'}")
        return 0
    if command == "reset-password":
        if "--yes" not in argv:
            print("This removes the password and the second factor, ends every session and deletes all script tokens")
            print("and recovery codes.")
            print("Your notes are not touched.")
            try:
                answer = input("Continue? [y/N] ").strip().lower()
            except EOFError:
                answer = ""
            if answer not in ("y", "yes"):
                print("Nothing changed.")
                return 1
        code = auth.reset()
        print("The password and the second factor were removed and every session ended.")
        print(f"Setup code: {code}")
        print("Open Bublex and enter this code to set a new password. A running Bublex notices within 15 seconds.")
        return 0
    print(__doc__.strip(), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
