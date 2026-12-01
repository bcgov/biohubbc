import { setLogLevel } from './src/utils/logger';

// Set default values for required environment variables, which unit tests may read via `getEnvironmentVariable`.
// Note: Must be set when this file loads, as some tests take a copy of `process.env` before the global setup runs.
process.env.LOTEK_API_HOST ??= 'http://lotek-host.dev';
process.env.VECTRONIC_API_HOST ??= 'http://vectronic-host.dev';
process.env.SUBMISSION_UPLOAD_MAX_SIZE ??= 1073741824; // 1 GB

// See https://mochajs.org/#global-setup-fixtures
export async function mochaGlobalSetup() {
  // Disable winston logging before mocha unit tests run, to prevent winston from cluttering the test log with test
  // error messages.
  setLogLevel('silent');
}
