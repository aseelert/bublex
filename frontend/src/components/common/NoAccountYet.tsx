import { Link } from 'react-router-dom';

export const ADD_ACCOUNT_PATH = '/settings?section=accounts';

/** Shown where an account is needed and there is none: says so and leads to the place to add one. */
export default function NoAccountYet({ className = '', onLeave }: { className?: string; onLeave?: () => void }) {
  return (
    <div className={`text-center text-sm text-apple-gray-500 p-6 ${className}`}>
      <p className="mb-3">No accounts yet. Add a customer or a project first.</p>
      <Link to={ADD_ACCOUNT_PATH} onClick={onLeave} className="inline-block px-4 py-2 bg-primary text-white text-sm font-medium rounded-lg hover:bg-primary-dark transition-colors">Add account</Link>
    </div>
  );
}
