import { FieldInclude, MetadataModel, ModelInclude, SoftDeleteContext } from '../types';
import { isParanoid } from './common';
import { deepSoftDelete } from './deepSoftDelete';

/** Filter selected lists in SQL, before orderBy, cursor, skip and take are applied. */
export function filterSelectedRelations(
  model: MetadataModel,
  tree: ModelInclude | null | undefined,
  ctx: SoftDeleteContext,
): ModelInclude | null | undefined {
  if (!tree) return tree;
  const filtered = { ...tree };
  for (const field of model.fields) {
    if (field.kind !== 'object') continue;
    const node = tree[field.name];
    if (!node) continue;
    const relatedModel = ctx.dataModels.get(field.type);
    if (!relatedModel) continue;

    const selection: FieldInclude = node === true ? {} : { ...node };
    if (field.isList && isParanoid(field.type, ctx)) {
      selection.where = deepSoftDelete(relatedModel, selection.where, undefined, ctx).where;
    }
    if (selection.include) {
      selection.include = filterSelectedRelations(relatedModel, selection.include, ctx);
    }
    if (selection.select) {
      selection.select = filterSelectedRelations(relatedModel, selection.select, ctx);
    }
    filtered[field.name] = node === true && !selection.where ? true : selection;
  }
  return filtered;
}
