import { expect } from 'chai';
import express, { NextFunction, Request, Response } from 'express';
import { once } from 'node:events';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { EnvSchema } from '../utils/env-config';
import { getFileUploadRequestHandler } from './file-upload';

describe('getFileUploadRequestHandler', () => {
  let server: Server;
  let url: string;

  before(async () => {
    // Parse string limits with the env schema, as they are when read from a real environment
    const { MAX_UPLOAD_FILE_SIZE, MAX_UPLOAD_NUM_FILES } = EnvSchema.pick({
      MAX_UPLOAD_FILE_SIZE: true,
      MAX_UPLOAD_NUM_FILES: true
    }).parse({ MAX_UPLOAD_FILE_SIZE: '10', MAX_UPLOAD_NUM_FILES: '2' });

    const app = express();

    app.post('/', getFileUploadRequestHandler(MAX_UPLOAD_FILE_SIZE, MAX_UPLOAD_NUM_FILES), (req, res) => {
      if (!Array.isArray(req.files)) {
        throw new TypeError('Expected req.files to be an array');
      }

      res.json({ count: req.files.length });
    });

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    app.use((error: any, req: Request, res: Response, next: NextFunction) => {
      res.status(500).json({ code: error.code, message: error.message });
    });

    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.closeAllConnections();
    server.close();
  });

  const upload = async (files: string[]) => {
    const body = new FormData();
    files.forEach((content, index) => body.append('media', new Blob([content]), `file${index}.txt`));

    const response = await fetch(url, { method: 'POST', body });

    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  it('accepts files within the limits', async () => {
    const response = await upload(['0123456789', 'abc']);

    expect(response).to.eql({ status: 200, body: { count: 2 } });
  });

  it('rejects a file that exceeds the max file size', async () => {
    const response = await upload(['0123456789-']);

    expect(response.status).to.equal(500);
    expect(response.body.code).to.equal('LIMIT_FILE_SIZE');
  });

  it('rejects a request that exceeds the max number of files', async () => {
    const response = await upload(['a', 'b', 'c']);

    expect(response.status).to.equal(500);
    expect(response.body.code).to.equal('LIMIT_UNEXPECTED_FILE');
  });
});
