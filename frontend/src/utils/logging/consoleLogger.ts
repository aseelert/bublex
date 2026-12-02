/**
 * Console Logger
 * ==============
 * 
 * Captures browser console output and sends it to the backend for monitoring.
 * Intercepts console.log, console.warn, console.error, etc.
 */

interface ConsoleLogEntry {
  timestamp: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  message: string;
  args: any[];
  stack?: string;
}

class ConsoleLogger {
  private enabled: boolean = false;
  private buffer: ConsoleLogEntry[] = [];
  private maxBufferSize: number = 100;
  private flushInterval: number = 5000; // 5 seconds
  private flushTimer: number | null = null;
  
  // Store original console methods
  private originalConsole = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };

  constructor() {
    // Intercept console methods
    this.interceptConsole();
    // Intercept global errors
    this.interceptGlobalErrors();
  }

  private interceptConsole() {
    const self = this;
    
    ['log', 'info', 'warn', 'error', 'debug'].forEach((level) => {
      const originalMethod = this.originalConsole[level as keyof typeof this.originalConsole];
      
      (console as any)[level] = function(...args: any[]) {
        // Call original console method
        originalMethod.apply(console, args);
        
        // Capture if enabled
        if (self.enabled) {
          self.capture(level as any, args);
        }
      };
    });
  }

  private capture(level: ConsoleLogEntry['level'], args: any[]) {
    try {
      // Format message
      const message = args.map(arg => {
        if (typeof arg === 'object') {
          try {
            return JSON.stringify(arg, null, 2);
          } catch {
            return String(arg);
          }
        }
        return String(arg);
      }).join(' ');

      // Get stack trace for errors
      let stack: string | undefined;
      if (level === 'error') {
        const error = new Error();
        stack = error.stack;
      }

      const entry: ConsoleLogEntry = {
        timestamp: new Date().toISOString(),
        level,
        message,
        args,
        stack,
      };

      this.buffer.push(entry);

      // Flush if buffer is full
      if (this.buffer.length >= this.maxBufferSize) {
        this.flush();
      }
    } catch (error) {
      // Don't let logging break the app
      this.originalConsole.error('Console logger error:', error);
    }
  }

  private async flush() {
    if (this.buffer.length === 0) return;

    const logsToSend = [...this.buffer];
    this.buffer = [];

    try {
      await fetch('/api/debug/frontend-logs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ logs: logsToSend }),
      });
    } catch (error) {
      // Silently fail - don't spam console with logging errors
      this.originalConsole.error('Failed to send frontend logs:', error);
    }
  }

  private interceptGlobalErrors() {
    // Capture unhandled errors
    window.addEventListener('error', (event) => {
      if (this.enabled) {
        this.capture('error', [
          `Unhandled Error: ${event.message}`,
          `at ${event.filename}:${event.lineno}:${event.colno}`,
          event.error?.stack || ''
        ]);
      }
    });

    // Capture unhandled promise rejections
    window.addEventListener('unhandledrejection', (event) => {
      if (this.enabled) {
        this.capture('error', [
          `Unhandled Promise Rejection: ${event.reason}`,
          event.reason?.stack || ''
        ]);
      }
    });

    // Intercept fetch to log network errors
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const startTime = performance.now();
      try {
        const response = await originalFetch(...args);
        const duration = performance.now() - startTime;
        
        if (this.enabled) {
          const url = typeof args[0] === 'string' ? args[0] : (args[0] instanceof Request ? args[0].url : String(args[0]));
          const method = args[1]?.method || 'GET';
          
          if (!response.ok) {
            this.capture('error', [
              `HTTP ${response.status}: ${method} ${url}`,
              `Duration: ${duration.toFixed(2)}ms`,
              `Status: ${response.statusText}`
            ]);
          } else if (duration > 1000) {
            this.capture('warn', [
              `Slow request: ${method} ${url}`,
              `Duration: ${duration.toFixed(2)}ms`
            ]);
          } else {
            this.capture('debug', [
              `${method} ${url} - ${response.status} (${duration.toFixed(2)}ms)`
            ]);
          }
        }
        
        return response;
      } catch (error) {
        const duration = performance.now() - startTime;
        if (this.enabled) {
          const url = typeof args[0] === 'string' ? args[0] : (args[0] instanceof Request ? args[0].url : String(args[0]));
          const method = args[1]?.method || 'GET';
          this.capture('error', [
            `Network Error: ${method} ${url}`,
            `Duration: ${duration.toFixed(2)}ms`,
            `Error: ${error}`
          ]);
        }
        throw error;
      }
    };
  }

  public enable() {
    if (this.enabled) return;
    
    this.enabled = true;
    this.originalConsole.info('Frontend console logging enabled - capturing console, errors, and network requests');
    
    // Start periodic flush
    this.flushTimer = setInterval(() => {
      this.flush();
    }, this.flushInterval) as unknown as number;
  }

  public disable() {
    if (!this.enabled) return;
    
    this.enabled = false;
    this.originalConsole.info('Frontend console logging disabled');
    
    // Stop periodic flush
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    
    // Flush remaining logs
    this.flush();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }
}

// Create singleton instance
export const consoleLogger = new ConsoleLogger();