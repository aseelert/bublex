import type { ReactNode } from 'react';
import BubbleMark from '../layouts/bubble/BubbleMark';
import { SLOGAN } from '../common/CreditMarker';

/** The page around the login, first setup and recovery codes: the Bublex mark and one card, nothing of the app. */
export default function AuthShell({ title, wide = false, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <main className="bx-auth">
      <div className={`bx-auth-card${wide ? ' is-wide' : ''}`}>
        <div className="bx-auth-brand">
          <BubbleMark size={44} />
          <span>Bublex</span>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
      <p className="bx-auth-foot">{SLOGAN}</p>
    </main>
  );
}
