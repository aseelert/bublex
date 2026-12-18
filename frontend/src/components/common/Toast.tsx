/**
 * Toast Notification Component
 * ============================
 * 
 * Simple toast notification system for displaying temporary messages.
 * 
 * Features:
 * - Success, error, warning, and info variants
 * - Auto-dismiss after configurable duration
 * - Manual dismiss button
 * - Stacking multiple toasts
 * 
 * Usage:
 *   import { showToast } from './Toast';
 *   
 *   showToast('Note created successfully!', 'success');
 *   showToast('Failed to save note', 'error');
 */

import { useEffect, useState } from 'react';
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react';

type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction { label: string; onClick: () => void }

interface ToastProps {
  id: string;
  message: string;
  type: ToastType;
  duration?: number;
  /** An optional button next to the text (for example "Open Features"). */
  action?: ToastAction;
  onClose: (id: string) => void;
}

// Global toast state
let toastId = 0;
const toastListeners: Array<(toast: ToastProps) => void> = [];

export function showToast(message: string, type: ToastType = 'info', duration = 5000, action?: ToastAction) {
  const id = `toast-${++toastId}`;
  const toast: ToastProps = {
    id,
    message,
    type,
    duration,
    action,
    onClose: () => {
      toastListeners.forEach(listener => listener({ ...toast, message: '', type: 'info' }));
    },
  };
  
  toastListeners.forEach(listener => listener(toast));
}

function Toast({ id, message, type, duration = 5000, action, onClose }: ToastProps) {
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsVisible(false);
      setTimeout(() => onClose(id), 300); // Wait for fade out animation
    }, duration);

    return () => clearTimeout(timer);
  }, [id, duration, onClose]);

  const handleClose = () => {
    setIsVisible(false);
    setTimeout(() => onClose(id), 300);
  };

  const config = {
    success: {
      icon: CheckCircle,
      bgColor: 'bg-success-light',
      borderColor: 'border-success',
      textColor: 'text-success-dark',
      iconColor: 'text-success',
    },
    error: {
      icon: AlertCircle,
      bgColor: 'bg-error-light',
      borderColor: 'border-error',
      textColor: 'text-error-dark',
      iconColor: 'text-error',
    },
    warning: {
      icon: AlertTriangle,
      bgColor: 'bg-warning-light',
      borderColor: 'border-warning',
      textColor: 'text-warning-dark',
      iconColor: 'text-warning',
    },
    info: {
      icon: Info,
      bgColor: 'bg-info-light',
      borderColor: 'border-info',
      textColor: 'text-info-dark',
      iconColor: 'text-info',
    },
  };

  const { icon: Icon, bgColor, borderColor, textColor, iconColor } = config[type];

  return (
    <div
      className={`
        ${bgColor} ${borderColor} ${textColor}
        border rounded-lg shadow-lg p-4 mb-3 min-w-[320px] max-w-md
        transition-all duration-300 ease-in-out
        ${isVisible ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-full'}
      `}
    >
      <div className="flex items-start gap-3">
        <Icon className={`w-5 h-5 ${iconColor} flex-shrink-0 mt-0.5`} />
        <p className="flex-1 text-sm font-medium">{message}</p>
        {action && (
          <button type="button" className="text-sm font-semibold underline flex-shrink-0" onClick={() => { action.onClick(); handleClose(); }}>
            {action.label}
          </button>
        )}
        <button
          onClick={handleClose}
          className={`${textColor} hover:opacity-70 transition-opacity flex-shrink-0`}
          aria-label="Close notification"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function ToastContainer() {
  const [toasts, setToasts] = useState<ToastProps[]>([]);

  useEffect(() => {
    const listener = (toast: ToastProps) => {
      if (toast.message) {
        setToasts(prev => [...prev, toast]);
      } else {
        setToasts(prev => prev.filter(t => t.id !== toast.id));
      }
    };

    toastListeners.push(listener);

    return () => {
      const index = toastListeners.indexOf(listener);
      if (index > -1) {
        toastListeners.splice(index, 1);
      }
    };
  }, []);

  const handleClose = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  return (
    <div className="fixed top-4 right-4 z-50 pointer-events-none">
      <div className="pointer-events-auto">
        {toasts.map(toast => (
          <Toast key={toast.id} {...toast} onClose={handleClose} />
        ))}
      </div>
    </div>
  );
}