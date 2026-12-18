/** How to get back in without a recovery code. Shown under the recovery form and in Settings, Security. */
export default function ResetPasswordHelp({ className = '' }: { className?: string }) {
  return (
    <p className={`bx-auth-help ${className}`}>
      No recovery code? On the computer or NAS where Bublex runs, run <code>./scripts/bublex.sh reset-password</code>{' '}
      (in a container: <code>docker exec -it bublex python -m app.auth_cli reset-password</code>), or put an empty file named{' '}
      <code>RESET_PASSWORD</code> into the Bublex data folder. This also removes the code from the authenticator app. Bublex then shows a setup code in its log to set a new password.
    </p>
  );
}
