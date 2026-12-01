import { expect } from 'chai';
import sinon from 'sinon';
import { z } from 'zod';
import { getEnvironmentVariable } from './env-config';

describe('getEnvironmentVariable', () => {
  afterEach(() => {
    sinon.restore();
  });

  const stubEnv = (env: Record<string, string>) => sinon.stub(process, 'env').value(env);

  const expectZodError = (key: Parameters<typeof getEnvironmentVariable>[0]) => {
    try {
      getEnvironmentVariable(key);
    } catch (error) {
      expect(error instanceof z.ZodError).to.equal(true);
      return;
    }

    expect.fail('Expected a ZodError to be thrown');
  };

  it('returns a string variable', () => {
    stubEnv({ DB_HOST: 'host' });

    expect(getEnvironmentVariable('DB_HOST')).to.equal('host');
  });

  it('returns a numeric variable as a number', () => {
    stubEnv({ MAX_UPLOAD_FILE_SIZE: '52428800' });

    expect(getEnvironmentVariable('MAX_UPLOAD_FILE_SIZE')).to.equal(52428800);
  });

  it('returns undefined if an optional variable is missing', () => {
    stubEnv({});

    expect(getEnvironmentVariable('FEATURE_FLAGS')).to.equal(undefined);
  });

  it('throws if a required variable is missing', () => {
    stubEnv({});

    expectZodError('DB_HOST');
    expectZodError('MAX_UPLOAD_FILE_SIZE');
  });

  for (const value of ['', ' ', 'undefined', 'null', '50MB', '-1', '0', '1.5', 'Infinity']) {
    it(`throws if a numeric variable is '${value}'`, () => {
      stubEnv({ MAX_UPLOAD_FILE_SIZE: value });

      expectZodError('MAX_UPLOAD_FILE_SIZE');
    });
  }
});
