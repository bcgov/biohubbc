import axios, { AxiosError } from 'axios';
import chai, { expect } from 'chai';
import fs from 'fs';
import { describe } from 'mocha';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import sinon from 'sinon';
import sinonChai from 'sinon-chai';
import * as tarStream from 'tar-stream';
import { getMockDBConnection } from '../__mocks__/db';
import { SYSTEM_IDENTITY_SOURCE } from '../constants/database';
import { PROJECT_ROLE } from '../constants/roles';
import { SurveyObservationRecord } from '../database-models/survey_observation';
import { ApiError, ApiErrorType } from '../errors/api-error';
import {
  BiohubFeatureType,
  PostSurveySubmissionToBioHubObject,
  PUBLISHABLE_FEATURE_TYPES
} from '../models/biohub-create';
import { GetSurveyData } from '../models/survey-view';
import { ISurveyAttachment, ISurveyReportAttachment } from '../repositories/attachment-repository';
import { ObservationRecordWithSamplingAndSubcountData } from '../repositories/observation-repository/observation-repository.interface';
import { TelemetryVendorEnum } from '../repositories/telemetry-repositories/telemetry-vendor-repository.interface';
import { envConfigDependencies as envConfig } from '../utils/env-config';
import { featureFlagDependencies as featureFlagUtils } from '../utils/feature-flag-utils';
import { AttachmentService } from './attachment-service';
import { CodeService } from './code-service';
import { ICritterDetailed } from './critterbase-service';
import { SurveyHabitatFeatureService } from './habitat-feature-services/survey-habitat-feature-service';
import { HistoryPublishService } from './history-publish-service';
import { KeycloakService } from './keycloak-service';
import { ObservationService } from './observation-services/observation-service';
import { BIOHUB_MAX_SUBMITTERS, PlatformService, SubmitterCandidate } from './platform-service';
import { ProjectParticipationService } from './project-participation-service';
import { SamplePeriodService } from './sample-period-service';
import { SampleSiteService } from './sample-site-service';
import { SampleTechniqueService } from './sample-technique-service';
import { SiteSelectionStrategyService } from './site-selection-strategy-service';
import { SurveyCritterService } from './survey-critter-service';
import { SurveyService } from './survey-service';
import { TelemetryDeploymentService } from './telemetry-services/telemetry-deployment-service';
import { TelemetryDeviceService } from './telemetry-services/telemetry-device-service';
import { TelemetryVendorService } from './telemetry-services/telemetry-vendor-service';

chai.use(sinonChai);

const publisher = {
  guid: '11111111-1111-1111-1111-111111111111',
  identifier: 'JSMITH',
  identitySource: SYSTEM_IDENTITY_SOURCE.IDIR as const
};

/**
 * Builds a SIMS user who may be sent to BioHub as a submitter.
 *
 * @param {number} systemUserId
 * @param {Partial<SubmitterCandidate>} [overrides]
 * @return {*}  {SubmitterCandidate}
 */
const buildSubmitterCandidate = (
  systemUserId: number,
  overrides?: Partial<SubmitterCandidate>
): SubmitterCandidate => ({
  system_user_id: systemUserId,
  user_guid: `guid-${systemUserId}`,
  user_identifier: `USER${systemUserId}`,
  identity_source: SYSTEM_IDENTITY_SOURCE.IDIR,
  record_end_date: null,
  ...overrides
});

