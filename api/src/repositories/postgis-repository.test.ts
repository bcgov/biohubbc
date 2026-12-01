import { expect } from 'chai';
import { Knex } from 'knex';
import sinon from 'sinon';
import { getMockDBConnection } from '../__mocks__/db';
import { Srid3005 } from '../services/geo-service';
import { PostgisRepository } from './postgis-repository';

describe('PostgisRepository', () => {
  it('binds the geometry and casts the bound SRID to an integer', async () => {
    const knexStub = sinon.stub().resolves({ rowCount: 1, rows: [{ geometry: 'POINT(1 2)' }] });
    const repository = new PostgisRepository(getMockDBConnection({ knex: knexStub }));
    const geometry = { type: 'Point' as const, coordinates: [-123.3, 48.4] };

    const result = await repository.getGeoJsonGeometryAsWkt(geometry, Srid3005);

    const { sql, bindings } = (knexStub.firstCall.args[0] as Knex.QueryBuilder).toSQL().toNative();

    expect(result).to.equal('POINT(1 2)');
    expect(sql).to.include('$2::integer');
    expect(bindings).to.eql([JSON.stringify(geometry), Srid3005]);
  });
});
