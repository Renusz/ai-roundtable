// Debug logging for the run endpoint

const RUN_DEBUG_LOGS = process.env.RUN_DEBUG === 'true';

export const runDebugLog = (...args: unknown[]) => {
  if (RUN_DEBUG_LOGS) {
    console.log(...args);
  }
};
