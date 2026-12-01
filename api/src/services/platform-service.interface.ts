import type { BioHubIdentitySource } from '../constants/database';

export interface IBioHubSubmissionHistoryRow {
  submissionUploadId: string;
  status: string;
  createDate: string;
}

export interface IBioHubWrappedSubmissionHistoryResponse {
  submissionId: number;
  history: IBioHubSubmissionHistoryRow[];
}

export interface ISubmissionHistoryRow {
  submissionUploadId: string;
  status: string;
  createDate: string;
  submissionId?: number;
}

export interface SubmissionSubmitter {
  guid: string;
  identifier: string;
  identitySource: BioHubIdentitySource;
}

export type SubmissionArchiveFormat = 'tar' | 'tar.gz';

export interface CreateSubmissionRequest {
  client_id: string;
  bytes: number;
  archiveFormat?: SubmissionArchiveFormat;
  name: string;
  description: string;
  comment: string;
  /**
   * People BioHub adds, with the caller, to the team of the new submission and of its first upload. Members of the
   * submission team have access to the whole submission, including secured features.
   */
  submitters?: SubmissionSubmitter[];
  blueprint_id?: number;
}

export interface CreateExistingSubmissionUploadRequest {
  bytes: number;
  archiveFormat?: SubmissionArchiveFormat;
  name?: string;
  description?: string;
  comment?: string;
  /**
   * People BioHub adds, with the caller, to the team of the new upload only. They may manage that upload, but are not
   * added to the team of the submission, so this gives them no access to the submission.
   */
  submitters?: SubmissionSubmitter[];
  blueprint_id?: number;
}

export interface UploadPart {
  partNumber: number;
  url: string;
  partSizeBytes: number;
}

export interface UploadPartByteRange extends UploadPart {
  start: number;
  end: number;
}

export interface SubmissionUploadInitiateResponse {
  submissionUuid: string;
  submissionUploadId: string;
  uploadId: string;
  s3UploadId: string;
  uploadArchiveId: string;
  key: string;
  partCount: number;
  presignedUrls: UploadPart[];
}

export interface UploadResult {
  PartNumber: number;
  ETag: string;
}

export interface UploadTarFilePartsOptions {
  concurrencyLimit?: number;
}
