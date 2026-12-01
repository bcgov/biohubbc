import { RequestHandler } from 'express';
import multer from 'multer';

/**
 * Get the multer request handler that parses the files in the `media` field of a multipart request.
 *
 * Note: The limits must be numbers, not raw `process.env` strings. Multer throws if `maxFileSize` is not a number, and
 * silently does not enforce `maxNumFiles` if it is not a number.
 *
 * @param {number} maxFileSize Max size of a single file (bytes)
 * @param {number} maxNumFiles Max number of files in a single request
 * @return {*}  {RequestHandler}
 */
export const getFileUploadRequestHandler = (maxFileSize: number, maxNumFiles: number): RequestHandler => {
  return multer({
    storage: multer.memoryStorage(), // Files are held in memory, rather than local/PVC storage or streamed to S3
    limits: { fileSize: maxFileSize }
  }).array('media', maxNumFiles);
};
