import { after } from 'next/server';

/**
 * Schedules non-blocking work after the HTTP response is sent in Next.js serverless
 * runtimes, falling back silently when invoked outside a request scope (tests/scripts).
 */
export function runInBackground(task: () => void | Promise<unknown>): void {
  const exec = () => {
    Promise.resolve()
      .then(task)
      .catch(() => undefined);
  };

  try {
    after(exec);
  } catch {
    exec();
  }
}
