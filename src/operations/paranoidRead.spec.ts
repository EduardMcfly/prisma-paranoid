import { DEFAULT_ATTRIBUTE, DEFAULT_TYPE, valuesOnDelete, valuesOnFilter } from '../constants';
import { MetadataModel, SoftDeleteContext } from '../types';
import { executeParanoidRead } from './paranoidRead';

function model(name: string, relations: { name: string; type: string; list: boolean }[] = []): MetadataModel {
  return {
    name,
    uniqueIndexes: [],
    fields: relations.map((relation) => ({
      name: relation.name,
      type: relation.type,
      kind: 'object',
      isList: relation.list,
      isRequired: false,
      isId: false,
      isUnique: false,
      isReadOnly: false,
      hasDefaultValue: false,
    })),
  };
}

const animal = model('Animal', [
  { name: 'lactations', type: 'Lactation', list: true },
  { name: 'container', type: 'Container', list: false },
  { name: 'optional', type: 'Lactation', list: false },
]);
const lactation = model('Lactation', [{ name: 'productions', type: 'Production', list: true }]);
const container = model('Container', [{ name: 'lactations', type: 'Lactation', list: true }]);
const production = model('Production');
const context = (): SoftDeleteContext => ({
  config: {
    field: { name: DEFAULT_ATTRIBUTE, type: DEFAULT_TYPE },
    valueOnDelete: valuesOnDelete[DEFAULT_TYPE],
    valueOnFilter: valuesOnFilter[DEFAULT_TYPE],
  },
  models: { Animal: { paranoid: true }, Lactation: { paranoid: true }, Production: { paranoid: true } },
  dataModels: new Map([animal, lactation, container, production].map((entry) => [entry.name, entry])),
});

describe('paranoid read relation selections', () => {
  it.each(['select', 'include'] as const)('filters %s lists before take and preserves query options', async (key) => {
    const args = {
      [key]: {
        lactations: {
          where: { endDate: null },
          orderBy: { startDate: 'desc' },
          take: 1,
          select: { id: true, startDate: true },
        },
      },
    };
    const original = structuredClone(args);
    // Simulate a database with a deleted predecessor that would win take: 1.
    const rows = [
      { id: 635, deletedAt: new Date() },
      { id: 701, deletedAt: null },
    ];
    const run = jest.fn(async (query: any) => ({
      lactations: rows.filter((row) => row.deletedAt === query[key].lactations.where.deletedAt).slice(0, 1),
    }));
    const result = await executeParanoidRead(animal, args, context(), run);
    expect(result.lactations.map((row) => row.id)).toEqual([701]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0][key].lactations).toEqual({
      ...args[key].lactations,
      where: { endDate: null, deletedAt: null },
    });
    expect(args).toEqual(original);
  });

  it.each(['select', 'include'] as const)('filters boolean %s lists', async (key) => {
    const run = jest.fn(async (_args: any) => []);
    await executeParanoidRead(animal, { [key]: { lactations: true } }, context(), run);
    expect(run.mock.calls[0][0][key]).toEqual({ lactations: { where: { deletedAt: null } } });
  });

  it('traverses mixed select/include trees and non-paranoid intermediate models', async () => {
    const args = {
      include: { container: { select: { lactations: { include: { productions: true } } } } },
    };
    const run = jest.fn(async (_args: any) => []);
    await executeParanoidRead(animal, args, context(), run);
    expect(run.mock.calls[0][0].include).toEqual({
      container: {
        select: {
          lactations: {
            where: { deletedAt: null },
            include: { productions: { where: { deletedAt: null } } },
          },
        },
      },
    });
  });

  it('keeps explicit deleted-row selection, cursor and pagination', async () => {
    const args = {
      select: {
        lactations: { where: { deletedAt: { not: null } }, cursor: { id: 5 }, skip: 1, take: 2 },
      },
    };
    const run = jest.fn(async (_args: any) => []);
    await executeParanoidRead(animal, args, context(), run);
    expect(run.mock.calls[0][0].select).toEqual(args.select);
  });

  it('honors custom paranoid fields and disabled list models', async () => {
    const ctx = context();
    ctx.models.Lactation = { paranoid: true, field: { name: 'removed', type: DEFAULT_TYPE } };
    ctx.models.Production = { paranoid: false };
    const run = jest.fn(async (_args: any) => []);
    await executeParanoidRead(animal, { select: { lactations: { select: { productions: true } } } }, ctx, run);
    expect(run.mock.calls[0][0].select).toEqual({
      lactations: { where: { removed: null }, select: { productions: true } },
    });
  });

  it('preserves parents with deleted optional to-one selects and strips injected fields', async () => {
    const args = { select: { optional: { select: { id: true } }, lactations: true } };
    const original = structuredClone(args);
    const run = jest.fn(async (_args: any) => ({
      id: 1,
      optional: { id: 635, deletedAt: new Date() },
      lactations: [{ id: 701 }],
    }));
    expect(await executeParanoidRead(animal, args, context(), run)).toEqual({
      id: 1,
      optional: null,
      lactations: [{ id: 701 }],
    });
    expect(run.mock.calls[0][0].where).toEqual({ deletedAt: null });
    expect(args).toEqual(original);
  });
});
