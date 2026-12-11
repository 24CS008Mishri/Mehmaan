export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startDeadlineMonitor } = await import('./lib/pal/deadline-monitor');
    startDeadlineMonitor();
  }
}