describe('PlatformService', () => {
  afterEach(() => {
    sinon.restore();
  });

  describe('getTaxonByScientificName', () => {
    it('should return a taxon by scientific name', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockAxiosResponse = {
        data: {
          searchResponse: [
            {
              tsn: 1,
              scientificName: 'alces alces'
            }
          ]
        }
      };

      const getEnvironmentVariableStub = sinon.stub(envConfig, 'getEnvironmentVariable');
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      const axiosStub = sinon.stub(axios, 'get').resolves(mockAxiosResponse);

      getEnvironmentVariableStub.onCall(0).returns('/taxon');
      getEnvironmentVariableStub.onCall(1).returns('https://url.com');

      const taxon = await platformService.getTaxonByScientificName('Alces alces');

      expect(axiosStub.getCall(0).args[1]?.headers?.authorization).to.equal('Bearer token');
      expect(axiosStub.getCall(0).args[1]?.params).to.deep.equal({ terms: ['Alces', 'alces'] });

      expect(taxon).to.deep.equal({ tsn: 1, scientificName: 'alces alces' });
    });

    it('should return a null when unable to find match by scientific name', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockAxiosResponse = {
        data: {
          searchResponse: [
            {
              tsn: 1,
              scientificName: 'unknown taxon'
            }
          ]
        }
      };

      const getEnvironmentVariableStub = sinon.stub(envConfig, 'getEnvironmentVariable');
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      const axiosStub = sinon.stub(axios, 'get').resolves(mockAxiosResponse);

      getEnvironmentVariableStub.onCall(0).returns('/taxon');
      getEnvironmentVariableStub.onCall(1).returns('https://url.com');

      const taxon = await platformService.getTaxonByScientificName('Alces alces');

      expect(axiosStub.getCall(0).args[1]?.headers?.authorization).to.equal('Bearer token');
      expect(axiosStub.getCall(0).args[1]?.params).to.deep.equal({ terms: ['Alces', 'alces'] });

      expect(taxon).to.be.null;
    });

    it('should return a null error thrown', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const getEnvironmentVariableStub = sinon.stub(envConfig, 'getEnvironmentVariable');
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      const axiosStub = sinon.stub(axios, 'get').rejects(new Error('error'));

      getEnvironmentVariableStub.onCall(0).returns('/taxon');
      getEnvironmentVariableStub.onCall(1).returns('https://url.com');

      const taxon = await platformService.getTaxonByScientificName('Alces alces');

      expect(axiosStub.getCall(0).args[1]?.headers?.authorization).to.equal('Bearer token');
      expect(axiosStub.getCall(0).args[1]?.params).to.deep.equal({ terms: ['Alces', 'alces'] });

      expect(taxon).to.be.null;
    });
  });

  describe('submitSurveyToBioHub', () => {
    let getProjectParticipantsStub: sinon.SinonStub;

    beforeEach(() => {
      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ project_id: 20 } as any);
      getProjectParticipantsStub = sinon
        .stub(ProjectParticipationService.prototype, 'getProjectParticipants')
        .resolves([]);
    });

    afterEach(() => {
      sinon.restore();
    });

    it('throws an error if publishing to BioHub is not currently enabled.', async () => {
      sinon.stub(featureFlagUtils, 'isFeatureFlagPresent').returns(true);

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      try {
        await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);
        expect.fail();
      } catch (error) {
        expect((error as Error).message).to.equal('Publishing to BioHub is not currently enabled.');
      }
    });

    it('throws error when initiate upload fails', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);

      const getKeycloakServiceTokenStub = sinon
        .stub(KeycloakService.prototype, 'getKeycloakServiceToken')
        .resolves('token');

      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);

      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);

      const _generateSurveyDataPackageStub = sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves({ id: '123-456-789', name: 'Test', description: 'Test Description' } as unknown as any);

      sinon
        .stub(PlatformService.prototype, '_flattenToBlockModel')
        .returns([
          { id: 'test-survey-root-id', type: BiohubFeatureType.SURVEY, properties: {}, content: [], parent: null }
        ]);

      sinon.stub(PlatformService.prototype, '_createTarArchive').resolves();

      sinon.stub(fs, 'statSync').callsFake(() => ({ size: 1024 }));

      const _initiateSubmissionUploadStub = sinon
        .stub(PlatformService.prototype, '_initiateSubmissionUpload')
        .rejects(
          new ApiError(ApiErrorType.UNKNOWN, 'Failed to initiate submission upload to BioHub: User account is inactive')
        );
      const insertSurveyMetadataPublishRecordStub = sinon
        .stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord')
        .resolves();

      try {
        await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);
        expect.fail('Should have thrown an error');
      } catch (error) {
        const noSurveyAttachments: unknown[] = [];
        const noReportAttachments: unknown[] = [];

        expect((error as Error).message).to.equal(
          'Failed to initiate submission upload to BioHub: User account is inactive'
        );
        // A BioHub rejection must not record a publish
        expect(insertSurveyMetadataPublishRecordStub).to.not.have.been.called;
        expect(getKeycloakServiceTokenStub).to.have.been.calledOnce;
        expect(_generateSurveyDataPackageStub).to.have.been.calledOnceWith(
          1,
          noSurveyAttachments,
          noReportAttachments,
          'test',
          sinon.match((value) => value instanceof Set)
        );
        expect(_initiateSubmissionUploadStub).to.have.been.calledOnce;
      }
    });

    it('should submit survey to BioHub successfully', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      // First publish: the publisher and every project participant are sent, once each
      getProjectParticipantsStub.resolves([
        buildSubmitterCandidate(1, { user_guid: publisher.guid.toUpperCase(), user_identifier: publisher.identifier }),
        buildSubmitterCandidate(2),
        buildSubmitterCandidate(3, { identity_source: SYSTEM_IDENTITY_SOURCE.BCEID_BUSINESS })
      ]);
      const submitters = [
        publisher,
        { guid: 'guid-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR },
        { guid: 'guid-3', identifier: 'USER3', identitySource: SYSTEM_IDENTITY_SOURCE.BCEID_BUSINESS }
      ];

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);

      const getKeycloakServiceTokenStub = sinon
        .stub(KeycloakService.prototype, 'getKeycloakServiceToken')
        .resolves('token');

      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);

      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);

      const _generateSurveyDataPackageStub = sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves({ id: '123-456-789', name: 'Test', description: 'Test Description' } as unknown as any);

      sinon
        .stub(PlatformService.prototype, '_flattenToBlockModel')
        .returns([
          { id: 'test-survey-root-id', type: BiohubFeatureType.SURVEY, properties: {}, content: [], parent: null }
        ]);

      sinon.stub(PlatformService.prototype, '_createTarArchive').resolves();

      sinon.stub(fs, 'statSync').callsFake(() => ({ size: 1024 }));
      sinon.stub(fs, 'unlinkSync').callsFake(() => {});

      const submissionUuidFromApi = '550e8400-e29b-41d4-a716-446655440001';
      const mockUploadResponse = {
        submissionUuid: submissionUuidFromApi,
        submissionUploadId: '660e8400-e29b-41d4-a716-446655440001',
        uploadId: 'upload-123-456-789',
        s3UploadId: 's3-upload-id',
        uploadArchiveId: 'archive-id',
        key: 's3-key',
        presignedUrls: [{ partNumber: 1, url: 'https://s3.amazonaws.com/presigned-url', partSizeBytes: 55 }],
        partCount: 1
      };

      const _initiateSubmissionUploadStub = sinon
        .stub(PlatformService.prototype, '_initiateSubmissionUpload')
        .resolves(mockUploadResponse);

      const _uploadTarFilePartsStub = sinon
        .stub(PlatformService.prototype, '_uploadTarFileParts')
        .resolves([{ PartNumber: 1, ETag: 'etag-123' }]);

      const _completeSubmissionUploadStub = sinon
        .stub(PlatformService.prototype, '_completeSubmissionUpload')
        .resolves();

      const insertSurveyMetadataPublishRecordStub = sinon
        .stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord')
        .resolves();

      const response = await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);

      const noSurveyAttachments: unknown[] = [];
      const noReportAttachments: unknown[] = [];

      expect(getKeycloakServiceTokenStub).to.have.been.calledOnce;
      expect(_generateSurveyDataPackageStub).to.have.been.calledOnceWith(
        1,
        noSurveyAttachments,
        noReportAttachments,
        'test',
        sinon.match((value) => value instanceof Set)
      );
      expect(_initiateSubmissionUploadStub).to.have.been.calledOnceWith(
        'token',
        1024,
        { id: '123-456-789', name: 'Test', description: 'Test Description' },
        'test',
        null,
        submitters
      );
      expect(getProjectParticipantsStub).to.have.been.calledOnceWith(20);
      expect(_uploadTarFilePartsStub).to.have.been.calledOnce;
      expect(_completeSubmissionUploadStub).to.have.been.calledOnceWith(
        'token',
        'upload-123-456-789',
        's3-upload-id',
        's3-key',
        [{ PartNumber: 1, ETag: 'etag-123' }]
      );
      expect(insertSurveyMetadataPublishRecordStub).to.have.been.calledOnceWith({
        survey_id: 1,
        submission_uuid: submissionUuidFromApi
      });
      expect(response).to.eql({ submission_uuid: submissionUuidFromApi });
    });

    it('should use re-publish endpoint and existing submission_uuid when survey was previously published', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const existingSubmissionUuid = '550e8400-e29b-41d4-a716-446655440000';
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon
        .stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord')
        .resolves({ submission_uuid: existingSubmissionUuid } as any);

      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);
      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);
      sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves({ id: '123-456-789', name: 'Test', description: 'Test Description' } as unknown as any);
      sinon
        .stub(PlatformService.prototype, '_flattenToBlockModel')
        .returns([
          { id: 'test-survey-root-id', type: BiohubFeatureType.SURVEY, properties: {}, content: [], parent: null }
        ]);
      sinon.stub(PlatformService.prototype, '_createTarArchive').resolves();
      getProjectParticipantsStub.resolves([
        { ...buildSubmitterCandidate(2), project_role_names: [PROJECT_ROLE.COORDINATOR] },
        { ...buildSubmitterCandidate(3), project_role_names: [PROJECT_ROLE.COLLABORATOR] }
      ]);

      sinon.stub(fs, 'statSync').callsFake(() => ({ size: 1024 }));
      sinon.stub(fs, 'unlinkSync').callsFake(() => {});

      const mockUploadResponse = {
        submissionUuid: existingSubmissionUuid,
        submissionUploadId: '660e8400-e29b-41d4-a716-446655440002',
        uploadId: 'multipart-session-upload-id',
        s3UploadId: 's3-upload-id',
        uploadArchiveId: 'archive-id',
        key: 's3-key',
        presignedUrls: [{ partNumber: 1, url: 'https://s3.amazonaws.com/presigned-url', partSizeBytes: 55 }],
        partCount: 1
      };

      const _initiateSubmissionUploadStub = sinon
        .stub(PlatformService.prototype, '_initiateSubmissionUpload')
        .resolves(mockUploadResponse);
      sinon.stub(PlatformService.prototype, '_uploadTarFileParts').resolves([{ PartNumber: 1, ETag: 'etag-123' }]);
      sinon.stub(PlatformService.prototype, '_completeSubmissionUpload').resolves();

      const insertSurveyMetadataPublishRecordStub = sinon
        .stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord')
        .resolves();

      const response = await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);

      expect(_initiateSubmissionUploadStub).to.have.been.calledOnceWith(
        'token',
        1024,
        { id: '123-456-789', name: 'Test', description: 'Test Description' },
        'test',
        existingSubmissionUuid,
        [publisher, { guid: 'guid-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR }]
      );
      // A re-publish sends the person publishing and the project Coordinators, to manage the new upload
      expect(getProjectParticipantsStub).to.have.been.calledOnceWith(20);
      expect(insertSurveyMetadataPublishRecordStub).to.have.been.calledOnceWith({
        survey_id: 1,
        submission_uuid: existingSubmissionUuid
      });
      expect(response).to.eql({ submission_uuid: existingSubmissionUuid });
    });
  });

  describe('_getSurveySubmitters', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('returns the publisher and the participants of the survey project on a first publish', async () => {
      const platformService = new PlatformService(getMockDBConnection());

      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ project_id: 20 } as any);
      const getProjectParticipantsStub = sinon
        .stub(ProjectParticipationService.prototype, 'getProjectParticipants')
        .resolves([
          { ...buildSubmitterCandidate(2), project_role_names: [PROJECT_ROLE.OBSERVER] },
          { ...buildSubmitterCandidate(3), project_role_names: [PROJECT_ROLE.COORDINATOR] }
        ] as any);

      const submitters = await platformService._getSurveySubmitters(1, publisher, false);

      expect(getProjectParticipantsStub).to.have.been.calledOnceWith(20);
      expect(submitters).to.eql([
        publisher,
        { guid: 'guid-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR },
        { guid: 'guid-3', identifier: 'USER3', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR }
      ]);
    });

    it('returns the publisher and only the project Coordinators on a re-publish', async () => {
      const platformService = new PlatformService(getMockDBConnection());

      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ project_id: 20 } as any);
      const getProjectParticipantsStub = sinon
        .stub(ProjectParticipationService.prototype, 'getProjectParticipants')
        .resolves([
          { ...buildSubmitterCandidate(2), project_role_names: [PROJECT_ROLE.COORDINATOR] },
          { ...buildSubmitterCandidate(3), project_role_names: [PROJECT_ROLE.COLLABORATOR] },
          { ...buildSubmitterCandidate(4), project_role_names: [PROJECT_ROLE.OBSERVER] },
          // An ended Coordinator is never sent
          {
            ...buildSubmitterCandidate(5, { record_end_date: '2026-01-01' }),
            project_role_names: [PROJECT_ROLE.COORDINATOR]
          }
        ] as any);

      const submitters = await platformService._getSurveySubmitters(1, publisher, true);

      expect(getProjectParticipantsStub).to.have.been.calledOnceWith(20);
      expect(submitters).to.eql([
        publisher,
        { guid: 'guid-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR }
      ]);
    });

    it('fails before the archive is built when too many people need access', async () => {
      const platformService = new PlatformService(getMockDBConnection());

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);
      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ project_id: 20 } as any);
      sinon
        .stub(ProjectParticipationService.prototype, 'getProjectParticipants')
        .resolves(
          Array.from({ length: BIOHUB_MAX_SUBMITTERS }, (_, index) => buildSubmitterCandidate(index + 2)) as any
        );
      const getKeycloakServiceTokenStub = sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken');
      const _initiateSubmissionUploadStub = sinon.stub(PlatformService.prototype, '_initiateSubmissionUpload');
      const insertSurveyMetadataPublishRecordStub = sinon.stub(
        HistoryPublishService.prototype,
        'insertSurveyMetadataPublishRecord'
      );

      try {
        await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);
        expect.fail();
      } catch (error) {
        expect((error as Error).message).to.include('101 people would be sent to BioHub as submitters');
        expect(getKeycloakServiceTokenStub).to.not.have.been.called;
        expect(_initiateSubmissionUploadStub).to.not.have.been.called;
        expect(insertSurveyMetadataPublishRecordStub).to.not.have.been.called;
      }
    });
  });

  describe('_buildSubmitters', () => {
    const platformService = new PlatformService(getMockDBConnection());

    it('returns the publisher first, with only the fields BioHub accepts', () => {
      const submitters = platformService._buildSubmitters({ ...publisher, extra: 'field' } as any, [
        { ...buildSubmitterCandidate(2), email: 'user2@example.com', display_name: 'User Two' } as SubmitterCandidate
      ]);

      expect(submitters).to.eql([
        publisher,
        { guid: 'guid-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR }
      ]);
    });

    it('removes duplicate GUIDs, ignoring case', () => {
      const submitters = platformService._buildSubmitters(publisher, [
        // The publisher is also a participant
        buildSubmitterCandidate(1, { user_guid: publisher.guid.toUpperCase() }),
        buildSubmitterCandidate(2, { user_guid: 'ABCDEF-2' }),
        buildSubmitterCandidate(3, { user_guid: 'abcdef-2' })
      ]);

      expect(submitters).to.eql([
        publisher,
        { guid: 'ABCDEF-2', identifier: 'USER2', identitySource: SYSTEM_IDENTITY_SOURCE.IDIR }
      ]);
    });

    it('leaves out users whose identity source BioHub does not support', () => {
      const submitters = platformService._buildSubmitters(publisher, [
        buildSubmitterCandidate(2, { identity_source: SYSTEM_IDENTITY_SOURCE.SYSTEM }),
        buildSubmitterCandidate(3, { identity_source: SYSTEM_IDENTITY_SOURCE.DATABASE }),
        buildSubmitterCandidate(4, { identity_source: SYSTEM_IDENTITY_SOURCE.BCEID_BASIC }),
        buildSubmitterCandidate(5, { identity_source: SYSTEM_IDENTITY_SOURCE.BCEID_BUSINESS })
      ]);

      expect(submitters).to.eql([
        publisher,
        { guid: 'guid-4', identifier: 'USER4', identitySource: SYSTEM_IDENTITY_SOURCE.BCEID_BASIC },
        { guid: 'guid-5', identifier: 'USER5', identitySource: SYSTEM_IDENTITY_SOURCE.BCEID_BUSINESS }
      ]);
    });

    it('leaves out ended users and users with no GUID or identifier', () => {
      const submitters = platformService._buildSubmitters(publisher, [
        buildSubmitterCandidate(2, { record_end_date: '2026-01-01' }),
        buildSubmitterCandidate(3, { user_guid: null }),
        buildSubmitterCandidate(4, { user_guid: '' }),
        buildSubmitterCandidate(5, { user_identifier: '' })
      ]);

      expect(submitters).to.eql([publisher]);
    });

    it('accepts exactly the maximum number of submitters', () => {
      const users = Array.from({ length: BIOHUB_MAX_SUBMITTERS - 1 }, (_, index) => buildSubmitterCandidate(index + 2));

      const submitters = platformService._buildSubmitters(publisher, users);

      expect(submitters).to.have.length(BIOHUB_MAX_SUBMITTERS);
    });

    it('does not count duplicates or left out users towards the maximum', () => {
      const users = [
        ...Array.from({ length: BIOHUB_MAX_SUBMITTERS - 1 }, (_, index) => buildSubmitterCandidate(index + 2)),
        buildSubmitterCandidate(500, { user_guid: 'GUID-2' }),
        buildSubmitterCandidate(501, { identity_source: SYSTEM_IDENTITY_SOURCE.SYSTEM }),
        buildSubmitterCandidate(502, { record_end_date: '2026-01-01' })
      ];

      const submitters = platformService._buildSubmitters(publisher, users);

      expect(submitters).to.have.length(BIOHUB_MAX_SUBMITTERS);
    });

    it('throws an error, and does not cut the list, when there are more than the maximum number of submitters', () => {
      const users = Array.from({ length: BIOHUB_MAX_SUBMITTERS }, (_, index) => buildSubmitterCandidate(index + 2));

      expect(() => platformService._buildSubmitters(publisher, users)).to.throw(
        'Failed to publish survey, 101 people would be sent to BioHub as submitters, but BioHub accepts at most 100.'
      );
    });
  });

  describe('getSurveyPublishableFeatures', () => {
    it('includes parent feature types when only child data exists', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(SampleSiteService.prototype, 'getSampleSitesCountBySurveyId').resolves(0);
      sinon.stub(SamplePeriodService.prototype, 'getSamplePeriodsCountForSurvey').resolves(1);
      sinon.stub(SampleTechniqueService.prototype, 'getSamplingTechniquesCountForSurvey').resolves(0);
      sinon.stub(ObservationService.prototype, 'getSurveyObservationsCount').resolves(0);
      sinon.stub(SurveyHabitatFeatureService.prototype, 'getSurveyHabitatFeaturesCount').resolves(0);
      sinon.stub(TelemetryDeviceService.prototype, 'getDevicesCount').resolves(0);
      sinon.stub(TelemetryDeploymentService.prototype, 'getDeploymentsCount').resolves(1);
      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmissionCount').resolves(0);
      sinon.stub(SurveyService.prototype, 'getSurveyLocationsData').resolves([]);
      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);
      sinon.stub(SurveyCritterService.prototype, 'getCritterbaseSurveyCritters').resolves([]);
      sinon.stub(SampleSiteService.prototype, 'getSampleSitesForSurveyId').resolves([]);
      sinon.stub(SiteSelectionStrategyService.prototype, 'getSiteSelectionDataForBioHubSubmission').resolves({
        stratums: [],
        strategies: []
      });
      sinon
        .stub(TelemetryVendorService.prototype, 'getTelemetryForSurvey')
        .resolves([[], { count: 1, start_date: null, end_date: null }]);

      const response = await platformService.getSurveyPublishableFeatures(1);

      expect(response.featureTypes).to.include(BiohubFeatureType.SAMPLE_PERIOD);
      expect(response.featureTypes).to.include(BiohubFeatureType.SAMPLE_SITE);
      expect(response.featureTypes).to.include(BiohubFeatureType.TELEMETRY);
      expect(response.featureTypes).to.include(BiohubFeatureType.TELEMETRY_DEPLOYMENT);
      expect(response.featureTypes).to.include(BiohubFeatureType.TELEMETRY_DEVICE);
      expect(response.featureTypes).to.include(BiohubFeatureType.TELEMETRY_FREQUENCY);
    });
  });

  describe('_generateSurveyDataPackage', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should generate survey data package successfully', async () => {
      // Add stub for getSurveyPartnershipsData to prevent undefined rows error
      sinon.stub(SurveyService.prototype, 'getSurveyPartnershipsData').resolves({
        indigenous_partnerships: [],
        stakeholder_partnerships: []
      });

      // Add stub for getSpeciesData
      sinon.stub(SurveyService.prototype, 'getSpeciesData').resolves({
        focal_species: []
      } as any);
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const getSurveyDataStub = sinon
        .stub(SurveyService.prototype, 'getSurveyData')
        .resolves({ id: 1, uuid: '1', survey_types: [] } as any);

      const getSurveyPurposeAndMethodologyStub = sinon
        .stub(SurveyService.prototype, 'getSurveyPurposeAndMethodology')
        .resolves({ additional_details: 'a description of the purpose' } as any);

      const getSurveyObservationsWithSupplementaryDataStub = sinon
        .stub(ObservationService.prototype, 'getSurveyObservationsWithSupplementaryAndSamplingDataAndAttributeData')
        .resolves({
          surveyObservations: [{ survey_observation_id: 2 } as unknown as ObservationRecordWithSamplingAndSubcountData],
          supplementaryObservationData: {
            observationCount: 1,
            qualitative_measurements: [],
            quantitative_measurements: [],
            qualitative_environments: [
              {
                environment_qualitative_id: '123e4567-e89b-12d3-a456-426614174000',
                name: 'Temperature Category',
                description: null,
                options: [
                  {
                    environment_qualitative_option_id: '223e4567-e89b-12d3-a456-426614174001',
                    environment_qualitative_id: '123e4567-e89b-12d3-a456-426614174000',
                    name: 'Cold',
                    description: null
                  }
                ]
              }
            ],
            quantitative_environments: [
              {
                environment_quantitative_id: '323e4567-e89b-12d3-a456-426614174002',
                name: 'Wind Speed',
                description: null,
                min: null,
                max: null,
                unit: 'meter'
              }
            ],
            sampling_data: []
          }
        });

      const getSurveyLocationsDataStub = sinon
        .stub(SurveyService.prototype, 'getSurveyLocationsData')
        .resolves([] as any);

      const getCritterbaseSurveyCrittersStub = sinon
        .stub(SurveyCritterService.prototype, 'getCritterbaseSurveyCritters')
        .resolves([]);

      const getAllCodeSetsStub = sinon.stub(CodeService.prototype, 'getAllCodeSets').resolves({
        observation_signs: [],
        habitat_feature_types: [],
        telemetry_device_makes: [],
        frequency_units: []
      } as any);

      const getAllCodesetCategoriesStub = sinon.stub(CodeService.prototype, 'getAllCodesetCategories').resolves([]);

      const getSampleSitesForSurveyIdStub = sinon
        .stub(SampleSiteService.prototype, 'getSampleSitesForSurveyId')
        .resolves([]);

      const getSampleSitesGeometryBySurveyIdStub = sinon
        .stub(SampleSiteService.prototype, 'getSampleSitesGeometryBySurveyId')
        .resolves([]);

      const getSamplePeriodsForSurveyStub = sinon
        .stub(SamplePeriodService.prototype, 'getSamplePeriodsForSurvey')
        .resolves([]);

      const getSamplingTechniquesForSurveyStub = sinon
        .stub(SampleTechniqueService.prototype, 'getSamplingTechniquesForSurvey')
        .resolves([]);

      const getSurveyHabitatFeaturesStub = sinon
        .stub(SurveyHabitatFeatureService.prototype, 'getSurveyHabitatFeatures')
        .resolves([]);

      const getDevicesForSurveyStub = sinon.stub(TelemetryDeviceService.prototype, 'getDevicesForSurvey').resolves([]);

      const getDeploymentsForSurveyStub = sinon
        .stub(TelemetryDeploymentService.prototype, 'getDeploymentsForSurvey')
        .resolves([]);

      const getSiteSelectionDataForBioHubSubmissionStub = sinon
        .stub(SiteSelectionStrategyService.prototype, 'getSiteSelectionDataForBioHubSubmission')
        .resolves({ strategies: [], stratums: [] });

      const response = await platformService._generateSurveyDataPackage(1, [], [], 'a comment about the submission');

      expect(getSurveyDataStub).to.have.been.calledOnceWith(1);
      expect(getSurveyPurposeAndMethodologyStub).to.have.been.calledOnceWith(1);
      expect(getSurveyObservationsWithSupplementaryDataStub).to.have.been.calledOnceWith(1);
      expect(getSurveyLocationsDataStub).to.have.been.calledOnceWith(1);
      expect(getCritterbaseSurveyCrittersStub).to.have.been.calledOnceWith(1);
      expect(getAllCodeSetsStub).to.have.been.calledOnce;
      expect(getAllCodesetCategoriesStub).to.have.been.calledOnce;
      expect(getSampleSitesForSurveyIdStub).to.have.been.calledOnceWith(1, {});
      expect(getSampleSitesGeometryBySurveyIdStub).to.have.been.calledOnceWith(1);
      expect(getSamplePeriodsForSurveyStub).to.have.been.calledOnceWith(1, {});
      expect(getSamplingTechniquesForSurveyStub).to.have.been.calledOnceWith(1);
      expect(getSurveyHabitatFeaturesStub).to.have.been.calledOnceWith(1);
      expect(getDevicesForSurveyStub).to.have.been.calledOnceWith(1);
      expect(getDeploymentsForSurveyStub).to.have.been.calledOnceWith(1);
      expect(getSiteSelectionDataForBioHubSubmissionStub).to.have.been.calledOnceWith(1);
      expect(response).to.have.property('id');
      expect(response).to.have.property('description', 'a description of the purpose');
      expect(response).to.have.property('comment', 'a comment about the submission');
      expect(response.content).to.have.property('type', BiohubFeatureType.SURVEY);
      expect(response.content.properties).to.have.property('survey_id', 1);
    });

    it('loads animal records when telemetry deployments are selected without animal feature type', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ id: 1, uuid: '1', survey_types: [] } as any);
      sinon
        .stub(SurveyService.prototype, 'getSurveyPurposeAndMethodology')
        .resolves({ additional_details: 'a description of the purpose' } as any);
      sinon.stub(SurveyService.prototype, 'getSurveyPartnershipsData').resolves({
        indigenous_partnerships: [],
        stakeholder_partnerships: []
      });
      sinon.stub(SurveyService.prototype, 'getSpeciesData').resolves({ focal_species: [] } as any);
      sinon.stub(CodeService.prototype, 'getAllCodeSets').resolves({} as any);
      sinon.stub(CodeService.prototype, 'getAllCodesetCategories').resolves([]);
      sinon
        .stub(SiteSelectionStrategyService.prototype, 'getSiteSelectionDataForBioHubSubmission')
        .resolves({ strategies: [], stratums: [] });
      sinon.stub(TelemetryDeploymentService.prototype, 'getDeploymentsForSurvey').resolves([]);

      const getCritterbaseSurveyCrittersStub = sinon
        .stub(SurveyCritterService.prototype, 'getCritterbaseSurveyCritters')
        .resolves([]);

      await platformService._generateSurveyDataPackage(
        1,
        [],
        [],
        'a comment about the submission',
        new Set([BiohubFeatureType.TELEMETRY_DEPLOYMENT])
      );

      expect(getCritterbaseSurveyCrittersStub).to.have.been.calledOnceWith(1);
    });
  });

  describe('_flattenToBlockModel', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should flatten nested structure with child_features', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const nestedData = {
        content: {
          id: 'root-id',
          type: BiohubFeatureType.SURVEY,
          properties: { name: 'Test Survey' },
          child_features: [
            {
              id: 'child-1',
              type: 'species_observation',
              properties: {
                count: 5,
                environmental_condition: null,
                environmental_condition_value: null,
                subcount_comment: null,
                subcount_count: null,
                subcount_measurement_type: null,
                subcount_measurement_value: null
              },
              child_features: []
            }
          ]
        }
      };

      const result = platformService._flattenToBlockModel(nestedData);

      expect(result).to.have.length(2);
      expect(result.find((b) => b.id === 'root-id')).to.deep.include({
        id: 'root-id',
        type: BiohubFeatureType.SURVEY,
        parent: null,
        content: ['child-1']
      });
      expect(result.find((b) => b.id === 'child-1')).to.deep.include({
        id: 'child-1',
        type: 'species_observation',
        parent: 'root-id',
        content: []
      });
    });

    it('should handle data without content', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const nestedData = {};

      const result = platformService._flattenToBlockModel(nestedData);

      expect(result).to.have.length(0);
    });

    it('should handle blocks without type', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const nestedData = {
        content: {
          id: 'test-id',
          properties: { name: 'Test' }
        }
      };

      const result = platformService._flattenToBlockModel(nestedData);

      expect(result).to.have.length(1);
      expect(result[0].type).to.equal('unknown');
    });

    it('should exclude codeset child IDs from parent content', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const nestedData = {
        content: {
          id: 'survey-root-id',
          type: BiohubFeatureType.SURVEY,
          properties: { name: 'Test Survey' },
          child_features: [
            {
              id: 'observation-id',
              type: 'species_observation',
              properties: { count: 1 },
              child_features: []
            },
            {
              id: 'codeset-id',
              type: BiohubFeatureType.CODESET,
              properties: { categories: {} },
              child_features: []
            }
          ]
        }
      };

      const result = platformService._flattenToBlockModel(nestedData);

      expect(result).to.have.length(3);

      const surveyBlock = result.find((b) => b.id === 'survey-root-id');
      expect(surveyBlock?.content).to.deep.equal(['observation-id']);
      expect(result.find((b) => b.id === 'codeset-id')).to.deep.include({
        id: 'codeset-id',
        type: BiohubFeatureType.CODESET,
        parent: 'survey-root-id',
        content: []
      });
    });

    it('should throw when two features share an id', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const nestedData = {
        content: {
          id: 'survey-root-id',
          type: BiohubFeatureType.SURVEY,
          properties: {},
          child_features: [
            { id: 'duplicate-id', type: BiohubFeatureType.OBSERVATION, properties: {}, child_features: [] },
            { id: 'duplicate-id', type: BiohubFeatureType.SAMPLE_SITE, properties: {}, child_features: [] }
          ]
        }
      };

      expect(() => platformService._flattenToBlockModel(nestedData)).to.throw(
        'Failed to flatten survey data package, found a duplicate feature id.'
      );
    });
  });

  describe('feature ids', () => {
    // A survey with at least one feature of every publishable type
    const buildSurveyDataPackage = () =>
      new PostSurveySubmissionToBioHubObject(
        {
          id: 1,
          uuid: '8f9e0c4a-6d5b-4c1e-9a7f-2b3c4d5e6f70',
          project_id: 1,
          survey_name: 'Survey',
          start_date: '2024-01-01',
          end_date: null,
          progress_id: 1,
          survey_types: [],
          revision_count: 0
        } as unknown as GetSurveyData,
        { intended_outcome_ids: [], additional_details: 'Details', revision_count: 0 },
        [
          {
            survey_observation_id: 11,
            survey_id: 1,
            survey_sample_period_id: 41,
            latitude: 49,
            longitude: -123,
            count: 1,
            itis_tsn: 180543,
            itis_scientific_name: 'Ursus americanus',
            observation_time: null,
            observation_date: '2024-06-01',
            observation_sign_id: null
          } as unknown as SurveyObservationRecord
        ],
        {
          surveyGeometry: { type: 'FeatureCollection', features: [] },
          surveyAttachments: [
            { survey_attachment_id: 21, key: 'key', file_name: 'file.txt', file_type: 'Other', file_size: '1' }
          ] as unknown as ISurveyAttachment[],
          surveyReports: [
            { survey_report_attachment_id: 21, file_name: 'report.pdf', file_size: '1', title: 'Report' }
          ] as unknown as ISurveyReportAttachment[],
          submissionComment: 'Comment'
        },
        {
          animalRecords: [
            {
              critter_id: 'critter-uuid-1',
              animal_id: 'Bear',
              itis_tsn: 180543,
              critter_comment: null,
              sex: null,
              captures: [
                {
                  capture_id: 'capture-uuid-1',
                  capture_date: '2024-05-01',
                  release_date: '2024-05-02',
                  markings: [{ marking_id: 'marking-uuid-1', marking_type: 'Ear Tag', body_location: 'Left ear' }],
                  quantitative_measurements: [
                    { measurement_quantitative_id: 'measurement-uuid-1', measurement_name: 'Weight', value: 90 }
                  ],
                  qualitative_measurements: []
                }
              ],
              mortality: { mortality_id: 'mortality-uuid-1', mortality_timestamp: '2024-07-01' }
            }
          ] as unknown as ICritterDetailed[],
          focalSpecies: {
            focal_species: [
              {
                tsn: 180543,
                scientificName: 'Ursus americanus',
                rank: 'Species',
                kingdom: 'Animalia',
                ecological_units: [
                  {
                    critterbase_collection_category_id: 'category-uuid-1',
                    critterbase_collection_unit_id: 'unit-uuid-1'
                  }
                ]
              }
            ]
          } as any,
          samplingSites: [
            {
              survey_sample_site_id: 31,
              name: 'Site',
              description: null,
              geojson: null,
              blocks: [{ survey_block_id: 51, name: 'Block', description: 'Block' }]
            }
          ],
          strata: [{ survey_stratum_id: 61, name: 'Stratum', description: 'Stratum' }],
          samplingPeriods: [{ survey_sample_period_id: 41, start_date: '2024-06-01', end_date: '2024-06-02' }] as any,
          samplingTechniques: [
            { method_technique_id: 71, method_name: 'Technique', description: null, method_lookup_id: 1 }
          ] as any,
          habitatFeatures: [
            { survey_habitat_feature_id: 81, habitat_feature_type_id: 1, count: 1, observed_date: '2024-06-01' }
          ] as any,
          telemetryDevices: [{ device_id: 91, device_make_id: 1, serial: '123' }] as any,
          telemetryDeployments: [
            { deployment_id: 101, critterbase_critter_id: 'critter-uuid-1', frequency: 150, frequency_unit_id: 1 }
          ] as any,
          telemetry: [
            {
              telemetry_id: 'telemetry-uuid-1',
              deployment_id: 101,
              vendor: TelemetryVendorEnum.LOTEK,
              acquisition_date: '2024-06-01',
              latitude: 49,
              longitude: -123
            }
          ] as any,
          surveyLocation: [{ geojson: [] }] as any,
          codesetCategories: []
        }
      );

    it('exports a feature of every publishable type', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const types = new Set(platformService._flattenToBlockModel(buildSurveyDataPackage()).map((block) => block.type));

      expect([...types]).to.include.members([BiohubFeatureType.SURVEY, ...PUBLISHABLE_FEATURE_TYPES]);
    });

    it('exports the same id, parent and content for every feature each time an unchanged survey is exported', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const toIdentity = (block: { id: string; parent: string | null; content: string[] }) => ({
        id: block.id,
        parent: block.parent,
        content: block.content
      });

      const firstExport = platformService._flattenToBlockModel(buildSurveyDataPackage()).map(toIdentity);
      const secondExport = platformService._flattenToBlockModel(buildSurveyDataPackage()).map(toIdentity);

      expect(secondExport).to.eql(firstExport);
    });

    it('exports ids derived from the source records', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const ids = platformService._flattenToBlockModel(buildSurveyDataPackage()).map((block) => block.id);

      expect(ids).to.have.members([
        '8f9e0c4a-6d5b-4c1e-9a7f-2b3c4d5e6f70',
        'survey_observation:11',
        'survey_report_attachment:21',
        'survey_attachment:21',
        'critter:critter-uuid-1',
        'capture:capture-uuid-1',
        'marking:marking-uuid-1',
        'measurement_quantitative:measurement-uuid-1',
        'capture:capture-uuid-1:release',
        'mortality:mortality-uuid-1',
        'critter:critter-uuid-1:collection_unit:unit-uuid-1',
        'survey_sample_site:31',
        'survey_sample_site:31:survey_stratum:61',
        'survey_sample_site:31:survey_block:51',
        'survey_sample_period:41',
        'method_technique:71',
        'survey_habitat_feature:81',
        'device:91',
        'deployment:101',
        'telemetry_lotek:telemetry-uuid-1',
        'deployment:101:frequency',
        'survey:1:study_area',
        'survey_stratum:61',
        'codeset'
      ]);
    });

    it('exports ids that are unique across all feature types', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const ids = platformService._flattenToBlockModel(buildSurveyDataPackage()).map((block) => block.id);

      expect(new Set(ids).size).to.equal(ids.length);
    });

    it('exports parent and content references that resolve to features in the same export', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const blocks = platformService._flattenToBlockModel(buildSurveyDataPackage());
      const ids = new Set(blocks.map((block) => block.id));

      for (const block of blocks) {
        if (block.parent !== null) {
          expect(ids, `parent of ${block.id}`).to.include(block.parent);
        }

        for (const childId of block.content) {
          expect(ids, `content of ${block.id}`).to.include(childId);
        }
      }
    });
  });

  describe('submitSurveyToBioHub - flattening and TAR creation', () => {
    beforeEach(() => {
      sinon.stub(SurveyService.prototype, 'getSurveyData').resolves({ project_id: 20 } as any);
      sinon.stub(ProjectParticipationService.prototype, 'getProjectParticipants').resolves([]);
    });

    afterEach(() => {
      sinon.restore();
    });

    it('should create flattened JSON files and TAR archive', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);
      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);

      const mockSurveyDataPackage = {
        id: 'test-survey-root-id',
        name: 'Test Survey',
        description: 'Test Description',
        content: {
          id: 'test-survey-root-id',
          type: BiohubFeatureType.SURVEY,
          properties: { survey_id: 1 },
          child_features: [
            {
              id: 'obs-1',
              type: 'species_observation',
              properties: { count: 5 }
            }
          ]
        }
      };

      sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves(mockSurveyDataPackage as unknown as any);

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);
      sinon.stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord').resolves();

      // Stub the TAR creation method to avoid fs stubbing issues
      const createTarArchiveStub = sinon.stub(PlatformService.prototype, '_createTarArchive').resolves();

      // Stub fs methods that are called but we can't stub directly
      // We'll verify through the _createTarArchive stub instead
      const flattenToBlockModelStub = sinon.stub(PlatformService.prototype, '_flattenToBlockModel').returns([
        { id: 'test-survey-root-id', type: BiohubFeatureType.SURVEY, properties: {}, content: [], parent: null },
        { id: 'obs-1', type: 'species_observation', properties: {}, content: [], parent: 'test-survey-root-id' }
      ]);

      sinon.stub(fs, 'statSync').callsFake(() => ({ size: 1024 }));
      sinon.stub(fs, 'unlinkSync').callsFake(() => {});

      const mockUploadResponse = {
        submissionUuid: '550e8400-e29b-41d4-a716-446655440001',
        submissionUploadId: '660e8400-e29b-41d4-a716-446655440003',
        uploadId: 'upload-123-456-789',
        s3UploadId: 's3-upload-id',
        uploadArchiveId: 'archive-id',
        key: 's3-key',
        presignedUrls: [{ partNumber: 1, url: 'https://s3.amazonaws.com/presigned-url', partSizeBytes: 55 }],
        partCount: 1
      };

      sinon.stub(PlatformService.prototype, '_initiateSubmissionUpload').resolves(mockUploadResponse);
      sinon.stub(PlatformService.prototype, '_uploadTarFileParts').resolves([{ PartNumber: 1, ETag: 'etag-123' }]);
      sinon.stub(PlatformService.prototype, '_completeSubmissionUpload').resolves();

      await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);

      // Verify flattening was called
      expect(flattenToBlockModelStub).to.have.been.calledOnce;

      // Verify TAR was created
      expect(createTarArchiveStub).to.have.been.calledOnce;
      expect(createTarArchiveStub.firstCall.args[3]).to.be.instanceOf(Map);
    });

    it('should handle flattening errors gracefully', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);
      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);

      const mockSurveyDataPackage = {
        id: 'test-survey-root-id',
        name: 'Test Survey',
        description: 'Test Description',
        content: { id: 'test-id', type: BiohubFeatureType.SURVEY }
      };

      sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves(mockSurveyDataPackage as unknown as any);

      sinon.stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord').resolves();

      // Stub flattening to throw error - this will cause the method to fail before upload
      sinon.stub(PlatformService.prototype, '_flattenToBlockModel').throws(new Error('File system error'));

      // Should throw error since flattening is required for the upload flow
      try {
        await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('File system error');
      }
    });

    it('should handle TAR creation errors gracefully', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(HistoryPublishService.prototype, 'getSurveyMetadataPublishRecord').resolves(null);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');

      sinon.stub(AttachmentService.prototype, 'getSurveyAttachmentsForBioHubSubmission').resolves([]);
      sinon.stub(AttachmentService.prototype, 'getSurveyReportAttachments').resolves([]);

      const mockSurveyDataPackage = {
        id: 'test-survey-root-id',
        name: 'Test Survey',
        description: 'Test Description',
        content: {
          id: 'test-survey-root-id',
          type: BiohubFeatureType.SURVEY,
          properties: { survey_id: 1 }
        }
      };

      sinon
        .stub(PlatformService.prototype, '_generateSurveyDataPackage')
        .resolves(mockSurveyDataPackage as unknown as any);

      sinon
        .stub(PlatformService.prototype, '_flattenToBlockModel')
        .returns([
          { id: 'test-survey-root-id', type: BiohubFeatureType.SURVEY, properties: {}, content: [], parent: null }
        ]);

      sinon.stub(HistoryPublishService.prototype, 'insertSurveyMetadataPublishRecord').resolves();

      // Stub TAR creation to throw error (avoiding fs stubbing issues)
      sinon.stub(PlatformService.prototype, '_createTarArchive').rejects(new Error('TAR creation error'));

      // Should throw error since TAR creation is required for the upload flow
      try {
        await platformService.submitSurveyToBioHub(1, { submissionComment: 'test' }, publisher);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('TAR creation error');
      }
    });
  });

  describe('_buildArtifactSourceKeys', () => {
    it('maps each attachment archive path to the S3 key of its file', () => {
      const platformService = new PlatformService(getMockDBConnection());

      const sourceKeys = platformService._buildArtifactSourceKeys(
        [{ file_name: 'data.csv', key: 'sims/projects/1/surveys/1/data.csv' } as ISurveyAttachment],
        [{ file_name: 'report.pdf', key: 'sims/projects/1/surveys/1/reports/report.pdf' } as ISurveyReportAttachment]
      );

      expect([...sourceKeys.entries()]).to.deep.equal([
        ['files/data.csv', 'sims/projects/1/surveys/1/data.csv'],
        ['files/report.pdf', 'sims/projects/1/surveys/1/reports/report.pdf']
      ]);
    });

    it('throws when two attachments would be written to the same archive path', () => {
      const platformService = new PlatformService(getMockDBConnection());

      expect(() =>
        platformService._buildArtifactSourceKeys(
          [{ file_name: 'same.pdf', key: 'attachments/same.pdf' } as ISurveyAttachment],
          [{ file_name: 'same.pdf', key: 'reports/same.pdf' } as ISurveyReportAttachment]
        )
      ).to.throw('more than one attachment has the same file name');
    });
  });

  describe('_createTarArchive and helper methods', () => {
    let tempDir: string;
    let tarFilePath: string;

    const readArchive = async (archivePath: string): Promise<Map<string, string>> => {
      const entries = new Map<string, string>();
      const extract = tarStream.extract();
      extract.on('entry', (header, stream, next) => {
        const chunks: Buffer[] = [];
        // tar-stream types entry chunks as unknown; a pack's entries carry Buffers.
        stream.on('data', (chunk) => chunks.push(chunk as Buffer));
        stream.on('end', () => {
          entries.set(header.name, Buffer.concat(chunks).toString());
          next();
        });
      });
      await pipeline(fs.createReadStream(archivePath), zlib.createGunzip(), extract);
      return entries;
    };

    const attachmentBlock = (id: string, type: string, artifactKey?: string) => ({
      id,
      type,
      properties: artifactKey ? { artifact_key: artifactKey } : {},
      content: [],
      parent: 'root'
    });

    beforeEach(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'platform-service-'));
      tarFilePath = path.join(tempDir, 'root.tar.gz');
    });

    afterEach(() => {
      sinon.restore();
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('finishes each file block before starting the next archive write', async () => {
      const platformService = new PlatformService(getMockDBConnection());
      const events: string[] = [];
      const fileBlocks = [{ id: 'first' }, { id: 'second' }] as any;
      sinon.stub(platformService, '_processFileBlock').callsFake(async (_pack, _root, block) => {
        events.push(`start:${block.id}`);
        await new Promise<void>((resolve) => setImmediate(resolve));
        events.push(`end:${block.id}`);
      });

      await platformService._addFileBlocksToArchive({} as any, 'root', fileBlocks, new Map());

      expect(events).to.deep.equal(['start:first', 'end:first', 'start:second', 'end:second']);
    });

    it('should write a gzip-compressed TAR archive with compact JSON files', async () => {
      const platformService = new PlatformService(getMockDBConnection());
      const blocks = [{ id: 't1', type: 'telemetry', properties: { dop: 1 }, content: [], parent: 'root' }];

      await platformService._createTarArchive('root', new Map([['telemetry', blocks]]), tarFilePath);

      const entries = await readArchive(tarFilePath);

      expect(entries.get('root/.survey-id')).to.equal('root');
      expect(entries.get('root/features/telemetry.json')).to.equal(JSON.stringify(blocks));
    });

    it('writes file and report attachment files at the path referenced by their artifact_key', async () => {
      const platformService = new PlatformService(getMockDBConnection());
      const fileBlock = attachmentBlock('survey_attachment:1', BiohubFeatureType.FILE, 'files/data.csv');
      const reportBlock = attachmentBlock('survey_report_attachment:1', BiohubFeatureType.REPORT, 'files/report.pdf');
      const sourceKeys = new Map([
        ['files/data.csv', 's3/data.csv'],
        ['files/report.pdf', 's3/reports/report.pdf']
      ]);
      const downloadStub = sinon
        .stub(platformService, '_downloadFileFromS3')
        .callsFake(async (s3Key: string) => new TextEncoder().encode(`content of ${s3Key}`));

      await platformService._createTarArchive(
        'root',
        new Map<string, any[]>([
          [BiohubFeatureType.FILE, [fileBlock]],
          [BiohubFeatureType.REPORT, [reportBlock]]
        ]),
        tarFilePath,
        sourceKeys
      );

      const entries = await readArchive(tarFilePath);

      expect(downloadStub.getCalls().map((call) => call.args[0])).to.deep.equal([
        's3/data.csv',
        's3/reports/report.pdf'
      ]);
      expect(entries.get('root/files/data.csv')).to.equal('content of s3/data.csv');
      expect(entries.get('root/files/report.pdf')).to.equal('content of s3/reports/report.pdf');
      expect(JSON.parse(entries.get('root/features/file.json')!)[0].properties.artifact_key).to.equal('files/data.csv');
      expect(JSON.parse(entries.get('root/features/report.json')!)[0].properties.artifact_key).to.equal(
        'files/report.pdf'
      );
    });

    it('rejects when an attachment file fails to download', async () => {
      const platformService = new PlatformService(getMockDBConnection());
      sinon.stub(platformService, '_downloadFileFromS3').rejects(new Error('download failed'));

      try {
        await platformService._createTarArchive(
          'root',
          new Map<string, any[]>([[BiohubFeatureType.FILE, [attachmentBlock('a:1', 'file', 'files/data.csv')]]]),
          tarFilePath,
          new Map([['files/data.csv', 's3/data.csv']])
        );
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.equal('download failed');
      }
    });

    it('rejects when an attachment has no artifact_key', async () => {
      const platformService = new PlatformService(getMockDBConnection());

      try {
        await platformService._createTarArchive(
          'root',
          new Map<string, any[]>([[BiohubFeatureType.REPORT, [attachmentBlock('r:1', 'report')]]]),
          tarFilePath
        );
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('the attachment has no artifact key');
      }
    });

    it('rejects when no S3 key is known for an attachment artifact_key', async () => {
      const platformService = new PlatformService(getMockDBConnection());

      try {
        await platformService._createTarArchive(
          'root',
          new Map<string, any[]>([[BiohubFeatureType.FILE, [attachmentBlock('a:1', 'file', 'files/missing.csv')]]]),
          tarFilePath,
          new Map()
        );
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('the attachment file was not found');
      }
    });

    it('should write JSON files to expected archive paths', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const pack: any = {};
      const archiveRootId = 'test-survey-root-id';
      const blocksByType = new Map<string, any[]>([
        [BiohubFeatureType.SURVEY, [{ id: 'd1' }]],
        ['codeset', [{ id: 'c1' }]],
        ['habitat_feature', [{ id: 'h1' }]]
      ]);

      const addFileToArchiveStub = sinon
        .stub(platformService as any, '_addFileToArchive')
        .callsFake(() => Promise.resolve());

      await platformService._addJsonFilesToArchive(pack, archiveRootId, blocksByType as any);

      const writtenPaths = addFileToArchiveStub.getCalls().map((call) => call.args[2]);
      expect(writtenPaths).to.include('features/survey.json');
      expect(writtenPaths).to.include('codes/codeset.json');
      expect(writtenPaths).to.include('features/habitat_feature.json');
    });

    it('should write codeset block properties as codes/codeset.json content when first block has properties', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const pack: any = {};
      const archiveRootId = 'test-survey-root-id';
      const codesetProperties = { life_stage: { id: 'life_stage', label: 'Life Stage', codes: {} } };
      const blocksByType = new Map<string, any[]>([
        ['codeset', [{ id: 'c1', type: 'codeset', properties: codesetProperties, content: [], parent: null }]]
      ]);

      const addFileToArchiveStub = sinon
        .stub(platformService as any, '_addFileToArchive')
        .callsFake(() => Promise.resolve());

      await platformService._addJsonFilesToArchive(pack, archiveRootId, blocksByType as any);

      const codesetCall = addFileToArchiveStub.getCalls().find((call) => call.args[2] === 'codes/codeset.json');
      expect(codesetCall).to.exist;
      expect(JSON.parse(codesetCall!.args[3].toString())).to.deep.equal(codesetProperties);
    });
  });

  describe('_buildPartByteRanges', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should build a single range when one part matches the full file size', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const ranges = platformService._buildPartByteRanges(17, [
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 17 }
      ]);

      expect(ranges).to.deep.equal([
        {
          partNumber: 1,
          url: 'https://s3.amazonaws.com/url1',
          partSizeBytes: 17,
          start: 0,
          end: 16
        }
      ]);
    });

    it('should build multiple ranges using exact part sizes', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const ranges = platformService._buildPartByteRanges(10, [
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 4 },
        { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 4 },
        { partNumber: 3, url: 'https://s3.amazonaws.com/url3', partSizeBytes: 2 }
      ]);

      expect(ranges).to.deep.equal([
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 4, start: 0, end: 3 },
        { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 4, start: 4, end: 7 },
        { partNumber: 3, url: 'https://s3.amazonaws.com/url3', partSizeBytes: 2, start: 8, end: 9 }
      ]);
    });

    it('should throw when no parts are provided', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      expect(() => platformService._buildPartByteRanges(5, [])).to.throw('Part count must be positive');
    });

    it('should throw when part instructions do not match file size', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      expect(() =>
        platformService._buildPartByteRanges(5, [
          { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 2 },
          { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 2 }
        ])
      ).to.throw('Part instructions do not match file size.');
    });

    it('should throw when a part size is invalid', () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      expect(() =>
        platformService._buildPartByteRanges(5, [
          { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 0 },
          { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 5 }
        ])
      ).to.throw('Invalid part size for part 1.');
    });
  });

  describe('_uploadChunkToS3', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should upload chunk and return PartNumber and ETag', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        status: 200,
        statusText: 'OK',
        headers: {
          etag: '"abc123def456"'
        }
      };

      const axiosPutStub = sinon.stub(axios, 'put').resolves(mockResponse);
      const chunkStream = Readable.from([Buffer.from('chunk')]);

      const result = await platformService._uploadChunkToS3('https://s3.amazonaws.com/presigned-url', chunkStream, 1);

      expect(axiosPutStub).to.have.been.calledOnce;
      expect(axiosPutStub.getCall(0).args[0]).to.equal('https://s3.amazonaws.com/presigned-url');
      expect(axiosPutStub.getCall(0).args[1]).to.equal(chunkStream);
      expect(axiosPutStub.getCall(0).args[2]?.headers?.['Content-Type']).to.equal('application/gzip');

      expect(result).to.deep.equal({
        PartNumber: 1,
        ETag: 'abc123def456'
      });
    });

    it('should handle ETag with uppercase header', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        status: 200,
        statusText: 'OK',
        headers: {
          ETag: '"xyz789"'
        }
      };

      sinon.stub(axios, 'put').resolves(mockResponse);
      const chunkStream = Readable.from([Buffer.from('chunk')]);

      const result = await platformService._uploadChunkToS3('https://s3.amazonaws.com/presigned-url', chunkStream, 2);

      expect(result.ETag).to.equal('xyz789');
    });

    it('should throw error when ETag is missing', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        status: 200,
        statusText: 'OK',
        headers: {}
      };

      sinon.stub(axios, 'put').resolves(mockResponse);
      const chunkStream = Readable.from([Buffer.from('chunk')]);

      try {
        await platformService._uploadChunkToS3('https://s3.amazonaws.com/presigned-url', chunkStream, 1);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('Failed to upload part 1 to S3');
      }
    });

    it('should throw error when upload returns non-200 status', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        status: 500,
        statusText: 'Internal Server Error',
        headers: {
          etag: '"abc123def456"'
        }
      };

      sinon.stub(axios, 'put').resolves(mockResponse);
      const chunkStream = Readable.from([Buffer.from('chunk')]);

      try {
        await platformService._uploadChunkToS3('https://s3.amazonaws.com/presigned-url', chunkStream, 1);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('Failed to upload part 1 to S3');
      }
    });

    it('should throw error when upload fails', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(axios, 'put').rejects(new Error('Network error'));
      const chunkStream = Readable.from([Buffer.from('chunk')]);

      try {
        await platformService._uploadChunkToS3('https://s3.amazonaws.com/presigned-url', chunkStream, 1);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('Failed to upload part 1 to S3');
      }
    });
  });

  describe('_uploadTarFileParts', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should upload all parts and return sorted array', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(fs, 'statSync').returns({ size: 10 } as fs.Stats);
      const createReadStreamStub = sinon.stub(fs, 'createReadStream').returns({} as fs.ReadStream);

      const presignedUrls = [
        { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 5 },
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 3 },
        { partNumber: 3, url: 'https://s3.amazonaws.com/url3', partSizeBytes: 2 }
      ];

      const uploadChunkStub = sinon.stub(platformService, '_uploadChunkToS3');
      uploadChunkStub.onCall(0).resolves({ PartNumber: 1, ETag: 'etag1' });
      uploadChunkStub.onCall(1).resolves({ PartNumber: 2, ETag: 'etag2' });
      uploadChunkStub.onCall(2).resolves({ PartNumber: 3, ETag: 'etag3' });

      const result = await platformService._uploadTarFileParts(
        '/path/to/file.tar',
        presignedUrls,
        presignedUrls.length
      );

      expect(uploadChunkStub).to.have.been.calledThrice;
      expect(createReadStreamStub.callCount).to.equal(3);
      expect(createReadStreamStub.getCall(0).args).to.deep.equal(['/path/to/file.tar', { start: 0, end: 2 }]);
      expect(createReadStreamStub.getCall(1).args).to.deep.equal(['/path/to/file.tar', { start: 3, end: 7 }]);
      expect(createReadStreamStub.getCall(2).args).to.deep.equal(['/path/to/file.tar', { start: 8, end: 9 }]);

      expect(uploadChunkStub.getCall(0).args[0]).to.equal('https://s3.amazonaws.com/url1');
      expect(uploadChunkStub.getCall(0).args[1]).to.equal(createReadStreamStub.getCall(0).returnValue);
      expect(uploadChunkStub.getCall(0).args[2]).to.equal(1);
      expect(uploadChunkStub.getCall(0).args[3]).to.equal(3);

      expect(uploadChunkStub.getCall(1).args[0]).to.equal('https://s3.amazonaws.com/url2');
      expect(uploadChunkStub.getCall(1).args[1]).to.equal(createReadStreamStub.getCall(1).returnValue);
      expect(uploadChunkStub.getCall(1).args[2]).to.equal(2);
      expect(uploadChunkStub.getCall(1).args[3]).to.equal(5);

      expect(uploadChunkStub.getCall(2).args[0]).to.equal('https://s3.amazonaws.com/url3');
      expect(uploadChunkStub.getCall(2).args[1]).to.equal(createReadStreamStub.getCall(2).returnValue);
      expect(uploadChunkStub.getCall(2).args[2]).to.equal(3);
      expect(uploadChunkStub.getCall(2).args[3]).to.equal(2);

      expect(result).to.deep.equal([
        { PartNumber: 1, ETag: 'etag1' },
        { PartNumber: 2, ETag: 'etag2' },
        { PartNumber: 3, ETag: 'etag3' }
      ]);
    });

    it('should respect concurrencyLimit batching', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(fs, 'statSync').returns({ size: 10 } as fs.Stats);
      sinon.stub(fs, 'createReadStream').returns({} as fs.ReadStream);

      const presignedUrls = [
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 2 },
        { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 2 },
        { partNumber: 3, url: 'https://s3.amazonaws.com/url3', partSizeBytes: 2 },
        { partNumber: 4, url: 'https://s3.amazonaws.com/url4', partSizeBytes: 2 },
        { partNumber: 5, url: 'https://s3.amazonaws.com/url5', partSizeBytes: 2 }
      ];

      const events: string[] = [];
      const uploadChunkStub = sinon
        .stub(platformService, '_uploadChunkToS3')
        .callsFake(async (_url, _chunk, partNumber, _partSizeBytes) => {
          events.push(`start:${partNumber}`);
          await new Promise<void>((resolve) => setImmediate(resolve));
          events.push(`end:${partNumber}`);
          return { PartNumber: partNumber, ETag: `etag${partNumber}` };
        });

      const result = await platformService._uploadTarFileParts(
        '/path/to/file.tar',
        presignedUrls,
        presignedUrls.length,
        {
          concurrencyLimit: 2
        }
      );

      expect(uploadChunkStub.callCount).to.equal(5);
      expect(events).to.deep.equal([
        'start:1',
        'start:2',
        'end:1',
        'end:2',
        'start:3',
        'start:4',
        'end:3',
        'end:4',
        'start:5',
        'end:5'
      ]);
      expect(result).to.deep.equal([
        { PartNumber: 1, ETag: 'etag1' },
        { PartNumber: 2, ETag: 'etag2' },
        { PartNumber: 3, ETag: 'etag3' },
        { PartNumber: 4, ETag: 'etag4' },
        { PartNumber: 5, ETag: 'etag5' }
      ]);
    });

    it('does not start later batches after an upload fails', async () => {
      const platformService = new PlatformService(getMockDBConnection());
      sinon.stub(fs, 'statSync').returns({ size: 4 } as fs.Stats);
      const createReadStreamStub = sinon.stub(fs, 'createReadStream').returns({} as fs.ReadStream);
      const failure = new Error('Upload failed');
      const uploadChunkStub = sinon.stub(platformService, '_uploadChunkToS3').rejects(failure);
      const parts = [
        { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 2 },
        { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 2 }
      ];

      try {
        await platformService._uploadTarFileParts('/path/to/file.tar', parts, 2, { concurrencyLimit: 1 });
        expect.fail('Expected upload failure');
      } catch (error) {
        expect(error).to.equal(failure);
      }

      expect(uploadChunkStub).to.have.been.calledOnce;
      expect(createReadStreamStub).to.have.been.calledOnce;
    });

    it('should throw when presigned URL count does not match expected part count', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const presignedUrls = [{ partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 5 }];

      try {
        await platformService._uploadTarFileParts('/path/to/file.tar', presignedUrls, 2);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.equal('Presigned URL count (1) does not match expected part count (2)');
      }
    });

    it('should throw when concurrencyLimit is invalid', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const presignedUrls = [{ partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 5 }];

      try {
        await platformService._uploadTarFileParts('/path/to/file.tar', presignedUrls, 1, { concurrencyLimit: 0 });
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.equal('concurrencyLimit must be a positive integer');
      }
    });
  });

  describe('_initiateSubmissionUpload', () => {
    let originalKeycloakClientId: string | undefined;

    beforeEach(() => {
      originalKeycloakClientId = process.env.KEYCLOAK_CLIENT_ID;
      process.env.KEYCLOAK_CLIENT_ID = 'sims-sign-in-client';
    });

    afterEach(() => {
      sinon.restore();
      if (originalKeycloakClientId === undefined) {
        delete process.env.KEYCLOAK_CLIENT_ID;
      } else {
        process.env.KEYCLOAK_CLIENT_ID = originalKeycloakClientId;
      }
    });

    it('should initiate upload and return presigned URLs', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        data: {
          submissionUuid: '550e8400-e29b-41d4-a716-446655440001',
          submissionUploadId: '660e8400-e29b-41d4-a716-446655440004',
          uploadId: 'upload-123',
          s3UploadId: 's3-upload-id',
          uploadArchiveId: 'archive-id',
          key: 's3-key',
          partCount: 2,
          presignedUrls: [
            { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 512 },
            { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 512 }
          ]
        }
      };

      const axiosPostStub = sinon.stub(axios, 'post').resolves(mockResponse);

      const surveyDataPackage = {
        name: 'Test Survey',
        description: 'Test Description'
      } as any;

      const result = await platformService._initiateSubmissionUpload('token', 1024, surveyDataPackage, 'comment', null);

      expect(axiosPostStub).to.have.been.calledOnce;
      expect(axiosPostStub.getCall(0).args[1]).to.deep.equal({
        bytes: 1024,
        archiveFormat: 'tar.gz',
        client_id: 'sims-sign-in-client',
        name: 'Test Survey',
        description: 'Test Description',
        comment: 'comment',
        submitters: []
      });
      expect(axiosPostStub.getCall(0).args[2]?.headers?.authorization).to.equal('Bearer token');

      expect(result).to.deep.equal(mockResponse.data);
    });

    it('should use re-publish URL when existingSubmissionUuid is set', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const existingSubmissionUuid = '550e8400-e29b-41d4-a716-446655440000';
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        data: {
          submissionUuid: existingSubmissionUuid,
          submissionUploadId: '660e8400-e29b-41d4-a716-446655440005',
          uploadId: 'upload-123',
          s3UploadId: 's3-upload-id',
          uploadArchiveId: 'archive-id',
          key: 's3-key',
          partCount: 2,
          presignedUrls: [
            { partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 512 },
            { partNumber: 2, url: 'https://s3.amazonaws.com/url2', partSizeBytes: 512 }
          ]
        }
      };

      const axiosPostStub = sinon.stub(axios, 'post').resolves(mockResponse);

      const surveyDataPackage = {
        name: 'Test Survey',
        description: 'Test Description'
      } as any;

      await platformService._initiateSubmissionUpload(
        'token',
        1024,
        surveyDataPackage,
        'comment',
        existingSubmissionUuid
      );

      expect(axiosPostStub).to.have.been.calledOnce;
      expect(axiosPostStub.getCall(0).args[0]).to.equal(
        'http://backbone-host.dev/api/submission/550e8400-e29b-41d4-a716-446655440000/upload'
      );
      expect(axiosPostStub.getCall(0).args[1]).to.deep.equal({
        bytes: 1024,
        archiveFormat: 'tar.gz',
        submitters: []
      });
    });

    it('sends submitters in the JSON request body', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const platformService = new PlatformService(getMockDBConnection());
      const axiosPostStub = sinon.stub(axios, 'post').resolves({
        data: {
          submissionUuid: 'submission-id',
          submissionUploadId: 'submission-upload-id',
          uploadId: 'upload-id',
          s3UploadId: 's3-upload-id',
          uploadArchiveId: 'archive-id',
          key: 's3-key',
          partCount: 1,
          presignedUrls: [{ partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 1024 }]
        }
      });
      const submitters = [
        {
          guid: '11111111-1111-1111-1111-111111111111',
          identifier: 'JSMITH',
          identitySource: SYSTEM_IDENTITY_SOURCE.IDIR
        }
      ];

      await platformService._initiateSubmissionUpload(
        'token',
        1024,
        { name: 'Test Survey', description: 'Test Description' } as any,
        'comment',
        null,
        submitters
      );

      expect(axiosPostStub.getCall(0).args[1]).to.deep.equal({
        bytes: 1024,
        archiveFormat: 'tar.gz',
        client_id: 'sims-sign-in-client',
        name: 'Test Survey',
        description: 'Test Description',
        comment: 'comment',
        submitters
      });
      expect(axiosPostStub.getCall(0).args[1]).not.to.have.property('submitter');
    });

    it('should return initiate response ids without additional uuid validation', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const mockResponse = {
        data: {
          submissionUuid: 'not-a-uuid',
          submissionUploadId: 'also-not-a-uuid',
          uploadId: 'upload-123',
          s3UploadId: 's3-upload-id',
          uploadArchiveId: 'archive-id',
          key: 's3-key',
          partCount: 2,
          presignedUrls: [{ partNumber: 1, url: 'https://s3.amazonaws.com/url1', partSizeBytes: 1024 }]
        }
      };

      sinon.stub(axios, 'post').resolves(mockResponse);

      const surveyDataPackage = {
        name: 'Test Survey',
        description: 'Test Description'
      } as any;

      const result = await platformService._initiateSubmissionUpload('token', 1024, surveyDataPackage, 'comment', null);

      expect(result.submissionUuid).to.equal('not-a-uuid');
      expect(result.submissionUploadId).to.equal('also-not-a-uuid');
    });

    it('should throw error when file size exceeds maximum', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const getEnvironmentVariableStub = sinon.stub(envConfig, 'getEnvironmentVariable');
      getEnvironmentVariableStub.withArgs('SUBMISSION_UPLOAD_MAX_SIZE').returns(1073741824); // 1 GB

      const surveyDataPackage = {
        name: 'Test Survey',
        description: 'Test Description'
      } as any;

      try {
        await platformService._initiateSubmissionUpload('token', 1073741825, surveyDataPackage, 'comment', null);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('exceeds maximum allowed size');
      }
    });

    it('should throw error when API call fails', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(axios, 'post').rejects(new Error('Network error'));

      const surveyDataPackage = {
        name: 'Test Survey',
        description: 'Test Description'
      } as any;

      try {
        await platformService._initiateSubmissionUpload('token', 1024, surveyDataPackage, 'comment', null);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.equal('Failed to initiate submission upload to BioHub');
      }
    });

    it('should include the reason when BioHub rejects the request', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_SUBMISSION_UPLOAD_PATH = '/api/submission';

      const platformService = new PlatformService(getMockDBConnection());

      sinon.stub(axios, 'post').rejects(
        new AxiosError('Request failed with status code 401', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 401,
          statusText: 'Unauthorized',
          data: { name: 'Unauthorized', status: 401, message: 'User account is inactive' }
        } as any)
      );

      try {
        await platformService._initiateSubmissionUpload(
          'token',
          1024,
          { name: 'Test Survey' } as any,
          'comment',
          null,
          [publisher]
        );
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as ApiError).message).to.equal(
          'Failed to initiate submission upload to BioHub: User account is inactive'
        );
        expect((error as ApiError).errors).to.eql([{ status: 401, message: 'User account is inactive' }]);
      }
    });
  });

  describe('_completeSubmissionUpload', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should complete upload successfully', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_UPLOAD_COMPLETE_PATH = '/api/upload';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const axiosPutStub = sinon.stub(axios, 'put').resolves({ status: 201 });

      const parts = [
        { PartNumber: 1, ETag: 'etag1' },
        { PartNumber: 2, ETag: 'etag2' }
      ];

      await platformService._completeSubmissionUpload('token', 'upload-123', 's3-upload-id', 's3-key', parts);

      expect(axiosPutStub).to.have.been.calledOnce;
      expect(axiosPutStub.getCall(0).args[0]).to.include('/api/upload/upload-123');
      expect(axiosPutStub.getCall(0).args[1]).to.deep.equal({
        s3UploadId: 's3-upload-id',
        key: 's3-key',
        parts
      });
      expect(axiosPutStub.getCall(0).args[2]?.headers?.authorization).to.equal('Bearer token');
    });

    it('should throw error when API call fails', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'http://backbone-host.dev/';
      process.env.BACKBONE_UPLOAD_COMPLETE_PATH = '/api/upload';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(axios, 'put').rejects(new Error('Network error'));

      const parts = [{ PartNumber: 1, ETag: 'etag1' }];

      try {
        await platformService._completeSubmissionUpload('token', 'upload-123', 's3-upload-id', 's3-key', parts);
        expect.fail('Should have thrown an error');
      } catch (error) {
        expect((error as Error).message).to.include('Failed to complete submission upload to BioHub');
      }
    });
  });

  describe('getSubmissionHistoryForSurvey', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should return history when BioHub returns an array', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'https://backbone.example.com';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const surveyId = 42;
      const submissionId = '550e8400-e29b-41d4-a716-446655440000';
      const mockHistory = [
        {
          submissionUploadId: 'upload-uuid-1',
          status: 'submitted',
          createDate: '2024-01-01T00:00:00Z',
          submissionId: 123
        }
      ];

      sinon
        .stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid')
        .resolves({ survey_id: surveyId, submission_uuid: submissionId } as any);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      const axiosStub = sinon.stub(axios, 'get').resolves({ data: mockHistory });

      const result = await platformService.getSubmissionHistoryForSurvey(surveyId, submissionId);

      expect(axiosStub.getCall(0).args[0]).to.include(`/submission/${submissionId}/history`);
      expect(axiosStub.getCall(0).args[1]?.headers?.authorization).to.equal('Bearer token');
      expect(result).to.deep.equal(mockHistory);
    });

    it('should return history and map submissionId onto items when BioHub returns wrapped shape', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'https://backbone.example.com';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const surveyId = 42;
      const submissionId = '550e8400-e29b-41d4-a716-446655440000';
      const bioHubId = 456;
      const mockResponse = {
        submissionId: bioHubId,
        history: [
          {
            submissionUploadId: 'upload-uuid-1',
            status: 'submitted',
            createDate: '2024-01-01T00:00:00Z'
          }
        ]
      };

      sinon
        .stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid')
        .resolves({ survey_id: surveyId, submission_uuid: submissionId } as any);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      sinon.stub(axios, 'get').resolves({ data: mockResponse });

      const result = await platformService.getSubmissionHistoryForSurvey(surveyId, submissionId);

      expect(result).to.not.be.null;
      expect(result).to.have.length(1);
      expect(result?.[0].submissionId).to.equal(bioHubId);
      expect(result?.[0].submissionUploadId).to.equal('upload-uuid-1');
    });

    it('should throw ApiError when axios.get fails', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'https://backbone.example.com';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon
        .stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid')
        .resolves({ survey_id: 42, submission_uuid: '550e8400-e29b-41d4-a716-446655440000' } as any);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      sinon.stub(axios, 'get').rejects(new Error('Network error'));

      try {
        await platformService.getSubmissionHistoryForSurvey(42, '550e8400-e29b-41d4-a716-446655440000');
        expect.fail('Should have thrown');
      } catch (error) {
        expect((error as ApiError).message).to.equal('Failed to get submission history from BioHub');
      }
    });

    it('should return null when submission is not linked to survey', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid').resolves(null);
      const axiosStub = sinon.stub(axios, 'get');

      const result = await platformService.getSubmissionHistoryForSurvey(42, '550e8400-e29b-41d4-a716-446655440000');

      expect(result).to.be.null;
      expect(axiosStub).to.not.have.been.called;
    });
  });

  describe('deleteSubmissionUploadForSurvey', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('should call BioHub DELETE and succeed', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'https://backbone.example.com';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      const surveyId = 42;
      const submissionId = '550e8400-e29b-41d4-a716-446655440000';
      const submissionUploadId = '550e8400-e29b-41d4-a716-446655440001';

      sinon
        .stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid')
        .resolves({ survey_id: surveyId, submission_uuid: submissionId } as any);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      const axiosStub = sinon.stub(axios, 'delete').resolves({ status: 204 });

      const result = await platformService.deleteSubmissionUploadForSurvey(surveyId, submissionId, submissionUploadId);

      expect(result).to.equal(true);
      expect(axiosStub.getCall(0).args[0]).to.include(`/submission/${submissionId}/upload/${submissionUploadId}`);
      expect(axiosStub.getCall(0).args[1]?.headers?.authorization).to.equal('Bearer token');
    });

    it('should throw ApiError when axios.delete fails', async () => {
      process.env.BACKBONE_INTERNAL_API_HOST = 'https://backbone.example.com';

      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon
        .stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid')
        .resolves({ survey_id: 42, submission_uuid: '550e8400-e29b-41d4-a716-446655440000' } as any);
      sinon.stub(KeycloakService.prototype, 'getKeycloakServiceToken').resolves('token');
      sinon.stub(axios, 'delete').rejects(new Error('Network error'));

      try {
        await platformService.deleteSubmissionUploadForSurvey(
          42,
          '550e8400-e29b-41d4-a716-446655440000',
          '550e8400-e29b-41d4-a716-446655440001'
        );
        expect.fail('Should have thrown');
      } catch (error) {
        expect((error as ApiError).message).to.equal('Failed to delete submission upload in BioHub');
      }
    });

    it('should return false when submission is not linked to survey', async () => {
      const mockDBConnection = getMockDBConnection();
      const platformService = new PlatformService(mockDBConnection);

      sinon.stub(HistoryPublishService.prototype, 'findSurveyMetadataPublishRecordBySubmissionUuid').resolves(null);
      const axiosStub = sinon.stub(axios, 'delete');

      const result = await platformService.deleteSubmissionUploadForSurvey(
        42,
        '550e8400-e29b-41d4-a716-446655440000',
        '550e8400-e29b-41d4-a716-446655440001'
      );

      expect(result).to.equal(false);
      expect(axiosStub).to.not.have.been.called;
    });
  });
});
