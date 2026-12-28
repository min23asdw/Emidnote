import type { Position } from '@/domain/lots';
import type { Sector } from '@/config/sectors';

/**
 * Asset type of a holding, for the allocation chart. Dime! notes carry only market and stock/option, so an ETF or fund
 * is known from the sector table (bundled or the user's own "Fund" choice), not from the note.
 */
export type AssetType = 'STOCK' | 'FUND' | 'OPTION' | 'TH_STOCK';

export function assetTypeOf(
  pos: Pick<Position, 'symbol' | 'market' | 'instrument'>,
  sector: Sector | 'Unknown',
): AssetType {
  if (pos.instrument === 'OPTION') return 'OPTION';
  if (pos.instrument === 'FUND') return 'FUND';
  if (sector === 'Fund') return 'FUND';
  if (pos.market === 'TH') return 'TH_STOCK';
  return 'STOCK';
}
